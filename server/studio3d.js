import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import { fail } from './security.js';
import { validateRequest } from './validation.js';
import { knownAt } from './knowledge.js';
import { retrieveMemories } from './memory.js';
import { createStorage } from './storage.js';

const uid = prefix => `${prefix}-${crypto.randomUUID()}`;
const nowIso = () => new Date().toISOString();
const branchOf = (store, req) => { const novel = store.novel(req.params.id); return { novel, branch: store.branch(novel, req.query.branchId || req.body?.branchId) }; };
const touch = (store, novel) => { novel.updated = nowIso(); store.save(); };
const ensure = novel => { novel.worlds3d ||= []; novel.scenes3d ||= []; novel.characterDesigns ||= []; return novel; };
const findWorld = (novel, id) => { ensure(novel); const world = novel.worlds3d.find(w => w.id === id); if (!world) throw fail(404, 'World not found.'); world.objects ||= []; world.states ||= []; world.settings ||= {}; return world; };
const findObject = (world, id) => { const object = world.objects.find(o => o.id === id); if (!object) throw fail(404, 'World object not found.'); return object; };
const findScene = (novel, id) => { ensure(novel); const scene = novel.scenes3d.find(s => s.id === id); if (!scene) throw fail(404, 'Scene not found.'); return scene; };
const findCharacter = (data, id) => { const character = (data.entities || []).find(e => e.id === id && e.type === 'Character'); if (!character) throw fail(404, 'Character not found.'); return character; };
const findDesign = (novel, entityId) => { ensure(novel); return novel.characterDesigns.find(d => d.entityId === entityId) || null; };
// Saved 3D model (Phase B): bytes live in object storage; the design record
// keeps only public metadata — the internal storage key never leaves the server.
const publicModel = model => model ? { name: model.name, format: model.format, size: model.size, uploadedAt: model.uploadedAt } : null;
const publicEntry = entry => ({ ...entry, model: publicModel(entry.model) });
const MODEL_MAX_BYTES = 25 * 1024 * 1024;
function detectModelFormat(buffer) {
  if (buffer.length >= 12 && buffer.toString('latin1', 0, 4) === 'glTF') {
    if (buffer.readUInt32LE(4) !== 2) throw fail(400, 'Only glTF 2.0 binary (.glb) models are supported.');
    if (buffer.readUInt32LE(8) !== buffer.length) throw fail(400, 'The .glb header length does not match the file — it may be truncated or corrupt.');
    return 'glb';
  }
  if (buffer.subarray(0, 512).toString('utf8').trimStart().startsWith('{')) {
    let json;
    try { json = JSON.parse(buffer.toString('utf8')); } catch { throw fail(400, 'The .gltf file is not valid JSON.'); }
    if (!json || typeof json !== 'object' || !String(json.asset?.version || '').startsWith('2')) throw fail(400, 'Only glTF 2.0 (.gltf) models are supported.');
    for (const ref of [...(json.images || []), ...(json.buffers || [])]) {
      if (typeof ref?.uri === 'string' && !ref.uri.startsWith('data:')) throw fail(400, 'External asset references are not allowed — export a self-contained .glb, or embed resources as data URIs.');
    }
    return 'gltf';
  }
  throw fail(400, 'That file is not a .glb or .gltf model.');
}

export const WORLD_KINDS = ['location', 'building', 'mountain', 'forest', 'river', 'ocean', 'landmark', 'custom'];
export const CAMERA_PRESETS = ['wide', 'medium', 'close-up', 'extreme-close-up', 'over-the-shoulder', 'high-angle', 'low-angle', 'custom'];
export const DESIGN_DEFAULTS = {
  height: 1.75, build: 3, skinTone: '#c98d64', eyeColor: '#4a3521', hairStyle: 'short', hairColor: '#3a2a1c',
  outfitTop: 'tunic', outfitBottom: 'trousers', outfitColor: '#3f6d8e', accentColor: '#c9a45c',
  pose: 'stand', expression: 'neutral', accessories: [], lighting: 'studio',
};

export function defaultDesignFor(entity) {
  const defaults = { ...DESIGN_DEFAULTS, accessories: [] };
  const rawHeight = entity?.profile?.height;
  if (typeof rawHeight === 'string') {
    const cm = rawHeight.match(/(\d{2,3})\s*cm/i);
    const feet = rawHeight.match(/(\d)\s*['’]\s*(\d{1,2})/);
    if (cm) defaults.height = Math.min(2.4, Math.max(1.1, Number(cm[1]) / 100));
    else if (feet) defaults.height = Math.min(2.4, Math.max(1.1, (Number(feet[1]) * 12 + Number(feet[2])) * 0.0254));
  }
  return defaults;
}

const SCENE_TEMPLATES = [
  {
    id: 'tavern-reunion', name: 'Tavern reunion', description: 'Three figures reunite around a table in warm lamplight.',
    lighting: 'warm', camera: { preset: 'medium', azimuth: 0, elevation: 8, distance: 7, focusIndex: 1 },
    slots: [
      { x: -2.4, z: 0.6, rotY: 0.5, pose: 'stand', expression: 'smile' },
      { x: 0, z: -0.8, rotY: 0, pose: 'relaxed', expression: 'neutral' },
      { x: 2.4, z: 0.6, rotY: -0.5, pose: 'stand', expression: 'serious' },
    ],
    objects: [{ kind: 'table', label: 'Long table', x: 0, z: 0.9, rotY: 0, scale: 1 }, { kind: 'lamp', label: 'Hanging lamp', x: -3, z: 2, rotY: 0, scale: 1 }, { kind: 'shelf', label: 'Bottle shelf', x: 3.6, z: -2.6, rotY: 0, scale: 1 }],
    dialogue: [{ slot: 0, text: 'You actually came.', seconds: 2.5 }, { slot: 1, text: 'I said I would. Eventually.', seconds: 3 }],
  },
  {
    id: 'forest-ambush', name: 'Forest ambush', description: 'A wide dusk shot among trees — someone is waiting out of frame.',
    lighting: 'dusk', camera: { preset: 'wide', azimuth: -20, elevation: 10, distance: 12, focusIndex: 0 },
    slots: [
      { x: -1.5, z: 0, rotY: 0.3, pose: 'action', expression: 'fierce' },
      { x: 2, z: -1, rotY: -0.4, pose: 'stand', expression: 'surprised' },
    ],
    objects: [{ kind: 'tree', label: 'Pine', x: -4, z: -2, rotY: 0, scale: 1.4 }, { kind: 'tree', label: 'Pine', x: 4.5, z: -3, rotY: 0, scale: 1.1 }, { kind: 'rock', label: 'Boulder', x: 1, z: 2.2, rotY: 0, scale: 1 }],
    dialogue: [{ slot: 1, text: 'Show yourself!', seconds: 2 }],
  },
  {
    id: 'throne-room', name: 'Throne room audience', description: 'High ceremonial framing: supplicant before the throne, guards flanking.',
    lighting: 'stage', camera: { preset: 'high-angle', azimuth: 0, elevation: 26, distance: 10, focusIndex: 1 },
    slots: [
      { x: -3.4, z: -1.5, rotY: 0.2, pose: 'heroic', expression: 'serious' },
      { x: 0, z: -2.2, rotY: 0, pose: 'stand', expression: 'neutral' },
      { x: 3.4, z: -1.5, rotY: -0.2, pose: 'heroic', expression: 'serious' },
      { x: 0, z: 2.4, rotY: 3.14, pose: 'relaxed', expression: 'neutral' },
    ],
    objects: [{ kind: 'throne', label: 'Throne', x: 0, z: -3.4, rotY: 0, scale: 1.3 }, { kind: 'pillar', label: 'Pillar', x: -2.2, z: 1.5, rotY: 0, scale: 1 }, { kind: 'pillar', label: 'Pillar', x: 2.2, z: 1.5, rotY: 0, scale: 1 }],
    dialogue: [{ slot: 3, text: 'You come before the court unbidden.', seconds: 3.5 }],
  },
  {
    id: 'quiet-bedroom', name: 'Quiet bedroom close-up', description: 'Intimate moonlit close-up for a confession or a decision.',
    lighting: 'moonlit', camera: { preset: 'close-up', azimuth: 15, elevation: 4, distance: 2.6, focusIndex: 0 },
    slots: [{ x: 0, z: 0, rotY: 0.15, pose: 'seated', expression: 'sad' }],
    objects: [{ kind: 'bed', label: 'Bed', x: 1.8, z: -1, rotY: 0.3, scale: 1 }, { kind: 'lamp', label: 'Bedside lamp', x: -1.6, z: -0.8, rotY: 0, scale: 0.8 }],
    dialogue: [{ slot: 0, text: 'I should have told you years ago.', seconds: 3 }],
  },
];

const POSES = ['stand', 'heroic', 'relaxed', 'action', 'seated'];
const EXPRESSIONS = ['neutral', 'smile', 'serious', 'fierce', 'sad', 'surprised'];
const num = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;

function cleanSceneCharacters(list, data) {
  if (list === undefined) return undefined;
  if (!Array.isArray(list) || list.length > 12) throw fail(400, 'A scene can hold at most 12 characters.');
  return list.map((entry, i) => {
    if (!entry || typeof entry !== 'object') throw fail(400, `Scene character ${i + 1} is invalid.`);
    findCharacter(data, entry.entityId);
    return {
      entityId: entry.entityId, x: num(entry.x, 0), z: num(entry.z, 0), rotY: num(entry.rotY, 0),
      pose: POSES.includes(entry.pose) ? entry.pose : 'stand',
      expression: EXPRESSIONS.includes(entry.expression) ? entry.expression : 'neutral',
      hidden: entry.hidden === true,
    };
  });
}
function cleanSceneObjects(list) {
  if (list === undefined) return undefined;
  if (!Array.isArray(list) || list.length > 30) throw fail(400, 'A scene can hold at most 30 background objects.');
  return list.map((entry, i) => {
    if (!entry || typeof entry !== 'object' || typeof entry.label !== 'string' || !entry.label.trim()) throw fail(400, `Scene object ${i + 1} needs a label.`);
    return { kind: String(entry.kind || 'custom').slice(0, 30), label: entry.label.trim().slice(0, 80), x: num(entry.x, 0), z: num(entry.z, 0), rotY: num(entry.rotY, 0), scale: num(entry.scale, 1), hidden: entry.hidden === true };
  });
}
function cleanSceneDialogue(list, data) {
  if (list === undefined) return undefined;
  if (!Array.isArray(list) || list.length > 40) throw fail(400, 'A scene can hold at most 40 dialogue lines.');
  return list.map((entry, i) => {
    if (!entry || typeof entry !== 'object') throw fail(400, `Dialogue line ${i + 1} is invalid.`);
    if (entry.characterId) findCharacter(data, entry.characterId);
    return { characterId: entry.characterId || null, text: String(entry.text || '').slice(0, 500), seconds: Math.min(60, Math.max(0.5, num(entry.seconds, 2.5))) };
  });
}
function cleanCamera(input) {
  if (input === undefined) return undefined;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail(400, 'Camera settings are invalid.');
  return {
    preset: CAMERA_PRESETS.includes(input.preset) ? input.preset : 'medium',
    azimuth: num(input.azimuth, 0), elevation: num(input.elevation, 10),
    distance: Math.min(60, Math.max(1, num(input.distance, 7))), focusIndex: Math.max(0, Math.floor(num(input.focusIndex, 0))),
  };
}

export function attachStudio3d(app, store, storage = createStorage()) {
  const route = fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);

  // ------------------------------------------------------------ worlds
  app.get('/api/novels/:id/worlds3d', route((req, res) => {
    const novel = ensure(store.novel(req.params.id));
    res.json({ worlds: novel.worlds3d.map(({ states, ...world }) => ({ ...world, stateCount: (states || []).length })) });
  }));

  app.post('/api/novels/:id/worlds3d', route((req, res) => {
    const { novel } = branchOf(store, req); ensure(novel);
    const at = nowIso();
    const world = {
      id: uid('world'), name: req.body.name, description: req.body.description || '',
      settings: { sky: 'dusk', fog: true, grid: true, mountainCount: 6, forestCount: 10, waterLevel: 30 },
      objects: [], states: [], createdAt: at, updatedAt: at,
    };
    novel.worlds3d.push(world);
    touch(store, novel);
    res.status(201).json({ world });
  }));

  app.get('/api/novels/:id/worlds3d/:worldId', route((req, res) => {
    const novel = store.novel(req.params.id);
    const world = findWorld(novel, req.params.worldId);
    res.json({ world, states: world.states.map(({ objects, ...s }) => s) });
  }));

  app.patch('/api/novels/:id/worlds3d/:worldId', route((req, res) => {
    const { novel } = branchOf(store, req);
    const world = findWorld(novel, req.params.worldId);
    if (req.body.name !== undefined) world.name = req.body.name;
    if (req.body.description !== undefined) world.description = req.body.description;
    world.settings ||= {};
    for (const key of ['sky', 'fog', 'grid', 'mountainCount', 'forestCount', 'waterLevel']) if (req.body[key] !== undefined) world.settings[key] = req.body[key];
    world.updatedAt = nowIso();
    touch(store, novel);
    res.json({ world });
  }));

  app.delete('/api/novels/:id/worlds3d/:worldId', route((req, res) => {
    const { novel } = branchOf(store, req); ensure(novel);
    novel.worlds3d = novel.worlds3d.filter(w => w.id !== req.params.worldId);
    touch(store, novel);
    res.json({ ok: true });
  }));

  const objectDefaults = req => ({
    kind: req.body.kind || 'location', name: req.body.name, description: req.body.description || '',
    entityId: req.body.entityId || null, chapterId: req.body.chapterId || null,
    x: num(req.body.x, 0), z: num(req.body.z, 0), rotY: num(req.body.rotY, 0), scale: num(req.body.scale, 1),
    color: req.body.color || null, connections: [],
  });
  const assertObjectLinks = (branch, object) => {
    if (object.entityId && !(branch.data.entities || []).some(e => e.id === object.entityId)) throw fail(400, 'Linked entity not found in this branch.');
    if (object.chapterId && !(branch.data.chapters || []).some(c => c.id === object.chapterId)) throw fail(400, 'Linked chapter not found in this branch.');
  };

  app.post('/api/novels/:id/worlds3d/:worldId/objects', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const world = findWorld(novel, req.params.worldId);
    if (world.objects.length >= 120) throw fail(400, 'This world already holds 120 objects.');
    const object = { id: uid('wobj'), ...objectDefaults(req) };
    assertObjectLinks(branch, object);
    world.objects.push(object);
    world.updatedAt = nowIso();
    touch(store, novel);
    res.status(201).json({ world, object });
  }));

  app.patch('/api/novels/:id/worlds3d/:worldId/objects/:objectId', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const world = findWorld(novel, req.params.worldId);
    const object = findObject(world, req.params.objectId);
    const candidate = { ...object };
    for (const key of ['kind', 'name', 'description', 'entityId', 'chapterId', 'color']) if (req.body[key] !== undefined) candidate[key] = req.body[key];
    for (const key of ['x', 'z', 'rotY', 'scale']) if (req.body[key] !== undefined) candidate[key] = num(req.body[key], candidate[key]);
    assertObjectLinks(branch, candidate);
    Object.assign(object, candidate);
    world.updatedAt = nowIso();
    touch(store, novel);
    res.json({ world, object });
  }));

  app.delete('/api/novels/:id/worlds3d/:worldId/objects/:objectId', route((req, res) => {
    const { novel } = branchOf(store, req);
    const world = findWorld(novel, req.params.worldId);
    findObject(world, req.params.objectId);
    world.objects = world.objects.filter(o => o.id !== req.params.objectId);
    for (const object of world.objects) object.connections = (object.connections || []).filter(id => id !== req.params.objectId);
    world.updatedAt = nowIso();
    touch(store, novel);
    res.json({ world });
  }));

  const connectObject = connect => route((req, res) => {
    const { novel } = branchOf(store, req);
    const world = findWorld(novel, req.params.worldId);
    const object = findObject(world, req.params.objectId);
    findObject(world, req.body.targetObjectId);
    object.connections ||= [];
    object.connections = connect ? [...new Set([...object.connections, req.body.targetObjectId])] : object.connections.filter(id => id !== req.body.targetObjectId);
    world.updatedAt = nowIso();
    touch(store, novel);
    res.json({ world, object });
  });
  app.post('/api/novels/:id/worlds3d/:worldId/objects/:objectId/connect', connectObject(true));
  app.post('/api/novels/:id/worlds3d/:worldId/objects/:objectId/disconnect', connectObject(false));

  // Whole-layout replacement: backs World Builder undo/redo and 2D-plan drags.
  // Object IDs from the client are preserved (snapshots round-trip); connections
  // are rebuilt against the new set, dropping dangling or self references.
  app.put('/api/novels/:id/worlds3d/:worldId/layout', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const world = findWorld(novel, req.params.worldId);
    const rawList = req.body.objects || [];
    const seen = new Set();
    const objects = rawList.map(raw => {
      const object = {
        id: raw.id || uid('wobj'), kind: raw.kind, name: raw.name, description: raw.description || '',
        entityId: raw.entityId || null, chapterId: raw.chapterId || null,
        x: num(raw.x, 0), z: num(raw.z, 0), rotY: num(raw.rotY, 0), scale: num(raw.scale, 1),
        color: raw.color || null, connections: [],
      };
      if (seen.has(object.id)) throw fail(400, 'Duplicate world object IDs are not allowed.');
      seen.add(object.id);
      assertObjectLinks(branch, object);
      return object;
    });
    const byId = new Map(objects.map(o => [o.id, o]));
    const wantedById = new Map();
    for (const raw of rawList) if (raw.id) wantedById.set(raw.id, raw.connections || []);
    for (const object of objects) {
      const wanted = wantedById.get(object.id) || [];
      object.connections = [...new Set(wanted.filter(id => byId.has(id) && id !== object.id))];
    }
    world.objects = objects;
    world.settings ||= {};
    for (const key of ['sky', 'fog', 'grid', 'mountainCount', 'forestCount', 'waterLevel']) if (req.body[key] !== undefined) world.settings[key] = req.body[key];
    world.updatedAt = nowIso();
    touch(store, novel);
    res.json({ world });
  }));

  app.post('/api/novels/:id/worlds3d/:worldId/states', route((req, res) => {
    const { novel } = branchOf(store, req);
    const world = findWorld(novel, req.params.worldId);
    const state = { id: uid('wstate'), name: req.body.name || `Saved state ${world.states.length + 1}`, at: nowIso(), objects: JSON.parse(JSON.stringify(world.objects)) };
    world.states.push(state);
    if (world.states.length > 10) world.states = world.states.slice(-10);
    world.updatedAt = nowIso();
    touch(store, novel);
    res.status(201).json({ world, state: { ...state, objects: undefined } });
  }));

  app.post('/api/novels/:id/worlds3d/:worldId/states/:stateId/restore', route((req, res) => {
    const { novel } = branchOf(store, req);
    const world = findWorld(novel, req.params.worldId);
    const state = world.states.find(s => s.id === req.params.stateId);
    if (!state) throw fail(404, 'Saved state not found.');
    world.states.push({ id: uid('wstate'), name: `Before restore — ${nowIso()}`, at: nowIso(), objects: JSON.parse(JSON.stringify(world.objects)) });
    world.objects = JSON.parse(JSON.stringify(state.objects || []));
    world.updatedAt = nowIso();
    touch(store, novel);
    res.json({ world });
  }));

  // ------------------------------------------------------------ character designs
  app.get('/api/novels/:id/characters/:characterId/design', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = findCharacter(branch.data, req.params.characterId);
    const design = findDesign(novel, character.id);
    res.json({
      character: { id: character.id, name: character.name, role: character.role || '', avatar: character.avatar || null },
      defaults: defaultDesignFor(character),
      design: design ? { current: design.current, versions: design.versions || [], outfits: design.outfits || [], model: publicModel(design.model) } : null,
    });
  }));

  const DESIGN_KEYS = ['height', 'build', 'skinTone', 'eyeColor', 'hairStyle', 'hairColor', 'outfitTop', 'outfitBottom', 'outfitColor', 'accentColor', 'pose', 'expression', 'accessories', 'lighting'];
  app.put('/api/novels/:id/characters/:characterId/design', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = findCharacter(branch.data, req.params.characterId);
    ensure(novel);
    let entry = findDesign(novel, character.id);
    const isFirstDesign = !entry;
    if (!entry) { entry = { entityId: character.id, current: defaultDesignFor(character), versions: [], outfits: [] }; novel.characterDesigns.push(entry); }
    entry.versions ||= []; entry.outfits ||= [];
    // Snapshot the previous design only when one already exists — the first
    // save establishes the baseline rather than versioning the defaults.
    if (!isFirstDesign) entry.versions.push({ ...entry.current, label: req.body.label || undefined, at: nowIso() });
    if (entry.versions.length > 20) entry.versions = entry.versions.slice(-20);
    for (const key of DESIGN_KEYS) if (req.body[key] !== undefined) entry.current[key] = req.body[key];
    entry.updatedAt = nowIso();
    touch(store, novel);
    res.json({ design: publicEntry(entry) });
  }));

  const OUTFIT_KEYS = ['outfitTop', 'outfitBottom', 'outfitColor', 'accentColor', 'accessories'];
  app.post('/api/novels/:id/characters/:characterId/design/outfits', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = findCharacter(branch.data, req.params.characterId);
    ensure(novel);
    let entry = findDesign(novel, character.id);
    if (!entry) { entry = { entityId: character.id, current: defaultDesignFor(character), versions: [], outfits: [] }; novel.characterDesigns.push(entry); }
    entry.outfits ||= [];
    const params = {};
    for (const key of OUTFIT_KEYS) if (req.body.params?.[key] !== undefined) params[key] = req.body.params[key];
    const outfit = { id: uid('outfit'), name: req.body.name, params, createdAt: nowIso() };
    entry.outfits.push(outfit);
    touch(store, novel);
    res.status(201).json({ design: publicEntry(entry), outfit });
  }));

  app.post('/api/novels/:id/characters/:characterId/design/outfits/:outfitId/apply', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = findCharacter(branch.data, req.params.characterId);
    const entry = findDesign(novel, character.id);
    if (!entry) throw fail(404, 'No design exists for this character yet.');
    const outfit = (entry.outfits || []).find(o => o.id === req.params.outfitId);
    if (!outfit) throw fail(404, 'Outfit not found.');
    entry.versions ||= [];
    entry.versions.push({ ...entry.current, label: `Before applying ${outfit.name}`, at: nowIso() });
    if (entry.versions.length > 20) entry.versions = entry.versions.slice(-20);
    Object.assign(entry.current, outfit.params);
    entry.updatedAt = nowIso();
    touch(store, novel);
    res.json({ design: publicEntry(entry), outfit });
  }));

  app.delete('/api/novels/:id/characters/:characterId/design/outfits/:outfitId', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = findCharacter(branch.data, req.params.characterId);
    const entry = findDesign(novel, character.id);
    if (!entry) throw fail(404, 'No design exists for this character yet.');
    const before = (entry.outfits || []).length;
    entry.outfits = (entry.outfits || []).filter(o => o.id !== req.params.outfitId);
    if (entry.outfits.length === before) throw fail(404, 'Outfit not found.');
    entry.updatedAt = nowIso();
    touch(store, novel);
    res.json({ design: publicEntry(entry) });
  }));

  // ------------------------------------------------------------ saved 3D models (Phase B)
  // Raw-byte upload (the global JSON parser/guard exempt this one route);
  // validated by magic bytes + header integrity, capped at 25 MB, stored in
  // object storage under a project-scoped key, and served back only through
  // this authenticated, novel-scoped route. No external reference URLs.
  app.post('/api/novels/:id/characters/:characterId/design/model', express.raw({ type: () => true, limit: '26mb' }), route(async (req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = findCharacter(branch.data, req.params.characterId);
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!buffer.length) throw fail(400, 'Send the model file as the request body.');
    if (buffer.length > MODEL_MAX_BYTES) throw fail(413, 'Models are limited to 25 MB — export a lighter GLB (Meshopt compression reduces size dramatically).');
    const format = detectModelFormat(buffer);
    ensure(novel);
    let entry = findDesign(novel, character.id);
    if (!entry) { entry = { entityId: character.id, current: defaultDesignFor(character), versions: [], outfits: [] }; novel.characterDesigns.push(entry); }
    let name = '';
    try { name = path.basename(decodeURIComponent(String(req.headers['x-model-name'] || ''))).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 160); } catch { name = ''; }
    if (!name) name = `model.${format}`;
    const key = `novels/${novel.id}/characters/${character.id}/model-${uid('m')}.${format}`;
    await storage.put(key, buffer);
    const previous = entry.model;
    entry.model = { key, name, format, size: buffer.length, uploadedAt: nowIso() };
    entry.updatedAt = nowIso();
    touch(store, novel);
    if (previous?.key && previous.key !== key) { try { await storage.delete(previous.key); } catch { /* orphaned object: harmless, best-effort cleanup */ } }
    res.status(201).json({ model: publicModel(entry.model), design: publicEntry(entry) });
  }));

  app.get('/api/novels/:id/characters/:characterId/design/model', route(async (req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = findCharacter(branch.data, req.params.characterId);
    const entry = findDesign(novel, character.id);
    if (!entry?.model) throw fail(404, 'This character has no saved 3D model.');
    let buffer;
    try { buffer = await storage.get(entry.model.key); }
    catch (error) { if (error.status === 404 || error.code === 'ENOENT') throw fail(404, 'The saved model file is missing from storage.'); throw error; }
    res.setHeader('Content-Type', entry.model.format === 'glb' ? 'model/gltf-binary' : 'model/gltf+json');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Content-Disposition', `inline; filename="${entry.model.name.replace(/["\r\n]/g, '')}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(buffer);
  }));

  app.delete('/api/novels/:id/characters/:characterId/design/model', route(async (req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = findCharacter(branch.data, req.params.characterId);
    const entry = findDesign(novel, character.id);
    if (!entry?.model) throw fail(404, 'This character has no saved 3D model.');
    const key = entry.model.key;
    entry.model = null;
    entry.updatedAt = nowIso();
    touch(store, novel);
    try { await storage.delete(key); } catch { /* best-effort: record is already cleared */ }
    res.json({ design: publicEntry(entry) });
  }));

  // ------------------------------------------------------------ relationship network
  app.get('/api/novels/:id/relationship-network', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const data = branch.data;
    const characters = (data.entities || []).filter(e => e.type === 'Character');
    const charIds = new Set(characters.map(c => c.id));
    const maxChapter = Math.max(0, ...(data.chapters || []).map(c => c.number || 0));
    const chapter = req.query.chapter !== undefined ? Number(req.query.chapter) : null;
    const relationships = (data.relationships || [])
      .filter(r => charIds.has(r.from) && charIds.has(r.to))
      .filter(r => chapter === null || Number.isNaN(chapter) || ((r.fromChapter ?? 0) <= chapter && (r.toChapter ?? Number.POSITIVE_INFINITY) >= chapter))
      .map(r => ({ ...r, strength: r.strength ?? 50, fromChapter: r.fromChapter ?? null, toChapter: r.toChapter ?? null }));
    res.json({
      characters: characters.map(c => ({ id: c.id, name: c.name, role: c.role || '', color: c.color || '#60dfbd', avatar: c.avatar || null })),
      relationships,
      maxChapter,
      chapter: chapter !== null && !Number.isNaN(chapter) ? chapter : null,
    });
  }));

  // ------------------------------------------------------------ cinematic scenes
  app.get('/api/novels/:id/scenes3d/templates', route((req, res) => {
    res.json({ templates: SCENE_TEMPLATES.map(({ id, name, description, lighting, camera }) => ({ id, name, description, lighting, camera })) });
  }));

  app.get('/api/novels/:id/scenes3d', route((req, res) => {
    const novel = ensure(store.novel(req.params.id));
    res.json({ scenes: novel.scenes3d, cameraPresets: CAMERA_PRESETS });
  }));

  const assertSceneLinks = (branch, body) => {
    if (body.chapterId && !(branch.data.chapters || []).some(c => c.id === body.chapterId)) throw fail(400, 'Linked chapter not found in this branch.');
    if (body.mangaProjectId && !(branch.data.mangaProjects || []).some(p => p.id === body.mangaProjectId)) throw fail(400, 'Linked manga project not found in this branch.');
    if (body.mangaProjectId && body.panelId) {
      const project = branch.data.mangaProjects.find(p => p.id === body.mangaProjectId);
      if (!(project.panels || []).some(panel => panel.id === body.panelId)) throw fail(400, 'Linked manga panel not found in that project.');
    }
  };

  app.post('/api/novels/:id/scenes3d', route((req, res) => {
    const { novel, branch } = branchOf(store, req); ensure(novel);
    assertSceneLinks(branch, req.body);
    const at = nowIso();
    const scene = {
      id: uid('scene'), name: req.body.name, chapterId: req.body.chapterId || null,
      mangaProjectId: req.body.mangaProjectId || null, panelId: req.body.panelId || null, templateId: req.body.templateId || null,
      lighting: req.body.lighting || 'stage', camera: cleanCamera(req.body.camera) || { preset: 'medium', azimuth: 0, elevation: 10, distance: 7, focusIndex: 0 },
      characters: cleanSceneCharacters(req.body.characters, branch.data) || [],
      objects: cleanSceneObjects(req.body.objects) || [],
      dialogue: cleanSceneDialogue(req.body.dialogue, branch.data) || [],
      createdAt: at, updatedAt: at,
    };
    novel.scenes3d.push(scene);
    touch(store, novel);
    res.status(201).json({ scene });
  }));

  app.patch('/api/novels/:id/scenes3d/:sceneId', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const scene = findScene(novel, req.params.sceneId);
    assertSceneLinks(branch, { ...scene, ...req.body });
    if (req.body.name !== undefined) scene.name = req.body.name;
    for (const key of ['chapterId', 'mangaProjectId', 'panelId']) if (req.body[key] !== undefined) scene[key] = req.body[key];
    if (req.body.lighting !== undefined) scene.lighting = req.body.lighting;
    if (req.body.transition !== undefined) scene.transition = req.body.transition;
    const camera = cleanCamera(req.body.camera); if (camera) scene.camera = camera;
    const characters = cleanSceneCharacters(req.body.characters, branch.data); if (characters) scene.characters = characters;
    const objects = cleanSceneObjects(req.body.objects); if (objects) scene.objects = objects;
    const dialogue = cleanSceneDialogue(req.body.dialogue, branch.data); if (dialogue) scene.dialogue = dialogue;
    scene.updatedAt = nowIso();
    touch(store, novel);
    res.json({ scene });
  }));

  app.delete('/api/novels/:id/scenes3d/:sceneId', route((req, res) => {
    const { novel } = branchOf(store, req); ensure(novel);
    novel.scenes3d = novel.scenes3d.filter(s => s.id !== req.params.sceneId);
    touch(store, novel);
    res.json({ ok: true });
  }));

  app.post('/api/novels/:id/scenes3d/from-template', route((req, res) => {
    const { novel, branch } = branchOf(store, req); ensure(novel);
    const template = SCENE_TEMPLATES.find(t => t.id === req.body.templateId);
    if (!template) throw fail(404, 'Scene template not found.');
    if (req.body.chapterId) assertSceneLinks(branch, { chapterId: req.body.chapterId });
    const characterIds = req.body.characterIds || [];
    for (const id of characterIds) findCharacter(branch.data, id);
    const at = nowIso();
    const scene = {
      id: uid('scene'), name: req.body.name || template.name, chapterId: req.body.chapterId || null,
      mangaProjectId: null, panelId: null, templateId: template.id,
      lighting: template.lighting, camera: { ...template.camera },
      characters: characterIds.slice(0, template.slots.length).map((entityId, i) => ({ entityId, ...template.slots[i] })),
      objects: template.objects.map(o => ({ ...o })),
      dialogue: template.dialogue.filter(d => characterIds[d.slot]).map(d => ({ characterId: characterIds[d.slot], text: d.text, seconds: d.seconds })),
      createdAt: at, updatedAt: at,
    };
    novel.scenes3d.push(scene);
    touch(store, novel);
    res.status(201).json({ scene, template: template.id });
  }));

  // ------------------------------------------------------------ writing context
  app.get('/api/novels/:id/writing-context', route((req, res) => {
    const { novel, branch } = branchOf(store, req); ensure(novel);
    const data = branch.data;
    const chapters = [...(data.chapters || [])].sort((a, b) => (a.number || 0) - (b.number || 0));
    const chapter = (req.query.chapterId ? chapters.find(c => c.id === req.query.chapterId) : null) || chapters.at(-1) || null;
    if (req.query.chapterId && !chapter) throw fail(404, 'Chapter not found.');
    const content = chapter ? String(chapter.content || '') : '';
    const mentioned = (entity) => {
      const name = String(entity.name || '');
      const first = name.split(' ')[0];
      const pattern = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      const firstPattern = first && first.length > 2 ? new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i') : null;
      return pattern.test(content) || (firstPattern ? firstPattern.test(content) : false);
    };
    const chapterNumber = chapter?.number || 0;
    const characters = (data.entities || []).filter(e => e.type === 'Character' && mentioned(e)).map(character => {
      const history = [...(character.stateHistory || [])].sort((a, b) => (a.chapter || 0) - (b.chapter || 0));
      const latest = history.at(-1) || null;
      const knows = (data.secrets || []).filter(s => knownAt(s, character.id, chapterNumber)).length;
      return {
        id: character.id, name: character.name, role: character.role || '', avatar: character.avatar || null, color: character.color || '#60dfbd',
        latestState: latest ? { chapter: latest.chapter, trust: latest.trust ?? null, confidence: latest.confidence ?? null, physicalCondition: latest.physicalCondition ?? null } : null,
        knowsSecrets: knows,
        hasDesign: Boolean(findDesign(novel, character.id)),
      };
    });
    const locations = (data.entities || []).filter(e => e.type === 'Location' && mentioned(e)).map(e => ({ id: e.id, name: e.name, description: String(e.description || '').slice(0, 220) }));
    const eventsAtChapter = (data.timeline || []).filter(event => Number(event.chapter) === chapterNumber)
      .map(event => ({ id: event.id, title: event.title, type: event.type, date: event.date || '', entityNames: (event.entityIds || []).map(id => (data.entities || []).find(e => e.id === id)?.name).filter(Boolean) }));
    const issues = (novel.consistencyIssues || []).filter(issue => issue.status === 'open');
    const issuesForChapter = issues.filter(issue => issue.chapterId === chapter?.id || (issue.chapter !== null && issue.chapter !== undefined && Number(issue.chapter) === chapterNumber));
    const worldLinks = [];
    for (const world of novel.worlds3d) for (const object of world.objects || []) {
      if (chapter && object.chapterId === chapter.id) worldLinks.push({ worldId: world.id, worldName: world.name, objectName: object.name, objectId: object.id });
    }
    const ranked = retrieveMemories(novel.memories, content.slice(0, 3000), { limit: 5 });
    res.json({
      chapter: chapter ? { id: chapter.id, number: chapter.number, title: chapter.title, revision: chapter.revision || 1 } : null,
      characters, locations, eventsAtChapter,
      consistency: {
        openForChapter: issuesForChapter.map(i => ({ id: i.id, kind: i.kind, severity: i.severity, title: i.title })),
        openTotal: issues.length,
      },
      memoriesPreview: ranked.map(({ memory, score }) => ({ id: memory.id, kind: memory.kind, title: memory.title, score })),
      worldLinks,
      hasWorlds: novel.worlds3d.length > 0,
    });
  }));

  // ------------------------------------------------------------ timeline 3d data
  app.get('/api/novels/:id/timeline-3d', route((req, res) => {
    const novel = store.novel(req.params.id); ensure(novel);
    const lanes = [];
    const events = [];
    const conflicts = [];
    for (const branch of novel.branches || []) {
      const branchEvents = [...(branch.data.timeline || [])];
      lanes.push({ id: branch.id, name: branch.name });
      const entityIds = new Set((branch.data.entities || []).map(e => e.id));
      const chapterNumbers = (branch.data.chapters || []).map(c => Number(c.number)).filter(Number.isFinite);
      const maxChapterNumber = chapterNumbers.length ? Math.max(...chapterNumbers) : 0;
      for (const event of branchEvents) {
        events.push({ ...event, branchId: branch.id });
        const chapter = Number(event.chapter);
        // Chronology flags that do not depend on storage order: events set
        // beyond the current manuscript, negative chapters, and references
        // to characters/locations that do not exist in this branch.
        // Historical and flashback events are exempt from the chapter bound.
        if (!['Historical', 'Flashback'].includes(event.type) && Number.isFinite(chapter)) {
          if (chapter < 0) conflicts.push({ eventId: event.id, branchId: branch.id, message: `“${event.title}” has a negative chapter (${chapter}).` });
          else if (chapter > maxChapterNumber) conflicts.push({ eventId: event.id, branchId: branch.id, message: `“${event.title}” is set in chapter ${chapter}, beyond the current manuscript (${maxChapterNumber} chapters) — planned, or a numbering mistake?` });
        }
        for (const entityId of event.entityIds || []) {
          if (!entityIds.has(entityId)) conflicts.push({ eventId: event.id, branchId: branch.id, message: `“${event.title}” references a character or place that no longer exists in this branch.` });
        }
      }
    }
    events.sort((a, b) => (Number(a.chapter) || 0) - (Number(b.chapter) || 0));
    res.json({ events, lanes, conflicts, maxChapter: Math.max(0, ...events.map(e => Number(e.chapter) || 0)) });
  }));
}
