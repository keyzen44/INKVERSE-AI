/*
 * Phase 9 — Advanced AI Intelligence routes.
 *
 * • Plot twists, what-if consequences, alternate endings and branch plans are
 *   speculative drafts. They never rewrite the manuscript unless the author
 *   explicitly creates a branch or selects an ending version.
 * • Every generated object is checked against secrets the current chapter has
 *   not revealed. Provider output that leaks a hidden secret is discarded and
 *   the transparent local draft is shown instead.
 * • Analyses (emotion, dialogue, critic) identify their method and confidence.
 *   The critic is framed as subjective and never claims objective truth.
 * • Model routing is per identity *and* per task; absent task settings inherit
 *   the identity-level model and temperature.
 */
import crypto from 'node:crypto';
import { fail } from './security.js';
import { providerChat, providerStatus, textProviderConfig } from './providers.js';
import { validateRequest } from './validation.js';
import { canAccessNovel } from './accounts.js';
import { buildContext, retrievalLines } from './retrieval.js';
import { extractiveSummary, tokenize, isActiveMemory } from './memory.js';
import { secretMentioned, safeCharacter, redactSecretText } from './knowledge.js';
import { forkData } from './branches.js';
import { initializePositions } from './graph.js';
import { syncKnowledge } from './engine.js';
import { AI_TASKS, publicTaskConfig, resolveTaskConfig, runtimeSettings } from './ai-tasks.js';
import {
  analyzeDialogue, characterStateAt, charactersOf, chapterNumberFor, critiqueStory,
  deriveForeshadowing, emotionalGraph, historyAt, knownSecretsAt, optimizeMemories,
  relationshipsOf, stripHtml,
} from './creative-analysis.js';
import { canonSnapshot, generateEndings, generateTwists, planStoryBranch, simulateCharacter, storySignals, whatIfScenarios } from './creative-generators.js';

const makeRoute = store => fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);
const nowIso = () => new Date().toISOString();
const uid = prefix => `${prefix}-${crypto.randomUUID()}`;
const clean = (value, max = 2000) => String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
const numberOrNull = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;
const arrayOfStrings = (value, max = 8, length = 500) => Array.isArray(value)
  ? value.map(item => clean(item, length)).filter(Boolean).slice(0, max)
  : [];

const CREATIVE_ARRAYS = ['twists', 'whatIfs', 'endings', 'foreshadowing', 'simulations', 'dialogueReviews', 'critics', 'branchPlans', 'summaries'];

function ensureCreative(novel) {
  novel.creativeIntelligence ||= {};
  const creative = novel.creativeIntelligence;
  for (const key of CREATIVE_ARRAYS) if (!Array.isArray(creative[key])) creative[key] = [];
  creative.memory ||= { lastOptimizedAt: null };
  return creative;
}

/** Current branch + all branch data, with ownership enforced for account mode. */
function scoped(store, req) {
  const novel = store.novel(req.params.id);
  if (!novel || !canAccessNovel(store, req, novel.id)) throw fail(404, 'Story not found.');
  const branch = store.branch(novel, req.query.branchId || req.body?.branchId);
  if (!branch) throw fail(404, 'Story branch not found.');
  ensureCreative(novel);
  return { novel, branch, data: branch.data };
}

/** Redact hidden truths from every string in a local simulation record. */
function redactRecord(value, secrets, characterId, chapter) {
  if (typeof value === 'string') return redactSecretText(value, secrets, new Set([characterId]), chapter);
  if (Array.isArray(value)) return value.map(item => redactRecord(item, secrets, characterId, chapter));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactRecord(item, secrets, characterId, chapter)]));
  }
  return value;
}

function touch(store, novel) {
  novel.updated = nowIso();
  ensureCreative(novel).updatedAt = nowIso();
  store.save();
}

function selectedChapter(data, chapterId) {
  const chapters = [...(data?.chapters || [])].sort((left, right) => (Number(left.number) || 0) - (Number(right.number) || 0));
  return chapterId ? chapters.find(chapter => chapter.id === chapterId) || null : chapters.at(-1) || null;
}

function chapterAt(data, chapterId) {
  const chapter = selectedChapter(data, chapterId);
  return { chapter, chapterNumber: chapter ? Number(chapter.number) || 1 : chapterNumberFor(data, null) };
}

/** Secrets whose planned/actual reveal is beyond the selected chapter. */
function canonLeaks(text, data, chapterNumber) {
  return (data?.secrets || []).filter(secret => {
    const reveal = Number(secret.actualChapter) || Number(secret.plannedChapter) || 0;
    const visible = reveal > 0 && reveal <= chapterNumber;
    return !visible && secretMentioned(String(text || ''), secret);
  });
}

function sanitizeIdeas(items, data, chapterNumber, fields = ['title', 'summary', 'beats', 'whyItWorks', 'canonBasis']) {
  const kept = [];
  let filtered = 0;
  for (const item of items || []) {
    const combined = fields.map(field => Array.isArray(item?.[field]) ? item[field].join(' ') : item?.[field]).filter(Boolean).join(' ');
    if (!combined.trim()) continue;
    if (canonLeaks(combined, data, chapterNumber).length) { filtered += 1; continue; }
    kept.push(item);
  }
  return { kept, filtered };
}

function parseJson(raw) {
  if (!raw) return null;
  const withoutFence = String(raw).replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
  const start = withoutFence.indexOf('{');
  const end = withoutFence.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(withoutFence.slice(start, end + 1)); } catch { return null; }
}

async function askProvider(store, req, task, system, user) {
  const config = resolveTaskConfig(store, req, task, { model: req.body?.model, temperature: req.body?.temperature });
  if (!textProviderConfig().configured) {
    return {
      provider: 'local', text: '', model: config.model || null, config,
      warning: 'No AI provider is configured. Showing transparent local drafts built from your story data.',
    };
  }
  try {
    const result = await providerChat([{ role: 'system', content: system }, { role: 'user', content: user }], { model: config.model || undefined, temperature: config.temperature });
    if (!result?.candidate?.trim()) throw new Error('The provider returned no content.');
    return { provider: result.provider || 'provider', text: result.candidate.trim(), model: config.model || null, config, warning: null };
  } catch (error) {
    return {
      provider: 'local', text: '', model: config.model || null, config,
      warning: `The AI provider did not answer (${clean(error?.message, 180) || 'unknown error'}). Showing local drafts so you can keep working.`,
    };
  }
}

function promptContext(novel, data, chapterNumber, query) {
  const context = buildContext({ novel, data, chapter: chapterNumber, query, limit: 10 });
  return {
    selected: context.items.map(item => ({ id: item.id, kind: item.kind, title: item.title, reason: item.reason, score: item.score, hidden: item.hidden })),
    lines: retrievalLines(context, 6),
    counts: context.counts,
    chapter: context.chapter,
  };
}

function contextBlock(prompt, canon) {
  return [
    `Story canon available at chapter ${canon.chapter}:`,
    ...prompt.lines,
    `Characters: ${canon.characters.map(character => character.name).join(', ') || 'none recorded'}.`,
    `Unresolved threads: ${canon.unresolvedThreads.join('; ') || 'none recorded'}.`,
    canon.hiddenSecretCount ? `${canon.hiddenSecretCount} secret(s) are not revealed at this chapter. Do not state, hint at the answer to, or resolve them.` : 'No hidden secrets are recorded for this chapter.',
    'Do not invent contradictions of the supplied facts, and do not treat a speculation as established canon.',
  ].join('\n');
}

const TASK_NOTE = 'Drafts are speculative authoring material, not canon. Nothing is applied to the manuscript automatically.';

/* ---------------------------------------------------------------- routes */

export function attachCreativeIntelligence(app, store) {
  const route = makeRoute(store);

  app.get('/api/novels/:id/creative', route((req, res) => {
    const { novel, data } = scoped(store, req);
    const creative = ensureCreative(novel);
    const chapterNumber = chapterNumberFor(data, null);
    const tasks = publicTaskConfig(runtimeSettings(store, req) || {});
    res.json({
      story: { id: novel.id, title: novel.title, genre: novel.genre },
      counts: Object.fromEntries(CREATIVE_ARRAYS.map(key => [key, creative[key].length])),
      endingsSelected: creative.endings.find(ending => ending.selected)?.id || null,
      canon: canonSnapshot(data, chapterNumber),
      tasks,
      provider: providerStatus(),
      capabilities: AI_TASKS,
      caveat: TASK_NOTE,
    });
  }));

  /* --------------------------------------------------------------- twists */

  const twistsHandler = route(async (req, res) => {
    const { novel, branch, data } = scoped(store, req);
    const body = req.body || {};
    const { chapter, chapterNumber } = chapterAt(data, body.chapterId);
    const premise = clean(body.premise, 600);
    const count = Math.max(1, Math.min(5, Number(body.count) || 3));
    const canon = canonSnapshot(data, chapterNumber);
    const prompt = promptContext(novel, data, chapterNumber, `${premise} plot twist ${chapter?.title || ''}`);
    const answer = await askProvider(store, req, 'twists',
      'You are a story development partner. Propose alternative plot developments that re-read facts already in the story rather than contradicting them. Never reveal a secret the supplied canon says is hidden. Return only JSON: {"twists":[{"title":"","summary":"","beats":["","",""],"whyItWorks":"","canonBasis":[""]}]}. No markdown.',
      `${contextBlock(prompt, canon)}\n\nPremise or constraint: ${premise || 'No extra premise. Work from the current turning point.'}\nProduce ${count} distinct twists. Each must have three concrete beats and a reason it fits existing canon.`);
    const parsed = parseJson(answer.text);
    let candidates = Array.isArray(parsed?.twists) ? parsed.twists.map((item, index) => ({
      id: `twist-${index + 1}`, title: clean(item.title, 180), summary: clean(item.summary, 1400),
      beats: arrayOfStrings(item.beats, 5, 500), whyItWorks: clean(item.whyItWorks, 700),
      canonBasis: arrayOfStrings(item.canonBasis, 5, 300), source: 'ai', speculative: true,
    })) : [];
    if (!candidates.length) candidates = generateTwists(data, { chapterId: chapter?.id || null, premise, count });
    candidates = candidates.filter(item => item.title && item.summary).slice(0, count);
    const { kept, filtered } = sanitizeIdeas(candidates, data, chapterNumber);
    const twists = (kept.length ? kept : generateTwists(data, { chapterId: chapter?.id || null, premise, count }).filter(item => !canonLeaks(JSON.stringify(item), data, chapterNumber).length))
      .map(item => ({ ...item, id: uid('twist'), provider: answer.text ? answer.provider : 'local', model: answer.model || null, branchId: branch.id, chapterId: chapter?.id || null, chapter: chapterNumber, createdAt: nowIso() }));
    if (body.save !== false) {
      ensureCreative(novel).twists.unshift(...twists);
      ensureCreative(novel).twists = ensureCreative(novel).twists.slice(0, 60);
      touch(store, novel);
    }
    res.status(201).json({
      twists, provider: answer.text ? answer.provider : 'local', model: answer.model || null,
      warning: answer.warning, canon, context: prompt.selected, filteredForCanon: filtered,
      disclaimer: TASK_NOTE, saved: body.save !== false,
    });
  });
  app.post('/api/novels/:id/creative/twists', twistsHandler);
  app.post('/api/novels/:id/creative/twists/generate', twistsHandler);
  app.post('/api/novels/:id/plot-twists', twistsHandler);
  app.get('/api/novels/:id/creative/twists', route((req, res) => {
    const { novel, branch } = scoped(store, req);
    const creative = ensureCreative(novel);
    res.json({ twists: creative.twists.filter(item => item.branchId === branch.id), all: creative.twists.length, disclaimer: TASK_NOTE });
  }));

  /* -------------------------------------------------------------- what-if */

  const whatIfHandler = route(async (req, res) => {
    const { novel, branch, data } = scoped(store, req);
    const body = req.body || {};
    const decision = clean(body.decision || body.whatIf, 600);
    if (!decision) throw fail(400, 'Describe the alternative decision to explore.');
    const { chapter, chapterNumber } = chapterAt(data, body.chapterId);
    const count = Math.max(1, Math.min(5, Number(body.count) || 3));
    const canon = canonSnapshot(data, chapterNumber);
    const prompt = promptContext(novel, data, chapterNumber, decision);
    const answer = await askProvider(store, req, 'what-if',
      'You are exploring an alternative story decision without changing the existing storyline. Map consequences, costs and relationship effects. Never reveal hidden secrets. Return only JSON: {"scenarios":[{"label":"","summary":"","consequences":["",""],"canonRisk":""}]}. No markdown.',
      `${contextBlock(prompt, canon)}\n\nDecision to explore: ${decision}\nProduce ${count} consequences. Keep the original branch explicitly unchanged.`);
    const parsed = parseJson(answer.text);
    let scenarios = Array.isArray(parsed?.scenarios) ? parsed.scenarios.map((item, index) => ({
      id: `what-if-${index + 1}`, label: clean(item.label, 140), summary: clean(item.summary, 1200),
      consequences: arrayOfStrings(item.consequences, 6, 350), canonRisk: clean(item.canonRisk, 600),
      decision, source: 'ai', speculative: true,
    })) : [];
    if (!scenarios.length) scenarios = whatIfScenarios(data, decision, { chapterId: chapter?.id || null, count });
    scenarios = scenarios.filter(item => item.summary).slice(0, count);
    const { kept, filtered } = sanitizeIdeas(scenarios, data, chapterNumber, ['label', 'summary', 'consequences', 'canonRisk']);
    const explorations = (kept.length ? kept : whatIfScenarios(data, decision, { chapterId: chapter?.id || null, count }).filter(item => !canonLeaks(JSON.stringify(item), data, chapterNumber).length))
      .map(item => ({ ...item, id: uid('whatif'), provider: answer.text ? answer.provider : 'local', model: answer.model || null, branchId: branch.id, chapterId: chapter?.id || null, chapter: chapterNumber, createdAt: nowIso() }));
    if (body.save !== false) {
      ensureCreative(novel).whatIfs.unshift(...explorations);
      ensureCreative(novel).whatIfs = ensureCreative(novel).whatIfs.slice(0, 60);
      touch(store, novel);
    }
    res.status(201).json({
      decision, scenarios: explorations, provider: answer.text ? answer.provider : 'local', model: answer.model || null,
      warning: answer.warning, canon, context: prompt.selected, filteredForCanon: filtered,
      originalStoryUnchanged: true, branchId: branch.id,
      disclaimer: 'What-if explorations are saved as notes only. The manuscript and active branch are not modified.',
    });
  });
  app.post('/api/novels/:id/creative/what-if', whatIfHandler);
  app.post('/api/novels/:id/what-if', whatIfHandler);
  app.get('/api/novels/:id/creative/what-if', route((req, res) => {
    const { novel, branch } = scoped(store, req);
    res.json({ explorations: ensureCreative(novel).whatIfs.filter(item => item.branchId === branch.id), originalStoryUnchanged: true });
  }));

  /* -------------------------------------------------------------- endings */

  app.get('/api/novels/:id/creative/endings', route((req, res) => {
    const { novel, branch } = scoped(store, req);
    const endings = ensureCreative(novel).endings.filter(item => item.branchId === branch.id);
    res.json({ endings, selected: endings.find(item => item.selected)?.id || null, disclaimer: 'Ending versions are stored separately from the manuscript. Selecting one records a preference; it does not overwrite chapters.' });
  }));

  const endingsHandler = route(async (req, res) => {
    const { novel, branch, data } = scoped(store, req);
    const body = req.body || {};
    const count = Math.max(2, Math.min(4, Number(body.count) || 3));
    const tone = clean(body.tone, 80) || 'fitting';
    const chapterNumber = chapterNumberFor(data, null);
    const canon = canonSnapshot(data, chapterNumber);
    const prompt = promptContext(novel, data, chapterNumber, `alternate ending ${tone}`);
    const answer = await askProvider(store, req, 'endings',
      'You are proposing alternate endings. Return only JSON: {"endings":[{"title":"","summary":"","beats":["","","",""]}]}. Each ending must grow from existing story facts, keep open plot threads honest, and avoid revealing hidden secrets. No markdown.',
      `${contextBlock(prompt, canon)}\nTone: ${tone}. Produce ${count} genuinely different endings. Do not describe them as better or worse.`);
    const parsed = parseJson(answer.text);
    let candidates = Array.isArray(parsed?.endings) ? parsed.endings.map((item, index) => ({
      id: `ending-ai-${index + 1}`, title: clean(item.title, 180), summary: clean(item.summary, 1800),
      beats: arrayOfStrings(item.beats, 6, 600), tone, canonBasis: [], source: 'ai', speculative: true,
    })) : [];
    if (!candidates.length) candidates = generateEndings(data, { tone, count });
    candidates = candidates.filter(item => item.title && item.summary).slice(0, count);
    const { kept, filtered } = sanitizeIdeas(candidates, data, chapterNumber, ['title', 'summary', 'beats']);
    const endings = (kept.length ? kept : generateEndings(data, { tone, count }).filter(item => !canonLeaks(JSON.stringify(item), data, chapterNumber).length))
      .map(item => ({ ...item, id: uid('ending'), provider: answer.text ? answer.provider : 'local', model: answer.model || null, branchId: branch.id, selected: false, createdAt: nowIso(), note: 'Ending version only — the manuscript is unchanged.' }));
    const creative = ensureCreative(novel);
    creative.endings.unshift(...endings);
    creative.endings = creative.endings.slice(0, 30);
    touch(store, novel);
    res.status(201).json({
      endings, provider: answer.text ? answer.provider : 'local', model: answer.model || null,
      warning: answer.warning, canon, context: prompt.selected, filteredForCanon: filtered,
      originalStoryUnchanged: true,
      disclaimer: 'Alternate endings are preserved as separate versions. Generating or selecting one never rewrites a chapter.',
    });
  });
  app.post('/api/novels/:id/creative/endings/generate', endingsHandler);
  app.post('/api/novels/:id/creative/endings', endingsHandler);

  app.patch('/api/novels/:id/creative/endings/:endingId', route((req, res) => {
    const { novel, branch } = scoped(store, req);
    const ending = ensureCreative(novel).endings.find(item => item.id === req.params.endingId && item.branchId === branch.id);
    if (!ending) throw fail(404, 'Ending version not found.');
    const body = req.body || {};
    if (body.selected !== undefined) {
      if (typeof body.selected !== 'boolean') throw fail(400, 'Selected must be true or false.');
      if (body.selected) for (const item of ensureCreative(novel).endings.filter(item => item.branchId === branch.id)) item.selected = false;
      ending.selected = body.selected;
    }
    if (body.title !== undefined) ending.title = clean(body.title, 180) || ending.title;
    if (body.summary !== undefined) ending.summary = clean(body.summary, 1800);
    if (body.beats !== undefined) ending.beats = arrayOfStrings(body.beats, 6, 600);
    if (body.notes !== undefined) ending.notes = clean(body.notes, 1500);
    ending.updatedAt = nowIso();
    touch(store, novel);
    res.json({ ending, selected: ensureCreative(novel).endings.find(item => item.branchId === branch.id && item.selected)?.id || null, originalStoryUnchanged: true });
  }));

  app.delete('/api/novels/:id/creative/endings/:endingId', route((req, res) => {
    const { novel, branch } = scoped(store, req);
    const creative = ensureCreative(novel);
    const ending = creative.endings.find(item => item.id === req.params.endingId && item.branchId === branch.id);
    if (!ending) throw fail(404, 'Ending version not found.');
    creative.endings = creative.endings.filter(item => item.id !== ending.id);
    touch(store, novel);
    res.json({ ok: true, deleted: ending.id, originalStoryUnchanged: true });
  }));

  /* -------------------------------------------------------- foreshadowing */

  app.get('/api/novels/:id/creative/foreshadowing', route((req, res) => {
    const { novel, data } = scoped(store, req);
    const manual = ensureCreative(novel).foreshadowing;
    res.json(deriveForeshadowing(data, manual));
  }));

  app.post('/api/novels/:id/creative/foreshadowing', route((req, res) => {
    const { novel, data } = scoped(store, req);
    const body = req.body || {};
    const title = clean(body.title, 200);
    if (!title) throw fail(400, 'Give the clue a title.');
    const statuses = ['open', 'planted', 'scheduled', 'revealed', 'dismissed'];
    if (body.status !== undefined && !statuses.includes(body.status)) throw fail(400, `Choose a status: ${statuses.join(', ')}.`);
    const clue = {
      id: uid('clue'), title, description: clean(body.description, 2000), kind: clean(body.kind, 80) || 'Clue',
      plantedChapter: numberOrNull(body.plantedChapter), plannedChapter: numberOrNull(body.plannedChapter),
      status: body.status || 'open', note: clean(body.note, 1500), createdAt: nowIso(), updatedAt: nowIso(),
    };
    const creative = ensureCreative(novel);
    creative.foreshadowing.unshift(clue);
    creative.foreshadowing = creative.foreshadowing.slice(0, 100);
    touch(store, novel);
    res.status(201).json({ clue, ...deriveForeshadowing(data, creative.foreshadowing) });
  }));

  app.patch('/api/novels/:id/creative/foreshadowing/:clueId', route((req, res) => {
    const { novel, data } = scoped(store, req);
    const creative = ensureCreative(novel);
    const clue = creative.foreshadowing.find(item => item.id === req.params.clueId);
    if (!clue) throw fail(404, 'Manual clue not found. Derived clues come from the secret vault, timeline and plot threads; edit those sources instead.');
    const body = req.body || {};
    if (body.title !== undefined) clue.title = clean(body.title, 200) || clue.title;
    if (body.description !== undefined) clue.description = clean(body.description, 2000);
    if (body.kind !== undefined) clue.kind = clean(body.kind, 80) || clue.kind;
    if (body.plantedChapter !== undefined) clue.plantedChapter = numberOrNull(body.plantedChapter);
    if (body.plannedChapter !== undefined) clue.plannedChapter = numberOrNull(body.plannedChapter);
    if (body.status !== undefined) {
      if (!['open', 'planted', 'scheduled', 'revealed', 'dismissed'].includes(body.status)) throw fail(400, 'Choose a valid clue status.');
      clue.status = body.status;
    }
    if (body.note !== undefined) clue.note = clean(body.note, 1500);
    clue.updatedAt = nowIso();
    touch(store, novel);
    res.json({ clue, ...deriveForeshadowing(data, creative.foreshadowing) });
  }));

  app.delete('/api/novels/:id/creative/foreshadowing/:clueId', route((req, res) => {
    const { novel, data } = scoped(store, req);
    const creative = ensureCreative(novel);
    const before = creative.foreshadowing.length;
    creative.foreshadowing = creative.foreshadowing.filter(item => item.id !== req.params.clueId);
    if (creative.foreshadowing.length === before) throw fail(404, 'Manual clue not found.');
    touch(store, novel);
    res.json({ ok: true, ...deriveForeshadowing(data, creative.foreshadowing) });
  }));

  /* ------------------------------------------------------- emotional graph */

  app.get('/api/novels/:id/creative/emotional-graph', route((req, res) => {
    const { data } = scoped(store, req);
    res.json(emotionalGraph(data));
  }));

  /* --------------------------------------------------------- simulations */

  app.get('/api/novels/:id/creative/simulations', route((req, res) => {
    const { novel, branch } = scoped(store, req);
    res.json({ simulations: ensureCreative(novel).simulations.filter(item => item.branchId === branch.id), caveat: 'Simulations are hypotheses from recorded character data, not canonical events.' });
  }));

  app.post('/api/novels/:id/creative/simulations', route(async (req, res) => {
    const { novel, branch, data } = scoped(store, req);
    const body = req.body || {};
    const characterId = clean(body.characterId, 100);
    const character = charactersOf(data).find(item => item.id === characterId);
    if (!character) throw fail(404, 'Choose a character from this story.');
    const situation = clean(body.situation || body.question, 1200);
    if (!situation) throw fail(400, 'Describe the situation to simulate.');
    const { chapter, chapterNumber } = chapterAt(data, body.chapterId);
    const mode = ['auto', 'ai', 'local'].includes(body.mode) ? body.mode : 'auto';
    if (mode === 'ai' && !textProviderConfig().configured) throw fail(503, 'No AI provider is configured. Use local simulation or configure a provider in AI settings.');
    const local = simulateCharacter(data, character, situation, chapterNumber);
    const config = resolveTaskConfig(store, req, 'simulation', { model: body.model, temperature: body.temperature });
    let record = {
      ...local,
      id: uid('sim'), characterId: character.id, characterName: character.name, situation,
      chapterId: chapter?.id || null, provider: 'local', model: null, mode: 'local', latencyMs: null,
      branchId: branch.id, createdAt: nowIso(),
    };
    let warning = null;
    if (mode !== 'local' && textProviderConfig().configured) {
      const started = Date.now();
      const safe = safeCharacter(character, data.secrets || [], chapterNumber);
      const known = knownSecretsAt(data, character.id, chapterNumber);
      const history = historyAt(data, chapterNumber).slice(-8);
      const prompt = [
        `Character: ${safe.name}${safe.role ? ` (${safe.role})` : ''}`,
        safe.description ? `Description: ${stripHtml(safe.description)}` : '',
        ...Object.entries(safe.psychology || {}).map(([key, value]) => `${key}: ${value}`).filter(([, value]) => Boolean(value)).slice(0, 16),
        `State at chapter ${chapterNumber}: ${JSON.stringify(characterStateAt(character, chapterNumber))}`,
        `Known secrets: ${known.map(secret => secret.title).join('; ') || 'none recorded'}`,
        `Recent history: ${history.map(event => `Ch. ${event.chapter} ${event.title}`).join('; ') || 'none recorded'}`,
        `Situation: ${situation}`,
      ].filter(Boolean).join('\n');
      try {
        const result = await providerChat([
          { role: 'system', content: 'You simulate an established character. Use only the supplied profile, state, known secrets and history. Do not give the character knowledge they do not have. Do not invent canonical plot events. Write a concrete prediction, the reasoning, and the cost in three short paragraphs.' },
          { role: 'user', content: prompt },
        ], { model: config.model || undefined, temperature: config.temperature });
        if (result?.candidate?.trim()) {
          const answer = redactSecretText(result.candidate.trim(), data.secrets || [], new Set([character.id]), chapterNumber);
          record = { ...record, prediction: answer.slice(0, 12_000), provider: result.provider || 'provider', model: config.model || null, mode: 'ai', latencyMs: Date.now() - started, canonRedacted: answer !== result.candidate.trim() };
        }
      } catch (error) {
        warning = `The AI provider did not answer (${clean(error?.message, 180) || 'unknown error'}). The local simulation is shown instead.`;
      }
    }
    record = redactRecord(record, data.secrets || [], character.id, chapterNumber);
    const creative = ensureCreative(novel);
    creative.simulations.unshift(record);
    creative.simulations = creative.simulations.slice(0, 60);
    touch(store, novel);
    res.status(201).json({ simulation: record, history: creative.simulations.filter(item => item.branchId === branch.id), warning, canon: canonSnapshot(data, chapterNumber) });
  }));

  /* ------------------------------------------------------------ dialogue */

  app.post('/api/novels/:id/creative/dialogue-analysis', route(async (req, res) => {
    const { novel, branch, data } = scoped(store, req);
    const body = req.body || {};
    const supplied = body.text !== undefined ? clean(body.text, 24_000) : null;
    const chapterId = body.chapterId || null;
    if (chapterId && !(data.chapters || []).some(chapter => chapter.id === chapterId)) throw fail(404, 'Choose a chapter from this story.');
    const analysis = analyzeDialogue(data, { chapterId, text: supplied, characters: charactersOf(data) });
    let aiReview = null;
    let warning = null;
    if (body.ai === true && textProviderConfig().configured) {
      const config = resolveTaskConfig(store, req, 'dialogue', { model: body.model, temperature: body.temperature });
      const excerpt = supplied || (chapterId ? selectedChapter(data, chapterId) : null)?.content || (data.chapters || []).map(chapter => chapter.content).join('\n\n').slice(0, 12_000);
      try {
        const result = await providerChat([
          { role: 'system', content: 'You are a dialogue editor. Identify possible voice inconsistencies or unnatural lines as questions for the author, never as verdicts. Quote the line and explain the uncertainty. Do not rewrite the manuscript. Keep it under 300 words.' },
          { role: 'user', content: `Character voice profiles:\n${analysis.voices.map(voice => `${voice.name}: ${voice.styleProfile || 'no profile'} (${voice.fingerprint.avgWords} avg words/line, ${voice.fingerprint.contractions} contractions)`).join('\n')}\n\nExcerpt:\n${stripHtml(excerpt).slice(0, 12_000)}` },
        ], { model: config.model || undefined, temperature: config.temperature });
        if (result?.candidate?.trim()) aiReview = { text: result.candidate.trim().slice(0, 6000), provider: result.provider || 'provider', model: config.model || null, subjective: true, label: 'Subjective AI reflection — not an objective assessment.' };
      } catch (error) {
        warning = `The AI reviewer did not answer (${clean(error?.message, 160) || 'unknown error'}). The heuristic analysis is complete.`;
      }
    }
    const record = { id: uid('dialogue'), branchId: branch.id, chapterId, suppliedExcerpt: Boolean(supplied), analysis: { ...analysis, aiReview }, created: nowIso() };
    const creative = ensureCreative(novel);
    creative.dialogueReviews.unshift(record);
    creative.dialogueReviews = creative.dialogueReviews.slice(0, 30);
    touch(store, novel);
    res.status(201).json({ ...analysis, aiReview, warning, reviewId: record.id, framing: { heuristic: true, subjectiveAi: Boolean(aiReview), note: 'Flags are patterns to review in context, not proof that dialogue is wrong.' } });
  }));

  /* --------------------------------------------------------------- critic */

  app.get('/api/novels/:id/creative/critic', route((req, res) => {
    const { novel, branch } = scoped(store, req);
    res.json({ critiques: ensureCreative(novel).critics.filter(item => item.branchId === branch.id), framing: 'Critiques are subjective, explicitly labelled readings — not objective facts about quality.' });
  }));

  app.post('/api/novels/:id/creative/critic', route(async (req, res) => {
    const { novel, branch, data } = scoped(store, req);
    const body = req.body || {};
    if (body.chapterId && !(data.chapters || []).some(chapter => chapter.id === body.chapterId)) throw fail(404, 'Choose a chapter from this story.');
    const supplied = body.text !== undefined ? clean(body.text, 24_000) : null;
    const critique = critiqueStory(data, { chapterId: body.chapterId || null, text: supplied, focus: clean(body.focus, 80) || 'all' });
    let aiReflection = null;
    let warning = null;
    if (body.ai === true && textProviderConfig().configured) {
      const config = resolveTaskConfig(store, req, 'critic', { model: body.model, temperature: body.temperature });
      const excerpt = supplied || (data.chapters || []).map(chapter => stripHtml(chapter.content)).join('\n\n').slice(0, 14_000);
      try {
        const result = await providerChat([
          { role: 'system', content: 'You are a reflective beta reader. Offer 2-3 observations as questions. Frame every judgement as your subjective reading. Do not assign grades, do not call your reading objective, and do not rewrite the prose. Mention at least one thing that may be working.' },
          { role: 'user', content: `Story: ${novel.title}. Focus: ${body.focus || 'all'}.\n\nExcerpt:\n${excerpt}` },
        ], { model: config.model || undefined, temperature: config.temperature });
        if (result?.candidate?.trim()) aiReflection = { text: result.candidate.trim().slice(0, 5000), provider: result.provider || 'provider', model: config.model || null, label: 'Subjective AI reflection — not an objective evaluation.' };
      } catch (error) {
        warning = `The AI reflection did not answer (${clean(error?.message, 160) || 'unknown error'}). The structured heuristic critique is intact.`;
      }
    }
    const record = { id: uid('critique'), branchId: branch.id, chapterId: body.chapterId || null, suppliedExcerpt: Boolean(supplied), critique: { ...critique, aiReflection }, created: nowIso() };
    const creative = ensureCreative(novel);
    creative.critics.unshift(record);
    creative.critics = creative.critics.slice(0, 30);
    touch(store, novel);
    res.status(201).json({ ...critique, aiReflection, warning, critiqueId: record.id });
  }));

  /* ---------------------------------------------------------------- memory */

  app.get('/api/novels/:id/creative/context', route((req, res) => {
    const { novel, branch, data } = scoped(store, req);
    const { chapter, chapterNumber } = chapterAt(data, req.query.chapterId);
    const query = clean(req.query.query || req.query.text, 500);
    const context = buildContext({ novel, data, chapter: chapterNumber, query, limit: Number(req.query.limit) || 12 });
    res.json({
      ...context,
      chapterId: chapter?.id || null,
      promptLines: retrievalLines(context, 8),
      method: 'weighted lexical + embedding similarity + kind bias + proximity + pinned memories',
      note: 'This is the exact material offered to generation at this chapter. Hidden secrets are excluded unless the author explicitly asks for an author preview elsewhere.',
    });
  }));

  app.post('/api/novels/:id/creative/memory/optimize', route((req, res) => {
    const { novel, data } = scoped(store, req);
    const result = optimizeMemories(novel, data);
    const creative = ensureCreative(novel);
    creative.memory.lastOptimizedAt = nowIso();
    touch(store, novel);
    res.json(result);
  }));

  app.post('/api/novels/:id/creative/memory/apply', route((req, res) => {
    const { novel, branch, data } = scoped(store, req);
    const body = req.body || {};
    const suggestionId = clean(body.suggestionId || body.id, 220);
    if (!suggestionId) throw fail(400, 'Choose a memory suggestion to apply.');
    const creative = ensureCreative(novel);
    const suggestion = optimizeMemories(novel, data).suggestions.find(item => item.id === suggestionId);
    if (!suggestion) throw fail(404, 'That suggestion is no longer available. Run optimization again.');
    const memories = Array.isArray(novel.memories) ? novel.memories : (novel.memories = []);
    const apply = suggestion.apply;
    const at = nowIso();
    if (apply.op === 'merge') {
      const keep = memories.find(memory => memory.id === apply.keepId);
      const drop = memories.find(memory => memory.id === apply.dropId);
      if (!keep || !drop) throw fail(404, 'One of the memories no longer exists.');
      keep.versions ||= [];
      keep.versions.push({ title: keep.title, body: keep.body, kind: keep.kind, importance: keep.importance, at });
      keep.body = String(keep.body || '').length >= String(drop.body || '').length ? keep.body : drop.body;
      keep.mergedFrom = [...new Set([...(keep.mergedFrom || []), drop.id])];
      keep.updatedAt = at;
      drop.status = 'dismissed';
      drop.mergedInto = keep.id;
      drop.updatedAt = at;
    } else if (apply.op === 'dismiss') {
      const memory = memories.find(item => item.id === apply.memoryId);
      if (!memory) throw fail(404, 'Memory not found.');
      memory.status = 'dismissed';
      memory.updatedAt = at;
    } else if (apply.op === 'unlink') {
      const memory = memories.find(item => item.id === apply.memoryId);
      if (!memory) throw fail(404, 'Memory not found.');
      delete memory.chapterId;
      memory.updatedAt = at;
    } else if (apply.op === 'unlinkBranch') {
      const memory = memories.find(item => item.id === apply.memoryId);
      if (!memory) throw fail(404, 'Memory not found.');
      delete memory.branchId;
      memory.updatedAt = at;
    } else if (apply.op === 'kind') {
      const memory = memories.find(item => item.id === apply.memoryId);
      if (!memory) throw fail(404, 'Memory not found.');
      memory.kind = apply.kind;
      memory.updatedAt = at;
    } else if (apply.op === 'create') {
      const title = clean(apply.title, 180);
      if (title && !memories.some(memory => String(memory.title || '').toLowerCase() === title.toLowerCase())) {
        const chapterIds = (apply.chapters || []).map(number => (data.chapters || []).find(chapter => Number(chapter.number) === Number(number))?.id).filter(Boolean);
        memories.push({
          id: uid('mem'), kind: ['fact', 'character', 'world'].includes(apply.kind) ? apply.kind : 'fact', title,
          body: clean(apply.body, 2000), importance: 2, pinned: false, chapterId: chapterIds[0] || null,
          branchId: branch.id, status: 'suggested', source: 'optimizer', createdAt: at, updatedAt: at, versions: [],
        });
      }
    } else {
      throw fail(400, 'This suggestion cannot be applied automatically.');
    }
    touch(store, novel);
    res.json({ applied: suggestionId, op: apply.op, optimization: optimizeMemories(novel, data), memories: memories.length });
  }));

  app.post('/api/novels/:id/creative/memory/summarize', route((req, res) => {
    const { novel, branch, data } = scoped(store, req);
    const body = req.body || {};
    const { chapter, chapterNumber } = chapterAt(data, body.chapterId);
    if (!chapter) throw fail(404, 'There is no chapter to summarise yet.');
    const text = stripHtml(chapter.content || '');
    const summary = extractiveSummary(text, Math.max(2, Math.min(8, Number(body.sentences) || 5)));
    const record = { id: uid('summary'), branchId: branch.id, chapterId: chapter.id, chapter: chapterNumber, title: `Summary — ${chapter.title}`, text: summary, createdAt: nowIso() };
    const creative = ensureCreative(novel);
    creative.summaries.unshift(record);
    creative.summaries = creative.summaries.slice(0, 40);
    let memory = null;
    if (body.save === true && summary) {
      const at = nowIso();
      novel.memories ||= [];
      memory = {
        id: uid('mem'), kind: 'event', title: record.title, body: summary, importance: 2, pinned: false,
        chapterId: chapter.id, branchId: branch.id, status: 'suggested', source: 'summarizer',
        createdAt: at, updatedAt: at, versions: [],
      };
      novel.memories.push(memory);
    }
    touch(store, novel);
    res.status(201).json({ summary, record, memory, method: 'extractive — highest-signal sentences in manuscript order', note: 'A summary is not a substitute for the prose. Suggested memories stay inactive until you approve them.' });
  }));

  /* -------------------------------------------------------------- branching */

  app.post('/api/novels/:id/creative/branch-plan', route((req, res) => {
    const { novel, branch, data } = scoped(store, req);
    const body = req.body || {};
    const decision = clean(body.decision || body.whatIf, 500);
    if (!decision) throw fail(400, 'Describe the decision or alternate scene to branch from.');
    const plan = planStoryBranch(data, decision, { chapterId: body.chapterId || null, branchName: body.name || body.branchName || '' });
    let created = null;
    if (body.createBranch === true) {
      const name = clean(body.name || plan.name, 120);
      if (!name) throw fail(400, 'Name the new branch.');
      const newBranch = {
        id: uid('branch'), name, description: plan.premise, forkChapter: plan.forkChapter,
        status: 'active', created: nowIso(), consequences: plan.choices.map(choice => choice.summary),
        data: forkData(data, plan.forkChapter),
      };
      initializePositions(newBranch.data);
      syncKnowledge(newBranch.data);
      novel.branches.push(newBranch);
      touch(store, novel);
      created = { id: newBranch.id, name: newBranch.name, forkChapter: newBranch.forkChapter, note: 'The original storyline is unchanged. Open Story branches to switch to or compare the new one.' };
    }
    const creative = ensureCreative(novel);
    creative.branchPlans.unshift({ id: uid('branchplan'), ...plan, branchId: branch.id, createdBranchId: created?.id || null, createdAt: nowIso() });
    creative.branchPlans = creative.branchPlans.slice(0, 40);
    touch(store, novel);
    res.status(created ? 201 : 200).json({ plan, branch: created, originalStoryUnchanged: true, disclaimer: plan.caveat });
  }));

  /* --------------------------------------------------------------- overview */

  app.get('/api/novels/:id/creative/summary', route((req, res) => {
    const { novel, data } = scoped(store, req);
    res.json({ counts: { memories: (novel.memories || []).filter(isActiveMemory).length, ...Object.fromEntries(CREATIVE_ARRAYS.map(key => [key, ensureCreative(novel)[key].length])) }, canon: canonSnapshot(data, chapterNumberFor(data, null)) });
  }));
}

export { canonLeaks, sanitizeIdeas };
