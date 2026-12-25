import { randomUUID } from 'node:crypto';
import { fail } from './security.js';
import { redactSecretText } from './knowledge.js';

const uid = prefix => `${prefix}-${randomUUID()}`;
const route = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next);
const text = (value, max) => typeof value === 'string' && value.length <= max && !/[\u0000-\u0008]/.test(value);
const find = (items, value, label) => { const item = (items || []).find(i => i.id === value); if (!item) throw fail(404, `${label} not found.`); return item; };
const branchOf = (store, req) => { const novel = store.novel(req.params.id); return { novel, branch: store.branch(novel, req.body?.branchId || req.query.branchId) }; };
const touch = (store, novel) => { novel.updated = new Date().toISOString(); store.save(); };
const projectsOf = branch => { branch.data.mangaProjects ||= []; return branch.data.mangaProjects; };

export const MANGA_STYLES = ['Japanese manga', 'Anime', 'Manhwa', 'Webtoon', 'Western comics', 'Black and white', 'Grayscale', 'Full colour'];
export const MANGA_LAYOUTS = ['page', 'webtoon'];
const CAMERAS = ['Wide establishing shot', 'Medium shot', 'Close-up', 'Over-the-shoulder shot', 'Low angle shot', 'Overhead shot', 'Extreme close-up', 'Two-shot'];
const EXPRESSIONS = ['tense and determined', 'quietly afraid', 'resolute', 'shocked', 'sorrowful', 'hopeful', 'angry', 'guarded'];
const POSES = ['standing alert, mid-motion', 'turning toward the sound', 'reaching out a hand', 'kneeling beside the threshold', 'stepping back from the doorway', 'arms folded, refusing to yield'];

function inferExpression(source) {
  const t = source.toLowerCase();
  if (/fear|afraid|terror|trembl/.test(t)) return 'quietly afraid';
  if (/shock|stunned|gasp/.test(t)) return 'shocked';
  if (/grief|sorrow|tears|cried/.test(t)) return 'sorrowful';
  if (/anger|furious|shout/.test(t)) return 'angry';
  if (/hope|smile|light found/.test(t)) return 'hopeful';
  if (/secret|lie|hidden/.test(t)) return 'guarded';
  return 'tense and determined';
}
function inferPose(source) {
  const t = source.toLowerCase();
  if (/knelt|kneel/.test(t)) return 'kneeling beside the threshold';
  if (/reached|held out|extended/.test(t)) return 'reaching out a hand';
  if (/stepped back|recoiled/.test(t)) return 'stepping back from the doorway';
  if (/turned|looked/.test(t)) return 'turning toward the sound';
  if (/stood|waited/.test(t)) return 'standing alert, mid-motion';
  return POSES[Math.abs(source.length) % POSES.length];
}
function mentionedCharacters(source, characters) {
  const lower = source.toLowerCase();
  return characters.filter(c => lower.includes(c.name.toLowerCase()) || lower.includes(c.name.split(' ')[0].toLowerCase()));
}
function appearanceOf(character, secrets, knownIds, chapter) {
  const raw = character.profile?.appearance || character.profile?.physicalDescription || character.description || '';
  return redactSecretText(String(raw).slice(0, 220), secrets, knownIds, chapter).trim();
}

function extractSpeech(source, characters) {
  const speech = [];
  const pattern = /[“"]([^”"]{2,240})[”"]/g;
  let match;
  while ((match = pattern.exec(source)) && speech.length < 4) {
    const after = source.slice(match.index + match[0].length, match.index + match[0].length + 140);
    const attribution = /^[^A-Za-z]{0,4}([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+(?:said|asked|whispered|replied|murmured|called|answered)/.exec(after);
    const attributed = attribution ? characters.find(c => c.name.toLowerCase() === attribution[1].toLowerCase() || c.name.split(' ')[0].toLowerCase() === attribution[1].toLowerCase().split(' ')[0]) : null;
    const before = source.slice(Math.max(0, match.index - 160), match.index);
    const mentioned = mentionedCharacters(before, characters);
    const speaker = attributed?.name || mentioned.at(-1)?.name || characters[0]?.name || 'Unknown';
    speech.push({ speaker, text: match[1].trim() });
  }
  return speech;
}

/**
 * Deterministic storyboard builder. Converts chapter/scene prose into
 * panels with separate editable speech-bubble text (never baked into the
 * image prompt). Secret text a mentioned character does not know at the
 * chapter is redacted from panel source/prompts.
 */
export function buildStoryboard(data, options = {}) {
  const style = options.style && MANGA_STYLES.includes(options.style) ? options.style : 'Japanese manga';
  const layout = options.layout === 'webtoon' ? 'webtoon' : 'page';
  const maxPanels = Math.min(24, Math.max(1, Number(options.maxPanels) || 12));
  let sourceText = '', chapter = null, scene = null;
  if (options.sceneId) {
    for (const candidate of data.chapters || []) {
      scene = (candidate.scenes || []).find(s => s.id === options.sceneId);
      if (scene) { chapter = candidate; break; }
    }
    if (!scene) throw fail(404, 'Scene not found.');
    sourceText = scene.content || '';
  } else {
    chapter = options.chapterId ? find(data.chapters, options.chapterId, 'Chapter') : [...(data.chapters || [])].sort((a, b) => a.number - b.number)[0];
    if (!chapter) throw fail(404, 'Chapter not found. Convert a chapter with prose first.');
    sourceText = chapter.content || '';
  }
  if (!String(sourceText).trim()) throw fail(400, 'This source has no prose to storyboard yet.');
  const characters = data.entities.filter(e => e.type === 'Character');
  const locations = data.entities.filter(e => e.type === 'Location');
  const chapterNumber = chapter?.number || 1;
  const paragraphs = String(sourceText).split(/\n{1,}/).map(p => p.trim()).filter(Boolean);
  const chunks = [];
  for (const paragraph of paragraphs) {
    if (chunks.length < maxPanels) chunks.push(paragraph);
    else chunks[chunks.length - 1] = `${chunks[chunks.length - 1]} ${paragraph}`.trim();
  }
  const panels = chunks.slice(0, maxPanels).map((chunk, index) => {
    const mentioned = mentionedCharacters(chunk, characters);
    const known = new Set(mentioned.map(c => c.id));
    const safeSource = redactSecretText(chunk, data.secrets || [], known, chapterNumber);
    const location = locations.find(e => safeSource.toLowerCase().includes(e.name.toLowerCase()) || safeSource.toLowerCase().includes(e.name.replace(/^the /i, '').toLowerCase()));
    const speech = extractSpeech(safeSource, characters);
    const camera = speech.length ? 'Two-shot' : CAMERAS[index % CAMERAS.length];
    const expression = inferExpression(safeSource);
    const pose = inferPose(safeSource);
    const background = location ? `${location.name}: ${location.description || 'story location'}` : 'the current story location';
    const cast = mentioned.length ? mentioned.map(c => c.name).join(', ') : 'the scene characters';
    const panelCharacters = mentioned.map(c => ({ id: c.id, name: c.name, appearance: appearanceOf(c, data.secrets || [], known, chapterNumber) }));
    const appearanceLock = panelCharacters.filter(c => c.appearance).map(c => `${c.name}: ${c.appearance}`).join('; ');
    return {
      id: uid('panel'),
      order: index + 1,
      source: safeSource.slice(0, 600),
      description: `${camera} of ${cast} — ${pose} (${expression}). Setting: ${background}.`,
      prompt: `${camera}, ${cast}, ${pose}, expression ${expression}, background ${background}, ${style} style${appearanceLock ? `, consistent character appearance — ${appearanceLock}` : ''}, no text, no speech bubbles`,
      expression,
      pose,
      camera,
      background,
      speech,
      characters: panelCharacters,
      image: '',
      regenCount: 0,
    };
  });
  const consistencyRefs = [...new Map(panels.flatMap(p => p.characters || []).map(c => [c.id, c])).values()];
  return {
    consistencyRefs,
    id: uid('manga'),
    chapterId: chapter?.id || null,
    chapterNumber,
    sceneId: scene?.id || null,
    title: `${chapter?.title || 'Scene'} — storyboard`,
    style,
    layout,
    created: new Date().toISOString(),
    updated: new Date().toISOString(),
    panels,
  };
}

/** Deterministic per-panel regeneration: rotates angle/expression/pose. */
export function regeneratePanel(panel) {
  const next = (panel.regenCount || 0) + 1;
  const camera = CAMERAS[(CAMERAS.indexOf(panel.camera) + 1 + (next % 2)) % CAMERAS.length];
  const expression = EXPRESSIONS[(EXPRESSIONS.indexOf(panel.expression) + 2) % EXPRESSIONS.length];
  const pose = POSES[(POSES.indexOf(panel.pose) + 1) % POSES.length];
  panel.camera = camera;
  panel.expression = expression;
  panel.pose = pose;
  panel.regenCount = next;
  panel.description = panel.description.replace(/^[^—]+—/, `${camera} —`).replace(/\([^)]+\)\./, `(${expression}).`);
  const lock = (panel.characters || []).filter(c => c.appearance).map(c => `${c.name}: ${c.appearance}`).join('; ');
  panel.prompt = `${camera}, ${pose}, expression ${expression}, ${panel.background || ''}${lock ? `, consistent character appearance — ${lock}` : ''}, variant ${next}, no text, no speech bubbles`;
  panel.image = '';
  return panel;
}

function validateSpeech(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 6 || value.some(v => !v || typeof v !== 'object' || !text(v.speaker || '', 80) || !text(v.text || '', 500) || !String(v.text).trim())) throw fail(400, 'Speech bubbles need a speaker and text (max 500 characters each).');
  return value.map(v => ({ speaker: String(v.speaker || 'Unknown').trim().slice(0, 80), text: String(v.text).trim().slice(0, 500) }));
}

export function attachManga(app, store) {
  app.post('/api/novels/:id/manga/storyboard', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const b = req.body || {};
    if (b.style !== undefined && !MANGA_STYLES.includes(b.style)) throw fail(400, 'Choose a supported manga style.');
    if (b.layout !== undefined && !MANGA_LAYOUTS.includes(b.layout)) throw fail(400, 'Choose the page or webtoon layout.');
    const project = buildStoryboard(branch.data, { chapterId: b.chapterId, sceneId: b.sceneId, style: b.style, layout: b.layout, maxPanels: b.maxPanels });
    projectsOf(branch).push(project);
    touch(store, novel);
    res.status(201).json({ project });
  }));
  app.get('/api/novels/:id/manga', route((req, res) => {
    const { branch } = branchOf(store, req);
    res.json({ projects: projectsOf(branch).map(p => ({ ...p, panels: p.panels?.length || 0 })) });
  }));
  app.get('/api/novels/:id/manga/:projectId', route((req, res) => {
    const { branch } = branchOf(store, req);
    res.json({ project: find(projectsOf(branch), req.params.projectId, 'Manga project') });
  }));
  app.patch('/api/novels/:id/manga/:projectId/panels/:panelId', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const project = find(projectsOf(branch), req.params.projectId, 'Manga project');
    const panel = find(project.panels, req.params.panelId, 'Panel');
    const b = req.body || {};
    for (const key of ['description', 'prompt', 'expression', 'pose', 'camera', 'background']) {
      if (b[key] !== undefined) { if (!text(b[key], 2000)) throw fail(400, `Invalid panel ${key}.`); panel[key] = b[key]; }
    }
    if (b.image !== undefined) { if (!text(b.image, 4500000)) throw fail(400, 'Invalid panel image.'); panel.image = b.image; }
    const speech = validateSpeech(b.speech);
    if (speech) panel.speech = speech;
    project.updated = new Date().toISOString();
    touch(store, novel);
    res.json({ project });
  }));
  app.post('/api/novels/:id/manga/:projectId/panels/:panelId/regenerate', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const project = find(projectsOf(branch), req.params.projectId, 'Manga project');
    const panel = regeneratePanel(find(project.panels, req.params.panelId, 'Panel'));
    project.updated = new Date().toISOString();
    touch(store, novel);
    res.json({ project, panel });
  }));
  app.post('/api/novels/:id/manga/:projectId/reorder', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const project = find(projectsOf(branch), req.params.projectId, 'Manga project');
    const ids = req.body?.panelIds;
    if (!Array.isArray(ids) || ids.length !== project.panels.length || new Set(ids).size !== ids.length || ids.some(id => !project.panels.some(p => p.id === id))) throw fail(400, 'Send every panel id exactly once, in the new order.');
    project.panels = ids.map((id, i) => ({ ...project.panels.find(p => p.id === id), order: i + 1 }));
    project.updated = new Date().toISOString();
    touch(store, novel);
    res.json({ project });
  }));
  app.delete('/api/novels/:id/manga/:projectId/panels/:panelId', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const project = find(projectsOf(branch), req.params.projectId, 'Manga project');
    find(project.panels, req.params.panelId, 'Panel');
    store.backup();
    project.panels = project.panels.filter(p => p.id !== req.params.panelId).map((p, i) => ({ ...p, order: i + 1 }));
    project.updated = new Date().toISOString();
    touch(store, novel);
    res.json({ project });
  }));
  app.delete('/api/novels/:id/manga/:projectId', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    store.backup();
    branch.data.mangaProjects = projectsOf(branch).filter(p => p.id !== req.params.projectId);
    touch(store, novel);
    res.json({ ok: true });
  }));
}
