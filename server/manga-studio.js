/**
 * Phase 6 — Manga studio.
 *
 * Converts prose into an editable storyboard (chapter, scene or selected
 * paragraphs), composes panels with camera/expression/pose/background/action
 * analysis, dialogue/narration/SFX, layout dimensions and character
 * references, and illustrates panels through the Phase 5 image engine with
 * visual consistency locks.
 *
 * Projects live in `branch.data.mangaProjects` — the same array the reader and
 * publishing surfaces already read — so a Phase 6 storyboard can be published
 * unchanged. The legacy deterministic storyboard module stays intact.
 */
import crypto from 'node:crypto';
import { fail } from './security.js';
import { validateRequest } from './validation.js';
import { redactSecretText } from './knowledge.js';
import { providerChat } from './providers.js';
import { decodePng, encodePng } from './image-codec.js';
import { IMAGE_PROVIDERS, resolveImageProvider } from './image-providers.js';
import { generateImageForStory, resolveStoryReferences, imageSettingsFor } from './image-studio.js';

const uid = prefix => `${prefix}-${crypto.randomUUID()}`;
const nowIso = () => new Date().toISOString();
const clean = (value, max = 2000) => String(value ?? '').replace(/\u0000/g, '').slice(0, max).trim();
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const list = value => (Array.isArray(value) ? value : []).map(item => clean(item, 160)).filter(Boolean);
const hash = value => crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 16);

export const MANGA_ART_STYLES = {
  'Black-and-white manga': {
    id: 'Black-and-white manga', monochrome: true, mood: 'high contrast',
    palette: ['#111111', '#f4f1ea', '#8a8a86'], prompt: 'black-and-white Japanese manga, ink linework, screentone shading, dramatic contrast',
  },
  'Full-colour manga': {
    id: 'Full-colour manga', monochrome: false, mood: 'vivid',
    palette: ['#0d1b2a', '#e0c38c', '#b23a48', '#3f8f8a'], prompt: 'full-colour manga illustration, clean ink lines, cel shading',
  },
  Anime: {
    id: 'Anime', monochrome: false, mood: 'cinematic',
    palette: ['#7ea8d8', '#f2d5a0', '#f08a7a', '#2c3e60'], prompt: 'anime key visual, expressive eyes, dynamic lighting',
  },
  Webtoon: {
    id: 'Webtoon', monochrome: false, mood: 'soft',
    palette: ['#dbe7f2', '#f7c9c1', '#8e7cc3', '#30425c'], prompt: 'vertical webtoon panel, soft gradients, clean modern linework',
  },
  'Graphic novel': {
    id: 'Graphic novel', monochrome: false, mood: 'moody',
    palette: ['#20242b', '#b8a07a', '#5d6b73', '#7f3b2d'], prompt: 'graphic novel illustration, painterly ink wash, muted palette, strong shadows',
  },
  Chibi: {
    id: 'Chibi', monochrome: false, mood: 'playful',
    palette: ['#ffd6e0', '#ffe8a3', '#9ad0c2', '#6b5b95'], prompt: 'chibi manga style, oversized head, expressive simplified features, playful',
  },
};

export const MANGA_STYLE_ALIASES = {
  'Japanese manga': 'Black-and-white manga',
  'Black and white': 'Black-and-white manga',
  Grayscale: 'Black-and-white manga',
  'Full colour': 'Full-colour manga',
  Manhwa: 'Full-colour manga',
  'Western comics': 'Graphic novel',
};

export const PAGE_LAYOUTS = ['auto', '1', '2', '3', '4', '6', '9'];
export const MANGA_LAYOUTS = ['page', 'webtoon'];
export const MANGA_DIRECTIONS = ['rtl', 'ltr', 'vertical'];
export const BUBBLE_KINDS = ['speech', 'thought', 'narration', 'sfx'];
const CAMERAS = ['Wide establishing shot', 'Medium shot', 'Close-up', 'Over-the-shoulder shot', 'Low angle shot', 'Overhead shot', 'Extreme close-up', 'Two-shot'];
const PLACEMENTS = ['left foreground', 'centre midground', 'right background'];
const SFX_WORDS = /(crash|bang|slam|thud|clang|whoosh|rumble|shatter|clatter|roar|whisper|creak|snap|gasp)/i;

export function stylePreset(name) {
  const canonical = MANGA_STYLE_ALIASES[name] || name;
  return MANGA_ART_STYLES[canonical] || MANGA_ART_STYLES['Black-and-white manga'];
}

export function isMangaStyle(name) {
  return Boolean(MANGA_ART_STYLES[name] || MANGA_STYLE_ALIASES[name]);
}

const plainProse = value => String(value || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/[ \t]+/g, ' ').trim();

export function paragraphsOf(content) {
  return plainProse(content).split(/\n+/).map(item => item.trim()).filter(Boolean);
}

const sentenceSplit = text => (String(text).match(/[^.!?…]+[.!?…]+["'”’]?|[^.!?…]+$/g) || [String(text)]).map(item => item.trim()).filter(Boolean);

function resolveSource(data, options = {}) {
  const chapters = data.chapters || [];
  let chapter = null;
  let scene = null;
  let scope = 'chapter';
  let text = '';
  let paragraphRange = null;
  const freeText = typeof options.text === 'string' && options.text.trim() ? options.text : '';
  if (options.sceneId) {
    for (const candidate of chapters) {
      const found = (candidate.scenes || []).find(item => item.id === options.sceneId);
      if (found) { chapter = candidate; scene = found; break; }
    }
    if (!scene) throw fail(404, 'Scene not found.');
    scope = 'scene';
    text = freeText || scene.content || '';
  } else {
    chapter = options.chapterId ? chapters.find(item => item.id === options.chapterId) : [...chapters].sort((a, b) => a.number - b.number)[0];
    if (options.chapterId && !chapter) throw fail(404, 'Chapter not found.');
    if (!chapter && !freeText) throw fail(404, 'Chapter not found. Add prose before converting to manga.');
    text = freeText || chapter?.content || '';
  }
  const paragraphs = paragraphsOf(text);
  if (!paragraphs.length) throw fail(400, 'This source has no prose to storyboard yet.');
  const selectors = [];
  if (Array.isArray(options.selectedParagraphs) && options.selectedParagraphs.length) {
    for (const index of options.selectedParagraphs) {
      const position = Number(index) - 1;
      if (!Number.isInteger(position) || position < 0 || position >= paragraphs.length) throw fail(400, `Paragraph ${index} does not exist in this source.`);
      selectors.push(position);
    }
    scope = 'selection';
  } else if (options.paragraphStart || options.paragraphEnd) {
    const start = clamp(Number(options.paragraphStart) || 1, 1, paragraphs.length);
    const end = clamp(Number(options.paragraphEnd) || start, start, paragraphs.length);
    for (let index = start - 1; index < end; index += 1) selectors.push(index);
    scope = 'selection';
    paragraphRange = { start, end };
  }
  let selected;
  if (freeText) {
    selected = paragraphsOf(freeText);
    scope = 'selection';
  } else if (selectors.length) {
    selected = selectors.map(index => paragraphs[index]);
  } else {
    selected = paragraphs;
  }
  if (!selected.length) throw fail(400, 'Select at least one paragraph to convert.');
  const selectedText = selected.join('\n');
  return { chapter, scene, scope, text: selectedText, paragraphs: selected, paragraphRange, allParagraphs: paragraphs.length, words: selectedText.split(/\s+/).filter(Boolean).length };
}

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
  if (/ran|sprinted|dashed/.test(t)) return 'running mid-stride';
  if (/stood|waited/.test(t)) return 'standing alert';
  return 'standing alert, mid-motion';
}

function inferCamera(chunk, index, dialogueCount) {
  if (index === 0) return 'Wide establishing shot';
  if (dialogueCount) return 'Two-shot';
  if (/\b(run|chase|fight|slam|crash|explode|strike|grab)\b/i.test(chunk)) return 'Low angle shot';
  if (/\b(whisper|tears|alone|remember|silence)\b/i.test(chunk)) return 'Close-up';
  if (/\b(looked up|sky|ceiling|above|tower)\b/i.test(chunk)) return 'Overhead shot';
  return CAMERAS[index % CAMERAS.length];
}

function mentionedCharacters(source, characters) {
  const lower = source.toLowerCase();
  return characters.filter(character => lower.includes(character.name.toLowerCase()) || lower.includes(String(character.name).split(' ')[0].toLowerCase()));
}

function appearanceOf(character, data, knownIds, chapter) {
  const raw = character.profile?.appearance || character.profile?.physicalDescription || character.description || '';
  return redactSecretText(String(raw).slice(0, 220), data.secrets || [], knownIds, chapter).trim();
}

function extractDialogue(source, characters, context) {
  const dialogue = [];
  const pattern = /[“"]([^”"]{2,240})[”"]/g;
  let match;
  while ((match = pattern.exec(source)) && dialogue.length < 4) {
    const after = source.slice(match.index + match[0].length, match.index + match[0].length + 140);
    const attribution = /^[^A-Za-z]{0,4}([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+(?:said|asked|whispered|replied|murmured|called|answered|shouted)/.exec(after);
    const attributed = attribution ? characters.find(character => character.name.toLowerCase() === attribution[1].toLowerCase() || character.name.split(' ')[0].toLowerCase() === attribution[1].toLowerCase().split(' ')[0]) : null;
    const before = source.slice(Math.max(0, match.index - 160), match.index);
    const mentioned = mentionedCharacters(before, characters);
    dialogue.push({ speaker: attributed?.name || mentioned.at(-1)?.name || context.fallback || 'Unknown', text: match[1].trim().replace(/[,\s]+$/, ''), kind: 'speech' });
  }
  return dialogue;
}

function buildCharacterRefs(character, data, knownIds, chapter, index) {
  return {
    id: character.id,
    name: character.name,
    appearance: appearanceOf(character, data, knownIds, chapter),
    locked: list(character.imageLock?.attributes).filter(item => ['face', 'hair', 'eyes', 'skin', 'build', 'age', 'outfit', 'scars', 'accessories', 'palette'].includes(item)),
    referenceAssetIds: list(character.imageLock?.referenceAssetIds).slice(0, 6),
    placement: PLACEMENTS[index % PLACEMENTS.length],
  };
}

/** Split prose into 1–maxPanels visual beats without losing the ending. */
function chunkSource(text, maxPanels) {
  const sentences = sentenceSplit(text);
  if (!sentences.length) return [text];
  const count = Math.min(maxPanels, Math.max(1, sentences.length));
  const chunks = [];
  let cursor = 0;
  for (let index = 0; index < count; index += 1) {
    const remainingPanels = count - index;
    const remainingSentences = sentences.length - cursor;
    const take = Math.max(1, Math.ceil(remainingSentences / remainingPanels));
    chunks.push(sentences.slice(cursor, cursor + take).join(' '));
    cursor += take;
  }
  if (cursor < sentences.length) chunks[chunks.length - 1] = `${chunks[chunks.length - 1]} ${sentences.slice(cursor).join(' ')}`.trim();
  return chunks;
}

function panelDimensions(camera, style, layout) {
  if (layout === 'webtoon') return { width: 100, height: camera === 'Wide establishing shot' ? 360 : 300, size: camera === 'Wide establishing shot' ? 'wide' : 'auto' };
  if (camera === 'Wide establishing shot' || camera === 'Overhead shot') return { width: 100, height: 340, size: 'wide' };
  if (camera === 'Close-up' || camera === 'Extreme close-up') return { width: 46, height: 300, size: 'tall' };
  if (style.id === 'Chibi') return { width: 48, height: 280, size: 'auto' };
  return { width: 60, height: 300, size: 'auto' };
}

function composePanelPrompt(panel, project) {
  const style = stylePreset(project.style);
  const locks = (panel.characters || []).flatMap(character => (character.locked || []).map(attribute => `${character.name}: ${attribute}`)).join('; ');
  const cast = (panel.characters || []).map(character => `${character.name}${character.appearance ? ` (${character.appearance})` : ''} — ${character.placement}`).join('; ');
  return [
    `Manga panel ${panel.order}. ${panel.camera}. ${panel.description}`,
    panel.action ? `Action: ${panel.action}.` : '',
    `Setting: ${panel.background}.`,
    cast ? `Characters: ${cast}.` : '',
    locks ? `Locked visual attributes: ${locks}.` : '',
    `Art style: ${style.prompt}.`,
    'Composition leaves room for speech bubbles and captions added separately by the editor.',
    'No text, no letters, no speech bubbles, no sound effects, no watermark.',
  ].filter(Boolean).join(' ');
}

function refreshPanel(panel, project) {
  panel.dialogue ||= [];
  panel.speech = panel.dialogue;
  panel.narration = panel.dialogue.filter(item => item.kind === 'narration');
  panel.sfx = panel.dialogue.filter(item => item.kind === 'sfx');
  panel.description = clean(panel.description, 2000);
  panel.prompt = clean(panel.prompt || composePanelPrompt(panel, project), 3000);
  panel.size ||= 'auto';
  panel.bubbleSlot ||= 'auto';
  panel.panelNumber = panel.order;
  panel.width = clamp(Math.round(Number(panel.width) || 60), 20, 100);
  panel.height = clamp(Math.round(Number(panel.height) || 300), 120, 1200);
  return panel;
}

/** Deterministic storyboard analysis for a chapter/scene/selection. */
export function analyzeMangaSource(data, options = {}) {
  const style = stylePreset(options.style || 'Black-and-white manga');
  const layout = MANGA_LAYOUTS.includes(options.layout) ? options.layout : (style.id === 'Webtoon' ? 'webtoon' : 'page');
  const maxPanels = clamp(Number(options.maxPanels) || 8, 1, 24);
  const source = resolveSource(data, options);
  const characters = (data.entities || []).filter(entity => entity.type === 'Character');
  const locations = (data.entities || []).filter(entity => entity.type === 'Location');
  const chapterNumber = source.chapter?.number || 1;
  const chunks = chunkSource(source.text, maxPanels);
  let previousCast = [];
  const panels = chunks.map((chunk, index) => {
    const mentioned = mentionedCharacters(chunk, characters);
    const known = new Set(mentioned.map(character => character.id));
    const safeSource = redactSecretText(chunk, data.secrets || [], known, chapterNumber);
    const location = locations.find(entity => safeSource.toLowerCase().includes(entity.name.toLowerCase()) || safeSource.toLowerCase().includes(entity.name.replace(/^the /i, '').toLowerCase()));
    const dialogue = extractDialogue(safeSource, characters, { fallback: mentioned[0]?.name || characters[0]?.name || 'Unknown' });
    const speakerNames = new Set(dialogue.map(item => item.speaker).filter(Boolean));
    const spokenCast = characters.filter(character => speakerNames.has(character.name));
    const castOnPanel = [...new Map([...mentioned, ...spokenCast].map(character => [character.id, character])).values()];
    const expression = inferExpression(safeSource);
    const pose = inferPose(safeSource);
    const camera = inferCamera(safeSource, index, dialogue.length);
    const background = location ? `${location.name}: ${location.description || 'story location'}` : (source.scene?.title ? `${source.scene.title}: ${safeSource.slice(0, 90)}` : `${data.title || 'The story'} — ${safeSource.slice(0, 90)}`);
    const actionSentence = sentenceSplit(safeSource).find(sentence => /\b(run|chase|fight|turn|reach|grab|fall|slam|open|close|walk|step|throw|find|see|hear|shout|whisper|stand|kneel)\b/i.test(sentence)) || '';
    const onPanel = castOnPanel.length ? castOnPanel : (previousCast.length ? previousCast : characters.filter(character => mentionedCharacters(source.text, characters).some(item => item.id === character.id)));
    const panelCharacters = onPanel.slice(0, 3).map((character, position) => buildCharacterRefs(character, data, known, chapterNumber, position));
    previousCast = castOnPanel.length ? castOnPanel : previousCast;
    const extraDialogue = [];
    if (!dialogue.length && (index === 0 || index % 3 === 0)) extraDialogue.push({ speaker: '', text: clean(background, 120), kind: 'narration' });
    const sfxMatch = SFX_WORDS.exec(safeSource);
    if (sfxMatch) extraDialogue.push({ speaker: '', text: sfxMatch[1].toUpperCase(), kind: 'sfx' });
    const allDialogue = [...dialogue, ...extraDialogue].slice(0, 6);
    const cast = onPanel.length ? onPanel.map(character => character.name).join(', ') : 'the scene characters';
    const dimensions = panelDimensions(camera, style, layout);
    const panel = {
      id: uid('mpanel'), order: index + 1, panelNumber: index + 1,
      sceneDescription: `${source.scope === 'scene' ? source.scene?.title || 'Scene' : source.chapter?.title || 'Chapter'} — beat ${index + 1}: ${safeSource.slice(0, 180)}`,
      description: `${camera} of ${cast} — ${pose} (${expression}). Setting: ${background}.`,
      action: actionSentence || `${cast} ${pose}.`,
      camera, expression, pose, background,
      characters: panelCharacters,
      position: panelCharacters.map(character => `${character.name} — ${character.placement}`).join('; '),
      dialogue: allDialogue, speech: allDialogue,
      narration: allDialogue.filter(item => item.kind === 'narration'),
      sfx: allDialogue.filter(item => item.kind === 'sfx'),
      size: dimensions.size, width: dimensions.width, height: dimensions.height,
      bubbleSlot: 'auto', source: safeSource.slice(0, 700),
      image: '', imageId: '', prompt: '', seed: null, regenCount: 0,
    };
    panel.prompt = composePanelPrompt(panel, { style: style.id });
    return panel;
  });
  const consistencyRefs = [...new Map(panels.flatMap(panel => panel.characters).map(character => [character.id, character])).values()];
  const analysis = {
    scope: source.scope, chapterId: source.chapter?.id || null, chapterNumber,
    sceneId: source.scene?.id || null, sceneTitle: source.scene?.title || null,
    paragraphRange: source.paragraphRange, totalParagraphs: source.allParagraphs,
    words: source.words, panels: panels.length,
    sceneSummary: `${source.scope === 'selection' ? 'Selected paragraphs from' : source.scope === 'scene' ? 'Scene' : 'Chapter'} ${source.chapter?.number || ''}${source.chapter?.title ? ` “${source.chapter.title}”` : ''}: ${sentenceSplit(source.text).slice(0, 2).join(' ').slice(0, 280)}`,
    setting: panels[0]?.background || 'the current story location',
    mood: style.mood,
    characters: consistencyRefs.map(character => character.name),
    locations: [...new Set(panels.map(panel => panel.background))],
    actionBeats: panels.map(panel => panel.action),
    dialogueLines: panels.reduce((sum, panel) => sum + (panel.dialogue || []).length, 0),
    engine: 'local',
    notes: [],
  };
  return { source, style, layout, panels, analysis, consistencyRefs };
}

const sanitizeDialogue = items => (Array.isArray(items) ? items : []).filter(item => item && typeof item === 'object').slice(0, 6).map(item => ({
  speaker: clean(item.speaker || '', 80),
  text: clean(item.text || '', 500),
  kind: BUBBLE_KINDS.includes(item.kind) ? item.kind : 'speech',
})).filter(item => item.text);

function mergeAiPanels(deterministic, aiPanels) {
  if (!Array.isArray(aiPanels) || !aiPanels.length) return null;
  return deterministic.map((base, index) => {
    const candidate = aiPanels[index] || aiPanels[aiPanels.length - 1] || {};
    const dialogue = sanitizeDialogue(candidate.dialogue || candidate.speech);
    return {
      ...base,
      sceneDescription: clean(candidate.sceneDescription || candidate.scene || base.sceneDescription, 1200),
      description: clean(candidate.description || candidate.visual || base.description, 2000),
      action: clean(candidate.action || base.action, 600),
      camera: clean(candidate.camera || base.camera, 80),
      expression: clean(candidate.expression || base.expression, 120),
      pose: clean(candidate.pose || base.pose, 120),
      background: clean(candidate.background || base.background, 600),
      dialogue: dialogue.length ? dialogue : base.dialogue,
      speech: dialogue.length ? dialogue : base.speech,
      prompt: '',
    };
  });
}

/** Ask the configured text provider for a richer analysis; fall back safely. */
export async function enrichWithProvider(result, data, options = {}) {
  if (options.mode === 'local') return result;
  try {
    const characters = (data.entities || []).filter(entity => entity.type === 'Character').slice(0, 10).map(character => `${character.name}: ${character.description || ''}`).join('\n');
    const chat = typeof options.chat === 'function' ? options.chat : providerChat;
    const reply = await chat([
      { role: 'system', content: 'You are a manga editor. Convert prose into a storyboard. Return JSON only: {"sceneSummary":"…","mood":"…","panels":[{"sceneDescription":"…","description":"…","action":"…","camera":"Wide establishing shot|Medium shot|Close-up|Two-shot|Low angle shot|Overhead shot","expression":"…","pose":"…","background":"…","dialogue":[{"speaker":"…","text":"…","kind":"speech|thought|narration|sfx"}]}]}. Never include private secrets. Keep character descriptions consistent.' },
      { role: 'user', content: `Art style: ${result.style.id}\nCharacters:\n${characters}\nProse:\n${result.panels.map(panel => panel.source).join('\n')}\nReturn exactly ${result.panels.length} panels in order.` },
    ], { temperature: 0.3, secrets: (data.secrets || []).map(secret => secret.description || '') });
    const text = String(reply || '');
    const block = /\{[\s\S]*\}/.exec(text);
    if (!block) throw new Error('The provider did not return storyboard JSON.');
    const parsed = JSON.parse(block[0]);
    const merged = mergeAiPanels(result.panels, parsed.panels);
    if (!merged) throw new Error('The provider returned no panels.');
    result.panels = merged.map((panel, index) => {
      panel.order = index + 1;
      panel.narration = panel.dialogue.filter(item => item.kind === 'narration');
      panel.sfx = panel.dialogue.filter(item => item.kind === 'sfx');
      panel.prompt = composePanelPrompt(panel, { style: result.style.id });
      panel.speech = panel.dialogue;
      return panel;
    });
    result.analysis.sceneSummary = clean(parsed.sceneSummary || result.analysis.sceneSummary, 600);
    result.analysis.mood = clean(parsed.mood || result.analysis.mood, 80);
    result.analysis.engine = 'ai';
    result.analysis.notes.push('Panels refined by the configured text provider.');
  } catch (error) {
    result.analysis.engine = 'local-fallback';
    result.analysis.notes.push('No AI text provider refined this storyboard, so Inkverse used its deterministic scene analysis. Review the panels before publishing.');
  }
  return result;
}

function findProject(projects, id) {
  const project = projects.find(item => item.id === id);
  if (!project) throw fail(404, 'Manga project not found.');
  return project;
}

function findPanel(project, id) {
  const panel = (project.panels || []).find(item => item.id === id);
  if (!panel) throw fail(404, 'Panel not found.');
  return panel;
}

function touch(store, novel) {
  novel.updated = nowIso();
  store.save();
}

function publicProject(project) {
  return {
    ...project,
    panelCount: project.panels?.length || 0,
    illustrated: (project.panels || []).filter(panel => panel.image).length,
  };
}

function validateBubbles(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 8) throw fail(400, 'Panels can carry up to eight dialogue, narration or SFX bubbles.');
  return value.map(item => {
    if (!item || typeof item !== 'object') throw fail(400, 'Each bubble needs a kind and text.');
    const kind = item.kind || 'speech';
    if (!BUBBLE_KINDS.includes(kind)) throw fail(400, `Bubble type must be one of: ${BUBBLE_KINDS.join(', ')}.`);
    const text = clean(item.text, 500);
    if (!text) throw fail(400, 'Bubble text cannot be empty.');
    return { speaker: clean(item.speaker || '', 80), text, kind };
  });
}

function grayscalePng(buffer) {
  const decoded = decodePng(buffer);
  const rgba = Buffer.from(decoded.rgba);
  for (let offset = 0; offset < rgba.length; offset += 4) {
    const value = Math.round(rgba[offset] * 0.299 + rgba[offset + 1] * 0.587 + rgba[offset + 2] * 0.114);
    rgba[offset] = value; rgba[offset + 1] = value; rgba[offset + 2] = value;
  }
  return encodePng(rgba, decoded.width, decoded.height);
}

async function illustratePanel({ store, storage, novel, branch, project, panel, body = {}, identity }) {
  const style = stylePreset(project.style);
  // Resolve locks from the current character records so panels created before
  // an image-lock (or copied from an older storyboard) still inherit it.
  const currentCharacters = (branch.data.entities || []).filter(entity => entity.type === 'Character');
  panel.characters = (panel.characters || []).map((reference, position) => {
    const current = currentCharacters.find(character => character.id === reference.id);
    return current ? buildCharacterRefs(current, branch.data, new Set([current.id]), project.chapterNumber || 1, position) : reference;
  });
  const referenceIds = [...new Set([
    ...(panel.characters || []).flatMap(character => character.referenceAssetIds || []),
    ...(body.referenceAssetIds || []),
  ])].slice(0, 6);
  const references = await resolveStoryReferences(store, storage, novel, branch.data, referenceIds);
  const settings = imageSettingsFor(store, identity);
  const requestedProvider = body.provider && IMAGE_PROVIDERS.some(item => item.id === body.provider) ? body.provider : '';
  const provider = resolveImageProvider(requestedProvider ? { ...settings, provider: requestedProvider } : settings, process.env);
  const seed = Number.isFinite(Number(body.seed)) ? Number(body.seed) : Math.floor(Math.random() * 1_000_000_000);
  const size = panel.size === 'wide' ? '1280x720' : panel.size === 'tall' ? '768x1024' : '1024x1024';
  const [width, height] = size.split('x').map(Number);
  const prompt = `${composePanelPrompt(panel, project)} ${style.prompt}.`;
  const request = {
    prompt, negative: 'text, letters, words, watermark, speech bubbles, sound effects, blurry, deformed, extra limbs',
    width, height, seed, palette: style.palette, mood: panel.expression || style.mood, genre: style.id,
    accentText: `${panel.background} ${style.mood}`, figures: (panel.characters || []).length || 1,
    reference: references.find(item => item.buffer) || null,
  };
  let result;
  try {
    result = await generateImageForStory({
      store, storage, novel, identity, recipe: {
        kind: 'panel', name: `Panel ${panel.order} — ${project.title}`, chapterId: project.chapterId, sceneId: project.sceneId,
        width, height, palette: style.palette, mood: panel.expression || style.mood, genre: style.id,
        characterIds: (panel.characters || []).map(character => character.id), panelId: panel.id, projectId: project.id,
      },
      request, provider: requestedProvider || undefined, references,
      consistency: {
        projectId: project.id, panelId: panel.id, style: style.id,
        characterNames: (panel.characters || []).map(character => character.name),
        locked: (panel.characters || []).flatMap(character => character.locked || []),
        references: references.map(item => ({ id: item.id, name: item.name })),
        promptHash: hash(prompt),
      },
    });
  } catch (error) {
    throw Object.assign(error, { status: error.status || 502 });
  }
  let buffer = null;
  if (style.monochrome && provider.id === 'local') {
    const file = (store.data.files || []).find(item => item.id === result.image.fileId);
    if (file) {
      buffer = grayscalePng(await storage.get(file.storageKey));
      await storage.put(file.storageKey, buffer);
      file.size = buffer.length;
      result.image.bytes = buffer.length;
    }
  }
  panel.image = `/api/files/${result.image.fileId}`;
  panel.imageId = result.image.id;
  panel.fileId = result.image.fileId;
  panel.seed = seed;
  panel.provider = provider.id;
  panel.model = result.model;
  panel.width = clamp(panel.width, 20, 100);
  panel.illustratedAt = nowIso();
  panel.consistency = result.image.consistency;
  panel.monochrome = style.monochrome;
  panel.imageWidth = width;
  panel.imageHeight = height;
  project.updated = nowIso();
  store.save();
  return { panel, image: result.image, provider: provider.id, seed };
}

export function attachMangaStudio(app, store, storage) {
  const route = fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);
  const scoped = req => {
    const novel = store.novel(req.params.id);
    const branch = store.branch(novel, req.body?.branchId || req.query.branchId);
    branch.data.mangaProjects ||= [];
    return { novel, branch };
  };

  app.get('/api/novels/:id/manga-studio/sources', route((req, res) => {
    const { branch } = scoped(req);
    const chapters = (branch.data.chapters || []).map(chapter => ({
      id: chapter.id, number: chapter.number, title: chapter.title,
      paragraphs: paragraphsOf(chapter.content).map((paragraph, index) => ({ index: index + 1, preview: paragraph.slice(0, 140) })),
      scenes: (chapter.scenes || []).map(scene => ({ id: scene.id, title: scene.title || `Scene ${scene.order || ''}`.trim(), paragraphCount: paragraphsOf(scene.content).length, paragraphs: paragraphsOf(scene.content).map((paragraph, index) => ({ index: index + 1, preview: paragraph.slice(0, 140) })) })),
    }));
    res.json({ chapters, styles: Object.keys(MANGA_ART_STYLES), layouts: MANGA_LAYOUTS, pageLayouts: PAGE_LAYOUTS, directions: MANGA_DIRECTIONS, bubbleKinds: BUBBLE_KINDS });
  }));

  app.post('/api/novels/:id/manga-studio/analyze', route(async (req, res) => {
    const { branch } = scoped(req);
    const body = req.body || {};
    const result = analyzeMangaSource(branch.data, { ...body, style: body.style, layout: body.layout, maxPanels: body.maxPanels });
    await enrichWithProvider(result, branch.data, { mode: body.mode || 'auto' });
    result.analysis.sceneSummary = clean(result.analysis.sceneSummary, 600);
    res.json({ analysis: result.analysis, panels: result.panels, style: result.style.id, layout: result.layout, consistencyRefs: result.consistencyRefs, sources: { chapterId: result.source.chapter?.id || null, sceneId: result.source.scene?.id || null, scope: result.source.scope } });
  }));

  app.get('/api/novels/:id/manga-studio/projects', route((req, res) => {
    const { branch } = scoped(req);
    res.json({ projects: branch.data.mangaProjects.filter(project => project.phase === 6 || project.analysis).map(publicProject) });
  }));

  app.post('/api/novels/:id/manga-studio/projects', route(async (req, res) => {
    const { novel, branch } = scoped(req);
    const body = req.body || {};
    const result = analyzeMangaSource(branch.data, { ...body });
    await enrichWithProvider(result, branch.data, { mode: body.mode || 'auto' });
    const title = clean(body.title, 120) || `${result.source.scene?.title || result.source.chapter?.title || 'Untitled'} — manga storyboard`;
    const project = {
      id: uid('manga'), phase: 6,
      title,
      chapterId: result.source.chapter?.id || null,
      chapterNumber: result.source.chapter?.number || 1,
      sceneId: result.source.scene?.id || null,
      source: { scope: result.source.scope, chapterId: result.source.chapter?.id || null, sceneId: result.source.scene?.id || null, paragraphRange: result.source.paragraphRange, paragraphs: result.source.paragraphs.length, words: result.source.words },
      style: result.style.id, artStyle: result.style.id, monochrome: result.style.monochrome,
      layout: result.layout, pageLayout: PAGE_LAYOUTS.includes(body.pageLayout) ? body.pageLayout : 'auto',
      readingDirection: result.layout === 'webtoon' ? 'vertical' : 'rtl',
      pageBackground: result.style.monochrome ? '#f4f1ea' : '#f8f5ef',
      analysis: result.analysis,
      consistencyRefs: result.consistencyRefs,
      panels: result.panels,
      publication: { published: false, publishedAt: null, synopsis: '' },
      created: nowIso(), updated: nowIso(),
    };
    branch.data.mangaProjects.push(project);
    touch(store, novel);
    res.status(201).json({ project: publicProject(project) });
  }));

  app.get('/api/novels/:id/manga-studio/projects/:projectId', route((req, res) => {
    const { branch } = scoped(req);
    res.json({ project: publicProject(findProject(branch.data.mangaProjects, req.params.projectId)) });
  }));

  app.patch('/api/novels/:id/manga-studio/projects/:projectId', route((req, res) => {
    const { novel, branch } = scoped(req);
    const project = findProject(branch.data.mangaProjects, req.params.projectId);
    const body = req.body || {};
    if (body.title !== undefined) project.title = clean(body.title, 120) || project.title;
    if (body.style !== undefined) {
      const style = stylePreset(body.style);
      project.style = style.id; project.artStyle = style.id; project.monochrome = style.monochrome;
      project.panels = (project.panels || []).map(panel => { panel.prompt = composePanelPrompt(panel, project); return panel; });
    }
    if (body.layout !== undefined) {
      project.layout = body.layout;
      project.readingDirection = body.layout === 'webtoon' ? 'vertical' : (project.readingDirection === 'vertical' ? 'rtl' : project.readingDirection);
    }
    if (body.pageLayout !== undefined) project.pageLayout = body.pageLayout;
    if (body.readingDirection !== undefined) project.readingDirection = body.readingDirection;
    if (body.synopsis !== undefined) { project.publication ||= { published: false, publishedAt: null, synopsis: '' }; project.publication.synopsis = clean(body.synopsis, 2000); }
    if (body.pageBackground !== undefined) project.pageBackground = clean(body.pageBackground, 20) || project.pageBackground;
    project.updated = nowIso();
    touch(store, novel);
    res.json({ project: publicProject(project) });
  }));

  app.post('/api/novels/:id/manga-studio/projects/:projectId/panels', route((req, res) => {
    const { novel, branch } = scoped(req);
    const project = findProject(branch.data.mangaProjects, req.params.projectId);
    const body = req.body || {};
    const index = body.afterPanelId ? Math.max(0, project.panels.findIndex(panel => panel.id === body.afterPanelId) + 1) : project.panels.length;
    if (body.afterPanelId && index === 0) throw fail(404, 'Panel not found.');
    const panel = refreshPanel({
      id: uid('mpanel'), order: index + 1,
      sceneDescription: 'New beat', description: clean(body.description, 2000) || 'New panel — describe the visual.',
      action: '', camera: 'Medium shot', expression: 'neutral', pose: 'standing alert', background: project.analysis?.setting || 'the current story location',
      characters: [], position: '', dialogue: [], speech: [], narration: [], sfx: [],
      size: 'auto', width: 60, height: 300, bubbleSlot: 'auto', source: '', image: '', prompt: '', seed: null, regenCount: 0,
    }, project);
    panel.prompt = composePanelPrompt(panel, project);
    project.panels.splice(index, 0, panel);
    project.panels.forEach((item, position) => { item.order = position + 1; item.panelNumber = position + 1; });
    project.updated = nowIso();
    touch(store, novel);
    res.status(201).json({ project: publicProject(project), panel });
  }));

  app.patch('/api/novels/:id/manga-studio/projects/:projectId/panels/:panelId', route((req, res) => {
    const { novel, branch } = scoped(req);
    const project = findProject(branch.data.mangaProjects, req.params.projectId);
    const panel = findPanel(project, req.params.panelId);
    const body = req.body || {};
    for (const key of ['sceneDescription', 'description', 'action', 'camera', 'expression', 'pose', 'background', 'bubbleSlot']) {
      if (body[key] !== undefined) panel[key] = clean(body[key], key === 'background' ? 600 : 2000);
    }
    if (body.width !== undefined) panel.width = clamp(Math.round(Number(body.width)), 20, 100);
    if (body.height !== undefined) panel.height = clamp(Math.round(Number(body.height)), 120, 1200);
    if (body.size !== undefined) { if (!['auto', 'wide', 'tall', 'full'].includes(body.size)) throw fail(400, 'Choose a supported panel size.'); panel.size = body.size; }
    if (body.bubbleSlot !== undefined) { if (!['auto', 'left', 'right', 'top', 'bottom'].includes(body.bubbleSlot)) throw fail(400, 'Choose a supported bubble position.'); panel.bubbleSlot = body.bubbleSlot; }
    const bubbles = validateBubbles(body.dialogue !== undefined ? body.dialogue : body.speech);
    if (bubbles) { panel.dialogue = bubbles; panel.speech = bubbles; }
    if (body.characterIds !== undefined) {
      const characters = (branch.data.entities || []).filter(entity => entity.type === 'Character');
      panel.characters = list(body.characterIds).map((id, position) => {
        const character = characters.find(item => item.id === id);
        if (!character) throw fail(404, 'Character not found.');
        return buildCharacterRefs(character, branch.data, new Set([id]), project.chapterNumber || 1, position);
      });
    }
    if (body.image !== undefined) {
      if (typeof body.image !== 'string' || (body.image && !/^(data:image\/|https?:\/\/|\/api\/files\/|\/assets\/)/.test(body.image))) throw fail(400, 'Provide an image URL or data URL.');
      panel.image = clean(body.image, 4_500_000);
      panel.imageId = body.imageId || panel.imageId || '';
    }
    if (body.prompt !== undefined) panel.prompt = clean(body.prompt, 3000);
    else panel.prompt = composePanelPrompt(panel, project);
    if (body.seed !== undefined) panel.seed = Number(body.seed) || null;
    refreshPanel(panel, project);
    project.updated = nowIso();
    touch(store, novel);
    res.json({ project: publicProject(project), panel });
  }));

  app.delete('/api/novels/:id/manga-studio/projects/:projectId/panels/:panelId', route((req, res) => {
    const { novel, branch } = scoped(req);
    const project = findProject(branch.data.mangaProjects, req.params.projectId);
    findPanel(project, req.params.panelId);
    store.backup();
    project.panels = project.panels.filter(panel => panel.id !== req.params.panelId).map((panel, index) => ({ ...panel, order: index + 1, panelNumber: index + 1 }));
    project.updated = nowIso();
    touch(store, novel);
    res.json({ project: publicProject(project) });
  }));

  app.post('/api/novels/:id/manga-studio/projects/:projectId/reorder', route((req, res) => {
    const { novel, branch } = scoped(req);
    const project = findProject(branch.data.mangaProjects, req.params.projectId);
    const ids = req.body?.panelIds;
    if (!Array.isArray(ids) || ids.length !== project.panels.length || new Set(ids).size !== ids.length || ids.some(id => !project.panels.some(panel => panel.id === id))) throw fail(400, 'Send every panel id exactly once, in the new order.');
    project.panels = ids.map((id, index) => ({ ...project.panels.find(panel => panel.id === id), order: index + 1, panelNumber: index + 1 }));
    project.updated = nowIso();
    touch(store, novel);
    res.json({ project: publicProject(project) });
  }));

  app.post('/api/novels/:id/manga-studio/projects/:projectId/panels/:panelId/regenerate', route(async (req, res) => {
    const { novel, branch } = scoped(req);
    const project = findProject(branch.data.mangaProjects, req.params.projectId);
    const panel = findPanel(project, req.params.panelId);
    const body = req.body || {};
    const next = (panel.regenCount || 0) + 1;
    panel.camera = CAMERAS[(CAMERAS.indexOf(panel.camera) + 1 + (next % 2)) % CAMERAS.length];
    panel.expression = ['tense and determined', 'quietly afraid', 'resolute', 'shocked', 'sorrowful', 'hopeful', 'angry', 'guarded'][next % 8];
    panel.pose = ['standing alert, mid-motion', 'turning toward the sound', 'reaching out a hand', 'kneeling beside the threshold', 'stepping back from the doorway'][next % 5];
    panel.regenCount = next;
    panel.description = `${panel.camera} of ${(panel.characters || []).map(character => character.name).join(', ') || 'the scene characters'} — ${panel.pose} (${panel.expression}). Setting: ${panel.background}.`;
    panel.prompt = composePanelPrompt(panel, project);
    panel.image = ''; panel.imageId = ''; panel.seed = null; panel.illustratedAt = null; panel.consistency = null;
    project.updated = nowIso();
    let illustrated = null;
    if (body.illustrate === true) illustrated = await illustratePanel({ store, storage, novel, branch, project, panel, body, identity: req.inkverseAuth?.identity || 'local' });
    touch(store, novel);
    res.json({ project: publicProject(project), panel, illustrated: Boolean(illustrated) });
  }));

  app.post('/api/novels/:id/manga-studio/projects/:projectId/panels/:panelId/illustrate', route(async (req, res) => {
    const { novel, branch } = scoped(req);
    const project = findProject(branch.data.mangaProjects, req.params.projectId);
    const panel = findPanel(project, req.params.panelId);
    const illustrated = await illustratePanel({ store, storage, novel, branch, project, panel, body: req.body || {}, identity: req.inkverseAuth?.identity || 'local' });
    touch(store, novel);
    res.json({ project: publicProject(project), panel, provider: illustrated.provider, seed: illustrated.seed });
  }));

  app.post('/api/novels/:id/manga-studio/projects/:projectId/publish', route((req, res) => {
    const { novel, branch } = scoped(req);
    const project = findProject(branch.data.mangaProjects, req.params.projectId);
    const body = req.body || {};
    if (typeof body.published !== 'boolean') throw fail(400, 'Choose whether this manga chapter is published.');
    if (body.published === true) {
      if (!(project.panels || []).some(panel => panel.image)) throw fail(400, 'Illustrate at least one panel before publishing this manga chapter.');
      if (!['public', 'unlisted'].includes(novel.publication?.visibility)) throw fail(400, 'Publish the story itself (public or unlisted) before publishing its manga.');
    }
    project.publication ||= { published: false, publishedAt: null, synopsis: '' };
    project.publication.published = body.published;
    if (body.synopsis !== undefined) project.publication.synopsis = clean(body.synopsis, 2000);
    if (body.readingDirection !== undefined) project.readingDirection = body.readingDirection;
    if (body.published && !project.publication.publishedAt) project.publication.publishedAt = nowIso();
    for (const panel of project.panels || []) {
      if (!panel.fileId) continue;
      const file = (store.data.files || []).find(item => item.id === panel.fileId);
      if (file) file.public = body.published === true;
    }
    project.updated = nowIso();
    touch(store, novel);
    res.json({ project: publicProject(project), publication: project.publication });
  }));
}

export { composePanelPrompt, grayscalePng, resolveSource };
