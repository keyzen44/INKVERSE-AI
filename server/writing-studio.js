/**
 * Phase 2 — Advanced AI Writer Studio.
 *
 * Server side of the professional writing environment:
 *
 *   GET    /api/novels/:id/structure               story structure document
 *   PUT    /api/novels/:id/structure               save an author-edited structure
 *   POST   /api/novels/:id/structure/generate      AI or labelled template scaffold
 *   POST   /api/novels/:id/structure/chapters      turn an approved structure into chapters
 *   POST   /api/novels/:id/rough-work/analyze      offline analysis of rough material
 *   POST   /api/novels/:id/rough-work/transform    streaming polish of rough material
 *   POST   /api/novels/:id/ai/tools/:tool          streaming writing tool (SSE)
 *   GET    /api/novels/:id/ai/history              saved suggestions (never applied automatically)
 *   POST   /api/novels/:id/ai/history/:id/status   accepted | rejected
 *   DELETE /api/novels/:id/ai/history              clear the history
 *   GET    /api/novels/:id/chapters/:chapterId/versions
 *   PATCH  /api/novels/:id/meta                    story details, category and tags
 *   GET    /api/trash · POST /api/trash/:id/restore · DELETE /api/trash/:id
 *   GET/PUT /api/ai/runtime · POST /api/ai/runtime/test
 *
 * Design rules enforced here:
 *   • AI is optional. Story management, scene/chapter editing, structure
 *     templates and rough-work analysis all work with no provider configured.
 *   • A tool call never writes chapter prose. It streams a suggestion, records
 *     it in history and returns it — the author applies it explicitly.
 *   • Streaming is cancellable: closing the request aborts the provider call
 *     and records the generation as cancelled.
 *   • Deletions are recoverable: stories move to trash and need an explicit,
 *     confirmed purge.
 */
import crypto from 'node:crypto';
import { fail } from './security.js';
import { TRASH_LIMIT } from './trash.js';
import { providerChat, providerChatStream, providerModels, providerStatus, textProviderConfig } from './providers.js';
import { retrieveMemories } from './memory.js';
import { buildContext, retrievalLines } from './retrieval.js';
import { embed, persistEmbeddings } from './embeddings.js';
import { validateRequest } from './validation.js';
import { analyzeRoughWork } from './rough-work.js';
import { countWords, richTextToPlain } from './richtext.js';
import { AI_TASKS, mergeTaskConfig, publicTaskConfig, resolveTaskConfig } from './ai-tasks.js';

const makeRoute = store => fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);
const uid = prefix => `${prefix}-${crypto.randomUUID()}`;
const nowIso = () => new Date().toISOString();
const ACCOUNTS_MODE = () => process.env.INKVERSE_AUTH_MODE === 'accounts';
const identityOf = req => req.inkverseAuth?.user?.id || (ACCOUNTS_MODE() ? null : 'local');
const requireIdentity = req => { const identity = identityOf(req); if (!identity) throw fail(401, 'Sign in to continue.'); return identity; };

export const STORY_CATEGORIES = ['Fantasy', 'Science fiction', 'Mystery', 'Thriller', 'Horror', 'Romance', 'Historical', 'Literary', 'Young adult', 'Adventure', 'Fan fiction', 'Experimental', 'Short story collection', 'Non-fiction'];

const MAX_INPUT_TEXT = 24_000;
const MAX_HISTORY = 40;
const MAX_TRASH = TRASH_LIMIT;

const clampText = (value, max) => String(value ?? '').replace(/\u0000/g, '').slice(0, max);
const requireText = (value, max, label) => {
  const text = clampText(value, max).trim();
  if (!text) throw fail(400, `${label} is required.`);
  return text;
};

/* ------------------------------------------------------------------ tools */

export const AI_TOOLS = [
  { id: 'improve-grammar', label: 'Improve grammar', mode: 'replace', hint: 'Fix grammar, spelling and punctuation only.',
    instruction: 'Correct grammar, spelling and punctuation only. Keep every sentence\'s meaning, voice and length. Output only the corrected text.' },
  { id: 'enhance-narration', label: 'Enhance narration', mode: 'replace', hint: 'Sharper, more cinematic prose.',
    instruction: 'Strengthen the narration: precise verbs, clearer images, better rhythm. Keep the events, facts and POV unchanged. Output only the revised text.' },
  { id: 'generate-dialogue', label: 'Generate dialogue', mode: 'replace', hint: 'Dialogue true to the speakers.',
    instruction: 'Write the dialogue this moment needs. Each speaker must sound distinct and consistent with their character notes. No stage directions. Output only the dialogue.' },
  { id: 'expand-description', label: 'Expand description', mode: 'replace', hint: 'Sensory, specific detail.',
    instruction: 'Expand the description with concrete, sensory detail and one telling physical gesture. Add no new plot facts. Output only the expanded text.' },
  { id: 'emotional-depth', label: 'Add emotional depth', mode: 'replace', hint: 'Interiority without melodrama.',
    instruction: 'Deepen the emotional truth of the passage through interiority, subtext and physical detail. Avoid melodrama and explanatory labels of feeling. Output only the revised text.' },
  { id: 'improve-pacing', label: 'Improve pacing', mode: 'replace', hint: 'Tighten drag, let beats land.',
    instruction: 'Improve pacing: compress low-value beats, vary sentence length, end paragraphs on movement. Keep every story fact. Output only the revised text.' },
  { id: 'generate-suspense', label: 'Generate suspense', mode: 'replace', hint: 'Dread, delay, withheld information.',
    instruction: 'Build suspense using withheld information, delayed gratification and threat. Do not reveal anything the POV character cannot know. Output only the revised text.' },
  { id: 'rewrite-selection', label: 'Rewrite selection', mode: 'replace', hint: 'A different take on the same beat.',
    instruction: 'Rewrite the selected passage in a different but compatible register, preserving meaning, facts and length. Output only the rewrite.' },
  { id: 'continue-story', label: 'Continue the story', mode: 'append', hint: 'New prose from where it stops.',
    instruction: 'Continue the prose from where the supplied text ends: same voice, tense and POV, with real forward movement. Output only the new prose, without repeating the original ending.' },
  { id: 'alternative-versions', label: 'Alternative versions', mode: 'replace', hint: 'Two ways this could go.',
    instruction: 'Write two clearly different alternatives for this passage. Separate them with a line containing only ---. Do not label them. Output only the two alternatives.' },
  { id: 'summary-to-scenes', label: 'Summary into scenes', mode: 'replace', hint: 'Turn a summary into playable beats.',
    instruction: 'Convert the summary into a scene plan: for each scene give a location, the characters present, what changes, and the closing beat. Use short numbered lines. Output only the plan.' },
  { id: 'chapter-titles', label: 'Chapter titles', mode: 'list', hint: 'Five title options.',
    instruction: 'Propose five chapter titles that fit this chapter and the story\'s voice. Number them 1-5, each on its own line, no commentary. Output only the list.' },
];

const TOOL_BY_ID = new Map(AI_TOOLS.map(tool => [tool.id, tool]));

/* -------------------------------------------------------------- structure */

const structureLimits = { acts: 6, chaptersPerAct: 12, scenesPerChapter: 8, text: 4000, short: 400 };

const cleanList = (value, limit = 8, max = 200) => Array.isArray(value) ? value.map(item => clampText(item, max).trim()).filter(Boolean).slice(0, limit) : [];

/** Coerce provider output (or a hand-edited payload) into the structure shape. */
export function normalizeStructure(input, { source = 'author' } = {}) {
  const raw = input && typeof input === 'object' ? input : {};
  const acts = (Array.isArray(raw.acts) ? raw.acts : []).slice(0, structureLimits.acts).map((act, index) => ({
    id: clampText(act?.id, 60) || uid('act'),
    name: clampText(act?.name, 120).trim() || `Act ${index + 1}`,
    summary: clampText(act?.summary, structureLimits.text).trim(),
    chapters: (Array.isArray(act?.chapters) ? act.chapters : []).slice(0, structureLimits.chaptersPerAct).map((chapter, chapterIndex) => ({
      id: clampText(chapter?.id, 60) || uid('sc'),
      title: clampText(chapter?.title, 160).trim() || `Chapter ${index * 10 + chapterIndex + 1}`,
      synopsis: clampText(chapter?.synopsis, structureLimits.text).trim(),
      scenes: (Array.isArray(chapter?.scenes) ? chapter.scenes : []).slice(0, structureLimits.scenesPerChapter).map((scene, sceneIndex) => ({
        id: clampText(scene?.id, 60) || uid('ss'),
        title: clampText(scene?.title, 160).trim() || `Scene ${sceneIndex + 1}`,
        beat: clampText(scene?.beat ?? scene?.summary, 600).trim(),
      })),
    })),
  }));
  const climax = raw.climax && typeof raw.climax === 'object'
    ? { title: clampText(raw.climax.title, 160).trim(), summary: clampText(raw.climax.summary, structureLimits.text).trim() }
    : { title: '', summary: clampText(raw.climax, structureLimits.text).trim() };
  const resolution = raw.resolution && typeof raw.resolution === 'object'
    ? { title: clampText(raw.resolution.title, 160).trim(), summary: clampText(raw.resolution.summary, structureLimits.text).trim() }
    : { title: '', summary: clampText(raw.resolution, structureLimits.text).trim() };
  return {
    premise: clampText(raw.premise, structureLimits.text).trim(),
    synopsis: clampText(raw.synopsis, structureLimits.text).trim(),
    themes: cleanList(raw.themes, 8, 80),
    subplots: (Array.isArray(raw.subplots) ? raw.subplots : []).slice(0, 8).map(subplot => ({
      title: clampText(subplot?.title, 160).trim(),
      summary: clampText(subplot?.summary, structureLimits.text).trim(),
    })).filter(subplot => subplot.title || subplot.summary),
    acts,
    climax,
    resolution,
    source,
    updatedAt: nowIso(),
  };
}

const GENRE_BEATS = {
  Fantasy: { inciting: 'a sealed door opens that should have stayed shut', turn: 'the price of the magic is named out loud', climax: 'the kingdom\'s oldest lie is spoken in public' },
  'Science fiction': { inciting: 'the system reports something it was never built to report', turn: 'the crew learns who authorised the protocol', climax: 'the machine offers a choice no human should have to make' },
  Mystery: { inciting: 'a detail from the first account does not fit the second', turn: 'the witness everyone trusted recants', climax: 'the truth is proven with an object, not a confession' },
  Thriller: { inciting: 'the safe house is already known to the other side', turn: 'the ally\'s loyalty is bought and the author sees the receipt', climax: 'the deadline arrives before the plan is ready' },
  Horror: { inciting: 'the house remembers a version of the family that never lived there', turn: 'the ritual requires the one thing the protagonist cannot give', climax: 'the thing in the walls finally speaks with a familiar voice' },
  Romance: { inciting: 'they are forced to cooperate and both notice the wrong thing first', turn: 'the truth they were hiding is exactly what the other needed', climax: 'one of them chooses the other over the life they built' },
  Literary: { inciting: 'an ordinary object becomes the shape of the loss', turn: 'the family story is revised by someone who was there', climax: 'the protagonist finally says the unspoken thing, badly' },
  Historical: { inciting: 'a public event enters the private household', turn: 'loyalty is tested by paperwork', climax: 'the historical record and the lived truth separate for good' },
};
const defaultBeats = { inciting: 'the situation breaks its own rules', turn: 'an ally\'s private reason is revealed', climax: 'the protagonist must pay for the thing they wanted' };

/**
 * Deterministic scaffold used when no AI provider is configured (and offered as
 * a starting point otherwise). Labelled `source: 'template'` everywhere: it is a
 * craft structure, not a model response.
 */
export function buildTemplateStructure({ title = 'Untitled story', genre = 'Fantasy', description = '', acts = 3, chaptersPerAct = 3 } = {}) {
  const beats = GENRE_BEATS[genre] || defaultBeats;
  const actCount = Math.max(1, Math.min(structureLimits.acts, Number(acts) || 3));
  const chapterCount = Math.max(1, Math.min(structureLimits.chaptersPerAct, Number(chaptersPerAct) || 3));
  const premise = description.trim()
    ? clampText(description.trim(), 600)
    : `${title} begins when ${beats.inciting}. What the protagonist wants and what the story needs pull apart from the first page.`;
  const actNames = ['Setup', 'Confrontation', 'Resolution'];
  const structure = {
    premise,
    synopsis: `${title} (${genre}) opens on ${beats.inciting}. The middle turns when ${beats.turn}. By the climax, ${beats.climax}, and the ending has to live with the cost.`,
    themes: ['Want versus need', 'The cost of the truth'],
    subplots: [{ title: 'The relationship under strain', summary: 'Someone close to the protagonist is changed by the same events and chooses differently.' }],
    acts: Array.from({ length: actCount }, (_, actIndex) => ({
      id: uid('act'),
      name: actNames[actIndex] || `Act ${actIndex + 1}`,
      summary: actIndex === 0 ? `Establish the world and the want. Ends with ${beats.inciting}.`
        : actIndex === actCount - 1 ? `Force the choice. Ends with ${beats.climax}.`
          : `Escalate: allies reveal their own agendas. Turns when ${beats.turn}.`,
      chapters: Array.from({ length: chapterCount }, (_, chapterIndex) => ({
        id: uid('sc'),
        title: `Act ${actIndex + 1}, Chapter ${chapterIndex + 1}`,
        synopsis: chapterIndex === 0 && actIndex === 0 ? premise : `Raises the stakes of the previous chapter and ends on a decision.`,
        scenes: [
          { id: uid('ss'), title: 'Opening image', beat: 'A physical detail that will matter later.' },
          { id: uid('ss'), title: 'Pressure', beat: 'Someone wants something and is refused.' },
          { id: uid('ss'), title: 'Turn', beat: 'The scene ends on a change, not on reflection.' },
        ],
      })),
    })),
    climax: { title: 'Climax', summary: beats.climax },
    resolution: { title: 'Resolution', summary: 'Show the new normal in one concrete scene; leave one thread open on purpose.' },
    source: 'template',
    updatedAt: nowIso(),
  };
  return normalizeStructure(structure, { source: 'template' });
}

/** Extract JSON from a model reply that may be fenced or chatty. */
export function extractJson(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try { return JSON.parse(candidate.slice(start, end + 1)); } catch { return null; }
}

/* ----------------------------------------------------------- prompt build */

const formatLine = (label, value, max = 600) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text ? `${label}: ${text.slice(0, max)}` : '';
};

/** Everything the model needs about the story, assembled from real data only. */
export function buildStoryContext(store, req, novel, branch, body = {}) {
  const chapters = branch.data.chapters || [];
  const chapter = body.chapterId ? chapters.find(item => item.id === body.chapterId) : null;
  if (body.chapterId && !chapter) throw fail(404, 'Chapter not found.');
  const submitted = clampText(body.text, MAX_INPUT_TEXT);
  const chapterText = clampText(richTextToPlain(chapter?.content || ''), MAX_INPUT_TEXT);
  const rawText = submitted.trim() ? submitted : chapterText;
  const selection = clampText(body.selection, 8000).trim();
  const text = selection || rawText;
  if (!text.trim()) throw fail(400, 'Add some text first — select a passage or write in the chapter.');
  const entities = (branch.data.entities || []).filter(entity => entity.type === 'Character');
  const character = body.characterId ? entities.find(entity => entity.id === body.characterId) : null;
  if (body.characterId && !character) throw fail(404, 'Character not found.');
  const memories = novel.memories && novel.memories.length
    ? retrieveMemories(novel.memories, `${body.instruction || ''} ${text}`, { limit: 4 }).map(({ memory }) => memory)
    : [];
  const structure = novel.structure || null;
  // Phase 4 — persistent story memory: the chapter decides which secrets and
  // timeline beats are in scope, the passage decides what is relevant.
  const retrievalChapter = Number(chapter?.number) || (chapters.length ? Math.max(...chapters.map(item => Number(item.number) || 0)) : 1);
  const retrieval = buildContext({
    novel, data: branch.data, chapter: retrievalChapter,
    query: `${body.instruction || ''} ${chapter?.title || ''} ${text}`.slice(0, 3000),
    limit: 14,
  });
  return {
    novel, branch, chapter, chapterText, text, selection, character, memories, structure, retrieval,
    storyLines: [
      formatLine('Story', `${novel.title} (${novel.genre || 'unclassified'})`),
      formatLine('Story description', novel.description, 800),
      structure?.premise ? formatLine('Premise', structure.premise, 500) : '',
      structure?.synopsis ? formatLine('Approved synopsis', structure.synopsis, 900) : '',
      chapter ? formatLine('Chapter', `#${chapter.number} ${chapter.title}`) : '',
      chapter ? formatLine('Chapter status', chapter.status) : '',
    ].filter(Boolean),
    characterLines: character ? [
      formatLine('Character', character.name),
      formatLine('Public identity', character.psychology?.publicIdentity, 300),
      formatLine('Private identity', character.psychology?.privateIdentity, 300),
      formatLine('Speech style', character.psychology?.communicationStyle, 200),
    ].filter(Boolean) : [],
    castLine: entities.length ? `Cast: ${entities.slice(0, 8).map(entity => `${entity.name}${entity.role ? ` (${entity.role})` : ''}`).join(', ')}` : '',
    memoryLines: memories.map(memory => `- [${memory.kind}] ${memory.title}: ${String(memory.body || '').slice(0, 300)}`),
    retrievalLines: [...retrievalLines(retrieval), ...memories.map(memory => `- [memory] ${memory.title}: ${String(memory.body || '').slice(0, 300)}`)],
  };
}

function systemPrompt(context) {
  return [
    'You are Inkverse\'s AI writing partner inside a novelist\'s studio.',
    'The author keeps control: never say that changes were applied, never address the reader, and return only the requested material.',
    'Match the voice of the supplied prose. Never contradict the story bible or the approved synopsis.',
    'POV knowledge boundaries apply: do not state anything the viewpoint character cannot know yet, and never expose a character\'s hidden identity as fact.',
    context.retrievalLines?.length ? `Retrieved story memory for chapter ${context.retrieval?.chapter ?? 'this point'} (use only what is relevant; keep every fact consistent with it):\n${context.retrievalLines.join('\n')}` : '',
    context.castLine,
  ].filter(Boolean).join('\n');
}

export function buildToolMessages(tool, context, body = {}) {
  const lines = [
    ...context.storyLines,
    ...context.characterLines,
    body.tone ? `Requested tone: ${clampText(body.tone, 120)}` : '',
    body.instruction ? `Author instruction: ${clampText(body.instruction, 1500)}` : '',
    tool.mode === 'append' ? 'The passage below ends where the continuation must begin.' : 'Passage:',
    context.text.slice(0, MAX_INPUT_TEXT),
  ].filter(Boolean);
  return [
    { role: 'system', content: systemPrompt(context) },
    { role: 'user', content: `${tool.instruction}\n\n${lines.join('\n')}` },
  ];
}

/* --------------------------------------------------------------- history */

function ensureNovel(novel) {
  if (!Array.isArray(novel.aiHistory)) novel.aiHistory = [];
  return novel;
}

const publicGeneration = generation => ({
  id: generation.id, tool: generation.tool, provider: generation.provider, model: generation.model,
  chapterId: generation.chapterId || null, inputChars: generation.inputChars, output: generation.output,
  status: generation.status, created: generation.created, tokens: generation.tokens || null,
  latencyMs: generation.latencyMs ?? null, error: generation.error || null,
});

const remember = (novel, entry) => {
  ensureNovel(novel);
  novel.aiHistory.unshift(entry);
  novel.aiHistory = novel.aiHistory.slice(0, MAX_HISTORY);
  return entry;
};

/* ------------------------------------------------------------------ HTTP */

export function attachWritingStudio(app, store) {
  const route = makeRoute(store);
  const scoped = req => {
    const novel = ensureNovel(store.novel(req.params.id));
    const branch = store.branch(novel, req.query.branchId || req.body?.branchId);
    return { novel, branch };
  };

  /** Open an SSE response and return typed writers. */
  const openStream = res => {
    res.status(200);
    res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    let closed = false;
    return {
      send(event, data) { if (closed || res.writableEnded) return; res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); },
      close() { if (closed) return; closed = true; if (!res.writableEnded) res.end(); },
      isClosed: () => closed || res.writableEnded,
    };
  };

  const providerError = error => {
    if (error?.name === 'AbortError' || error?.code === 'ABORT_ERR') return { code: 'cancelled', message: 'Generation cancelled.' };
    if (error?.status) return { code: error.code || 'bad_request', message: error.message };
    return { code: 'provider_error', message: 'The AI provider did not answer. Check the provider URL and model in AI settings, then try again.' };
  };

  const runtimeSettings = identity => {
    store.data.aiSettings ||= {};
    return store.data.aiSettings[identity] || {};
  };

  /* --------------------------------------------------- story metadata */

  app.patch('/api/novels/:id/meta', route((req, res) => {
    const { novel } = scoped(req);
    const body = req.body || {};
    if (body.title !== undefined) novel.title = requireText(body.title, 160, 'A title');
    if (body.genre !== undefined) novel.genre = clampText(body.genre, 80).trim() || novel.genre;
    if (body.description !== undefined) novel.description = clampText(body.description, 4000);
    if (body.category !== undefined) {
      const category = clampText(body.category, 60).trim();
      if (category && !STORY_CATEGORIES.includes(category)) throw fail(400, `Unknown category. Choose one of: ${STORY_CATEGORIES.join(', ')}.`);
      novel.category = category;
    }
    if (body.tags !== undefined) {
      if (!Array.isArray(body.tags) || body.tags.length > 10) throw fail(400, 'Add up to 10 tags.');
      novel.tags = body.tags.map(tag => clampText(tag, 32).trim()).filter(Boolean);
    }
    if (body.series !== undefined) novel.series = clampText(body.series, 120).trim();
    if (body.status !== undefined) {
      const allowed = ['draft', 'in-progress', 'revising', 'complete', 'archived'];
      if (!allowed.includes(body.status)) throw fail(400, `Status must be one of: ${allowed.join(', ')}.`);
      novel.publishState = body.status;
    }
    novel.updated = nowIso();
    store.save();
    res.json({ ok: true, story: { id: novel.id, title: novel.title, genre: novel.genre, description: novel.description, category: novel.category || '', tags: novel.tags || [], series: novel.series || '', status: novel.publishState || 'draft' }, categories: STORY_CATEGORIES });
  }));

  /* ------------------------------------------------------------ trash */

  app.get('/api/trash', route((req, res) => {
    const identity = requireIdentity(req);
    const items = (store.data.trash || [])
      .filter(novel => !ACCOUNTS_MODE() || (novel.ownerId || 'local') === identity)
      .map(novel => ({ id: novel.id, title: novel.title, genre: novel.genre, trashedAt: novel.trashedAt, chapters: novel.branches?.reduce((sum, branch) => sum + (branch.data?.chapters?.length || 0), 0) || 0 }));
    res.json({ trash: items, limit: MAX_TRASH });
  }));

  app.post('/api/trash/:id/restore', route((req, res) => {
    const identity = requireIdentity(req);
    store.data.trash ||= [];
    const index = store.data.trash.findIndex(novel => novel.id === req.params.id && (!ACCOUNTS_MODE() || (novel.ownerId || 'local') === identity));
    if (index === -1) throw fail(404, 'That story is not in the trash.');
    const novel = store.data.trash[index];
    if (store.data.novels.some(existing => existing.id === novel.id)) throw fail(409, 'A story with this id already exists. Rename or remove the existing one first.');
    store.data.trash.splice(index, 1);
    delete novel.trashedAt;
    delete novel.trashedBy;
    novel.updated = nowIso();
    store.data.novels.push(novel);
    store.save();
    res.json({ ok: true, story: { id: novel.id, title: novel.title } });
  }));

  app.delete('/api/trash/:id', route((req, res) => {
    const identity = requireIdentity(req);
    if (req.body?.confirm !== true) throw fail(400, 'Deleting permanently needs an explicit confirmation.');
    store.data.trash ||= [];
    const before = store.data.trash.length;
    store.data.trash = store.data.trash.filter(novel => !(novel.id === req.params.id && (!ACCOUNTS_MODE() || (novel.ownerId || 'local') === identity)));
    if (store.data.trash.length === before) throw fail(404, 'That story is not in the trash.');
    store.save();
    res.json({ ok: true, purged: req.params.id });
  }));

  /* ---------------------------------------------------------- versions */

  app.get('/api/novels/:id/chapters/:chapterId/versions', route((req, res) => {
    const { branch } = scoped(req);
    const chapter = (branch.data.chapters || []).find(item => item.id === req.params.chapterId);
    if (!chapter) throw fail(404, 'Chapter not found.');
    res.json({
      chapterId: chapter.id,
      revision: chapter.revision || 1,
      versions: (chapter.versions || []).map((version, index) => ({ id: version.id, title: version.title, content: version.content, created: version.created, revision: version.revision, words: countWords(version.content || ''), latest: index === 0 })),
      autosave: { intervalMs: 1200, maxVersions: 30 },
    });
  }));

  /* --------------------------------------------------------- structure */

  app.get('/api/novels/:id/structure', route((req, res) => {
    const { novel } = scoped(req);
    res.json({
      structure: novel.structure || null,
      categories: STORY_CATEGORIES,
      limits: structureLimits,
      providerConfigured: textProviderConfig().configured,
    });
  }));

  app.put('/api/novels/:id/structure', route((req, res) => {
    const { novel } = scoped(req);
    const structure = normalizeStructure(req.body?.structure ?? req.body, { source: 'author' });
    if (!structure.premise && !structure.synopsis && !structure.acts.length) throw fail(400, 'Add a premise, a synopsis or at least one act.');
    structure.createdAt = novel.structure?.createdAt || nowIso();
    novel.structure = structure;
    novel.updated = nowIso();
    store.save();
    res.json({ structure, saved: true });
  }));

  app.post('/api/novels/:id/structure/generate', route(async (req, res) => {
    const { novel } = scoped(req);
    const mode = ['auto', 'ai', 'template'].includes(req.body?.mode) ? req.body.mode : 'auto';
    const acts = Math.max(1, Math.min(structureLimits.acts, Number(req.body?.acts) || 3));
    const chaptersPerAct = Math.max(1, Math.min(structureLimits.chaptersPerAct, Number(req.body?.chaptersPerAct) || 3));
    const configured = textProviderConfig().configured;
    if (mode === 'ai' && !configured) throw fail(503, 'AI structure generation needs a configured provider. Add one in AI settings, or generate the editable template scaffold instead.');
    if (mode === 'template' || !configured) {
      const structure = buildTemplateStructure({ title: novel.title, genre: novel.genre, description: novel.description || '', acts, chaptersPerAct });
      novel.structure = structure;
      novel.updated = nowIso();
      store.save();
      return res.json({ structure, source: 'template', notice: 'This is an editable craft scaffold built from your story details — not AI-generated text. Configure a provider for a model-written structure.' });
    }
    const memories = novel.memories?.length ? retrieveMemories(novel.memories, `${novel.title} ${novel.genre} structure`, { limit: 4 }).map(({ memory }) => memory.body).join('\n') : '';
    const messages = [
      { role: 'system', content: 'You are a story architect. Reply with a single JSON object and no prose or code fences.' },
      { role: 'user', content: [
        `Design a ${acts}-act structure with ${chaptersPerAct} chapters per act for this story.`,
        `Title: ${novel.title}`,
        `Genre: ${novel.genre}`,
        novel.description ? `Description: ${novel.description.slice(0, 1200)}` : '',
        memories ? `Author-approved notes:\n${memories}` : '',
        'JSON shape: {"premise":string,"synopsis":string,"themes":[string],"subplots":[{"title":string,"summary":string}],"acts":[{"name":string,"summary":string,"chapters":[{"title":string,"synopsis":string,"scenes":[{"title":string,"beat":string}]}]}],"climax":{"title":string,"summary":string},"resolution":{"title":string,"summary":string}}',
      ].filter(Boolean).join('\n') },
    ];
    const { candidate, provider } = await providerChat(messages, { model: runtimeSettings(identityOf(req) || 'local').model, temperature: 0.7 });
    const parsed = extractJson(candidate);
    if (!parsed) throw Object.assign(fail(502, 'The AI returned a structure that could not be read. Try again, or use the template scaffold.'), { code: 'provider_invalid_json' });
    const structure = normalizeStructure(parsed, { source: 'ai' });
    if (!structure.acts.length) throw Object.assign(fail(502, 'The AI returned a structure without acts. Try again, or use the template scaffold.'), { code: 'provider_invalid_json' });
    structure.createdAt = nowIso();
    novel.structure = structure;
    novel.updated = nowIso();
    store.save();
    res.json({ structure, source: 'ai', provider });
  }));

  app.post('/api/novels/:id/structure/chapters', route((req, res) => {
    const { novel, branch } = scoped(req);
    const structure = req.body?.structure ? normalizeStructure(req.body.structure, { source: 'author' }) : novel.structure;
    if (!structure || !structure.acts?.length) throw fail(400, 'Generate or write a structure first.');
    const chapters = branch.data.chapters || (branch.data.chapters = []);
    const created = [];
    let number = Math.max(0, ...chapters.map(chapter => chapter.number || 0));
    for (const act of structure.acts) {
      for (const planned of act.chapters) {
        if (chapters.some(chapter => chapter.title === planned.title)) continue;
        number += 1;
        const scenes = planned.scenes.map(scene => ({ id: uid('scene'), title: scene.title, content: scene.beat }));
        const chapter = {
          id: uid('chapter'), number, title: planned.title,
          content: [planned.synopsis, '', ...planned.scenes.map(scene => `— ${scene.title}: ${scene.beat}`)].filter(Boolean).join('\n').trim(),
          status: 'Outline', updated: nowIso(), revision: 1, versions: [], scenes,
        };
        chapters.push(chapter);
        created.push({ id: chapter.id, number: chapter.number, title: chapter.title, scenes: scenes.length });
      }
    }
    chapters.sort((a, b) => (a.number || 0) - (b.number || 0));
    if (created.length) { novel.updated = nowIso(); store.save(); }
    res.status(created.length ? 201 : 200).json({ created, total: chapters.length, skipped: structure.acts.reduce((sum, act) => sum + act.chapters.length, 0) - created.length });
  }));

  /* ------------------------------------------------------- rough work */

  app.post('/api/novels/:id/rough-work/analyze', route((req, res) => {
    const { novel, branch } = scoped(req);
    const chapter = req.body?.chapterId ? (branch.data.chapters || []).find(item => item.id === req.body.chapterId) : null;
    const text = clampText(req.body?.text ?? (chapter ? richTextToPlain(chapter.content || '') : ''), 60_000);
    if (!text.trim()) throw fail(400, 'Paste some rough notes or pick a chapter with text.');
    const analysis = analyzeRoughWork(text, { knownEntities: branch.data.entities || [] });
    res.json({ analysis, chapterId: chapter?.id || null, storyId: novel.id, providerConfigured: textProviderConfig().configured });
  }));

  app.post('/api/novels/:id/rough-work/transform', route(async (req, res) => {
    const { branch } = scoped(req);
    const chapter = req.body?.chapterId ? (branch.data.chapters || []).find(item => item.id === req.body.chapterId) : null;
    const rough = clampText(req.body?.text ?? (chapter ? richTextToPlain(chapter.content || '') : ''), 20_000);
    if (!rough.trim()) throw fail(400, 'Paste some rough notes first.');
    if (!textProviderConfig().configured) throw Object.assign(fail(503, 'Transforming rough notes into polished prose needs a configured AI provider. The analysis below still works offline; add a provider in AI settings to polish.'), { code: 'provider_unconfigured' });
    const { novel } = scoped(req);
    const analysis = analyzeRoughWork(rough, { knownEntities: branch.data.entities || [] });
    const messages = [
      { role: 'system', content: systemPrompt({ memoryLines: [], castLine: `Cast: ${analysis.characters.map(character => character.name).join(', ') || 'unnamed'}` }) },
      { role: 'user', content: [
        'Turn these rough notes into polished narrative prose. Keep every fact the author supplied; invent only connective detail that does not add new plot events.',
        req.body?.instruction ? `Author instruction: ${clampText(req.body.instruction, 800)}` : '',
        `Analysis — characters: ${analysis.characters.map(character => character.name).join(', ') || 'none detected'}`,
        `Locations: ${analysis.locations.map(place => place.name).join(', ') || 'none detected'}`,
        analysis.conflict.length ? `Conflict: ${analysis.conflict.map(item => item.text).join(' | ')}` : '',
        analysis.emotions.length ? `Emotions: ${analysis.emotions.map(item => item.emotion).join(', ')}` : '',
        analysis.missing.length ? `Gaps to fill implicitly (do not explain them to the reader): ${analysis.missing.map(item => item.kind).join(', ')}` : '',
        `Rough material:\n${rough}`,
      ].filter(Boolean).join('\n\n') },
    ];
    await streamGeneration({ req, res, novel, tool: { id: 'rough-work-transform', label: 'Rough work → story', mode: 'replace' }, chapter, messages, inputChars: rough.length });
  }));

  /* -------------------------------------------------------- AI tools */

  app.post('/api/novels/:id/ai/tools/:tool', route(async (req, res) => {
    const tool = TOOL_BY_ID.get(req.params.tool);
    if (!tool) throw fail(404, `Unknown tool. Available tools: ${AI_TOOLS.map(item => item.id).join(', ')}.`);
    const { novel, branch } = scoped(req);
    const context = buildStoryContext(store, req, novel, branch, req.body || {});
    if (!textProviderConfig().configured) throw Object.assign(fail(503, 'That writing tool needs a configured AI provider. Manual writing, structure templates and rough-work analysis all work without one.'), { code: 'provider_unconfigured' });
    const messages = buildToolMessages(tool, context, req.body || {});
    await streamGeneration({ req, res, novel, tool, chapter: context.chapter, messages, inputChars: context.text.length });
  }));

  /** Preview exactly which memories, world facts and secrets the model will get. */
  app.post('/api/novels/:id/context/preview', route(async (req, res) => {
    const novel = store.novel(req.params.id);
    const branch = store.branch(novel, req.query.branchId || req.body?.branchId);
    const chapters = branch.data.chapters || [];
    const chapter = req.body?.chapterId ? chapters.find(item => item.id === req.body.chapterId) : null;
    if (req.body?.chapterId && !chapter) throw fail(404, 'Chapter not found.');
    const chapterNumber = Number(chapter?.number) || (chapters.length ? Math.max(...chapters.map(item => Number(item.number) || 0)) : 1);
    const context = buildContext({
      novel, data: branch.data, chapter: chapterNumber,
      query: String(req.body?.query || ''),
      limit: Number(req.body?.limit) || 12,
      includeHidden: req.body?.includeHidden === true,
    });
    // Best-effort: keep a vector copy when PostgreSQL has pgvector. Never blocks.
    const persisted = await persistEmbeddings(store, novel.id, context.items.map(item => ({
      id: item.id, kind: item.kind, text: `${item.title} ${item.excerpt}`, vector: embed(`${item.title} ${item.excerpt}`),
    })));
    res.json({ ...context, chapterId: chapter?.id || null, lines: retrievalLines(context), vector: persisted });
  }));

  async function streamGeneration({ req, res, novel, tool, chapter, messages, inputChars }) {
    const identity = identityOf(req) || 'local';
    const config = textProviderConfig();
    const settings = runtimeSettings(identity);
    const taskConfig = resolveTaskConfig(store, req, 'drafting', { model: req.body?.model, temperature: req.body?.temperature });
    const model = String(taskConfig.model || settings.model || '').slice(0, 120) || null;
    const temperature = Number.isFinite(Number(taskConfig.temperature)) ? Math.max(0, Math.min(1.5, Number(taskConfig.temperature))) : (settings.temperature ?? 0.75);
    const generation = remember(novel, {
      id: uid('gen'), tool: tool.id, provider: config.id, model: model || config.model || '', chapterId: chapter?.id || null,
      inputChars, output: '', status: 'streaming', created: nowIso(), tokens: null, latencyMs: null, acceptedAt: null, rejectedAt: null,
    });
    store.save();
    const stream = openStream(res);
    const controller = new AbortController();
    const onClose = () => controller.abort();
    res.on('close', onClose);
    const startedAt = Date.now();
    stream.send('start', { generationId: generation.id, tool: tool.id, provider: config.id, model: generation.model, temperature });
    try {
      const { candidate, provider, usage } = await providerChatStream(messages, {
        model: model || undefined, temperature, signal: controller.signal,
        onToken: delta => stream.send('token', { delta }),
      });
      if (!candidate.trim()) throw Object.assign(fail(502, 'The AI provider returned no usable text. Check the model name in AI settings.'), { code: 'provider_empty' });
      generation.output = candidate.slice(0, 40_000);
      generation.status = 'suggested';
      generation.provider = provider || generation.provider;
      generation.tokens = usage || null;
      generation.latencyMs = Date.now() - startedAt;
      store.save();
      stream.send('done', { generationId: generation.id, provider: generation.provider, model: generation.model, text: generation.output, usage: usage || null, latencyMs: generation.latencyMs, chars: generation.output.length });
    } catch (error) {
      generation.latencyMs = Date.now() - startedAt;
      if (controller.signal.aborted) {
        generation.status = 'cancelled';
        generation.error = 'cancelled';
        store.save();
      } else {
        const info = providerError(error);
        generation.status = 'error';
        generation.error = info.message;
        store.save();
        stream.send('error', info);
      }
    } finally {
      res.off('close', onClose);
      stream.close();
    }
  }

  /* ---------------------------------------------------- AI history */

  app.get('/api/novels/:id/ai/history', route((req, res) => {
    const { novel } = scoped(req);
    res.json({ history: ensureNovel(novel).aiHistory.map(publicGeneration), limit: MAX_HISTORY, tools: AI_TOOLS });
  }));

  app.post('/api/novels/:id/ai/history/:generationId/status', route((req, res) => {
    const { novel } = scoped(req);
    const generation = ensureNovel(novel).aiHistory.find(item => item.id === req.params.generationId);
    if (!generation) throw fail(404, 'Generation not found.');
    const status = req.body?.status;
    if (!['accepted', 'rejected', 'dismissed'].includes(status)) throw fail(400, 'Status must be accepted, rejected or dismissed.');
    generation.status = status;
    if (status === 'accepted') generation.acceptedAt = nowIso();
    if (status === 'rejected') generation.rejectedAt = nowIso();
    store.save();
    res.json({ generation: publicGeneration(generation) });
  }));

  app.delete('/api/novels/:id/ai/history', route((req, res) => {
    const { novel } = scoped(req);
    novel.aiHistory = [];
    store.save();
    res.json({ ok: true });
  }));

  /* ------------------------------------------------------ AI runtime */

  app.get('/api/ai/runtime', route(async (req, res) => {
    const identity = identityOf(req);
    if (!identity) throw fail(401, 'Sign in to view AI settings.');
    const settings = runtimeSettings(identity);
    const status = providerStatus();
    let models = [];
    let modelError = null;
    if (textProviderConfig().configured) {
      try { models = (await providerModels()).models; } catch (error) { modelError = error?.message || 'Could not list models.'; }
    }
    res.json({
      provider: status,
      configured: textProviderConfig().configured,
      models,
      modelError,
      config: { model: settings.model || '', temperature: settings.temperature ?? 0.75 },
      tasks: AI_TASKS,
      taskConfig: publicTaskConfig(settings),
      limits: { inputChars: MAX_INPUT_TEXT, history: MAX_HISTORY, trash: MAX_TRASH },
      tools: AI_TOOLS.map(({ id, label, hint, mode }) => ({ id, label, hint, mode })),
    });
  }));

  app.put('/api/ai/runtime', route((req, res) => {
    const identity = requireIdentity(req);
    const body = req.body || {};
    const settings = { ...runtimeSettings(identity) };
    if (body.model !== undefined) {
      if (body.model === null || body.model === '') settings.model = '';
      else if (typeof body.model === 'string' && body.model.trim().length > 0 && body.model.trim().length <= 120) settings.model = body.model.trim();
      else throw fail(400, 'Choose a model name from the provider list (or clear it to use the server default).');
    }
    if (body.temperature !== undefined) {
      const temperature = Number(body.temperature);
      if (!Number.isFinite(temperature) || temperature < 0 || temperature > 1.5) throw fail(400, 'Temperature must be between 0 and 1.5.');
      settings.temperature = Math.round(temperature * 100) / 100;
    }
    if (body.tasks !== undefined) {
      const merged = mergeTaskConfig(settings.tasks || {}, body.tasks);
      if (Object.keys(merged).length) settings.tasks = merged;
      else delete settings.tasks;
    }
    store.data.aiSettings ||= {};
    store.data.aiSettings[identity] = settings;
    store.save();
    res.json({ config: { model: settings.model || '', temperature: settings.temperature ?? 0.75 }, taskConfig: publicTaskConfig(settings), tasks: AI_TASKS });
  }));

  app.post('/api/ai/runtime/test', route(async (req, res) => {
    const { providerConnectionTest } = await import('./providers.js');
    requireIdentity(req);
    if (!textProviderConfig().configured) throw fail(503, 'No AI provider is configured. Set OPENAI_BASE_URL/OPENAI_API_KEY or OLLAMA_BASE_URL, then restart the server.');
    res.json(await providerConnectionTest());
  }));
}

export { analyzeRoughWork };
