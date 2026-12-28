/**
 * Phase 5 — AI image generation studio.
 *
 * One place for cover art, character art, scene illustrations, uploads and
 * derived edits (crop, resize, variations, background changes), backed by a
 * provider-agnostic engine (ComfyUI, OpenAI-compatible, built-in renderer),
 * a persisted job queue with retries/cancellation, per-account storage quotas
 * and asset management.
 *
 * Design rules enforced here:
 *   • No single hardcoded provider: adapters are resolved from per-account
 *     settings, with editable ComfyUI workflow templates and model choices.
 *   • Artwork never contains title/author text. Typography travels as editable
 *     metadata on the image and on the cover asset.
 *   • Character identity is steered by locked attributes, reference images and
 *     the character lock snapshot; the recipe and its references are recorded
 *     on every generated image so it can be reproduced.
 *   • Generation runs in the background: requests return a job immediately and
 *     the author can watch, cancel or retry it.
 */
import crypto from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import { fail } from './security.js';
import { validateRequest } from './validation.js';
import { createStorage, detectImageMime } from './storage.js';
import { decodePng, encodePng, cropRgba, resizeRgba, paletteOf } from './image-codec.js';
import {
  IMAGE_PROVIDERS, defaultComfyWorkflow, publicProviderStatus, resolveImageProvider,
  generateComfy, generateOpenAi, generateLocal, listImageModels,
} from './image-providers.js';

const makeRoute = store => fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);
const uid = prefix => `${prefix}-${crypto.randomUUID()}`;
const nowIso = () => new Date().toISOString();
const clean = (value, max = 2000) => String(value ?? '').replace(/\u0000/g, '').slice(0, max).trim();
const list = value => (Array.isArray(value) ? value : []).map(item => clean(item, 160)).filter(Boolean);

export const IMAGE_KINDS = ['cover', 'character', 'scene', 'upload', 'derived'];
export const CHARACTER_VIEWS = ['portrait', 'full-body', 'sheet', 'expressions', 'clothing', 'pose'];
export const LOCKABLE_ATTRIBUTES = ['face', 'hair', 'eyes', 'skin', 'build', 'age', 'outfit', 'scars', 'accessories', 'palette'];
export const SIZE_PRESETS = ['1024x1536', '1536x1024', '1024x1024', '768x1024', '512x768', '1280x720'];
const DEFAULT_NEGATIVE = 'text, letters, words, watermark, signature, logo, low quality, blurry, deformed, extra limbs';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGES_PER_NOVEL = 400;
const MAX_JOBS = 120;

/* ------------------------------------------------------------- settings */

export function imageSettingsFor(store, identity) {
  store.data.imageSettings ||= {};
  return store.data.imageSettings[identity] || {};
}

export function saveImageSettings(store, identity, body) {
  store.data.imageSettings ||= {};
  const current = store.data.imageSettings[identity] || {};
  const next = { ...current };
  if (body.provider !== undefined) next.provider = body.provider;
  if (body.retries !== undefined) next.retries = Math.max(0, Math.min(3, Number(body.retries) || 0));
  for (const provider of ['comfyui', 'openai']) {
    if (!body[provider]) continue;
    const incoming = body[provider];
    const merged = { ...(current[provider] || {}) };
    for (const key of ['baseUrl', 'checkpoint', 'model', 'workflow', 'sampler', 'negative']) if (incoming[key] !== undefined) merged[key] = clean(incoming[key], key === 'workflow' ? 120000 : 500);
    for (const key of ['steps', 'cfg', 'denoise']) if (incoming[key] !== undefined) merged[key] = Number(incoming[key]);
    if (provider === 'comfyui' && merged.workflow) {
      // Validate now so a broken template cannot poison every later job.
      try { JSON.parse(merged.workflow); } catch { throw fail(400, 'The ComfyUI workflow must be valid JSON.'); }
    }
    next[provider] = merged;
  }
  next.updated = nowIso();
  store.data.imageSettings[identity] = next;
  store.save();
  return publicProviderStatus(next, process.env);
}

/* -------------------------------------------------------------- recipes */

const sizeOf = (size, fallback) => {
  const chosen = SIZE_PRESETS.includes(size) ? size : fallback;
  const [width, height] = chosen.split('x').map(Number);
  return { width, height, size: chosen };
};

const appearanceOf = character => [
  character.profile?.appearance, character.profile?.physicalDescription, character.identity?.appearance,
  character.description,
].filter(Boolean).join(' ').trim();

const colourWordsOf = character => {
  const text = appearanceOf(character).toLowerCase();
  const hair = /(black|raven|brown|auburn|red|ginger|blond|blonde|golden|grey|gray|silver|white)\s+(hair|mane|locks|ponytail|braid)/.exec(text)?.[1];
  const eyes = /(green|blue|brown|hazel|grey|gray|amber|violet|gold)\s+eyes?/.exec(text)?.[1];
  if (hair || eyes) return { hair, eyes };
  const design = null; // design colours come from locks when available
  return { hair, eyes, design };
};

export function coverRecipe(body) {
  const { width, height, size } = sizeOf(body.size, '1024x1536');
  return {
    kind: 'cover', size, width, height,
    title: clean(body.title, 160), author: clean(body.author, 120), genre: clean(body.genre, 80),
    synopsis: clean(body.synopsis, 3000), mainCharacter: clean(body.mainCharacter, 600),
    environment: clean(body.environment, 600), artStyle: clean(body.artStyle, 120),
    palette: list(body.palette).slice(0, 8), mood: clean(body.mood, 60),
    typography: { title: clean(body.title, 160), author: clean(body.author, 120), visible: true, font: 'serif', position: 'top', colour: '#f6efe2' },
  };
}

export function characterRecipe(body, context = {}) {
  const { width, height, size } = sizeOf(body.size, context.view === 'portrait' ? '768x1024' : '1024x1024');
  const character = context.character || null;
  return {
    kind: 'character', view: CHARACTER_VIEWS.includes(body.view) ? body.view : 'portrait', size, width, height,
    characterId: clean(body.characterId, 120), characterName: character?.name || '',
    outfit: clean(body.outfit, 400), expression: clean(body.expression, 200), pose: clean(body.pose, 200),
    artStyle: clean(body.artStyle, 120), palette: list(body.palette).slice(0, 8), mood: clean(body.mood, 60),
    referenceAssetIds: list(body.referenceAssetIds).slice(0, 6),
    lockAttributes: list(body.lockAttributes).filter(item => LOCKABLE_ATTRIBUTES.includes(item)).slice(0, 10),
  };
}

export function sceneRecipe(body, context = {}) {
  const { width, height, size } = sizeOf(body.size, '1536x1024');
  return {
    kind: 'scene', size, width, height,
    chapterId: clean(body.chapterId, 120), sceneId: clean(body.sceneId, 120),
    text: clean(body.text, 4000), locationId: clean(body.locationId, 120),
    characterIds: list(body.characterIds).slice(0, 6),
    artStyle: clean(body.artStyle, 120), palette: list(body.palette).slice(0, 8), mood: clean(body.mood, 60),
    environment: clean(body.environment, 400),
    excerpt: context.excerpt || '',
  };
}

function buildCoverPrompt(recipe) {
  const parts = [
    `Book cover artwork${recipe.title ? ` for “${recipe.title}”` : ''}${recipe.author ? ` by ${recipe.author}` : ''}.`,
    recipe.genre ? `Genre: ${recipe.genre}.` : '',
    recipe.synopsis ? `Story synopsis: ${recipe.synopsis}` : '',
    recipe.mainCharacter ? `Main character: ${recipe.mainCharacter}` : '',
    recipe.environment ? `Environment: ${recipe.environment}` : '',
    recipe.artStyle ? `Art style: ${recipe.artStyle}.` : 'Art style: cinematic painted illustration.',
    recipe.palette.length ? `Colour palette: ${recipe.palette.join(', ')}.` : '',
    recipe.mood ? `Mood: ${recipe.mood}.` : '',
    'Composition: single striking cover illustration with breathing room in the upper third for a separate typography overlay. No text, letters, titles, author names, watermarks or logos.',
  ];
  return parts.filter(Boolean).join(' ');
}

function buildCharacterPrompt(recipe, context) {
  const character = context.character;
  const locked = recipe.lockAttributes.length ? `Locked attributes that must not change: ${recipe.lockAttributes.join(', ')}.` : '';
  const viewLine = {
    portrait: 'Head-and-shoulders character portrait, three-quarter view.',
    'full-body': 'Full-body character illustration, standing, head to feet visible.',
    sheet: 'Character model sheet laid out as four consistent views of the same figure.',
    expressions: 'Expression sheet with six clearly different facial expressions of the same face.',
    clothing: 'Clothing variation sheet showing two rows of outfits on the same body.',
    pose: 'Dynamic full-body pose study of the same character.',
  }[recipe.view];
  const referenceLine = context.references.length
    ? `Use the attached reference images for identity: ${context.references.map(item => item.name || item.id).join(', ')}.`
    : 'No reference image attached: follow the written description exactly.';
  return [
    `${viewLine} Character: ${character?.name || recipe.characterName || 'unnamed character'}.`,
    appearanceOf(character) ? `Canonical appearance: ${appearanceOf(character)}` : '',
    character?.role ? `Role: ${character.role}.` : '',
    colourWordsOf(character).hair ? `Hair colour: ${colourWordsOf(character).hair}.` : '',
    colourWordsOf(character).eyes ? `Eye colour: ${colourWordsOf(character).eyes}.` : '',
    recipe.outfit ? `Clothing: ${recipe.outfit}.` : '',
    recipe.expression ? `Expression: ${recipe.expression}.` : '',
    recipe.pose ? `Pose: ${recipe.pose}.` : '',
    recipe.artStyle ? `Art style: ${recipe.artStyle}.` : 'Art style: polished character concept art.',
    recipe.palette.length ? `Colour palette: ${recipe.palette.join(', ')}.` : '',
    recipe.mood ? `Mood: ${recipe.mood}.` : '',
    recipe.backgroundOf && recipe.environment ? `Replace the background with: ${recipe.environment}.` : '',
    locked,
    referenceLine,
    'Keep the character identical across images. No text, letters, labels, watermarks or logos.',
  ].filter(Boolean).join(' ');
}

function buildScenePrompt(recipe, context) {
  const location = context.location;
  const names = context.characters.map(character => character.name).filter(Boolean);
  return [
    'Story scene illustration.',
    recipe.excerpt ? `Scene: ${recipe.excerpt}` : recipe.text ? `Scene: ${recipe.text}` : '',
    location ? `Location: ${location.name}${location.description ? ` — ${location.description}` : ''}.` : recipe.environment ? `Environment: ${recipe.environment}.` : '',
    names.length ? `Characters present: ${names.join(', ')}.` : '',
    recipe.artStyle ? `Art style: ${recipe.artStyle}.` : 'Art style: cinematic painted illustration.',
    recipe.palette.length ? `Colour palette: ${recipe.palette.join(', ')}.` : '',
    recipe.mood ? `Mood: ${recipe.mood}.` : '',
    'No text, letters, speech bubbles, watermarks or logos.',
  ].filter(Boolean).join(' ');
}

/* --------------------------------------------------------------- storage */

const imageFilesOf = (store, identity) => (store.data.files || []).filter(file => file.category === 'image' && file.ownerId === identity);
const bytesOf = (store, identity) => imageFilesOf(store, identity).reduce((sum, file) => sum + (Number(file.size) || 0), 0);
const quotaBytes = (env = process.env) => Math.max(8, Number(env.INKVERSE_IMAGE_QUOTA_MB) || 512) * 1024 * 1024;

export function storageSummary(store, identity, env = process.env) {
  const files = imageFilesOf(store, identity);
  const used = files.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
  const limit = quotaBytes(env);
  const images = (store.data.novels || []).flatMap(novel => (novel.imageAssets || []).filter(image => image.ownerId === identity));
  return {
    images: images.length, files: files.length, bytes: used, limitBytes: limit,
    remainingBytes: Math.max(0, limit - used), percent: limit ? Math.round((used / limit) * 100) : 0,
    provider: resolveImageProvider(imageSettingsFor(store, identity), env).id,
  };
}

async function removeStoredImage(store, storage, image) {
  const file = (store.data.files || []).find(item => item.id === image.fileId);
  if (file) {
    await storage.delete(file.storageKey).catch(() => {});
    store.data.files = store.data.files.filter(item => item.id !== file.id);
  }
}

/* ------------------------------------------------- reusable generation */

/** Read a reference image from a data URL or a stored file (used by other studios). */
export async function readReferenceBuffer(store, storage, source) {
  if (!source) return null;
  if (typeof source === 'string' && source.startsWith('data:image/')) {
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(source);
    if (!match) return null;
    const buffer = Buffer.from(match[2], 'base64');
    return buffer.length && buffer.length <= MAX_IMAGE_BYTES ? { buffer, mime: `image/${match[1]}` } : null;
  }
  if (typeof source === 'string' && source.startsWith('/api/files/')) {
    const fileId = source.slice('/api/files/'.length);
    const file = (store.data.files || []).find(item => item.id === fileId);
    if (!file) return null;
    try {
      const buffer = await storage.get(file.storageKey);
      return { buffer, mime: file.mime };
    } catch { return null; }
  }
  return null;
}

/** Resolve story assets or image ids into reference buffers + PNG palettes. */
export async function resolveStoryReferences(store, storage, novel, data, ids = []) {
  const references = [];
  for (const id of ids.slice(0, 6)) {
    const asset = (data.assets || []).find(item => item.id === id);
    const image = (novel.imageAssets || []).find(item => item.id === id);
    const source = asset?.url || (image ? `/api/files/${image.fileId}` : null);
    const loaded = await readReferenceBuffer(store, storage, source);
    references.push({
      id, name: asset?.name || image?.name || id,
      buffer: loaded?.buffer || null, mime: loaded?.mime || null,
      colours: loaded?.mime === 'image/png' && loaded.buffer ? paletteOf(decodePng(loaded.buffer)).palette.slice(0, 4) : [],
    });
  }
  return references;
}

/** Persist a generated buffer into storage, the files table and the story. */
export async function saveGeneratedImage(store, storage, { novel, identity, job = {}, recipe, buffer, mime, provider, model, seed, width, height, prompt, negative, references = [], meta, consistency, typography }) {
  if (!novel.imageAssets) novel.imageAssets = [];
  if (novel.imageAssets.length >= MAX_IMAGES_PER_NOVEL) throw Object.assign(fail(413, `A story can hold at most ${MAX_IMAGES_PER_NOVEL} images. Delete some first.`), { code: 'image_limit', retryable: false });
  const used = bytesOf(store, identity);
  if (used + buffer.length > quotaBytes()) throw Object.assign(fail(413, 'Your image storage quota is full. Delete older images or raise INKVERSE_IMAGE_QUOTA_MB.'), { code: 'image_quota_exceeded', retryable: false });
  const imageId = uid('image');
  const fileId = crypto.randomUUID();
  const ext = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : 'webp';
  const storageKey = `${identity}/images/${fileId}.${ext}`;
  await storage.put(storageKey, buffer);
  const file = { id: fileId, ownerId: identity, name: `${recipe.kind} artwork`, mime, size: buffer.length, storageKey, public: false, category: 'image', created: nowIso() };
  store.data.files.push(file);
  const image = {
    id: imageId, novelId: novel.id, ownerId: identity, fileId,
    name: recipe.name || (recipe.kind === 'cover' ? `Cover concept ${novel.imageAssets.length + 1}` : `${recipe.kind === 'character' ? (recipe.characterName || 'Character') : recipe.kind} artwork ${novel.imageAssets.length + 1}`),
    kind: recipe.kind, source: 'generated', view: recipe.view || null,
    width, height, bytes: buffer.length, mime, provider, model, seed,
    prompt, negative, recipe: { ...recipe, typography: undefined },
    referenceIds: (job.referenceIds || []), referenceNames: references.map(item => item.name),
    consistency: consistency || null, typography: typography || null,
    jobId: job.id || null, parentId: job.parentId || null, rootId: job.rootId || job.parentId || imageId,
    chapterId: recipe.chapterId || null, entityId: recipe.characterId || null, sceneId: recipe.sceneId || null,
    providerMeta: meta || null, editMode: job.editMode || null, tags: [], starred: false, created: nowIso(),
  };
  novel.imageAssets.unshift(image);
  novel.updated = nowIso();
  return image;
}

/**
 * Generate one image for another studio (manga panels). Resolves the same
 * provider settings/preferences as the image studio, applies references and
 * stores the result with the story.
 */
export async function generateImageForStory({ store, storage, novel, identity = 'local', recipe = {}, request = {}, provider: requestedProvider, references = [], consistency = null, typography = null }) {
  const settings = imageSettingsFor(store, identity);
  const provider = resolveImageProvider(requestedProvider ? { ...settings, provider: requestedProvider } : settings, process.env);
  const prepared = {
    prompt: request.prompt || '', negative: request.negative || DEFAULT_NEGATIVE,
    width: Math.max(64, Math.min(4096, Math.round(Number(request.width) || 1024))),
    height: Math.max(64, Math.min(4096, Math.round(Number(request.height) || 1024))),
    seed: Number.isFinite(Number(request.seed)) ? Number(request.seed) : Math.floor(Math.random() * 1_000_000_000),
    denoise: Number(request.denoise ?? 0.75), reference: request.reference || references.find(item => item.buffer) || null,
  };
  const call = {
    prompt: prepared.prompt, negative: prepared.negative, width: prepared.width, height: prepared.height,
    seed: prepared.seed, denoise: prepared.denoise, kind: recipe.kind || 'scene', view: recipe.view || null,
    palette: request.palette || recipe.palette || [], mood: recipe.mood || request.mood || '', genre: recipe.genre || '',
    accentText: request.accentText || '', figures: request.figures ?? 1,
    referenceColours: references.flatMap(item => item.colours).slice(0, 6),
    reference: prepared.reference, signal: request.signal,
  };
  const result = provider.id === 'comfyui'
    ? await generateComfy({ config: provider, request: call, signal: request.signal })
    : provider.id === 'openai'
      ? await generateOpenAi({ config: provider, request: call, signal: request.signal })
      : generateLocal({ request: call });
  const image = await saveGeneratedImage(store, storage, {
    novel, identity, job: { id: request.jobId || uid('imgjob'), parentId: request.parentId || null, editMode: request.editMode || null },
    recipe, buffer: result.buffer, mime: result.mime, provider: provider.id, model: result.model,
    seed: prepared.seed, width: prepared.width, height: prepared.height,
    prompt: prepared.prompt, negative: prepared.negative, references, meta: result.meta, consistency, typography,
  });
  store.save();
  return { image, provider: provider.id, model: result.model, seed: prepared.seed, width: prepared.width, height: prepared.height, references };
}

/* ---------------------------------------------------------------- routes */

export function attachImageStudio(app, store, storage = createStorage()) {
  const route = makeRoute(store);
  store.data.files ||= [];
  store.data.imageJobs ||= [];
  for (const job of store.data.imageJobs) {
    if (['running', 'queued'].includes(job.status)) { job.status = 'failed'; job.error = { code: 'interrupted', message: 'The server restarted while this image was generating. Retry it.' }; job.finished = nowIso(); }
  }

  const identityOf = req => req.inkverseAuth?.identity || 'local';
  const settingsOf = req => imageSettingsFor(store, identityOf(req));
  const scoped = req => {
    const novel = store.novel(req.params.id);
    const branch = store.branch(novel, req.query.branchId || req.body?.branchId);
    novel.imageAssets ||= [];
    return { novel, branch, data: branch.data };
  };
  const publicImage = image => {
    const file = (store.data.files || []).find(item => item.id === image.fileId);
    return {
      id: image.id, novelId: image.novelId, fileId: image.fileId, url: `/api/files/${image.fileId}`,
      name: image.name, kind: image.kind, source: image.source, view: image.view || null,
      width: image.width, height: image.height, bytes: image.bytes || file?.size || 0, mime: image.mime,
      provider: image.provider, model: image.model, seed: image.seed, prompt: image.prompt, negative: image.negative,
      recipe: image.recipe || null, consistency: image.consistency || null, referenceIds: image.referenceIds || [],
      referenceNames: image.referenceNames || [], editMode: image.editMode || null,
      parentId: image.parentId || null, rootId: image.rootId || image.id, jobId: image.jobId || null,
      chapterId: image.chapterId || null, entityId: image.entityId || null, sceneId: image.sceneId || null,
      tags: image.tags || [], starred: image.starred === true, typography: image.typography || null,
      public: file?.public === true, created: image.created,
    };
  };
  const publicJob = job => ({
    id: job.id, novelId: job.novelId, kind: job.kind, status: job.status, progress: job.progress || 0,
    count: job.count, imageIds: job.imageIds || [], provider: job.provider, model: job.model,
    width: job.width, height: job.height, seed: job.seed, attempts: job.attempts || 0, maxAttempts: job.maxAttempts || 1,
    error: job.error || null, referenceIds: job.referenceIds || [], consistency: job.consistency || null, editMode: job.editMode || null,
    createdAt: job.created, startedAt: job.started || null, finishedAt: job.finished || null,
    durationMs: job.started ? (job.finished ? Date.parse(job.finished) - Date.parse(job.started) : Date.now() - Date.parse(job.started)) : null,
  });

  /* --------------------------------------------------------- references */

  const loadReferenceBuffer = source => readReferenceBuffer(store, storage, source);
  const resolveReferences = (data, novel, ids) => resolveStoryReferences(store, storage, novel, data, ids);

  /* -------------------------------------------------------------- jobs */

  const jobsById = () => new Map((store.data.imageJobs || []).map(job => [job.id, job]));
  const runners = new Map();
  const queue = [];
  let active = 0;
  const concurrency = () => Math.max(1, Math.min(4, Number(process.env.INKVERSE_IMAGE_CONCURRENCY) || 2));

  function addJob(job) {
    store.data.imageJobs.unshift(job);
    store.data.imageJobs = store.data.imageJobs.slice(0, MAX_JOBS);
    store.save();
    queue.push(job.id);
    pump();
    return job;
  }

  function pump() {
    while (active < concurrency() && queue.length) {
      const id = queue.shift();
      const job = jobsById().get(id);
      if (!job || job.status !== 'queued') continue;
      active += 1;
      const running = runJob(job).catch(() => {}).then(() => store.flushPostgres?.()).catch(() => {}).finally(() => { active -= 1; pump(); });
      // Keep the invocation alive after the 202 response. On a normal Node
      // server waitUntil is a no-op; on Vercel it prevents the image job from
      // being frozen mid-generation.
      try { waitUntil(running); } catch { /* non-Vercel runtime */ }
    }
  }

  const progressOf = (job, value) => { job.progress = Math.max(job.progress || 0, Math.min(100, Math.round(value))); };

  async function runJob(job) {
    const controller = new AbortController();
    runners.set(job.id, controller);
    job.status = 'running';
    job.started = nowIso();
    job.attempts = (job.attempts || 0) + 1;
    job.error = null;
    progressOf(job, 5);
    store.save();
    try {
      const novel = store.novel(job.novelId);
      const branch = store.branch(novel, job.branchId);
      const settings = imageSettingsFor(store, job.ownerId);
      const provider = resolveImageProvider(settings, process.env);
      job.provider = provider.id;
      job.model = provider.model || null;
      const budget = Math.floor((quotaBytes() - bytesOf(store, job.ownerId)) / Math.max(1, job.count));
      if (budget < 8 * 1024) throw Object.assign(fail(413, 'Your image storage quota is full. Delete older images or raise INKVERSE_IMAGE_QUOTA_MB.'), { code: 'image_quota_exceeded', retryable: false });
      const data = branch.data;
      const context = { novel, data, job };
      const recipe = job.recipe || {};
      progressOf(job, 15);
      const references = await resolveReferences(data, novel, job.referenceIds || []);
      const referenceColours = references.flatMap(item => item.colours).slice(0, 6);
      const prepared = preparePrompt(recipe, context, { references });
      job.prompt = prepared.prompt;
      job.negative = prepared.negative;
      const created = [];
      for (let index = 0; index < job.count; index += 1) {
        if (controller.signal.aborted) throw Object.assign(new Error('Cancelled.'), { code: 'cancelled' });
        const seed = (Number(job.seed) + index * 7919) % 2147483647;
        const request = {
          prompt: prepared.prompt, negative: prepared.negative, width: job.width, height: job.height,
          seed, denoise: job.denoise ?? 0.75, kind: recipe.kind, view: recipe.view,
          palette: recipe.palette, mood: recipe.mood, genre: recipe.genre,
          accentText: prepared.accentText, referenceColours, figures: prepared.figures,
          reference: references.find(item => item.buffer) || null, signal: controller.signal,
        };
        const result = provider.id === 'comfyui'
          ? await generateComfy({ config: provider, request, signal: controller.signal })
          : provider.id === 'openai'
            ? await generateOpenAi({ config: provider, request, signal: controller.signal })
            : generateLocal({ request });
        if (controller.signal.aborted) throw Object.assign(new Error('Cancelled.'), { code: 'cancelled' });
        const image = await saveImage({
          novel, identity: job.ownerId, job, recipe, buffer: result.buffer, mime: result.mime,
          provider: provider.id, model: result.model, seed, width: job.width, height: job.height,
          prompt: prepared.prompt, negative: prepared.negative, references, meta: result.meta,
          consistency: prepared.consistency, typography: prepared.typography,
        });
        created.push(image.id);
        job.imageIds = [...(job.imageIds || []), image.id];
        progressOf(job, 20 + ((index + 1) / job.count) * 70);
        store.save();
      }
      job.status = 'succeeded';
      job.finished = nowIso();
      progressOf(job, 100);
    } catch (error) {
      const cancelled = error?.code === 'cancelled' || controller.signal.aborted;
      if (cancelled) {
        job.status = 'cancelled';
        job.error = { code: 'cancelled', message: 'Cancelled by the author.' };
        job.finished = nowIso();
      } else if (error?.retryable !== false && (job.attempts || 0) < (job.maxAttempts || 1)) {
        job.status = 'queued';
        job.error = { code: error?.code || 'retry', message: String(error?.message || 'Retrying.') };
        progressOf(job, 0);
        setTimeout(() => { queue.push(job.id); pump(); }, 250);
      } else {
        job.status = 'failed';
        job.error = { code: error?.code || 'image_generation_failed', message: String(error?.message || 'Image generation failed.').slice(0, 500) };
        job.finished = nowIso();
      }
    } finally {
      runners.delete(job.id);
      store.save();
    }
  }

  const saveImage = params => saveGeneratedImage(store, storage, params);

  /* ------------------------------------------------------------ prompts */

  function preparePrompt(recipe, context, { references }) {
    const data = context.data;
    if (recipe.kind === 'cover') {
      return {
        prompt: buildCoverPrompt(recipe), negative: DEFAULT_NEGATIVE,
        accentText: `${recipe.mainCharacter || ''} ${recipe.mood || ''}`, figures: recipe.mainCharacter ? 1 : 0,
        consistency: null, typography: recipe.typography || null,
      };
    }
    if (recipe.kind === 'character') {
      const character = (data.entities || []).find(entity => entity.id === recipe.characterId) || null;
      const lock = character?.imageLock || null;
      const lockAttributes = [...new Set([...(recipe.lockAttributes || []), ...(lock?.attributes || [])])];
      const referenceIds = [...new Set([...(recipe.referenceAssetIds || []), ...(lock?.referenceAssetIds || [])])];
      const prompt = buildCharacterPrompt({ ...recipe, lockAttributes }, { character, references });
      return {
        prompt, negative: DEFAULT_NEGATIVE,
        accentText: `${colourWordsOf(character).hair || ''} ${colourWordsOf(character).eyes || ''}`,
        figures: 1,
        consistency: {
          entityId: character?.id || null, characterName: character?.name || recipe.characterName || null,
          locked: lockAttributes, references: references.map(item => ({ id: item.id, name: item.name })),
          promptHash: crypto.createHash('sha256').update(prompt).digest('hex').slice(0, 16),
        },
        typography: null,
      };
    }
    if (recipe.kind === 'scene') {
      const chapter = (data.chapters || []).find(item => item.id === recipe.chapterId) || null;
      const excerpt = recipe.text || (chapter?.content || '').replace(/<[^>]+>/g, ' ').slice(0, 1200);
      const location = (data.entities || []).find(item => item.id === recipe.locationId) || null;
      const characters = (recipe.characterIds || []).map(id => (data.entities || []).find(item => item.id === id)).filter(Boolean);
      const prompt = buildScenePrompt({ ...recipe, excerpt }, { location, characters });
      return {
        prompt, negative: DEFAULT_NEGATIVE,
        accentText: `${location?.name || ''} ${recipe.mood || ''}`, figures: characters.length,
        consistency: characters.length ? { entityIds: characters.map(item => item.id), characterNames: characters.map(item => item.name) } : null,
        typography: null,
      };
    }
    return { prompt: clean(recipe.prompt, 3000) || 'Original illustration.', negative: DEFAULT_NEGATIVE, accentText: '', figures: 1, consistency: null, typography: null };
  }

  /* -------------------------------------------------------------- routes */

  app.get('/api/images/providers', route((req, res) => {
    res.json({ ...publicProviderStatus(settingsOf(req), process.env), settings: settingsOf(req), storage: storageSummary(store, identityOf(req)), kinds: IMAGE_KINDS, views: CHARACTER_VIEWS, lockable: LOCKABLE_ATTRIBUTES, sizes: SIZE_PRESETS });
  }));

  app.get('/api/images/providers/:provider/models', route(async (req, res) => {
    const provider = IMAGE_PROVIDERS.find(item => item.id === req.params.provider);
    if (!provider) throw fail(404, 'Unknown image provider.');
    const settings = settingsOf(req);
    const config = resolveImageProvider({ ...settings, provider: provider.id }, process.env);
    res.json(await listImageModels({ ...config, id: provider.id }, { env: process.env }));
  }));

  app.put('/api/images/settings', route((req, res) => {
    res.json(saveImageSettings(store, identityOf(req), req.body || {}));
  }));

  app.get('/api/images/storage', route((req, res) => {
    res.json(storageSummary(store, identityOf(req)));
  }));

  app.post('/api/images/storage/prune', route(async (req, res) => {
    const identity = identityOf(req);
    const keepNewest = Math.max(0, Math.min(MAX_IMAGES_PER_NOVEL, Number(req.body?.keepNewest ?? 50)));
    const all = (store.data.novels || []).flatMap(novel => (novel.imageAssets || []).filter(image => image.ownerId === identity).map(image => ({ novel, image })))
      .sort((left, right) => String(right.image.created).localeCompare(String(left.image.created)));
    const removable = all.filter(entry => !entry.image.starred && entry.image.source !== 'derived').slice(keepNewest);
    let freed = 0;
    for (const { novel, image } of removable) {
      freed += Number(image.bytes) || 0;
      await removeStoredImage(store, storage, image);
      novel.imageAssets = novel.imageAssets.filter(item => item.id !== image.id);
    }
    store.save();
    res.json({ removed: removable.length, freedBytes: freed, storage: storageSummary(store, identity) });
  }));

  /* generation */

  const startJob = ({ req, novel, body, kind, recipe, count, seed, referenceIds, consistencySource, parentId, rootId, editMode }) => {
    const identity = identityOf(req);
    const settings = settingsOf(req);
    const requestedProvider = String(body.provider || '').toLowerCase();
    const provider = requestedProvider && IMAGE_PROVIDERS.some(item => item.id === requestedProvider)
      ? resolveImageProvider({ ...settings, provider: requestedProvider }, process.env)
      : resolveImageProvider(settings, process.env);
    const maxAttempts = Math.max(1, Math.min(3, Number(body.maxAttempts ?? (settings.retries ?? 1) + 1)));
    const job = {
      id: uid('imgjob'), novelId: novel.id, branchId: store.branch(novel, body.branchId).id, ownerId: identity,
      kind, status: 'queued', progress: 0, count, recipe, width: recipe.width, height: recipe.height,
      seed: seed ?? Math.floor(Math.random() * 1_000_000_000), provider: provider.id, model: provider.model || null,
      maxAttempts, attempts: 0, imageIds: [], error: null, created: nowIso(), started: null, finished: null,
      referenceIds: referenceIds || [], consistency: consistencySource || null,
      parentId: parentId || null, rootId: rootId || parentId || null, editMode: editMode || null,
    };
    addJob(job);
    return publicJob(job);
  };

  app.post('/api/novels/:id/images/cover', route((req, res) => {
    const { novel, data } = scoped(req);
    const body = req.body || {};
    const recipe = coverRecipe({ ...body, genre: body.genre || novel.genre, title: body.title ?? novel.title, author: body.author });
    if (!recipe.title) throw fail(400, 'A cover needs a title before it can be generated.');
    if (!recipe.mainCharacter && !recipe.environment && !recipe.synopsis) throw fail(400, 'Describe the character, environment or synopsis so the cover has something to paint.');
    const count = Math.max(1, Math.min(4, Number(body.count) || 2));
    res.status(202).json({ job: startJob({ req, novel, body, kind: 'cover', recipe, count }), images: [] });
  }));

  app.post('/api/novels/:id/images/character', route((req, res) => {
    const { novel, data } = scoped(req);
    const body = req.body || {};
    const character = (data.entities || []).find(entity => entity.id === body.characterId && entity.type === 'Character');
    if (!character) throw fail(404, 'Character not found.');
    const recipe = characterRecipe(body, { character });
    const references = [...new Set([...(recipe.referenceAssetIds || []), ...(character.imageLock?.referenceAssetIds || [])])];
    const count = Math.max(1, Math.min(4, Number(body.count) || 1));
    res.status(202).json({ job: startJob({ req, novel, body, kind: 'character', recipe, count, referenceIds: references }), images: [] });
  }));

  app.post('/api/novels/:id/images/scene', route((req, res) => {
    const { novel, data } = scoped(req);
    const body = req.body || {};
    if (body.chapterId) {
      const chapter = (data.chapters || []).find(item => item.id === body.chapterId);
      if (!chapter) throw fail(404, 'Chapter not found.');
    }
    if (!body.chapterId && !body.text && !body.environment) throw fail(400, 'Choose a chapter or describe the scene.');
    const recipe = sceneRecipe(body);
    const count = Math.max(1, Math.min(4, Number(body.count) || 1));
    res.status(202).json({ job: startJob({ req, novel, body, kind: 'scene', recipe, count }), images: [] });
  }));

  app.post('/api/novels/:id/images/upload', route(async (req, res) => {
    const { novel, data } = scoped(req);
    const body = req.body || {};
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(body.dataUrl || ''));
    if (!match) throw fail(400, 'Upload the image as a PNG, JPEG or WebP data URL.');
    const buffer = Buffer.from(match[2], 'base64');
    if (!buffer.length) throw fail(400, 'The uploaded image is empty.');
    if (buffer.length > MAX_IMAGE_BYTES) throw fail(413, 'Images are limited to 8 MB.');
    const mime = detectImageMime(buffer);
    if (!mime || mime !== `image/${match[1]}`) throw fail(400, 'The file content does not match its declared image type.');
    if (body.referenceFor) {
      const character = (data.entities || []).find(entity => entity.id === body.referenceFor && entity.type === 'Character');
      if (!character) throw fail(404, 'Character not found.');
    }
    const recipe = { kind: 'upload', width: 0, height: 0, prompt: clean(body.name, 160), upload: true };
    const identity = identityOf(req);
    if (bytesOf(store, identity) + buffer.length > quotaBytes()) throw fail(413, 'Your image storage quota is full. Delete older images or raise INKVERSE_IMAGE_QUOTA_MB.');
    const size = mime === 'image/png' ? (() => { try { const decoded = decodePng(buffer); return { width: decoded.width, height: decoded.height }; } catch { return { width: 0, height: 0 }; } })() : { width: 0, height: 0 };
    const job = { id: uid('imgjob'), novelId: novel.id, branchId: store.branch(novel, body.branchId).id, ownerId: identity, kind: 'upload', status: 'succeeded', progress: 100, count: 1, recipe, width: size.width, height: size.height, seed: 0, provider: 'upload', model: null, maxAttempts: 1, attempts: 1, imageIds: [], error: null, created: nowIso(), started: nowIso(), finished: nowIso(), referenceIds: [] };
    store.data.imageJobs.unshift(job);
    store.data.imageJobs = store.data.imageJobs.slice(0, MAX_JOBS);
    const image = await saveImage({
      novel, identity, job, recipe: { ...recipe, kind: 'upload' }, buffer, mime,
      provider: 'upload', model: 'upload', seed: 0, width: size.width, height: size.height,
      prompt: clean(body.name, 160) || 'Uploaded image', negative: '', references: [], meta: null,
      consistency: null, typography: null,
    });
    image.source = 'upload';
    image.name = clean(body.name, 160) || 'Uploaded image';
    if (body.referenceFor) image.referenceFor = body.referenceFor;
    job.imageIds = [image.id];
    store.save();
    res.status(201).json({ image: publicImage(image), job: publicJob(job), storage: storageSummary(store, identity) });
  }));

  app.get('/api/novels/:id/images', route((req, res) => {
    const { novel } = scoped(req);
    const kind = String(req.query.kind || '');
    const entityId = String(req.query.entityId || '');
    const images = (novel.imageAssets || [])
      .filter(image => (!kind || image.kind === kind) && (!entityId || image.entityId === entityId || image.referenceFor === entityId))
      .map(publicImage);
    res.json({ images, storage: storageSummary(store, identityOf(req)), total: images.length });
  }));

  app.get('/api/novels/:id/images/jobs', route((req, res) => {
    const { novel } = scoped(req);
    const jobs = (store.data.imageJobs || []).filter(job => job.novelId === novel.id).map(publicJob);
    res.json({ jobs });
  }));

  app.get('/api/novels/:id/images/:imageId', route((req, res) => {
    const { novel } = scoped(req);
    const image = (novel.imageAssets || []).find(item => item.id === req.params.imageId);
    if (!image) throw fail(404, 'Image not found.');
    res.json({ image: publicImage(image) });
  }));

  app.get('/api/novels/:id/images/jobs/:jobId', route((req, res) => {
    const { novel } = scoped(req);
    const job = (store.data.imageJobs || []).find(item => item.id === req.params.jobId && item.novelId === novel.id);
    if (!job) throw fail(404, 'Image job not found.');
    res.json({ job: publicJob(job), images: (job.imageIds || []).map(id => (novel.imageAssets || []).find(image => image.id === id)).filter(Boolean).map(publicImage) });
  }));

  app.post('/api/novels/:id/images/jobs/:jobId/cancel', route((req, res) => {
    const { novel } = scoped(req);
    const job = (store.data.imageJobs || []).find(item => item.id === req.params.jobId && item.novelId === novel.id);
    if (!job) throw fail(404, 'Image job not found.');
    if (!['queued', 'running'].includes(job.status)) throw fail(400, `This job is already ${job.status}.`);
    job.status = 'cancelled';
    job.finished = nowIso();
    job.error = { code: 'cancelled', message: 'Cancelled by the author.' };
    runners.get(job.id)?.abort();
    const index = queue.indexOf(job.id);
    if (index >= 0) queue.splice(index, 1);
    store.save();
    res.json({ job: publicJob(job) });
  }));

  app.post('/api/novels/:id/images/jobs/:jobId/retry', route((req, res) => {
    const { novel } = scoped(req);
    const job = (store.data.imageJobs || []).find(item => item.id === req.params.jobId && item.novelId === novel.id);
    if (!job) throw fail(404, 'Image job not found.');
    if (!['failed', 'cancelled'].includes(job.status)) throw fail(400, 'Only failed or cancelled jobs can be retried.');
    if (bytesOf(store, job.ownerId) >= quotaBytes()) throw fail(413, 'Your image storage quota is full. Delete older images first.');
    job.status = 'queued';
    job.progress = 0;
    job.error = null;
    job.finished = null;
    job.attempts = 0;
    job.imageIds = [];
    store.save();
    queue.push(job.id);
    pump();
    res.json({ job: publicJob(job) });
  }));

  /* editing */

  const imageOf = (novel, id) => {
    const image = (novel.imageAssets || []).find(item => item.id === id);
    if (!image) throw fail(404, 'Image not found.');
    return image;
  };

  app.post('/api/novels/:id/images/:imageId/regenerate', route((req, res) => {
    const { novel } = scoped(req);
    const source = imageOf(novel, req.params.imageId);
    const body = req.body || {};
    const recipe = { ...(source.recipe || {}), ...(body.prompt ? { prompt: clean(body.prompt, 3000) } : {}) };
    if (!recipe.kind) throw fail(400, 'This image has no recipe to regenerate from.');
    const job = startJob({ req, novel, body, kind: source.kind, recipe, count: Math.max(1, Math.min(4, Number(body.count) || 1)), seed: body.seed, referenceIds: source.referenceIds || [], consistencySource: source.consistency, parentId: source.id, rootId: source.rootId || source.id });
    res.status(202).json({ job });
  }));

  app.post('/api/novels/:id/images/:imageId/variations', route((req, res) => {
    const { novel } = scoped(req);
    const source = imageOf(novel, req.params.imageId);
    const body = req.body || {};
    const recipe = { ...(source.recipe || {}), variationOf: source.id, strength: Number(body.strength ?? 0.5) };
    const job = startJob({ req, novel, body, kind: source.kind, recipe, count: Math.max(1, Math.min(4, Number(body.count) || 2)), seed: body.seed, referenceIds: source.referenceIds || [], consistencySource: source.consistency, parentId: source.id, rootId: source.rootId || source.id });
    res.status(202).json({ job });
  }));

  app.post('/api/novels/:id/images/:imageId/background', route((req, res) => {
    const { novel } = scoped(req);
    const source = imageOf(novel, req.params.imageId);
    const body = req.body || {};
    const background = clean(body.background, 600);
    if (!background) throw fail(400, 'Describe the new background.');
    const recipe = { ...(source.recipe || {}), environment: background, backgroundOf: source.id, palette: body.palette || source.recipe?.palette || [], mood: clean(body.mood, 60) || source.recipe?.mood || '' };
    const provider = resolveImageProvider(settingsOf(req), process.env);
    const job = startJob({
      req, novel, body, kind: source.kind, recipe, count: 1, seed: body.seed,
      referenceIds: [source.id, ...(source.referenceIds || [])].slice(0, 6),
      consistencySource: source.consistency, parentId: source.id, rootId: source.rootId || source.id,
      editMode: provider.id === 'comfyui' ? 'img2img' : 'regenerate',
    });
    res.status(202).json({ job, note: provider.id === 'comfyui' ? 'The background is re-rendered through the configured img2img workflow.' : 'This provider re-renders the illustration with the new background description.' });
  }));

  app.patch('/api/novels/:id/images/:imageId', route((req, res) => {
    const { novel } = scoped(req);
    const image = imageOf(novel, req.params.imageId);
    const body = req.body || {};
    if (body.name !== undefined) image.name = clean(body.name, 160) || image.name;
    if (body.tags !== undefined) image.tags = list(body.tags).slice(0, 12);
    if (body.starred !== undefined) image.starred = body.starred === true;
    if (body.entityId !== undefined) image.entityId = body.entityId || null;
    if (body.typography !== undefined) {
      const current = image.typography || {};
      image.typography = {
        title: clean(body.typography.title ?? current.title ?? '', 160),
        author: clean(body.typography.author ?? current.author ?? '', 120),
        visible: body.typography.visible === undefined ? current.visible !== false : body.typography.visible === true,
        font: clean(body.typography.font ?? current.font ?? 'serif', 40),
        position: ['top', 'center', 'bottom'].includes(body.typography.position) ? body.typography.position : (current.position || 'top'),
        colour: clean(body.typography.colour ?? current.colour ?? '#f6efe2', 20),
      };
    }
    novel.updated = nowIso();
    store.save();
    res.json({ image: publicImage(image) });
  }));

  app.delete('/api/novels/:id/images/:imageId', route(async (req, res) => {
    const { novel } = scoped(req);
    const image = imageOf(novel, req.params.imageId);
    await removeStoredImage(store, storage, image);
    novel.imageAssets = novel.imageAssets.filter(item => item.id !== image.id);
    for (const other of novel.imageAssets) if (other.parentId === image.id) other.parentId = null;
    if (novel.cover === `/api/files/${image.fileId}`) novel.cover = '/assets/cover.jpg';
    store.save();
    res.json({ ok: true, id: image.id, storage: storageSummary(store, identityOf(req)) });
  }));

  app.post('/api/novels/:id/images/:imageId/crop', route(async (req, res) => {
    const { novel } = scoped(req);
    const image = imageOf(novel, req.params.imageId);
    if (image.mime !== 'image/png') throw fail(400, 'Cropping needs a PNG image. Resize it first or upload a PNG.');
    const file = (store.data.files || []).find(item => item.id === image.fileId);
    if (!file) throw fail(404, 'The stored image is missing.');
    const buffer = await storage.get(file.storageKey);
    const decoded = decodePng(buffer);
    const x = Math.round(Number(req.body.x) || 0), y = Math.round(Number(req.body.y) || 0);
    const width = Math.round(Number(req.body.width)), height = Math.round(Number(req.body.height));
    if (x + width > decoded.width || y + height > decoded.height) throw fail(400, `Choose a crop that fits inside the ${decoded.width} × ${decoded.height} image.`);
    const cropped = cropRgba(decoded, { x, y, width, height });
    const derived = await saveImage({
      novel, identity: identityOf(req), job: { id: uid('imgjob'), branchId: store.branch(novel, req.body.branchId).id, referenceIds: image.referenceIds || [] },
      recipe: { ...(image.recipe || {}), kind: image.kind, derived: 'crop' }, buffer: encodePng(cropped.rgba, cropped.width, cropped.height),
      mime: 'image/png', provider: image.provider, model: image.model, seed: image.seed,
      width: cropped.width, height: cropped.height, prompt: image.prompt, negative: image.negative,
      references: [], meta: { crop: { x, y, width: cropped.width, height: cropped.height } },
      consistency: image.consistency, typography: image.typography,
    });
    derived.source = 'derived';
    derived.editMode = 'crop';
    derived.parentId = image.id;
    derived.rootId = image.rootId || image.id;
    derived.name = `${image.name} (crop)`;
    store.save();
    res.status(201).json({ image: publicImage(derived), storage: storageSummary(store, identityOf(req)) });
  }));

  app.post('/api/novels/:id/images/:imageId/resize', route(async (req, res) => {
    const { novel } = scoped(req);
    const image = imageOf(novel, req.params.imageId);
    if (image.mime !== 'image/png') throw fail(400, 'Resizing needs a PNG image.');
    const width = Math.round(Number(req.body.width) || 0);
    const height = Math.round(Number(req.body.height) || 0);
    if (width < 32 || height < 32 || width > 4096 || height > 4096) throw fail(400, 'Choose a size between 32 and 4096 pixels.');
    const file = (store.data.files || []).find(item => item.id === image.fileId);
    if (!file) throw fail(404, 'The stored image is missing.');
    const decoded = decodePng(await storage.get(file.storageKey));
    const resized = resizeRgba(decoded, width, height, { fit: ['cover', 'contain'].includes(req.body.fit) ? req.body.fit : 'cover' });
    const derived = await saveImage({
      novel, identity: identityOf(req), job: { id: uid('imgjob'), branchId: store.branch(novel, req.body.branchId).id, referenceIds: image.referenceIds || [] },
      recipe: { ...(image.recipe || {}), kind: image.kind, derived: 'resize' }, buffer: encodePng(resized.rgba, resized.width, resized.height),
      mime: 'image/png', provider: image.provider, model: image.model, seed: image.seed,
      width: resized.width, height: resized.height, prompt: image.prompt, negative: image.negative,
      references: [], meta: { resize: { width, height, fit: req.body.fit || 'cover' } },
      consistency: image.consistency, typography: image.typography,
    });
    derived.source = 'derived';
    derived.editMode = 'resize';
    derived.parentId = image.id;
    derived.rootId = image.rootId || image.id;
    derived.name = `${image.name} (${width}×${height})`;
    store.save();
    res.status(201).json({ image: publicImage(derived), storage: storageSummary(store, identityOf(req)) });
  }));

  app.post('/api/novels/:id/images/:imageId/apply-cover', route((req, res) => {
    const { novel, data } = scoped(req);
    const image = imageOf(novel, req.params.imageId);
    const typography = image.typography || {
      title: clean(req.body?.title ?? novel.title, 160), author: clean(req.body?.author ?? novel.author ?? '', 120),
      visible: true, font: 'serif', position: 'top', colour: '#f6efe2',
    };
    if (req.body?.title !== undefined) typography.title = clean(req.body.title, 160);
    if (req.body?.author !== undefined) typography.author = clean(req.body.author, 120);
    image.typography = typography;
    const file = (store.data.files || []).find(item => item.id === image.fileId);
    if (file) file.public = true;
    data.assets ||= [];
    data.assets = data.assets.filter(asset => asset.imageId !== image.id);
    data.assets.push({ id: uid('asset'), name: typography.title || novel.title, type: 'Cover', url: `/api/files/${image.fileId}`, entityId: null, imageId: image.id, typography });
    novel.cover = `/api/files/${image.fileId}`;
    novel.updated = nowIso();
    store.save();
    res.json({ image: publicImage(image), cover: novel.cover, typography });
  }));

  app.post('/api/novels/:id/images/:imageId/apply-asset', route((req, res) => {
    const { novel, data } = scoped(req);
    const image = imageOf(novel, req.params.imageId);
    const entity = req.body?.entityId ? (data.entities || []).find(item => item.id === req.body.entityId) : null;
    if (req.body?.entityId && !entity) throw fail(404, 'Entity not found.');
    const type = ['Cover', 'Character portrait', 'Reference'].includes(req.body?.type) ? req.body.type : 'Reference';
    data.assets ||= [];
    const asset = { id: uid('asset'), name: image.name, type, url: `/api/files/${image.fileId}`, entityId: entity?.id || null, imageId: image.id };
    data.assets.push(asset);
    if (entity && type === 'Character portrait') entity.avatar = asset.url;
    if (entity && type === 'Cover') novel.cover = asset.url;
    novel.updated = nowIso();
    store.save();
    res.json({ asset, image: publicImage(image) });
  }));

  /* consistency locks */

  app.get('/api/novels/:id/characters/:characterId/image-lock', route((req, res) => {
    const { novel, data } = scoped(req);
    const character = (data.entities || []).find(entity => entity.id === req.params.characterId && entity.type === 'Character');
    if (!character) throw fail(404, 'Character not found.');
    const lock = character.imageLock || null;
    const referenceAssets = (data.assets || []).filter(asset => (lock?.referenceAssetIds || []).includes(asset.id)).map(asset => ({ id: asset.id, name: asset.name, url: asset.url }));
    const candidates = [
      ...(data.assets || []).map(asset => ({ id: asset.id, name: asset.name, url: asset.url, source: 'asset' })),
      ...(novel.imageAssets || []).filter(image => image.source === 'upload' || image.kind === 'character').slice(0, 40).map(image => ({ id: image.id, name: image.name, url: `/api/files/${image.fileId}`, source: 'image' })),
    ];
    res.json({ lock, referenceAssets, candidates: candidates.slice(0, 60), lockable: LOCKABLE_ATTRIBUTES });
  }));

  app.put('/api/novels/:id/characters/:characterId/image-lock', route((req, res) => {
    const { novel, data } = scoped(req);
    const character = (data.entities || []).find(entity => entity.id === req.params.characterId && entity.type === 'Character');
    if (!character) throw fail(404, 'Character not found.');
    const attributes = list(req.body?.attributes).filter(item => LOCKABLE_ATTRIBUTES.includes(item));
    const referenceAssetIds = list(req.body?.referenceAssetIds).slice(0, 6);
    for (const id of referenceAssetIds) {
      if (!(data.assets || []).some(asset => asset.id === id) && !(novel.imageAssets || []).some(image => image.id === id)) throw fail(404, 'Reference image not found.');
    }
    character.imageLock = { attributes, referenceAssetIds, notes: clean(req.body?.notes, 500), updated: nowIso() };
    novel.updated = nowIso();
    store.save();
    res.json({ lock: character.imageLock, lockable: LOCKABLE_ATTRIBUTES });
  }));
}

export { MAX_IMAGES_PER_NOVEL, MAX_IMAGE_BYTES, DEFAULT_NEGATIVE, buildCoverPrompt, buildCharacterPrompt, buildScenePrompt };
