import crypto from 'node:crypto';
import { fail } from './security.js';
import { providerChat, textProviderConfig } from './providers.js';
import { safeCharacter } from './knowledge.js';
import { MEMORY_KINDS, PLOT_BEATS, retrieveMemories, suggestMemories, extractiveSummary, mechanicalFix, tokenize } from './memory.js';
export { PLOT_BEATS };
import { analyzeConsistency, mergeIssues, issueSummary } from './consistency.js';
import { validateRequest } from './validation.js';

const makeRoute = store => fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);
const uid = prefix => `${prefix}-${crypto.randomUUID()}`;
const nowIso = () => new Date().toISOString();
const branchOf = (store, req) => { const novel = store.novel(req.params.id); return { novel, branch: store.branch(novel, req.query.branchId || req.body?.branchId) }; };
const touch = (store, novel) => { novel.updated = nowIso(); store.save(); };
const ensure = novel => { novel.memories ||= []; novel.consistencyIssues ||= []; novel.plotVersions ||= []; return novel; };
const findMemory = (novel, id) => { ensure(novel); const memory = novel.memories.find(m => m.id === id); if (!memory) throw fail(404, 'Memory not found.'); return memory; };
const findIssue = (novel, id) => { ensure(novel); const issue = novel.consistencyIssues.find(i => i.id === id); if (!issue) throw fail(404, 'Consistency issue not found.'); return issue; };
const findVersion = (novel, id) => { ensure(novel); const version = novel.plotVersions.find(v => v.id === id); if (!version) throw fail(404, 'Plot version not found.'); version.nodes ||= []; return version; };
const findNode = (version, id) => { const node = version.nodes.find(n => n.id === id); if (!node) throw fail(404, 'Plot node not found.'); return node; };

/** Derive a beat skeleton from the manuscript itself (chapters + timeline). */
export function derivePlotNodes(data) {
  const chapters = [...(data.chapters || [])].sort((a, b) => (a.number || 0) - (b.number || 0));
  if (!chapters.length) return [];
  const nodes = [];
  const add = (beat, title, summary, chapter) => nodes.push({ id: uid('plot'), beat, title: String(title || '').slice(0, 160), summary: String(summary || '').slice(0, 600), chapterId: chapter?.id || null, connectsTo: [], order: nodes.length, x: 0, y: 0 });
  const firstEvent = (data.timeline || []).filter(e => Number(e.chapter) >= 1).sort((a, b) => (a.chapter || 0) - (b.chapter || 0))[0];
  add('beginning', chapters[0].title, `Chapter ${chapters[0].number} opens the story.`, chapters[0]);
  if (firstEvent) add('inciting', firstEvent.title, firstEvent.description || '', chapters.find(c => c.number === firstEvent.chapter) || chapters[0]);
  const mid = chapters.slice(1, -1);
  const risingPicks = mid.filter((_, i) => mid.length <= 3 || i % Math.ceil(mid.length / 3) === 0).slice(0, 3);
  for (const chapter of risingPicks) add('rising', chapter.title, `Chapter ${chapter.number} builds pressure.`, chapter);
  const conflictChapter = [...chapters].reverse().find(c => /secret|betray|confront|reveal|war|truth/i.test(`${c.title} ${c.content || ''}`)) || chapters[Math.floor(chapters.length / 2)];
  if (conflictChapter && !nodes.some(n => n.chapterId === conflictChapter.id)) add('conflict', conflictChapter.title, `Chapter ${conflictChapter.number} carries the central conflict.`, conflictChapter);
  const twistChapter = [...chapters].reverse().find(c => /twist|reveals|secret|truth/i.test(c.title)) ;
  if (twistChapter && twistChapter.id !== chapters.at(-1).id) add('twist', twistChapter.title, `Chapter ${twistChapter.number} reframes what came before.`, twistChapter);
  if (chapters.length > 1) {
    const climax = chapters[chapters.length - 2];
    if (!nodes.some(n => n.chapterId === climax.id)) add('climax', climax.title, `Chapter ${climax.number} brings the confrontation to a head.`, climax);
    add('resolution', chapters.at(-1).title, `Chapter ${chapters.at(-1).number} resolves the arc.`, chapters.at(-1));
  }
  nodes.forEach((node, i) => { node.order = i; if (i > 0) nodes[i - 1].connectsTo = [node.id]; });
  return nodes;
}

/** Deterministic pacing/structure heuristics over chapter metrics. */
export function analyzePacing(data) {
  const chapters = [...(data.chapters || [])].sort((a, b) => (a.number || 0) - (b.number || 0));
  const wordOf = chapter => (chapter.content || '').split(/\s+/).filter(Boolean).length;
  const perChapter = chapters.map(c => ({ id: c.id, number: c.number, title: c.title, words: wordOf(c) }));
  const warnings = [];
  if (perChapter.length >= 3) {
    const mean = perChapter.reduce((sum, c) => sum + c.words, 0) / perChapter.length;
    for (const chapter of perChapter.slice(1, -1)) {
      if (mean > 200 && chapter.words < mean * 0.4) warnings.push({ type: 'short-chapter', chapter: chapter.number, message: `Chapter ${chapter.number} (“${chapter.title}”) is ${chapter.words} words — under 40% of the ${Math.round(mean)}-word average. A deliberate breather is fine; otherwise readers may feel the story stall.` });
      if (mean > 0 && chapter.words > mean * 2.2) warnings.push({ type: 'long-chapter', chapter: chapter.number, message: `Chapter ${chapter.number} (“${chapter.title}”) runs ${chapter.words} words, over twice the average. Consider a scene break or split.` });
    }
    const eventChapters = new Set((data.timeline || []).map(e => Number(e.chapter)));
    const silentStretch = perChapter.filter(c => c.number > 1 && !eventChapters.has(c.number));
    if (silentStretch.length >= 3 && silentStretch.length > perChapter.length / 2) warnings.push({ type: 'quiet-stretch', message: `${silentStretch.length} of ${perChapter.length} chapters have no timeline event — the plot may be drifting without recorded turning points.` });
  }
  let cliffhanger = null;
  if (perChapter.length) {
    const last = chapters.at(-1);
    const tail = String(last.content || '').trim();
    const signal = /\?\s*["'”’)]?$/.test(tail) ? 'strong' : /(suddenly|but then|until|however|before she could|before he could|too late)/i.test(tail.slice(-320)) ? 'moderate' : 'weak';
    cliffhanger = { chapter: last.number, signal, note: signal === 'strong' ? 'Ends on a question — a strong hook into the next chapter.' : signal === 'moderate' ? 'Ends on an unresolved turn, though the final beat is not a direct question.' : 'Ends conclusively; consider an unanswered beat if a hook is wanted here.' };
    if (signal === 'weak') warnings.push({ type: 'weak-cliffhanger', chapter: last.number, message: `The final chapter closes conclusively. If more follows, an unanswered question or unresolved threat would pull readers forward.` });
  }
  const flatArcs = [];
  for (const entity of (data.entities || []).filter(e => e.type === 'Character')) {
    const history = [...(entity.stateHistory || [])].sort((a, b) => (a.chapter || 0) - (b.chapter || 0));
    if (history.length < 3) continue;
    const traits = ['trust', 'confidence', 'emotionalStability', 'loyalty', 'motivation', 'physicalCondition'];
    const drift = traits.reduce((max, trait) => {
      const values = history.map(h => Number(h[trait])).filter(Number.isFinite);
      return values.length > 1 ? Math.max(max, Math.abs(values.at(-1) - values[0])) : max;
    }, 0);
    if (drift < 5) flatArcs.push({ characterId: entity.id, name: entity.name, reason: `State barely moves across ${history.length} recorded snapshots (max trait drift ${drift}).` });
  }
  return { chapters: perChapter, warnings, cliffhanger, flatArcs };
}

const COAUTHOR_ACTIONS = {
  'continue': 'Continue the prose seamlessly from where the text ends, in the same voice and tense. Output only the new prose.',
  'rewrite': 'Rewrite the text, keeping its meaning and facts, with clearer and more vivid prose. Output only the rewrite.',
  'improve-dialogue': 'Improve the dialogue so each speaker sounds distinct and natural, keeping the same intent. Output only the improved text.',
  'fix-grammar': 'Correct grammar, spelling and punctuation only. Change nothing else. Output only the corrected text.',
  'adjust-tone': 'Adjust the tone of the text as instructed, keeping the content intact. Output only the adjusted text.',
  'expand': 'Expand the scene with sensory detail, interiority and consequence, without adding new plot facts. Output only the expanded text.',
  'alternative-description': 'Write an alternative description of the same moment from a different angle. Output only the alternative.',
  'plot-suggestion': 'Suggest what could plausibly happen next, consistent with the story context. Offer one focused direction, briefly justified. Output only the suggestion.',
  'character-dialogue': 'Write dialogue for the specified character in this situation, true to their voice, psychology and current knowledge. Output only the dialogue.',
  'deepen-emotion': 'Deepen the emotional resonance of the text without melodrama. Output only the revised text.',
  'summarise': 'Summarise the text faithfully in a few sentences. Output only the summary.',
};

export function attachIntelligence(app, store) {
  const route = makeRoute(store);
  // ---------------------------------------------------------- memories
  app.get('/api/novels/:id/memories', route((req, res) => {
    const novel = ensure(store.novel(req.params.id));
    const { q = '', kind = '', status = '' } = req.query;
    let list = novel.memories.filter(m => status ? m.status === status : m.status !== 'dismissed');
    if (kind) list = list.filter(m => m.kind === kind);
    if (q) { const needle = String(q).toLowerCase(); list = list.filter(m => `${m.title} ${m.body}`.toLowerCase().includes(needle)); }
    list.sort((a, b) => (b.pinned - a.pinned) || ((b.importance || 3) - (a.importance || 3)) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    res.json({ memories: list, kinds: MEMORY_KINDS });
  }));

  app.post('/api/novels/:id/memories', route((req, res) => {
    const { novel } = branchOf(store, req); ensure(novel);
    if (req.body.chapterId && !(store.branch(novel, req.body.branchId).data.chapters || []).some(c => c.id === req.body.chapterId)) throw fail(400, 'Source chapter not found in this branch.');
    const at = nowIso();
    const memory = {
      id: uid('mem'), kind: req.body.kind || 'fact', title: req.body.title, body: req.body.body,
      importance: req.body.importance ?? 3, pinned: req.body.pinned === true,
      chapterId: req.body.chapterId || null, branchId: req.body.branchId || null,
      status: 'active', source: 'manual', createdAt: at, updatedAt: at, versions: [],
    };
    novel.memories.push(memory);
    touch(store, novel);
    res.status(201).json({ memory });
  }));

  app.patch('/api/novels/:id/memories/:memoryId', route((req, res) => {
    const { novel } = branchOf(store, req);
    const memory = findMemory(novel, req.params.memoryId);
    if (req.body.chapterId !== undefined && req.body.chapterId !== null && !(store.branch(novel, req.body.branchId || memory.branchId).data.chapters || []).some(c => c.id === req.body.chapterId)) throw fail(400, 'Source chapter not found in this branch.');
    memory.versions ||= [];
    memory.versions.push({ title: memory.title, body: memory.body, kind: memory.kind, importance: memory.importance, pinned: memory.pinned, at: nowIso() });
    if (memory.versions.length > 20) memory.versions = memory.versions.slice(-20);
    for (const key of ['title', 'body', 'kind', 'importance', 'pinned', 'chapterId', 'status']) if (req.body[key] !== undefined) memory[key] = req.body[key];
    memory.updatedAt = nowIso();
    touch(store, novel);
    res.json({ memory });
  }));

  app.delete('/api/novels/:id/memories/:memoryId', route((req, res) => {
    const { novel } = branchOf(store, req); ensure(novel);
    novel.memories = novel.memories.filter(m => m.id !== req.params.memoryId);
    touch(store, novel);
    res.json({ ok: true });
  }));

  app.post('/api/novels/:id/memories/suggest', route((req, res) => {
    const { novel, branch } = branchOf(store, req); ensure(novel);
    const found = suggestMemories(branch.data, novel.memories);
    const existing = new Set(novel.memories.map(m => String(m.title || '').toLowerCase()));
    const created = [];
    const at = nowIso();
    for (const entry of found) {
      if (existing.has(entry.phrase.toLowerCase())) continue;
      const chapterIds = entry.chapters.map(number => branch.data.chapters.find(c => c.number === number)?.id).filter(Boolean);
      const memory = {
        id: uid('mem'), kind: 'fact', title: entry.phrase,
        body: `Recurring name/concept in chapters ${entry.chapters.join(', ')} (${entry.count} mentions). Review, edit, then activate.`,
        importance: 2, pinned: false, chapterId: chapterIds[0] || null, branchId: branch.id,
        status: 'suggested', source: 'extractor', createdAt: at, updatedAt: at, versions: [],
      };
      novel.memories.push(memory);
      created.push(memory);
    }
    if (created.length) touch(store, novel);
    res.status(201).json({ created, examined: found.length });
  }));

  app.get('/api/novels/:id/memory-context', route((req, res) => {
    const { novel, branch } = branchOf(store, req); ensure(novel);
    let query = String(req.query.text || '');
    if (req.query.chapterId) {
      const chapter = (branch.data.chapters || []).find(c => c.id === req.query.chapterId);
      if (!chapter) throw fail(404, 'Chapter not found.');
      query = `${query} ${String(chapter.content || '').slice(0, 2000)}`;
    }
    const ranked = retrieveMemories(novel.memories, query, { limit: 8 });
    res.json({
      used: ranked.map(({ memory, score }) => ({ id: memory.id, kind: memory.kind, title: memory.title, importance: memory.importance, pinned: !!memory.pinned, score })),
      memories: ranked.map(({ memory }) => ({ id: memory.id, kind: memory.kind, title: memory.title, body: memory.body })),
    });
  }));

  // ---------------------------------------------------------- consistency
  const runAnalysis = (store, req) => {
    const { novel, branch } = branchOf(store, req); ensure(novel);
    const detected = analyzeConsistency(novel, branch.data, branch.id);
    mergeIssues(novel, detected);
    return { novel, branch };
  };

  app.post('/api/novels/:id/consistency/analyze', route((req, res) => {
    const { novel, branch } = runAnalysis(store, req);
    touch(store, novel);
    const issues = novel.consistencyIssues.filter(i => !i.branchId || i.branchId === branch.id);
    res.json({ issues, summary: issueSummary(issues), analyzedAt: nowIso() });
  }));

  app.get('/api/novels/:id/consistency', route((req, res) => {
    const { novel, branch } = runAnalysis(store, req);
    let issues = novel.consistencyIssues.filter(i => !i.branchId || i.branchId === branch.id);
    if (req.query.status) issues = issues.filter(i => i.status === req.query.status);
    if (req.query.severity) issues = issues.filter(i => i.severity === req.query.severity);
    res.json({ issues, summary: issueSummary(issues) });
  }));

  app.patch('/api/novels/:id/consistency/:issueId', route((req, res) => {
    const { novel } = branchOf(store, req);
    const issue = findIssue(novel, req.params.issueId);
    issue.history ||= [];
    if (req.body.suggestion !== undefined && req.body.suggestion !== issue.suggestion) { issue.suggestion = req.body.suggestion; issue.history.push({ at: nowIso(), action: 'edited', note: 'Suggested resolution edited by the author.' }); }
    if (req.body.status && req.body.status !== issue.status) {
      issue.status = req.body.status;
      issue.history.push({ at: nowIso(), action: req.body.status === 'resolved' ? 'resolved' : req.body.status === 'ignored' ? 'ignored' : 'reopened', note: req.body.note || `Marked ${req.body.status} by the author.` });
      if (issue.legacyId) {
        const branch = store.branch(novel, issue.branchId);
        branch.data.dismissedConflicts ||= [];
        if ((req.body.status === 'resolved' || req.body.status === 'ignored') && !branch.data.dismissedConflicts.includes(issue.legacyId)) branch.data.dismissedConflicts.push(issue.legacyId);
      }
    } else if (req.body.note) {
      issue.history.push({ at: nowIso(), action: 'note', note: req.body.note });
    }
    issue.updatedAt = nowIso();
    touch(store, novel);
    res.json({ issue });
  }));

  app.post('/api/novels/:id/consistency/:issueId/accept-fix', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const issue = findIssue(novel, req.params.issueId);
    if (!issue.fix) throw fail(400, 'This issue has no automatic fix. Resolve it manually after making the change yourself.');
    issue.history ||= [];
    if (issue.fix.op === 'renumber-chapter') {
      const chapter = (branch.data.chapters || []).find(c => c.id === issue.fix.chapterId);
      if (!chapter) throw fail(404, 'Chapter not found.');
      if ((branch.data.chapters || []).some(c => c.id !== chapter.id && c.number === issue.fix.toChapter)) throw fail(400, `Chapter ${issue.fix.toChapter} already exists; renumber manually.`);
      chapter.number = issue.fix.toChapter;
      issue.history.push({ at: nowIso(), action: 'fix-applied', note: `Renumbered “${chapter.title}” to chapter ${issue.fix.toChapter} (author approved).` });
    } else if (issue.fix.op === 'merge-memory') {
      novel.memories = (novel.memories || []).filter(m => m.id !== issue.fix.dropId);
      issue.history.push({ at: nowIso(), action: 'fix-applied', note: 'Duplicate memory removed; the kept memory remains.' });
    } else {
      throw fail(400, `Unknown fix operation: ${issue.fix.op}`);
    }
    issue.status = 'resolved';
    issue.updatedAt = nowIso();
    touch(store, novel);
    res.json({ issue });
  }));

  // ---------------------------------------------------------- co-author
  app.post('/api/novels/:id/coauthor', route(async (req, res) => {
    const { novel, branch } = branchOf(store, req); ensure(novel);
    const { action } = req.body;
    const instruction = COAUTHOR_ACTIONS[action] || (action === 'custom' ? String(req.body.instruction || '') : '');
    if (!instruction) throw fail(400, 'Choose a co-author action, or provide a custom instruction.');
    const chapter = req.body.chapterId ? (branch.data.chapters || []).find(c => c.id === req.body.chapterId) : null;
    if (req.body.chapterId && !chapter) throw fail(404, 'Chapter not found.');
    let character = null;
    if (req.body.characterId) {
      character = (branch.data.entities || []).find(e => e.id === req.body.characterId && e.type === 'Character');
      if (!character) throw fail(404, 'Character not found.');
      if (action === 'character-dialogue' && !String(req.body.text || '').trim() && !chapter) throw fail(400, 'Describe the situation (or pick a chapter) for the dialogue.');
    }
    const excerpt = chapter ? String(chapter.content || '').slice(0, 4000) : '';
    const text = String(req.body.text || '').trim() || excerpt;
    if (!text) throw fail(400, 'Select some text or choose a chapter first.');
    const ranked = retrieveMemories(novel.memories, `${req.body.instruction || ''} ${text}`, { limit: 5 });
    const contextUsed = ranked.map(({ memory, score }) => ({ id: memory.id, kind: memory.kind, title: memory.title, score }));
    const memoryLines = ranked.map(({ memory }) => `- [${memory.kind}] ${memory.title}: ${memory.body}`).join('\n');
    const styleMemory = ranked.find(({ memory }) => memory.kind === 'style')?.memory;
    const secrets = (branch.data.secrets || []).flatMap(s => [s.title, s.description]);

    const finish = (suggestion, provider) => res.json({ action, provider, suggestion: String(suggestion || '').trim(), contextUsed });

    if (!textProviderConfig().configured) {
      if (action === 'summarise') return finish(extractiveSummary(text), 'local-extractive');
      if (action === 'fix-grammar') return finish(mechanicalFix(text), 'local-rules');
      const error = fail(503, 'AI co-author needs a configured AI provider for this action. Configure OpenAI-compatible or Ollama text generation (see docs/DEPLOYMENT.md); summarise and basic grammar tidy-up work locally.');
      error.code = 'provider_unconfigured';
      throw error;
    }

    const systemParts = [
      'You are an AI co-author inside a novel-writing studio. The author stays in control: never claim changes are applied, output only the requested text.',
      styleMemory ? `Author writing style (from project memory): ${styleMemory.body}` : 'Match the author\'s existing voice in the provided text.',
      req.body.tone ? `Requested tone: ${req.body.tone}.` : '',
      memoryLines ? `Author-approved project memory (use only what is relevant):\n${memoryLines}` : '',
      'Knowledge boundaries: do not reveal facts the POV character cannot know yet; do not state undisclosed secrets as facts.',
    ].filter(Boolean);
    if (character) {
      const chapterNumber = Math.max(1, ...(branch.data.chapters || []).map(c => c.number || 1));
      const safe = safeCharacter(character, branch.data.secrets || [], chapterNumber);
      systemParts.push(`Character: ${character.name}. Public identity: ${safe.psychology?.publicIdentity || ''} Private identity: ${safe.psychology?.privateIdentity || ''} Speech style: ${safe.psychology?.communicationStyle || ''} Current state: ${safe.state?.summary || safe.state?.status || ''}`);
      if (safe.psychology?.hiddenIdentity) systemParts.push(`Hidden identity (never state directly): ${safe.psychology.hiddenIdentity}`);
    }
    const userParts = [instruction];
    if (req.body.instruction && action === 'custom') userParts.push(`Custom instruction: ${req.body.instruction}`);
    userParts.push(`Text:\n${text.slice(0, 12000)}`);
    if (action !== 'custom' && req.body.instruction) userParts.push(`Additional author instruction: ${req.body.instruction}`);
    const { candidate, provider } = await providerChat([
      { role: 'system', content: systemParts.join('\n') },
      { role: 'user', content: userParts.join('\n\n') },
    ], { model: req.body.model || undefined, temperature: 0.7, secrets });
    if (!candidate) {
      const error = fail(503, 'The AI provider returned no usable text. Check provider status, then try again.');
      error.code = 'provider_empty';
      throw error;
    }
    return finish(candidate, provider);
  }));

  // ---------------------------------------------------------- plot architect
  app.get('/api/novels/:id/plot', route((req, res) => {
    const novel = ensure(store.novel(req.params.id));
    res.json({ versions: novel.plotVersions, beats: PLOT_BEATS });
  }));

  app.post('/api/novels/:id/plot', route((req, res) => {
    const { novel } = branchOf(store, req); ensure(novel);
    const version = { id: uid('plotv'), name: req.body.name, branchId: req.body.branchId || null, nodes: [], createdAt: nowIso(), updatedAt: nowIso() };
    novel.plotVersions.push(version);
    touch(store, novel);
    res.status(201).json({ version });
  }));

  app.patch('/api/novels/:id/plot/:versionId', route((req, res) => {
    const { novel } = branchOf(store, req);
    const version = findVersion(novel, req.params.versionId);
    if (req.body.name !== undefined) version.name = req.body.name;
    version.updatedAt = nowIso();
    touch(store, novel);
    res.json({ version });
  }));

  app.delete('/api/novels/:id/plot/:versionId', route((req, res) => {
    const { novel } = branchOf(store, req); ensure(novel);
    novel.plotVersions = novel.plotVersions.filter(v => v.id !== req.params.versionId);
    touch(store, novel);
    res.json({ ok: true });
  }));

  app.post('/api/novels/:id/plot/:versionId/nodes', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const version = findVersion(novel, req.params.versionId);
    if (req.body.chapterId && !(branch.data.chapters || []).some(c => c.id === req.body.chapterId)) throw fail(400, 'Linked chapter not found in this branch.');
    const node = {
      id: uid('plot'), beat: req.body.beat || 'custom', title: req.body.title, summary: req.body.summary || '',
      chapterId: req.body.chapterId || null, connectsTo: (req.body.connectsTo || []).filter(id => version.nodes.some(n => n.id === id)),
      order: version.nodes.length, x: req.body.x ?? 0, y: req.body.y ?? 0,
    };
    version.nodes.push(node);
    version.updatedAt = nowIso();
    touch(store, novel);
    res.status(201).json({ version, node });
  }));

  app.patch('/api/novels/:id/plot/:versionId/nodes/:nodeId', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const version = findVersion(novel, req.params.versionId);
    const node = findNode(version, req.params.nodeId);
    if (req.body.chapterId !== undefined && req.body.chapterId !== null && !(branch.data.chapters || []).some(c => c.id === req.body.chapterId)) throw fail(400, 'Linked chapter not found in this branch.');
    for (const key of ['beat', 'title', 'summary', 'chapterId', 'order', 'x', 'y']) if (req.body[key] !== undefined) node[key] = req.body[key];
    if (req.body.connectsTo !== undefined) node.connectsTo = req.body.connectsTo.filter(id => id !== node.id && version.nodes.some(n => n.id === id));
    version.nodes.sort((a, b) => a.order - b.order);
    version.updatedAt = nowIso();
    touch(store, novel);
    res.json({ version, node });
  }));

  app.delete('/api/novels/:id/plot/:versionId/nodes/:nodeId', route((req, res) => {
    const { novel } = branchOf(store, req);
    const version = findVersion(novel, req.params.versionId);
    version.nodes = version.nodes.filter(n => n.id !== req.params.nodeId);
    for (const node of version.nodes) node.connectsTo = (node.connectsTo || []).filter(id => id !== req.params.nodeId);
    version.updatedAt = nowIso();
    touch(store, novel);
    res.json({ version });
  }));

  const connectHandler = connect => route((req, res) => {
    const { novel } = branchOf(store, req);
    const version = findVersion(novel, req.params.versionId);
    const node = findNode(version, req.params.nodeId);
    findNode(version, req.body.targetNodeId);
    node.connectsTo ||= [];
    node.connectsTo = connect ? [...new Set([...node.connectsTo, req.body.targetNodeId])] : node.connectsTo.filter(id => id !== req.body.targetNodeId);
    version.updatedAt = nowIso();
    touch(store, novel);
    res.json({ version, node });
  });
  app.post('/api/novels/:id/plot/:versionId/nodes/:nodeId/connect', connectHandler(true));
  app.post('/api/novels/:id/plot/:versionId/nodes/:nodeId/disconnect', connectHandler(false));

  app.post('/api/novels/:id/plot/:versionId/derive', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const version = findVersion(novel, req.params.versionId);
    const nodes = derivePlotNodes(branch.data);
    if (!nodes.length) throw fail(400, 'Write at least one chapter before deriving a plot skeleton.');
    if (version.nodes.length) {
      const derived = { id: uid('plotv'), name: `${version.name} (derived)`, branchId: branch.id, nodes, createdAt: nowIso(), updatedAt: nowIso() };
      novel.plotVersions.push(derived);
      touch(store, novel);
      return res.status(201).json({ version: derived, derived: true });
    }
    version.nodes = nodes;
    version.branchId = branch.id;
    version.updatedAt = nowIso();
    touch(store, novel);
    res.json({ version, derived: false });
  }));

  app.post('/api/novels/:id/plot/generate', route(async (req, res) => {
    const { novel, branch } = branchOf(store, req); ensure(novel);
    const premise = String(req.body.premise || '').trim();
    if (!premise && !branch.data.chapters?.length) throw fail(400, 'Give the plot architect a premise (or write chapters to derive from).');
    let nodes = null;
    let provider = 'local-skeleton';
    if (textProviderConfig().configured) {
      const ranked = retrieveMemories(novel.memories, premise, { limit: 4 });
      const memoryLines = ranked.map(({ memory }) => `- ${memory.title}: ${memory.body}`).join('\n');
      const { candidate, provider: used } = await providerChat([
        { role: 'system', content: 'You are a story plot architect. Reply with ONLY JSON: {"nodes":[{"beat":"inciting","title":"...","summary":"..."}]} using beats from: beginning, inciting, rising, conflict, twist, subplot, climax, cliffhanger, ending. 5-9 nodes.' },
        { role: 'user', content: `Premise: ${premise}\n${memoryLines ? `Project memory:\n${memoryLines}` : ''}` },
      ], { model: req.body.model || undefined, temperature: 0.85, secrets: (branch.data.secrets || []).flatMap(s => [s.title, s.description]) });
      if (candidate) {
        try {
          const parsed = JSON.parse(candidate.slice(candidate.indexOf('{'), candidate.lastIndexOf('}') + 1));
          const list = Array.isArray(parsed.nodes) ? parsed.nodes : [];
          const cleaned = list.filter(n => n && typeof n.title === 'string').slice(0, 12).map((n, i) => ({
            id: uid('plot'), beat: PLOT_BEATS.includes(n.beat) ? n.beat : 'custom',
            title: String(n.title).slice(0, 160), summary: String(n.summary || '').slice(0, 600),
            chapterId: null, connectsTo: [], order: i, x: 0, y: 0,
          }));
          if (cleaned.length >= 3) { cleaned.forEach((node, i) => { if (i > 0) cleaned[i - 1].connectsTo = [node.id]; }); nodes = cleaned; provider = used; }
        } catch { /* fall through to local skeleton */ }
      }
    }
    if (!nodes) nodes = derivePlotNodes(branch.data);
    if (!nodes.length) throw fail(400, 'Could not build a plot outline yet: write chapters or configure an AI provider.');
    const version = { id: uid('plotv'), name: req.body.name || (premise ? `Outline: ${premise.slice(0, 60)}` : 'Derived outline'), branchId: branch.id, nodes, createdAt: nowIso(), updatedAt: nowIso() };
    novel.plotVersions.push(version);
    touch(store, novel);
    res.status(201).json({ version, provider });
  }));

  app.get('/api/novels/:id/plot-analysis', route((req, res) => {
    const { branch } = branchOf(store, req);
    res.json(analyzePacing(branch.data));
  }));
}
