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
const ensure = novel => { novel.worlds3d ||= []; novel.scenes3d ||= []; novel.characterDesigns ||= []; novel.characterPresets ||= []; novel.assets3d ||= []; return novel; };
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
  const head = buffer.subarray(0, 65536).toString('utf8');
  if (!head.includes('\u0000') && /^v\s+-?[\d.]/m.test(head) && /^f\s+[\d/]/m.test(head)) return 'obj';
  throw fail(400, 'That file is not a .glb, .gltf or .obj model.');
}

const MODEL_CHUNK_BYTES = 3 * 1024 * 1024;
const MODEL_UPLOAD_TTL_MS = 60 * 60 * 1000;

export const WORLD_KINDS = ['location', 'building', 'mountain', 'forest', 'river', 'ocean', 'landmark', 'custom', 'character'];
export const WORLD_SETTING_KEYS = ['sky', 'fog', 'grid', 'mountainCount', 'forestCount', 'waterLevel', 'terrain', 'terrainPaint', 'timeOfDay', 'dayCycle', 'weather', 'wind', 'clouds', 'seed', 'vegetation'];
export const CAMERA_MODES = ['orbit', 'first-person', 'third-person', 'cinematic', 'orthographic'];
export const MATERIAL_FINISHES = ['matte', 'satin', 'glossy', 'metallic'];
export const ASSET_CATEGORIES = ['character', 'world', 'prop', 'effect', 'material'];
const clampNum = (value, fallback, min, max) => Math.min(max, Math.max(min, Number.isFinite(Number(value)) ? Number(value) : fallback));
const JOINT_KEYS = ['armLz', 'armLx', 'armRz', 'armRx', 'elbowL', 'elbowR', 'headYaw', 'headPitch', 'legLx', 'legRx'];
function cleanPoseJoints(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out = {};
  for (const key of JOINT_KEYS) if (Number.isFinite(Number(value[key]))) out[key] = clampNum(value[key], 0, -180, 180);
  return out;
}
function cleanIkTarget(value) {
  if (value === null || !value || typeof value !== 'object' || Array.isArray(value)) return null;
  return { x: clampNum(value.x, 0, -0.8, 0.8), y: clampNum(value.y, -0.3, -1, 0.2) };
}
const BUILD_TYPES = ['neutral', 'lean', 'athletic', 'feminine', 'curvy', 'heavy'];
const HEAD_CONSTRUCTIONS = ['sphere', 'box'];
const TOPOLOGY_PRESETS = ['a', 'b', 'c', 'd'];
const SHADER_STYLES = ['flat', 'toon', 'soft'];

/** Flatten a v2 character spec ({version:2, meta, head, body, outfit[], hair, eyes, style})
 * into flat design params. This is the v1 -> v2 migration path: older flat payloads pass
 * through untouched (defaults fill the new fields), v2 payloads map onto the same keys. */
function flattenSpecV2(raw) {
  const out = {};
  const obj = v => (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
  const meta = obj(raw.meta), head = obj(raw.head), body = obj(raw.body), eyes = obj(raw.eyes), hair = obj(raw.hair), style = obj(raw.style);
  const morphs = { ...obj(head.morphs), ...obj(body.morphs), ...obj(eyes.morphs) };
  for (const key of ['jawWidth', 'chinLength', 'cheekFullness', 'noseSize', 'earSize', 'lipFullness', 'eyeScale', 'eyeSpacing', 'browThickness', 'blush', 'muscle', 'breadth', 'hipScale', 'armLength', 'legLength', 'headScale', 'handScale', 'height', 'faceWidth', 'faceLength', 'jawSharpness', 'foreheadHeight', 'eyeWidth', 'eyeAngle', 'irisSize', 'browAngle', 'nosePosition', 'mouthWidth', 'mouthPosition', 'earPosition', 'hairVolume', 'hairFringe', 'torsoLength', 'footScale']) {
    if (morphs[key] !== undefined) out[key] = morphs[key];
  }
  if (morphs.shoulderWidth !== undefined && out.breadth === undefined) out.breadth = morphs.shoulderWidth;
  if (morphs.hipWidth !== undefined && out.hipScale === undefined) out.hipScale = morphs.hipWidth;
  if (typeof morphs.eyeShape === 'string') out.eyeShape = morphs.eyeShape;
  if (['round', 'slit'].includes(morphs.pupilShape)) out.pupilShape = morphs.pupilShape;
  if (['natural', 'dramatic', 'none'].includes(morphs.eyelashStyle)) out.eyelashStyle = morphs.eyelashStyle;
  for (const key of ['chinShape', 'noseShape', 'earShape']) if (typeof morphs[key] === 'string') out[key] = morphs[key];
  if (typeof morphs.eyebrowColor === 'string') out.eyebrowColor = morphs.eyebrowColor;
  if (morphs.hairGradient !== undefined) out.hairGradient = morphs.hairGradient;
  if (typeof hair.gradientHex === 'string') out.hairHighlight = hair.gradientHex;
  if (Number.isFinite(Number(hair.volume))) out.hairVolume = Number(hair.volume);
  if (Number.isFinite(Number(hair.fringe))) out.hairFringe = Number(hair.fringe);
  if (Number.isFinite(Number(meta.heightCm))) out.height = Number(meta.heightCm) / 100;
  if (meta.age !== undefined) out.age = meta.age;
  if (BUILD_TYPES.includes(meta.build)) out.buildType = meta.build;
  if (typeof head.construction === 'string') out.construction = head.construction === 'box-subdivision' ? 'box' : head.construction;
  if (TOPOLOGY_PRESETS.includes(head.mouthTopology)) out.mouthTopology = head.mouthTopology;
  if (TOPOLOGY_PRESETS.includes(head.noseTopology)) out.noseTopology = head.noseTopology;
  if (body.subdivisionLevel !== undefined) out.subdivisionLevel = body.subdivisionLevel;
  if (typeof hair.assetId === 'string') out.hairStyle = hair.assetId;
  if (typeof hair.colorHex === 'string') out.hairColor = hair.colorHex;
  if (typeof eyes.colorHex === 'string') out.eyeColor = eyes.colorHex;
  if (SHADER_STYLES.includes(style.shader)) out.styleShader = style.shader;
  if (typeof style.outline === 'boolean') out.styleOutline = style.outline;
  if (['blocky', 'realistic', 'anime'].includes(style.figureStyle)) out.figureStyle = style.figureStyle;
  if (Number.isFinite(Number(style.outlineWidth))) out.outlineWidth = Number(style.outlineWidth);
  if (['classic-anime', 'semi-realistic', 'cinematic-anime', 'realistic-3d', 'stylized-game'].includes(style.realismPreset)) out.realismPreset = style.realismPreset;
  for (const key of ['skinDetail', 'eyeRealism', 'hairRealism', 'facialDetail', 'materialRoughness', 'lightingIntensity', 'outlineStrength']) {
    if (Number.isFinite(Number(style[key]))) out[key] = Number(style[key]);
  }
  if (Array.isArray(raw.outfit)) for (const item of raw.outfit) {
    if (!item || typeof item !== 'object') continue;
    const slot = String(item.slot || '');
    if (slot === 'top') { if (item.assetId) out.outfitTop = item.assetId; if (item.colorHex) out.outfitColor = item.colorHex; if (item.sleeveColorHex) out.sleeveColor = item.sleeveColorHex; if (item.collarColorHex) out.collarColor = item.collarColorHex; }
    else if (slot === 'bottom') { if (item.assetId) out.outfitBottom = item.assetId; if (item.colorHex) out.bottomColor = item.colorHex; }
    else if (slot === 'footwear' || slot === 'shoes') { if (item.assetId) out.shoeStyle = item.assetId; if (item.colorHex) out.shoeColor = item.colorHex; }
    else if (slot === 'gloves' && item.colorHex) out.gloveColor = item.colorHex;
  }
  return out;
}

export function cleanDesignParams(input) {
  const rawInput = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const src = { ...flattenSpecV2(rawInput), ...rawInput }; // flat keys win over nested spec
  const out = {};
  const str = (key, max = 40) => { if (typeof src[key] === 'string') out[key] = src[key].slice(0, max); };
  if (Number.isFinite(Number(src.height))) out.height = clampNum(src.height, 1.75, 1.1, 2.4);
  if (Number.isFinite(Number(src.build))) out.build = Math.round(clampNum(src.build, 3, 1, 5));
  if (Number.isFinite(Number(src.headScale))) out.headScale = clampNum(src.headScale, 1, 0.8, 1.3);
  if (Number.isFinite(Number(src.breadth))) out.breadth = clampNum(src.breadth, 1, 0.8, 1.3);
  for (const key of ['skinTone', 'eyeColor', 'hairColor', 'outfitColor', 'accentColor', 'bottomColor', 'shoeColor', 'hairHighlight', 'backdrop', 'gloveColor', 'sleeveColor', 'collarColor', 'eyebrowColor']) str(key, 30);
  for (const key of ['hairStyle', 'outfitTop', 'outfitBottom', 'pose', 'expression', 'lighting']) str(key, 40);
  if (MATERIAL_FINISHES.includes(src.materialFinish)) out.materialFinish = src.materialFinish;
  if (Array.isArray(src.accessories)) out.accessories = src.accessories.filter(v => typeof v === 'string').map(v => v.slice(0, 30)).slice(0, 10);
  if (src.poseJoints !== undefined) out.poseJoints = cleanPoseJoints(src.poseJoints);
  if (src.ikTarget !== undefined) out.ikTarget = cleanIkTarget(src.ikTarget);
  for (const key of ['noseSize', 'earSize', 'jawWidth', 'chinLength', 'eyeScale', 'eyeWidth', 'irisSize']) if (Number.isFinite(Number(src[key]))) out[key] = clampNum(src[key], 1, key === 'noseSize' ? 0.45 : 0.7, 1.4);
  for (const key of ['armLength', 'legLength']) if (Number.isFinite(Number(src[key]))) out[key] = clampNum(src[key], 1, 0.85, 1.15);
  for (const key of ['muscle', 'roughness', 'metalness']) if (Number.isFinite(Number(src[key]))) out[key] = clampNum(src[key], key === 'roughness' ? 0.75 : 0, 0, 1);
  if (['round', 'almond', 'narrow', 'anime'].includes(src.eyeShape)) out.eyeShape = src.eyeShape;
  if (['round', 'slit'].includes(src.pupilShape)) out.pupilShape = src.pupilShape;
  if (['natural', 'dramatic', 'none'].includes(src.eyelashStyle)) out.eyelashStyle = src.eyelashStyle;
  if (['soft', 'pointed', 'round', 'square'].includes(src.chinShape)) out.chinShape = src.chinShape;
  if (['small', 'button', 'straight'].includes(src.noseShape)) out.noseShape = src.noseShape;
  if (['round', 'pointed'].includes(src.earShape)) out.earShape = src.earShape;
  if (['sneakers', 'boots', 'platform', 'formal', 'flats'].includes(src.shoeStyle)) out.shoeStyle = src.shoeStyle;
  if (typeof src.bangs === 'boolean') out.bangs = src.bangs;
  if (typeof src.hairGradient === 'boolean') out.hairGradient = src.hairGradient;
  for (const [key, lo, hi] of [['eyeSpacing', 0.8, 1.25], ['cheekFullness', 0.8, 1.3], ['lipFullness', 0.7, 1.5], ['browThickness', 0.6, 1.6], ['handScale', 0.8, 1.3], ['expressionIntensity', 0, 1], ['hairLength', 0.5, 1.8], ['faceWidth', 0.82, 1.18], ['faceLength', 0.86, 1.16], ['jawSharpness', 0, 1], ['foreheadHeight', 0.85, 1.16], ['eyeAngle', -0.28, 0.28], ['browAngle', -0.35, 0.35], ['nosePosition', -0.12, 0.12], ['mouthWidth', 0.7, 1.4], ['mouthPosition', -0.12, 0.12], ['earPosition', -0.12, 0.12], ['hairVolume', 0.65, 1.5], ['hairFringe', 0, 1], ['torsoLength', 0.85, 1.16], ['footScale', 0.8, 1.25], ['outlineWidth', 0.4, 2]]) if (Number.isFinite(Number(src[key]))) out[key] = clampNum(src[key], 1, lo, hi);
  if (Number.isFinite(Number(src.blush))) out.blush = clampNum(src.blush, 0, 0, 1);
  if (src.skeletonPose !== undefined) out.skeletonPose = cleanSkeletonPose(src.skeletonPose);
  // Character topology pipeline (v2, additive)
  if (HEAD_CONSTRUCTIONS.includes(src.construction)) out.construction = src.construction;
  if (['blocky', 'realistic', 'anime'].includes(src.figureStyle)) out.figureStyle = src.figureStyle;
  if (TOPOLOGY_PRESETS.includes(src.mouthTopology)) out.mouthTopology = src.mouthTopology;
  if (TOPOLOGY_PRESETS.includes(src.noseTopology)) out.noseTopology = src.noseTopology;
  if (BUILD_TYPES.includes(src.buildType)) out.buildType = src.buildType;
  if (Number.isFinite(Number(src.hipScale))) out.hipScale = clampNum(src.hipScale, 1, 0.8, 1.35);
  if (Number.isFinite(Number(src.age))) out.age = Math.round(clampNum(src.age, 0, 0, 120));
  if (SHADER_STYLES.includes(src.styleShader)) out.styleShader = src.styleShader;
  if (typeof src.styleOutline === 'boolean') out.styleOutline = src.styleOutline;
  if (Number.isFinite(Number(src.subdivisionLevel))) out.subdivisionLevel = Math.round(clampNum(src.subdivisionLevel, 0, 0, 3));
  if (['classic-anime', 'semi-realistic', 'cinematic-anime', 'realistic-3d', 'stylized-game'].includes(src.realismPreset)) out.realismPreset = src.realismPreset;
  for (const [key, lo, hi] of [['skinDetail', 0, 1], ['eyeRealism', 0, 1], ['hairRealism', 0, 1], ['facialDetail', 0, 1], ['materialRoughness', 0.2, 0.95], ['lightingIntensity', 0.4, 1.8], ['outlineStrength', 0, 1]]) {
    if (Number.isFinite(Number(src[key]))) out[key] = clampNum(src[key], key === 'materialRoughness' ? 0.58 : 1, lo, hi);
  }
  return out;
}
export const CAMERA_PRESETS = ['wide', 'medium', 'close-up', 'extreme-close-up', 'over-the-shoulder', 'high-angle', 'low-angle', 'custom'];
export const DESIGN_DEFAULTS = {
  height: 1.75, build: 3, skinTone: '#c98d64', eyeColor: '#4a3521', hairStyle: 'short', hairColor: '#3a2a1c',
  outfitTop: 'tunic', outfitBottom: 'trousers', outfitColor: '#3f6d8e', accentColor: '#c9a45c',
  pose: 'stand', expression: 'neutral', accessories: [], lighting: 'studio',
  headScale: 1, breadth: 1, materialFinish: 'matte', poseJoints: {}, ikTarget: null,
  noseSize: 1, earSize: 1, jawWidth: 1, chinLength: 1, eyeScale: 1, armLength: 1, legLength: 1, muscle: 0, roughness: 0.75, metalness: 0, skeletonPose: {},
  eyeSpacing: 1, eyeShape: 'round', browThickness: 1, lipFullness: 1, cheekFullness: 1, expressionIntensity: 1, handScale: 1,
  hairLength: 1, hairHighlight: '', bangs: false, bottomColor: '', shoeColor: '#23252c', shoeStyle: 'flats', backdrop: '', gloveColor: '#1c1e24',
  construction: 'sphere', figureStyle: 'realistic', mouthTopology: 'a', noseTopology: 'a', buildType: 'neutral', hipScale: 1, age: 0,
  styleShader: 'flat', styleOutline: false, subdivisionLevel: 0,
  faceWidth: 1, faceLength: 1, jawSharpness: 0.65, chinShape: 'soft', foreheadHeight: 1,
  eyeWidth: 1.08, eyeAngle: 0.05, irisSize: 1, pupilShape: 'round', eyelashStyle: 'natural',
  browAngle: 0, eyebrowColor: '', nosePosition: 0, noseShape: 'small',
  mouthWidth: 1, mouthPosition: 0, earPosition: 0, earShape: 'round',
  hairVolume: 1, hairFringe: 0.85, hairGradient: true, torsoLength: 1, footScale: 1,
  sleeveColor: '#17181d', collarColor: '#17181d', outlineWidth: 1,
  realismPreset: 'semi-realistic', skinDetail: 0.7, eyeRealism: 0.8, hairRealism: 0.72,
  facialDetail: 0.8, materialRoughness: 0.58, lightingIntensity: 1, outlineStrength: 0.35,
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
    return { kind: String(entry.kind || 'custom').slice(0, 30), label: entry.label.trim().slice(0, 80), x: num(entry.x, 0), z: num(entry.z, 0), rotY: num(entry.rotY, 0), scale: num(entry.scale, 1), hidden: entry.hidden === true, locked: entry.locked === true, material: MATERIAL_FINISHES.includes(entry.material) ? entry.material : 'matte' };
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
    mode: CAMERA_MODES.includes(input.mode) ? input.mode : 'orbit',
    fov: Math.min(100, Math.max(20, num(input.fov, 50))),
  };
}
const SHOT_TRANSITIONS = ['cut', 'fade', 'dissolve', 'wipe'];
function cleanShots(list) {
  if (list === undefined) return undefined;
  if (!Array.isArray(list) || list.length > 12) throw fail(400, 'A scene can hold at most 12 camera shots.');
  return list.map((entry, i) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw fail(400, `Shot ${i + 1} is invalid.`);
    return {
      id: typeof entry.id === 'string' && entry.id ? entry.id.slice(0, 60) : uid('shot'),
      name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim().slice(0, 40) : `Shot ${i + 1}`,
      duration: Math.min(30, Math.max(0.5, num(entry.duration, 4))),
      transition: SHOT_TRANSITIONS.includes(entry.transition) ? entry.transition : 'cut',
      camera: cleanCamera(entry.camera) || cleanCamera({ preset: 'medium', azimuth: 0, elevation: 10, distance: 7, focusIndex: 0 }),
    };
  });
}
function cleanLightingRig(input) {
  if (input === undefined) return undefined;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail(400, 'Lighting rig settings are invalid.');
  const grades = ['none', 'warm', 'noir', 'daylight', 'moonlit', 'dusk'];
  return {
    key: clampNum(input.key, 1.9, 0, 4), fill: clampNum(input.fill, 0.5, 0, 3),
    rim: clampNum(input.rim, 1.1, 0, 4), spot: clampNum(input.spot, 0, 0, 5),
    exposure: clampNum(input.exposure, 1.05, 0.4, 2),
    grade: grades.includes(input.grade) ? input.grade : 'none',
  };
}

function cleanSkeletonPose(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out = {};
  for (const [name, rot] of Object.entries(value).slice(0, 200)) {
    if (typeof name !== 'string' || !name || rot === null || typeof rot !== 'object') continue;
    out[name.slice(0, 60)] = { x: clampNum(rot.x, 0, -180, 180), y: clampNum(rot.y, 0, -180, 180), z: clampNum(rot.z, 0, -180, 180) };
  }
  return out;
}
function cleanPropTracks(list) {
  if (list === undefined) return undefined;
  if (!Array.isArray(list) || list.length > 30) throw fail(400, 'Prop animation tracks are invalid.');
  return list.map((track, i) => {
    if (!track || typeof track !== 'object' || Array.isArray(track)) throw fail(400, `Prop track ${i + 1} is invalid.`);
    const keys = Array.isArray(track.keys) ? track.keys.slice(0, 20).map(k => ({
      t: clampNum(k?.t, 0, 0, 60), x: clampNum(k?.x, 0, -30, 30), z: clampNum(k?.z, 0, -30, 30), rotY: clampNum(k?.rotY, 0, -180, 180),
    })).sort((a, b) => a.t - b.t) : [];
    return { propIndex: Math.min(29, Math.max(0, Math.floor(num(track.propIndex, 0)))), keys };
  });
}
const PARTICLE_KINDS = ['none', 'rain', 'snow', 'sparks', 'dust'];
function cleanParticles(input) {
  if (input === undefined) return undefined;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail(400, 'Particle settings are invalid.');
  return { kind: PARTICLE_KINDS.includes(input.kind) ? input.kind : 'none', density: clampNum(input.density, 0.5, 0, 1) };
}
function cleanTags(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(v => typeof v === 'string').map(v => v.trim().slice(0, 30)).filter(Boolean))].slice(0, 8);
}
function cleanPrefabObjects(list) {
  if (!Array.isArray(list) || list.length > 60) throw fail(400, 'Prefab object lists can hold at most 60 objects.');
  return list.map((o, i) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw fail(400, `Prefab object ${i + 1} is invalid.`);
    return {
      kind: WORLD_KINDS.includes(o.kind) ? o.kind : 'custom',
      name: typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 80) : `Object ${i + 1}`,
      x: clampNum(o.x, 0, -60, 60), z: clampNum(o.z, 0, -60, 60), rotY: clampNum(o.rotY, 0, -180, 180), scale: clampNum(o.scale, 1, 0.2, 4),
    };
  });
}

export function attachStudio3d(app, store, storage = createStorage()) {
  const route = fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);
  const uploads = () => { store.data.modelUploads ||= []; return store.data.modelUploads; };
  const pruneUploads = () => { const cutoff = Date.now() - MODEL_UPLOAD_TTL_MS; store.data.modelUploads = uploads().filter(upload => Date.parse(upload.created || 0) > cutoff); return store.data.modelUploads; };
  const cleanModelName = (value, format) => {
    let name = '';
    try { name = path.basename(decodeURIComponent(String(value || ''))).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 160); } catch { name = ''; }
    return name || `model.${format}`;
  };
  async function persistCharacterModel(novel, character, buffer, rawName) {
    if (!buffer.length) throw fail(400, 'Send the model file as the request body.');
    if (buffer.length > MODEL_MAX_BYTES) throw fail(413, 'Models are limited to 25 MB — export a lighter GLB (Meshopt compression reduces size dramatically).');
    const format = detectModelFormat(buffer);
    ensure(novel);
    let entry = findDesign(novel, character.id);
    if (!entry) { entry = { entityId: character.id, current: defaultDesignFor(character), versions: [], outfits: [] }; novel.characterDesigns.push(entry); }
    const name = cleanModelName(rawName, format);
    const key = `novels/${novel.id}/characters/${character.id}/model-${uid('m')}.${format}`;
    await storage.put(key, buffer);
    const previous = entry.model;
    entry.model = { key, name, format, size: buffer.length, uploadedAt: nowIso() };
    entry.updatedAt = nowIso();
    touch(store, novel);
    if (previous?.key && previous.key !== key) { try { await storage.delete(previous.key); } catch { /* orphaned object: harmless, best-effort cleanup */ } }
    return { model: publicModel(entry.model), design: publicEntry(entry) };
  }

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
      settings: { sky: 'dusk', fog: true, grid: true, mountainCount: 6, forestCount: 10, waterLevel: 30, weather: 'none', wind: 0.5, clouds: false },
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
    for (const key of WORLD_SETTING_KEYS) if (req.body[key] !== undefined) world.settings[key] = req.body[key];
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
    color: req.body.color || null, material: MATERIAL_FINISHES.includes(req.body.material) ? req.body.material : 'matte', connections: [],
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
    for (const key of ['kind', 'name', 'description', 'entityId', 'chapterId', 'color', 'material']) if (req.body[key] !== undefined) candidate[key] = req.body[key];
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
        color: raw.color || null, material: MATERIAL_FINISHES.includes(raw.material) ? raw.material : 'matte', connections: [],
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
    for (const key of WORLD_SETTING_KEYS) if (req.body[key] !== undefined) world.settings[key] = req.body[key];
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

  const DESIGN_KEYS = ['height', 'build', 'skinTone', 'eyeColor', 'hairStyle', 'hairColor', 'outfitTop', 'outfitBottom', 'outfitColor', 'accentColor', 'pose', 'expression', 'accessories', 'lighting', 'headScale', 'breadth', 'materialFinish', 'poseJoints', 'ikTarget', 'noseSize', 'earSize', 'jawWidth', 'chinLength', 'eyeScale', 'armLength', 'legLength', 'muscle', 'roughness', 'metalness', 'skeletonPose', 'eyeSpacing', 'eyeShape', 'browThickness', 'lipFullness', 'cheekFullness', 'expressionIntensity', 'handScale', 'hairLength', 'hairHighlight', 'bangs', 'bottomColor', 'shoeColor', 'shoeStyle', 'backdrop', 'gloveColor', 'construction', 'figureStyle', 'mouthTopology', 'noseTopology', 'buildType', 'hipScale', 'age', 'styleShader', 'styleOutline', 'subdivisionLevel', 'blush', 'faceWidth', 'faceLength', 'jawSharpness', 'chinShape', 'foreheadHeight', 'eyeWidth', 'eyeAngle', 'irisSize', 'pupilShape', 'eyelashStyle', 'browAngle', 'eyebrowColor', 'nosePosition', 'noseShape', 'mouthWidth', 'mouthPosition', 'earPosition', 'earShape', 'hairVolume', 'hairFringe', 'hairGradient', 'torsoLength', 'footScale', 'sleeveColor', 'collarColor', 'outlineWidth', 'realismPreset', 'skinDetail', 'eyeRealism', 'hairRealism', 'facialDetail', 'materialRoughness', 'lightingIntensity', 'outlineStrength'];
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
    // v2 nested character spec ({version:2, meta, head, body, outfit[], hair, eyes, style})
    // maps onto the same flat keys; flat keys already copied above win.
    if (req.body.head || req.body.body || req.body.meta || req.body.eyes || req.body.style || Array.isArray(req.body.outfit)) {
      Object.assign(entry.current, cleanDesignParams(req.body));
    }
    if (req.body.poseJoints !== undefined) entry.current.poseJoints = cleanPoseJoints(req.body.poseJoints);
    if (req.body.ikTarget !== undefined) entry.current.ikTarget = cleanIkTarget(req.body.ikTarget);
    if (req.body.skeletonPose !== undefined) entry.current.skeletonPose = cleanSkeletonPose(req.body.skeletonPose);
    entry.updatedAt = nowIso();
    touch(store, novel);
    res.json({ design: publicEntry(entry) });
  }));

  const OUTFIT_KEYS = ['outfitTop', 'outfitBottom', 'outfitColor', 'accentColor', 'bottomColor', 'shoeColor', 'shoeStyle', 'accessories'];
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
    res.status(201).json(await persistCharacterModel(novel, character, buffer, req.headers['x-model-name']));
  }));

  // Vercel Functions cap a request body at 4.5 MB, while the character studio
  // supports models up to 25 MB. The client uploads those in <=3 MB chunks;
  // chunks live in the configured persistent store until complete, so a cold
  // start between chunks does not lose progress.
  app.post('/api/novels/:id/characters/:characterId/design/model/chunks', route(async (req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = findCharacter(branch.data, req.params.characterId);
    ensure(novel);
    const size = Number(req.body?.size);
    if (!Number.isInteger(size) || size < 1 || size > MODEL_MAX_BYTES) throw fail(400, 'Models must be between 1 byte and 25 MB.');
    pruneUploads();
    const upload = { id: uid('upload'), novelId: novel.id, characterId: character.id, name: cleanModelName(req.body?.name, 'glb'), size, chunkBytes: MODEL_CHUNK_BYTES, received: [], created: nowIso() };
    uploads().unshift(upload);
    store.data.modelUploads = uploads().slice(0, 20);
    store.save();
    res.status(201).json({ uploadId: upload.id, chunkBytes: upload.chunkBytes, chunks: Math.ceil(size / upload.chunkBytes) });
  }));
  app.put('/api/novels/:id/characters/:characterId/design/model/chunks/:uploadId/:index', express.raw({ type: () => true, limit: '4mb' }), route(async (req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = findCharacter(branch.data, req.params.characterId);
    pruneUploads();
    const upload = uploads().find(item => item.id === req.params.uploadId && item.novelId === novel.id && item.characterId === character.id);
    if (!upload) throw fail(404, 'Model upload not found or expired.');
    const index = Number(req.params.index);
    const total = Math.ceil(upload.size / upload.chunkBytes);
    if (!Number.isInteger(index) || index < 0 || index >= total) throw fail(400, 'Invalid model chunk index.');
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const expected = index === total - 1 ? upload.size - upload.chunkBytes * (total - 1) : upload.chunkBytes;
    if (!buffer.length || buffer.length > expected) throw fail(400, 'That model chunk has the wrong size.');
    await storage.put(`model-uploads/${upload.id}/${index}`, buffer);
    upload.received = [...new Set([...(upload.received || []), index])].sort((a, b) => a - b);
    store.save();
    res.json({ received: upload.received.length, total });
  }));
  app.post('/api/novels/:id/characters/:characterId/design/model/chunks/:uploadId/complete', route(async (req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = findCharacter(branch.data, req.params.characterId);
    pruneUploads();
    const upload = uploads().find(item => item.id === req.params.uploadId && item.novelId === novel.id && item.characterId === character.id);
    if (!upload) throw fail(404, 'Model upload not found or expired.');
    const total = Math.ceil(upload.size / upload.chunkBytes);
    const received = new Set(upload.received || []);
    const missing = Array.from({ length: total }, (_, index) => index).filter(index => !received.has(index));
    if (missing.length) throw fail(400, `Model upload is incomplete. Missing chunk ${missing[0] + 1} of ${total}.`);
    const parts = [];
    for (let index = 0; index < total; index += 1) parts.push(await storage.get(`model-uploads/${upload.id}/${index}`));
    const buffer = Buffer.concat(parts);
    if (buffer.length !== upload.size) throw fail(400, 'The assembled model size does not match the upload. Please retry.');
    const result = await persistCharacterModel(novel, character, buffer, upload.name);
    store.data.modelUploads = uploads().filter(item => item.id !== upload.id);
    store.save();
    await Promise.allSettled(Array.from({ length: total }, (_, index) => storage.delete(`model-uploads/${upload.id}/${index}`)));
    res.status(201).json(result);
  }));
  app.delete('/api/novels/:id/characters/:characterId/design/model/chunks/:uploadId', route(async (req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = findCharacter(branch.data, req.params.characterId);
    const upload = uploads().find(item => item.id === req.params.uploadId && item.novelId === novel.id && item.characterId === character.id);
    if (!upload) throw fail(404, 'Model upload not found or expired.');
    store.data.modelUploads = uploads().filter(item => item.id !== upload.id);
    store.save();
    await Promise.allSettled((upload.received || []).map(index => storage.delete(`model-uploads/${upload.id}/${index}`)));
    res.json({ ok: true });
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

  // ------------------------------------------------------------ character presets (Advanced 3D Evolution)
  app.get('/api/novels/:id/character-presets', route((req, res) => {
    const novel = ensure(store.novel(req.params.id));
    res.json({ presets: novel.characterPresets });
  }));

  app.post('/api/novels/:id/character-presets', route((req, res) => {
    const { novel } = branchOf(store, req); ensure(novel);
    if (novel.characterPresets.length >= 60) throw fail(400, 'Preset library is full (60 maximum).');
    const preset = { id: uid('preset'), name: req.body.name, params: cleanDesignParams(req.body.params), createdAt: nowIso() };
    novel.characterPresets.push(preset);
    touch(store, novel);
    res.status(201).json({ preset, presets: novel.characterPresets });
  }));

  app.delete('/api/novels/:id/character-presets/:presetId', route((req, res) => {
    const { novel } = branchOf(store, req); ensure(novel);
    const before = novel.characterPresets.length;
    novel.characterPresets = novel.characterPresets.filter(p => p.id !== req.params.presetId);
    if (novel.characterPresets.length === before) throw fail(404, 'Preset not found.');
    touch(store, novel);
    res.json({ ok: true, presets: novel.characterPresets });
  }));

  // ------------------------------------------------------------ reusable 3D asset library (Advanced 3D Evolution)
  const publicAsset = asset => { if (!asset) return null; const { key, ...rest } = asset; return rest; };
  const findAsset = (novel, id) => { ensure(novel); const asset = novel.assets3d.find(a => a.id === id); if (!asset) throw fail(404, 'Asset not found.'); return asset; };
  const cleanMaterial = m => {
    const src = m && typeof m === 'object' && !Array.isArray(m) ? m : {};
    const color = typeof src.color === 'string' && /^#[0-9a-f]{6}$/i.test(src.color) ? src.color : '#60dfbd';
    return { color, roughness: clampNum(src.roughness, 0.7, 0, 1), metalness: clampNum(src.metalness, 0.1, 0, 1) };
  };

  app.get('/api/novels/:id/assets3d', route((req, res) => {
    const novel = ensure(store.novel(req.params.id));
    res.json({ assets: novel.assets3d.map(publicAsset) });
  }));

  app.post('/api/novels/:id/assets3d', route((req, res) => {
    const { novel } = branchOf(store, req); ensure(novel);
    const prefab = req.body.kind === 'prefab';
    if (prefab && !['world', 'prop', 'character', 'effect'].includes(req.body.category)) throw fail(400, 'Choose a category (world, prop, character or effect) for this prefab.');
    if (!prefab && req.body.category !== 'material') throw fail(400, 'Model assets are uploaded as files; JSON assets in this library are material presets or prefabs.');
    if (novel.assets3d.length >= 200) throw fail(400, 'Asset library is full (200 maximum).');
    const asset = prefab
      ? { id: uid('asset'), name: req.body.name, category: req.body.category, kind: 'prefab', format: 'prefab', size: 0, thumbnail: null, material: null, prefab: { objects: cleanPrefabObjects(req.body.prefab?.objects) }, tags: cleanTags(req.body.tags), createdAt: nowIso() }
      : { id: uid('asset'), name: req.body.name, category: 'material', kind: 'material', format: 'material', size: 0, thumbnail: null, material: cleanMaterial(req.body.material), tags: cleanTags(req.body.tags), createdAt: nowIso() };
    novel.assets3d.push(asset);
    touch(store, novel);
    res.status(201).json({ asset: publicAsset(asset), assets: novel.assets3d.map(publicAsset) });
  }));

  app.post('/api/novels/:id/assets3d/model', express.raw({ type: () => true, limit: '26mb' }), route(async (req, res) => {
    const { novel } = branchOf(store, req); ensure(novel);
    const category = String(req.headers['x-asset-category'] || '');
    if (!ASSET_CATEGORIES.includes(category) || category === 'material') throw fail(400, 'Choose an asset category (character, world, prop or effect) before uploading.');
    if (novel.assets3d.length >= 200) throw fail(400, 'Asset library is full (200 maximum).');
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!buffer.length) throw fail(400, 'Send the model file as the request body.');
    if (buffer.length > MODEL_MAX_BYTES) throw fail(413, 'Models are limited to 25 MB.');
    const format = detectModelFormat(buffer);
    let name = '';
    try { name = path.basename(decodeURIComponent(String(req.headers['x-asset-name'] || ''))).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 160); } catch { name = ''; }
    if (!name) name = `asset.${format}`;
    const key = `novels/${novel.id}/assets/${uid('asset')}.${format}`;
    await storage.put(key, buffer);
    const asset = { id: uid('asset'), name, category, kind: 'model', format, size: buffer.length, thumbnail: null, material: null, tags: cleanTags(String(req.headers['x-asset-tags'] || '').split(',').map(s => s.trim()).filter(Boolean)), key, createdAt: nowIso() };
    novel.assets3d.push(asset);
    touch(store, novel);
    res.status(201).json({ asset: publicAsset(asset) });
  }));

  app.get('/api/novels/:id/assets3d/:assetId/file', route(async (req, res) => {
    const novel = ensure(store.novel(req.params.id));
    const asset = findAsset(novel, req.params.assetId);
    if (asset.kind !== 'model' || !asset.key) throw fail(404, 'This asset has no model file.');
    let buffer;
    try { buffer = await storage.get(asset.key); }
    catch (error) { if (error.status === 404 || error.code === 'ENOENT') throw fail(404, 'The asset file is missing from storage.'); throw error; }
    res.setHeader('Content-Type', asset.format === 'glb' ? 'model/gltf-binary' : 'model/gltf+json');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Content-Disposition', `inline; filename="${String(asset.name).replace(/["\r\n]/g, '')}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(buffer);
  }));

  app.post('/api/novels/:id/assets3d/:assetId/thumbnail', route((req, res) => {
    const { novel } = branchOf(store, req);
    const asset = findAsset(novel, req.params.assetId);
    const thumbnail = String(req.body.thumbnail || '');
    if (!thumbnail.startsWith('data:image/jpeg;base64,')) throw fail(400, 'Thumbnails must be JPEG data URLs.');
    asset.thumbnail = thumbnail;
    touch(store, novel);
    res.json({ asset: publicAsset(asset) });
  }));

  app.post('/api/novels/:id/assets3d/:assetId/apply-character', route(async (req, res) => {
    const { novel, branch } = branchOf(store, req); ensure(novel);
    const character = findCharacter(branch.data, req.body.characterId);
    const asset = findAsset(novel, req.params.assetId);
    if (asset.kind !== 'model' || !asset.key) throw fail(400, 'Only model assets can be applied to a character.');
    let entry = findDesign(novel, character.id);
    if (!entry) { entry = { entityId: character.id, current: defaultDesignFor(character), versions: [], outfits: [] }; novel.characterDesigns.push(entry); }
    let buffer;
    try { buffer = await storage.get(asset.key); }
    catch (error) { if (error.status === 404 || error.code === 'ENOENT') throw fail(404, 'The asset file is missing from storage.'); throw error; }
    const previous = entry.model;
    const key = `novels/${novel.id}/characters/${character.id}/model-${uid('m')}.${asset.format}`;
    await storage.put(key, buffer);
    entry.model = { key, name: asset.name, format: asset.format, size: buffer.length, uploadedAt: nowIso() };
    entry.updatedAt = nowIso();
    touch(store, novel);
    if (previous?.key && previous.key !== key) { try { await storage.delete(previous.key); } catch { /* best-effort cleanup */ } }
    res.json({ design: publicEntry(entry), asset: publicAsset(asset) });
  }));

  app.delete('/api/novels/:id/assets3d/:assetId', route(async (req, res) => {
    const { novel } = branchOf(store, req); ensure(novel);
    const asset = findAsset(novel, req.params.assetId);
    novel.assets3d = novel.assets3d.filter(a => a.id !== asset.id);
    touch(store, novel);
    if (asset.key) { try { await storage.delete(asset.key); } catch { /* record already removed */ } }
    res.json({ ok: true, assets: novel.assets3d.map(publicAsset) });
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
      shots: cleanShots(req.body.shots) || [], lightingRig: cleanLightingRig(req.body.lightingRig) || cleanLightingRig({}),
      propTracks: cleanPropTracks(req.body.propTracks) || [], particles: cleanParticles(req.body.particles) || { kind: 'none', density: 0.5 },
      worldId: typeof req.body.worldId === 'string' && req.body.worldId ? req.body.worldId.slice(0, 60) : null,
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
    const shots = cleanShots(req.body.shots); if (shots) scene.shots = shots;
    const rig = cleanLightingRig(req.body.lightingRig); if (rig) scene.lightingRig = rig;
    const tracks = cleanPropTracks(req.body.propTracks); if (tracks) scene.propTracks = tracks;
    const particles = cleanParticles(req.body.particles); if (particles) scene.particles = particles;
    if (req.body.worldId !== undefined) scene.worldId = typeof req.body.worldId === 'string' && req.body.worldId ? req.body.worldId.slice(0, 60) : null;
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
      lighting: template.lighting, camera: { ...template.camera }, shots: [], lightingRig: cleanLightingRig({}),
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
