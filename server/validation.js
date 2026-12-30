import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHARACTER_SECRET_KINDS, CONTROL_KEYS, ENTITY_TYPES, KNOWLEDGE, MODES, RELATIONSHIP_KINDS, STYLES } from './seed.js';
import { detectConflicts } from './engine.js';
import { MEMORY_KINDS, PLOT_BEATS } from './memory.js';
import { fail, safeId } from './security.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const bad = label => fail(400, `Invalid ${label}.`);
const text = (max = 2000, min = 0) => (value, label) => { if (typeof value !== 'string' || value.trim().length < min || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw bad(label); return value.trim(); };
const integer = (min, max = 100000) => (value, label) => { if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw bad(label); return value; };
const finite = (min, max) => (value, label) => { if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw bad(label); return value; };
const choice = values => (value, label) => { if (!values.includes(value)) throw bad(label); return value; };
const identifier = (value, label) => { if (!safeId(value)) throw bad(label); return value; };
const nullable = validator => (value, label) => value === null ? null : validator(value, label);
const optionalIdentifier = (value, label) => value === null || value === '' ? null : identifier(value, label);
const list = (validator, max = 100, unique = true) => (value, label) => { if (!Array.isArray(value) || value.length > max) throw bad(label); const items = value.map((v, i) => validator(v, `${label} item ${i + 1}`)); if (unique && new Set(items).size !== items.length) throw fail(400, `Duplicate ${label} are not allowed.`); return items; };
const boolValue = (value, label) => { if (typeof value !== 'boolean') throw bad(label); return value; };
const object = (value, label) => { if (!plain(value) || Object.keys(value).length > 100) throw bad(label); return value; };
const stringMap = (max = 2000) => (value, label) => { const result = object(value, label); for (const [key, item] of Object.entries(result)) { identifier(key, label); result[key] = text(max)(item, `${label} ${key}`); } return result; };
const knowledgeMap = (value, label) => { const result = object(value, label); for (const [key, status] of Object.entries(result)) { identifier(key, label); if (!KNOWLEDGE.includes(status)) throw bad(label); } return result; };
const assetTypes = ['Cover', 'Character portrait', 'Reference'];
const imageSizes = ['1024x1536', '1536x1024', '1024x1024', '768x1024', '512x768', '1280x720'];
const imageProviders = ['auto', 'comfyui', 'openai', 'local'];
const imageViews = ['portrait', 'full-body', 'sheet', 'expressions', 'clothing', 'pose'];
const imageLockAttributes = ['face', 'hair', 'eyes', 'skin', 'build', 'age', 'outfit', 'scars', 'accessories', 'palette'];
const mangaStudioStyles = ['Black-and-white manga', 'Full-colour manga', 'Anime', 'Webtoon', 'Graphic novel', 'Chibi'];
const mangaStudioLayouts = ['page', 'webtoon'];
const mangaPageLayouts = ['auto', '1', '2', '3', '4', '6', '9'];
const mangaDirections = ['rtl', 'ltr', 'vertical'];
const dataUrl = (value, label) => {
  if (typeof value !== 'string' || value.length > 12 * 1024 * 1024 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)) throw fail(400, 'Use a PNG, JPEG or WebP image under 8 MB.');
  return value;
};
const eventTypes = ['Story event', 'Historical', 'Planned', 'Flashback', 'Future'];
const locationKinds = ['continent', 'country', 'city', 'village', 'building', 'forest', 'mountain', 'ocean', 'secret'];
const bibleEntryKinds = ['rule', 'magic', 'lore', 'object', 'history'];
const chapterStatuses = ['Draft', 'In progress', 'Complete'];
const scoreKeys = ['trust', 'emotionalStability', 'loyalty', 'confidence', 'motivation', 'physicalCondition'];
const profileKeys = ['nickname','age','birthday','gender','pronouns','species','occupation','background','height','build','hair','eyes','facialFeatures','clothing','voice','bodyLanguage','distinguishingMarks','strengths','weaknesses','habits','fears','motivations','values','beliefs','emotionalTriggers','communicationStyle','childhood','internalConflicts','insecurities','defenseMechanisms','contradictions','vulnerabilities','desires','regrets','family','education','relationships','events','achievements','failures','secrets','secretIdentities','hiddenRelationships','secretMotivations','unrevealedBackstories','plannedBetrayals','futureRevelations','arcs','personalityChanges','relationshipChanges','emotionalProgression','turningPoints','appearance','personality','skills','abilities','goals','speechPatterns'];
const psychologyKeys = ['publicIdentity', 'privateIdentity', 'hiddenIdentity', 'subconsciousConflicts', 'evolution', 'coreDesire', 'externalGoal', 'internalNeed', 'greatestFear', 'deepestRegret', 'personalValues', 'moralBoundaries', 'emotionalVulnerabilities', 'defenseMechanisms', 'trustPatterns', 'communicationStyle', 'senseOfHumor', 'conflictResponse', 'stressResponse', 'decisionMaking', 'selfImage', 'publicReputation', 'personalityAnalysis', 'fears', 'desires', 'insecurities', 'emotionalTriggers', 'internalConflicts', 'development'];

function image(value, label) {
  if (typeof value !== 'string' || value.length > 3 * 1024 * 1024) throw bad(label);
  if (value.startsWith('/assets/')) {
    const relative = value.slice('/assets/'.length);
    if (!/^[A-Za-z0-9_-]+\.(png|jpe?g|webp|gif)$/i.test(relative)) throw bad(label);
    const file = path.join(root, 'public', 'assets', relative);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw fail(400, 'The local image was not found.');
    return value;
  }
  const match = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[2].length % 4 !== 0) throw fail(400, 'Use a PNG, JPEG, WebP, or GIF image.');
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > 2 * 1024 * 1024 || bytes.toString('base64') !== match[2]) throw fail(400, 'Images must be smaller than 2 MB and valid base64.');
  const valid = match[1] === 'png' ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) : match[1] === 'jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 : match[1] === 'gif' ? ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString()) : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
  if (!valid) throw fail(400, 'The image data does not match its file type.');
  return value;
}

function state(value, label) {
  const result = object(value, label);
  for (const [key, item] of Object.entries(result)) {
    if (scoreKeys.includes(key)) result[key] = finite(0, 100)(item, `state ${key}`);
    else if (key === 'chapter') result[key] = integer(1)(item, 'state chapter');
    else if (key === 'relationshipStatus') result[key] = text(200)(item, 'relationship status');
    else if (key === 'age') result[key] = finite(0, 10000)(item, 'state age');
    else if (key === 'abilities') result[key] = list(text(100), 50)(item, 'state abilities');
    else if (key === 'knowledge') result[key] = list(text(200), 100, false)(item, 'state knowledge');
    else if (key === 'relationshipTrust') { result[key] = object(item, 'relationship trust'); for (const [id, score] of Object.entries(item)) { identifier(id, 'relationship trust character'); result[key][id] = finite(0, 100)(score, 'relationship trust score'); } }
    else throw bad('state field');
  }
  return result;
}

const worldObjectKinds = ['location', 'building', 'mountain', 'forest', 'river', 'ocean', 'landmark', 'custom'];
const worldObject = (value, label) => {
  const result = object(value, label);
  const allowed = ['id', 'kind', 'name', 'description', 'entityId', 'chapterId', 'x', 'z', 'rotY', 'scale', 'color', 'connections', 'material'];
  for (const key of Object.keys(result)) if (!allowed.includes(key)) throw bad('world object field');
  const clean = {};
  if (result.id !== undefined) clean.id = identifier(result.id, 'world object ID');
  clean.kind = choice(worldObjectKinds)(result.kind, 'world object kind');
  clean.name = text(160, 1)(result.name, 'world object name');
  if (result.description !== undefined) clean.description = text(3000)(result.description, 'world object description');
  if (result.entityId !== undefined) clean.entityId = nullable(identifier)(result.entityId, 'linked entity ID');
  if (result.chapterId !== undefined) clean.chapterId = nullable(identifier)(result.chapterId, 'linked chapter ID');
  for (const key of ['x', 'z']) if (result[key] !== undefined) clean[key] = finite(-40, 40)(result[key], `world object ${key}`);
  if (result.rotY !== undefined) clean.rotY = finite(-360, 360)(result.rotY, 'world object rotation');
  if (result.scale !== undefined) clean.scale = finite(0.3, 4)(result.scale, 'world object scale');
  if (result.color !== undefined) clean.color = result.color === null ? null : text(30)(result.color, 'world object colour');
  if (result.material !== undefined) clean.material = choice(['matte', 'satin', 'glossy', 'metallic'])(result.material, 'world object material');
  if (result.connections !== undefined) clean.connections = list(identifier, 120)(result.connections, 'world object connections');
  return clean;
};
const terrainField = (value, label) => {
  const s = text(8000)(value, label);
  if (s === '') return s;
  if (!/^-?\d{1,3}(,-?\d{1,3})*$/.test(s) || s.split(',').length !== 1089) throw bad(label);
  return s;
};
const paintField = (value, label) => {
  const s = text(1089)(value, label);
  if (s !== '' && !/^[0-4]{1089}$/.test(s)) throw bad(label);
  return s;
};
const worldLayout = (value, label) => {
  const items = list(worldObject, 120, false)(value, label);
  const ids = items.map(item => item.id).filter(Boolean);
  if (new Set(ids).size !== ids.length) throw fail(400, 'Duplicate world object IDs are not allowed.');
  return items;
};

const schemas = {
  'POST /api/novels': { title: text(160, 1), genre: text(80), description: text(3000) },
  'PATCH /api/novels/:id': { title: text(160, 1), genre: text(80), description: text(3000), coverAssetId: nullable(text(80)) },
  'POST /api/novels/:id/entities': { name: text(160, 1), type: choice(ENTITY_TYPES), description: text(5000), role: text(160) },
  'PATCH /api/novels/:id/entities/:entityId': { name: text(160, 1), type: choice(ENTITY_TYPES), description: text(5000), role: text(160), quote: text(1000), profile: (value, label) => { const result = stringMap(3000)(value, label); for (const key of Object.keys(result)) if (!profileKeys.includes(key)) throw bad('profile field'); return result; }, avatar: nullable(value => value === '' ? null : image(value, 'avatar')), psychology: (value, label) => { const result = stringMap(3000)(value, label); for (const key of Object.keys(result)) if (!psychologyKeys.includes(key)) throw bad('psychology field'); return result; }, state, x: finite(0, 2000), y: finite(0, 2000) },
  'POST /api/novels/:id/relationships': { from: identifier, to: identifier, label: text(100, 1), description: text(3000), strength: integer(0, 100), fromChapter: integer(0), toChapter: integer(0) },
  'PATCH /api/novels/:id/relationships/:relationshipId': { label: text(100, 1), description: text(3000), status: choice(['approved', 'suggested', 'rejected']), strength: integer(0, 100), fromChapter: integer(0), toChapter: integer(0) },
  'POST /api/novels/:id/characters/:characterId/state': { chapter: integer(1), state },
  'POST /api/novels/:id/secrets': { title: text(160, 1), description: text(5000), plannedChapter: integer(1), consequences: text(3000), entityId: nullable(identifier) },
  'PATCH /api/novels/:id/secrets/:secretId': { title: text(160, 1), description: text(5000), plannedChapter: integer(1), actualChapter: nullable(integer(1)), consequences: text(3000), notes: text(5000), characterId: identifier, knowledge: choice(KNOWLEDGE), knowledgeMap: (value, label) => { const result = object(value, label); for (const [id, status] of Object.entries(result)) { identifier(id, 'knowledge character'); choice(KNOWLEDGE)(status, 'knowledge state'); } return result; }, chapter: integer(1) },
  'POST /api/novels/:id/chapters': { title: text(160, 1), number: integer(1), content: text(200000), status: choice(chapterStatuses) },
  'PATCH /api/novels/:id/chapters/:chapterId': { title: text(160, 1), content: text(200000), status: choice(chapterStatuses), expectedRevision: integer(1) },
  'POST /api/novels/:id/generate': { prompt: text(10000, 1), input: text(10000, 1), style: choice(STYLES), customStyle: text(2000), mode: text(80), creativity: finite(0, 100), perspective: text(80), tense: text(40), tone: text(80), genre: text(80), language: text(80), targetWords: integer(25, 3000), model: text(100), controls: (value, label) => { const result = object(value, label); for (const [key, item] of Object.entries(result)) { if (!CONTROL_KEYS.includes(key)) throw bad(`control ${key}`); result[key] = finite(0, 100)(item, `control ${key}`); } return result; } },
'POST /api/novels/:id/generate/stream': { prompt: text(10000, 1), input: text(10000, 1), style: choice(STYLES), customStyle: text(2000), mode: text(80), creativity: finite(0, 100), perspective: text(80), tense: text(40), tone: text(80), genre: text(80), language: text(80), targetWords: integer(25, 3000), model: text(100), controls: (value, label) => { const result = object(value, label); for (const [key, item] of Object.entries(result)) { if (!CONTROL_KEYS.includes(key)) throw bad(`control ${key}`); result[key] = finite(0, 100)(item, `control ${key}`); } return result; } },
  'POST /api/novels/:id/visuals/generate': { kind: choice(['manga','cover','portrait']), prompt: text(3000, 1), style: text(100), genre: text(80), size: choice(['1024x1024','1024x1536','1536x1024']) },
  'POST /api/novels/:id/chat': { characterId: identifier, message: text(5000, 1), mode: choice(MODES) },
  'POST /api/novels/:id/chat/:messageId/notes': { characterId: identifier },
  'POST /api/novels/:id/chat/:messageId/canon': { characterId: identifier, chapter: integer(1) },
  'POST /api/novels/:id/branches': { name: text(160, 1), description: text(3000), forkChapter: integer(0) },
  'POST /api/novels/:id/branches/:branchId/merge': { targetId: identifier, ideas: list(text(3000, 1), 100) },
  'POST /api/novels/:id/events': { title: text(160, 1), chapter: integer(0), date: text(160), description: text(5000), entityIds: list(identifier, 100), type: choice(eventTypes) },
  'PATCH /api/novels/:id/events/:eventId': { title: text(160, 1), chapter: integer(0), date: text(160), description: text(5000), entityIds: list(identifier, 100), type: choice(eventTypes) },
  'POST /api/novels/:id/memory': { text: text(5000, 1), chapter: integer(0), type: text(80), classification: choice(['CANON','DRAFT','AI SUGGESTION','SECRET','RETCONNED']) },
  'PATCH /api/novels/:id/memory/:memoryId': { text: text(5000, 1), chapter: integer(0), type: text(80), classification: choice(['CANON','DRAFT','AI SUGGESTION','SECRET','RETCONNED']) },
  'POST /api/novels/:id/conflicts/:conflictId/resolve': { note: text(5000) },
  'POST /api/novels/:id/assets': { name: text(160, 1), type: choice(assetTypes), url: image, entityId: nullable(identifier) },
  'PATCH /api/novels/:id/assets/:assetId': { name: text(160, 1), type: choice(assetTypes), entityId: nullable(value => value === '' ? null : identifier(value, 'entity ID')) },
  'POST /api/novels/:id/memories': { kind: choice(MEMORY_KINDS), title: text(200, 1), body: text(8000, 1), importance: integer(1, 5), pinned: boolValue, chapterId: nullable(identifier), branchId: identifier },
  'PATCH /api/novels/:id/memories/:memoryId': { title: text(200, 1), body: text(8000, 1), kind: choice(MEMORY_KINDS), importance: integer(1, 5), pinned: boolValue, chapterId: nullable(identifier), status: choice(['active', 'suggested', 'dismissed']) },
  'POST /api/novels/:id/memories/suggest': {},
  'POST /api/novels/:id/consistency/analyze': {},
  'PATCH /api/novels/:id/consistency/:issueId': { status: choice(['open', 'ignored', 'resolved']), suggestion: text(3000), note: text(3000) },
  'POST /api/novels/:id/consistency/:issueId/accept-fix': {},
  'POST /api/novels/:id/coauthor': { action: choice(['continue', 'rewrite', 'improve-dialogue', 'fix-grammar', 'adjust-tone', 'expand', 'summarise', 'alternative-description', 'plot-suggestion', 'character-dialogue', 'deepen-emotion', 'custom']), text: text(50000), instruction: text(2000), tone: text(80), characterId: identifier, chapterId: identifier, model: text(100) },
  'POST /api/novels/:id/plot': { name: text(160, 1), branchId: identifier },
  'PATCH /api/novels/:id/plot/:versionId': { name: text(160, 1) },
  'POST /api/novels/:id/plot/:versionId/nodes': { beat: choice(PLOT_BEATS), title: text(160, 1), summary: text(3000), chapterId: nullable(identifier), connectsTo: list(identifier, 50), x: finite(0, 4000), y: finite(0, 4000) },
  'PATCH /api/novels/:id/plot/:versionId/nodes/:nodeId': { beat: choice(PLOT_BEATS), title: text(160, 1), summary: text(3000), chapterId: nullable(identifier), connectsTo: list(identifier, 50), order: integer(0, 1000), x: finite(0, 4000), y: finite(0, 4000) },
  'POST /api/novels/:id/plot/:versionId/nodes/:nodeId/connect': { targetNodeId: identifier },
  'POST /api/novels/:id/plot/:versionId/nodes/:nodeId/disconnect': { targetNodeId: identifier },
  'POST /api/novels/:id/plot/:versionId/derive': {},
  'POST /api/novels/:id/plot/generate': { name: text(160), premise: text(3000), model: text(100) },
  'POST /api/novels/:id/worlds3d': { name: text(160, 1), description: text(3000) },
  'PATCH /api/novels/:id/worlds3d/:worldId': { name: text(160, 1), description: text(3000), sky: choice(['dusk', 'day', 'night', 'dawn']), fog: boolValue, grid: boolValue, mountainCount: integer(0, 60), forestCount: integer(0, 80), waterLevel: integer(0, 100), terrain: terrainField, terrainPaint: paintField, timeOfDay: finite(0, 24), dayCycle: boolValue, weather: choice(['none', 'rain', 'snow']), wind: finite(0, 2), clouds: boolValue, seed: integer(0, 2147483647), vegetation: object },
  'POST /api/novels/:id/worlds3d/:worldId/objects': { kind: choice(['location', 'building', 'mountain', 'forest', 'river', 'ocean', 'landmark', 'custom', 'character']), name: text(160, 1), description: text(3000), entityId: nullable(identifier), chapterId: nullable(identifier), x: finite(-40, 40), z: finite(-40, 40), rotY: finite(-360, 360), scale: finite(0.3, 4), color: text(30), material: choice(['matte', 'satin', 'glossy', 'metallic']) },
  'PATCH /api/novels/:id/worlds3d/:worldId/objects/:objectId': { kind: choice(['location', 'building', 'mountain', 'forest', 'river', 'ocean', 'landmark', 'custom']), name: text(160, 1), description: text(3000), entityId: nullable(identifier), chapterId: nullable(identifier), x: finite(-40, 40), z: finite(-40, 40), rotY: finite(-360, 360), scale: finite(0.3, 4), color: text(30), material: choice(['matte', 'satin', 'glossy', 'metallic']) },
  'POST /api/novels/:id/worlds3d/:worldId/objects/:objectId/connect': { targetObjectId: identifier },
  'PUT /api/novels/:id/worlds3d/:worldId/layout': { objects: worldLayout, sky: choice(['dusk', 'day', 'night', 'dawn']), fog: boolValue, grid: boolValue, mountainCount: integer(0, 60), forestCount: integer(0, 80), waterLevel: integer(0, 100), terrain: terrainField, terrainPaint: paintField, timeOfDay: finite(0, 24), dayCycle: boolValue, weather: choice(['none', 'rain', 'snow']), wind: finite(0, 2), clouds: boolValue },
  'POST /api/novels/:id/worlds3d/:worldId/objects/:objectId/disconnect': { targetObjectId: identifier },
  'POST /api/novels/:id/worlds3d/:worldId/states': { name: text(160) },
  'POST /api/novels/:id/worlds3d/:worldId/states/:stateId/restore': {},
  'PUT /api/novels/:id/characters/:characterId/design': { label: text(120), height: finite(1.1, 2.4), build: integer(1, 5), skinTone: text(30), eyeColor: text(30), hairStyle: choice(['bald', 'buzz', 'short', 'bob', 'curly', 'layered', 'long', 'hime', 'ponytail', 'twintails', 'braid', 'bun', 'mohawk']), hairColor: text(30), outfitTop: text(40), outfitBottom: text(40), outfitColor: text(30), accentColor: text(30), pose: choice(['stand', 'heroic', 'relaxed', 'action', 'seated', 'a-pose', 't-pose']), expression: choice(['neutral', 'smile', 'happy', 'serious', 'fierce', 'angry', 'sad', 'surprised', 'confused', 'nervous', 'determined', 'tired', 'embarrassed']), accessories: list(choice(['glasses', 'hat', 'earring', 'earrings', 'necklace', 'cloak', 'sword', 'headphones', 'gloves', 'belt', 'bracelet']), 12), lighting: choice(['studio', 'warm', 'noir', 'daylight', 'moonlit', 'cinematic', 'sunset', 'night', 'anime']), headScale: finite(0.8, 1.3), breadth: finite(0.8, 1.3), materialFinish: choice(['matte', 'satin', 'glossy', 'metallic']), poseJoints: object, ikTarget: nullable(object), noseSize: finite(0.45, 1.4), earSize: finite(0.7, 1.4), jawWidth: finite(0.7, 1.4), chinLength: finite(0.7, 1.4), eyeScale: finite(0.7, 1.4), armLength: finite(0.85, 1.15), legLength: finite(0.85, 1.15), muscle: finite(0, 1), roughness: finite(0, 1), metalness: finite(0, 1), skeletonPose: object, eyeSpacing: finite(0.8, 1.25), eyeShape: choice(['round', 'almond', 'narrow', 'anime']), browThickness: finite(0.6, 1.6), lipFullness: finite(0.7, 1.5), cheekFullness: finite(0.8, 1.3), blush: finite(0, 1), expressionIntensity: finite(0, 1), handScale: finite(0.8, 1.3), hairLength: finite(0.5, 1.8), hairHighlight: text(30), bangs: boolValue, bottomColor: text(30), shoeColor: text(30), shoeStyle: choice(['sneakers', 'boots', 'platform', 'formal', 'flats']), backdrop: text(30), gloveColor: text(30), construction: choice(['sphere', 'box']), figureStyle: choice(['blocky', 'realistic', 'anime']), mouthTopology: choice(['a', 'b', 'c', 'd']), noseTopology: choice(['a', 'b', 'c', 'd']), buildType: choice(['neutral', 'lean', 'athletic', 'feminine', 'curvy', 'heavy']), hipScale: finite(0.8, 1.35), age: integer(0, 120), styleShader: choice(['flat', 'toon', 'soft']), styleOutline: boolValue, subdivisionLevel: integer(0, 3), faceWidth: finite(0.82, 1.18), faceLength: finite(0.86, 1.16), jawSharpness: finite(0, 1), chinShape: choice(['soft', 'pointed', 'round', 'square']), foreheadHeight: finite(0.85, 1.16), eyeWidth: finite(0.7, 1.4), eyeAngle: finite(-0.28, 0.28), irisSize: finite(0.7, 1.4), pupilShape: choice(['round', 'slit']), eyelashStyle: choice(['natural', 'dramatic', 'none']), browAngle: finite(-0.35, 0.35), eyebrowColor: text(30), nosePosition: finite(-0.12, 0.12), noseShape: choice(['small', 'button', 'straight']), mouthWidth: finite(0.7, 1.4), mouthPosition: finite(-0.12, 0.12), earPosition: finite(-0.12, 0.12), earShape: choice(['round', 'pointed']), hairVolume: finite(0.65, 1.5), hairFringe: finite(0, 1), hairGradient: boolValue, torsoLength: finite(0.85, 1.16), footScale: finite(0.8, 1.25), sleeveColor: text(30), collarColor: text(30), outlineWidth: finite(0.4, 2), realismPreset: choice(['classic-anime', 'semi-realistic', 'cinematic-anime', 'realistic-3d', 'stylized-game']), skinDetail: finite(0, 1), eyeRealism: finite(0, 1), hairRealism: finite(0, 1), facialDetail: finite(0, 1), materialRoughness: finite(0.2, 0.95), lightingIntensity: finite(0.4, 1.8), outlineStrength: finite(0, 1), version: integer(0, 10), meta: object, head: object, body: object, eyes: object, hair: object, style: object, outfit: list(object, 16), palette: list(object, 16) },
  'POST /api/novels/:id/characters/:characterId/design/outfits': { name: text(120, 1), params: object },
  'POST /api/novels/:id/characters/:characterId/design/outfits/:outfitId/apply': {},
  'POST /api/novels/:id/scenes3d': { name: text(160, 1), chapterId: nullable(identifier), mangaProjectId: nullable(identifier), panelId: nullable(identifier), templateId: text(60), lighting: choice(['stage', 'warm', 'noir', 'daylight', 'moonlit', 'dusk']), camera: object, characters: list(object, 12), objects: list(object, 30), dialogue: list(object, 40), transition: text(40), shots: list(object, 12), lightingRig: object, propTracks: list(object, 30), particles: object, worldId: nullable(identifier) },
  'PATCH /api/novels/:id/scenes3d/:sceneId': { name: text(160, 1), chapterId: nullable(identifier), mangaProjectId: nullable(identifier), panelId: nullable(identifier), lighting: choice(['stage', 'warm', 'noir', 'daylight', 'moonlit', 'dusk']), camera: object, characters: list(object, 12), objects: list(object, 30), dialogue: list(object, 40), transition: text(40), shots: list(object, 12), lightingRig: object, propTracks: list(object, 30), particles: object, worldId: nullable(identifier) },
  'POST /api/novels/:id/scenes3d/from-template': { templateId: text(60, 1), name: text(160), characterIds: list(identifier, 12), chapterId: nullable(identifier) },
  'POST /api/novels/:id/character-presets': { name: text(120, 1), params: object },
  'DELETE /api/novels/:id/character-presets/:presetId': {},
  'POST /api/novels/:id/assets3d': { name: text(160, 1), category: choice(['character', 'world', 'prop', 'effect', 'material']), material: object, kind: text(20), prefab: object, tags: list(text(30), 8, false) },
  'POST /api/novels/:id/characters/:characterId/design/model/chunks': { name: text(160), size: integer(1, 25 * 1024 * 1024) },
  'POST /api/novels/:id/characters/:characterId/design/model/chunks/:uploadId/complete': {},
  'DELETE /api/novels/:id/characters/:characterId/design/model/chunks/:uploadId': {},
  'POST /api/novels/:id/assets3d/model': {},
  'POST /api/novels/:id/assets3d/:assetId/thumbnail': { thumbnail: text(300000, 1) },
  'POST /api/novels/:id/assets3d/:assetId/apply-character': { characterId: identifier },
  'DELETE /api/novels/:id/assets3d/:assetId': {},

  // Phase 3 — character consistency lock
  'PUT /api/novels/:id/character-locks/:entityId': { notes: text(2000), outfitLocked: boolValue },
  'POST /api/novels/:id/character-locks/:entityId/verify': { chapterId: nullable(identifier), mangaProjectId: nullable(identifier), sceneId: nullable(identifier) },
  // Phase 3 — animatic
  'PATCH /api/novels/:id/animatic/settings': { defaultTransition: choice(['cut', 'fade', 'dissolve', 'wipe']), musicLabel: text(200), speed: finite(0.5, 2) },
  // Phase 3 — collaborative rooms (novelId in body; routes live outside /api/novels)
  'POST /api/rooms': { novelId: identifier, branchId: identifier, name: text(160, 1), chapterId: nullable(identifier) },
  'POST /api/rooms/:roomId/presence': { chapterId: nullable(identifier), cursorStart: nullable(integer(0, 10000000)) },
  'POST /api/rooms/:roomId/invites': { email: text(200, 1), role: choice(['admin', 'editor', 'contributor', 'viewer']), expiresHours: integer(1, 720) },
  'POST /api/rooms/:roomId/invites/accept': { token: text(300, 1) },
  'POST /api/rooms/accept-invite': { token: text(300, 1) },
  'PATCH /api/rooms/:roomId/members/:userId': { role: choice(['admin', 'editor', 'contributor', 'viewer']) },
  'POST /api/rooms/:roomId/comments': { text: text(3000, 1), chapterId: nullable(identifier) },
  'PATCH /api/rooms/:roomId/comments/:commentId': { resolved: boolValue, text: text(3000, 1) },
  'POST /api/rooms/:roomId/suggestions': { chapterId: identifier, originalText: text(4000, 1), suggestedText: text(4000, 1) },
  'PATCH /api/rooms/:roomId/suggestions/:suggestionId': { status: choice(['accepted', 'rejected']) },
  'PATCH /api/rooms/:roomId': { name: text(160, 1), chapterId: nullable(identifier) },
  // Phase 3 — reading companion (spoiler-safe; identity enforced in handler)
  'PUT /api/reader/:id/companion/progress': { chapterId: identifier, token: nullable(text(200)) },
  'PUT /api/reader/:id/companion/level': { level: choice(['simple', 'standard', 'detailed', 'off']), token: nullable(text(200)) },
  'POST /api/reader/:id/companion/marks': { chapterId: identifier, label: text(200), excerpt: text(500), token: nullable(text(200)) },
  'PATCH /api/reader/:id/companion/marks/:markId': { label: text(200), excerpt: text(500), token: nullable(text(200)) },
  'POST /api/reader/:id/companion/highlights': { chapterId: identifier, text: text(1000, 1), note: text(1000), token: nullable(text(200)) },
  'PATCH /api/reader/:id/companion/highlights/:highlightId': { text: text(1000, 1), note: text(1000), token: nullable(text(200)) },
  'POST /api/reader/:id/companion/notes': { chapterId: nullable(identifier), text: text(4000, 1), token: nullable(text(200)) },
  'PATCH /api/reader/:id/companion/notes/:noteId': { text: text(4000, 1), token: nullable(text(200)) },
  'POST /api/reader/:id/companion/questions': { text: text(500, 1), chapterId: nullable(identifier), token: nullable(text(200)) },
  // Phase 7 — reader universe, reading history, reading lists and publishing
  'POST /api/reader/:id/progress': { chapterId: identifier, progress: finite(0, 100), token: nullable(text(200)) },
  'POST /api/reader/:id/share': { channel: choice(['copy', 'native', 'social']), token: nullable(text(200)) },
  'POST /api/reader/authors/:authorId/follow': {},
  'POST /api/reading-lists': { name: text(120, 1), description: text(500) },
  'PATCH /api/reading-lists/:id': { name: text(120, 1), description: text(500) },
  'POST /api/reading-lists/:id/stories': { novelId: identifier },
  'POST /api/publishing/stories/:id/publish': { visibility: choice(['public', 'unlisted']), warnings: list(text(80), 15) },
  'POST /api/publishing/stories/:id/unpublish': {},
  'POST /api/publishing/stories/:id/chapters/:chapterId/publish': { publishAt: nullable(text(40)) },
  'POST /api/publishing/stories/:id/chapters/:chapterId/unpublish': {},
  // Phase 3 — community collections
  'POST /api/collections': { name: text(120, 1) },
  'PATCH /api/collections/:collectionId': { name: text(120, 1) },
  'POST /api/collections/:collectionId/items': { novelId: identifier },
  // Phase 3 — monetisation (disabled by default; see server/monetization.js)
  'PATCH /api/novels/:id/monetization/settings': { supportIntent: boolValue, message: text(500) },
  'POST /api/novels/:id/monetization/checkout-intent': { amountCents: integer(50, 1000000) },
  'POST /api/novels/:id/graph/reset': {},

  // Phase 2 — advanced AI writer studio
  'PATCH /api/novels/:id/meta': { title: text(160, 1), genre: text(80), description: text(4000), category: text(60), tags: list(text(32), 10, false), series: text(120), status: choice(['draft', 'in-progress', 'revising', 'complete', 'archived']) },
  'PUT /api/novels/:id/structure': { structure: object, premise: text(4000), synopsis: text(4000), themes: list(text(80), 8, false), subplots: list(object, 8), acts: list(object, 6), climax: object, resolution: object },
  'POST /api/novels/:id/structure/generate': { mode: choice(['auto', 'ai', 'template']), acts: integer(1, 6), chaptersPerAct: integer(1, 12) },
  'POST /api/novels/:id/structure/chapters': { structure: object },
  'POST /api/novels/:id/rough-work/analyze': { text: text(60000), chapterId: nullable(identifier) },
  'POST /api/novels/:id/rough-work/transform': { text: text(20000), chapterId: nullable(identifier), instruction: text(800) },
  'POST /api/novels/:id/context/preview': { chapterId: nullable(identifier), query: text(2000), limit: integer(1, 50), includeHidden: boolValue },
  'POST /api/novels/:id/ai/tools/:tool': { chapterId: nullable(identifier), characterId: nullable(identifier), selection: text(8000), text: text(24000), instruction: text(1500), tone: text(120), model: text(120), temperature: finite(0, 1.5) },
  'POST /api/novels/:id/ai/history/:generationId/status': { status: choice(['accepted', 'rejected', 'dismissed']) },
  'DELETE /api/trash/:id': { confirm: boolValue },
  'PUT /api/ai/runtime': { model: nullable(text(120)), temperature: finite(0, 1.5), tasks: object },

  // Phase 3 — character lab
  'PUT /api/novels/:id/characters/:characterId/lab/identity': { name: text(160, 1), role: text(160), age: text(80), species: text(120), gender: text(120), occupation: text(160), appearance: text(3000), personality: text(3000), background: text(3000), family: text(2000), skills: text(2000), abilities: text(2000), weaknesses: text(2000), goals: text(2000), motivations: text(2000), beliefs: text(2000), habits: text(2000), speechPatterns: text(2000) },
  'POST /api/novels/:id/characters/:characterId/lab/psychology/generate': { mode: choice(['auto', 'ai', 'local']) },
  'PUT /api/novels/:id/characters/:characterId/lab/psychology': { personalityAnalysis: text(3000), fears: text(2000), desires: text(2000), insecurities: text(2000), emotionalTriggers: text(2000), moralBoundaries: text(2000), decisionMaking: text(2000), internalConflicts: text(2000), development: text(2000) },
  'POST /api/novels/:id/characters/:characterId/lab/simulate': { question: text(2000, 1), mode: choice(['auto', 'ai', 'local']), chapter: nullable(integer(1, 10000)), temperature: finite(0, 1.5) },
  'PUT /api/novels/:id/characters/:characterId/lab/visual': { portrait: nullable(value => value === '' ? null : image(value, 'portrait')), clothing: text(2000), hairstyle: text(2000), expressions: text(2000), proportions: text(2000), notes: text(2000) },
  'POST /api/novels/:id/vault': { title: text(160, 1), kind: choice(CHARACTER_SECRET_KINDS), description: text(4000), revealConditions: text(4000), revealChapter: integer(1, 10000), storyEvents: list(identifier, 50, false), knowledge: knowledgeMap },
  'PATCH /api/novels/:id/vault/:secretId': { title: text(160, 1), kind: choice(CHARACTER_SECRET_KINDS), description: text(4000), revealConditions: text(4000), revealChapter: integer(1, 10000), revealedChapter: nullable(integer(1, 10000)), storyEvents: list(identifier, 50, false), knowledge: knowledgeMap, notes: text(4000) },
  'POST /api/novels/:id/relationships/:relationshipId/evolve': { chapter: integer(0, 10000), kind: choice(RELATIONSHIP_KINDS), label: text(100, 1), note: text(1000) },
  'POST /api/novels/:id/relationships': { from: identifier, to: identifier, label: text(100, 1), description: text(3000), strength: integer(0, 100), fromChapter: integer(0), toChapter: integer(0), kind: choice(RELATIONSHIP_KINDS) },
  'PATCH /api/novels/:id/relationships/:relationshipId': { label: text(100, 1), description: text(3000), status: choice(['approved', 'suggested', 'rejected']), strength: integer(0, 100), fromChapter: integer(0), toChapter: integer(0), kind: choice(RELATIONSHIP_KINDS) },

  // Phase 4 — world builder and story intelligence
  'PUT /api/novels/:id/world': {
    name: text(160), description: text(4000), genre: text(80), history: text(6000), geography: text(6000),
    civilizations: list(text(120), 40, false), cultures: list(text(120), 40, false), languages: list(text(120), 40, false),
    politics: text(4000), technology: text(4000), magic: text(6000), species: list(text(120), 40, false),
  },
  'POST /api/novels/:id/locations': { name: text(160, 1), description: text(3000), kind: choice(locationKinds), parentId: nullable(identifier), secret: boolValue, revealChapter: nullable(integer(1, 100000)), region: text(120) },
  'PATCH /api/novels/:id/locations/:locationId': { name: text(160, 1), description: text(3000), kind: choice(locationKinds), parentId: nullable(identifier), secret: boolValue, revealChapter: nullable(integer(1, 100000)), region: text(120) },
  'POST /api/novels/:id/world-bible/entries': { kind: choice(bibleEntryKinds), title: text(160, 1), summary: text(5000), detail: text(4000), forbidden: list(text(160), 20, false), chapterId: nullable(identifier) },
  'PATCH /api/novels/:id/world-bible/entries/:entryId': { kind: choice(bibleEntryKinds), title: text(160, 1), summary: text(5000), detail: text(4000), forbidden: list(text(160), 20, false), chapterId: nullable(identifier) },
  'POST /api/novels/:id/timeline/events': { title: text(200, 1), chapter: integer(1, 100000), date: text(120), description: text(5000), type: choice(eventTypes), order: nullable(finite(0, 100000)), importance: integer(1, 5), flashback: boolValue, periodId: nullable(identifier), timelineId: identifier, locationId: nullable(identifier), characterIds: list(identifier, 60, false), entityIds: list(identifier, 100, false), dependsOn: list(identifier, 50, false) },
  'PATCH /api/novels/:id/timeline/events/:eventId': { title: text(200, 1), chapter: integer(1, 100000), date: text(120), description: text(5000), type: choice(eventTypes), order: nullable(finite(0, 100000)), importance: integer(1, 5), flashback: boolValue, periodId: nullable(identifier), timelineId: identifier, locationId: nullable(identifier), characterIds: list(identifier, 60, false), entityIds: list(identifier, 100, false), dependsOn: list(identifier, 50, false) },
  'POST /api/novels/:id/timeline/events/:eventId/dependencies': { dependsOn: list(identifier, 50, false) },
  'POST /api/novels/:id/timeline/periods': { name: text(160, 1), description: text(3000), start: text(120), end: text(120) },
  'PATCH /api/novels/:id/timeline/periods/:periodId': { name: text(160, 1), description: text(3000), start: text(120), end: text(120) },
  'POST /api/novels/:id/timeline/timelines': { name: text(160, 1), description: text(3000), basedOn: nullable(identifier), branchChapter: nullable(integer(1, 100000)) },
  'PATCH /api/novels/:id/timeline/timelines/:timelineId': { name: text(160, 1), description: text(3000), basedOn: nullable(identifier), branchChapter: nullable(integer(1, 100000)) },

  // Phase 5 — AI image generation studio
  'PUT /api/images/settings': { provider: choice(imageProviders), retries: integer(0, 3), comfyui: object, openai: object },
  'POST /api/images/storage/prune': { keepNewest: integer(0, 400) },
  'POST /api/novels/:id/images/cover': { title: text(160), author: text(120), genre: text(80), synopsis: text(3000), mainCharacter: text(600), environment: text(600), artStyle: text(120), palette: list(text(40), 8, false), mood: text(60), size: choice(imageSizes), count: integer(1, 4), provider: choice(imageProviders), seed: integer(0, 2147483647), maxAttempts: integer(1, 3) },
  'POST /api/novels/:id/images/character': { characterId: identifier, view: choice(imageViews), outfit: text(400), expression: text(200), pose: text(200), artStyle: text(120), palette: list(text(40), 8, false), mood: text(60), size: choice(imageSizes), count: integer(1, 4), provider: choice(imageProviders), seed: integer(0, 2147483647), maxAttempts: integer(1, 3), referenceAssetIds: list(identifier, 6), lockAttributes: list(choice(imageLockAttributes), 10, false) },
  'POST /api/novels/:id/images/scene': { chapterId: nullable(identifier), sceneId: nullable(identifier), text: text(4000), locationId: nullable(identifier), characterIds: list(identifier, 6, false), artStyle: text(120), palette: list(text(40), 8, false), mood: text(60), environment: text(400), size: choice(imageSizes), count: integer(1, 4), provider: choice(imageProviders), seed: integer(0, 2147483647), maxAttempts: integer(1, 3) },
  'POST /api/novels/:id/images/upload': { dataUrl, name: text(160), referenceFor: nullable(identifier) },
  'PATCH /api/novels/:id/images/:imageId': { name: text(160, 1), tags: list(text(32), 12, false), starred: boolValue, entityId: nullable(identifier), typography: object },
  'POST /api/novels/:id/images/:imageId/regenerate': { prompt: text(3000), count: integer(1, 4), seed: integer(0, 2147483647), provider: choice(imageProviders), maxAttempts: integer(1, 3) },
  'POST /api/novels/:id/images/:imageId/variations': { count: integer(1, 4), strength: finite(0, 1), seed: integer(0, 2147483647), provider: choice(imageProviders) },
  'POST /api/novels/:id/images/:imageId/background': { background: text(600, 1), palette: list(text(40), 8, false), mood: text(60), seed: integer(0, 2147483647) },
  'POST /api/novels/:id/images/:imageId/crop': { x: integer(0, 8192), y: integer(0, 8192), width: integer(1, 8192), height: integer(1, 8192) },
  'POST /api/novels/:id/images/:imageId/resize': { width: integer(32, 4096), height: integer(32, 4096), fit: choice(['cover', 'contain']) },
  'POST /api/novels/:id/images/:imageId/apply-cover': { title: text(160), author: text(120) },
  'POST /api/novels/:id/images/:imageId/apply-asset': { entityId: nullable(identifier), type: choice(assetTypes) },
  'PUT /api/novels/:id/characters/:characterId/image-lock': { attributes: list(choice(imageLockAttributes), 10, false), referenceAssetIds: list(identifier, 6), notes: text(500) },

  // Phase 6 — manga studio
  'POST /api/novels/:id/manga-studio/analyze': { source: choice(['chapter', 'scene', 'selection']), chapterId: nullable(identifier), sceneId: nullable(identifier), paragraphStart: integer(1, 10000), paragraphEnd: integer(1, 10000), selectedParagraphs: list(integer(1, 10000), 500), text: text(50000), style: choice(mangaStudioStyles), layout: choice(mangaStudioLayouts), pageLayout: choice(mangaPageLayouts), maxPanels: integer(1, 24), mode: choice(['auto', 'ai', 'local']) },
  'POST /api/novels/:id/manga-studio/projects': { title: text(120), source: choice(['chapter', 'scene', 'selection']), chapterId: nullable(identifier), sceneId: nullable(identifier), paragraphStart: integer(1, 10000), paragraphEnd: integer(1, 10000), selectedParagraphs: list(integer(1, 10000), 500), text: text(50000), style: choice(mangaStudioStyles), layout: choice(mangaStudioLayouts), pageLayout: choice(mangaPageLayouts), maxPanels: integer(1, 24), mode: choice(['auto', 'ai', 'local']) },
  'PATCH /api/novels/:id/manga-studio/projects/:projectId': { title: text(120), style: choice(mangaStudioStyles), layout: choice(mangaStudioLayouts), pageLayout: choice(mangaPageLayouts), readingDirection: choice(mangaDirections), synopsis: text(2000), pageBackground: text(20) },
  'POST /api/novels/:id/manga-studio/projects/:projectId/panels': { afterPanelId: nullable(identifier), description: text(2000) },
  'PATCH /api/novels/:id/manga-studio/projects/:projectId/panels/:panelId': { sceneDescription: text(2000), description: text(2000), action: text(600), camera: text(80), expression: text(120), pose: text(120), background: text(600), bubbleSlot: choice(['auto', 'left', 'right', 'top', 'bottom']), size: choice(['auto', 'wide', 'tall', 'full']), width: integer(20, 100), height: integer(120, 1200), dialogue: list(object, 8), speech: list(object, 8), characterIds: list(identifier, 6), image: text(4500000), imageId: identifier, prompt: text(3000), seed: integer(0, 2147483647) },
  'POST /api/novels/:id/manga-studio/projects/:projectId/reorder': { panelIds: list(identifier, 200) },
  'POST /api/novels/:id/manga-studio/projects/:projectId/panels/:panelId/regenerate': { illustrate: boolValue, seed: integer(0, 2147483647), provider: choice(imageProviders) },
  'POST /api/novels/:id/manga-studio/projects/:projectId/panels/:panelId/illustrate': { provider: choice(imageProviders), seed: integer(0, 2147483647), referenceAssetIds: list(identifier, 6) },
  'POST /api/novels/:id/manga-studio/projects/:projectId/publish': { published: boolValue, synopsis: text(2000), readingDirection: choice(mangaDirections) },

  // Phase 9 — advanced AI intelligence
  'POST /api/novels/:id/creative/twists': { chapterId: optionalIdentifier, premise: text(600), count: integer(1, 5), save: boolValue, model: text(120), temperature: finite(0, 1.5) },
  'POST /api/novels/:id/creative/twists/generate': { chapterId: optionalIdentifier, premise: text(600), count: integer(1, 5), save: boolValue, model: text(120), temperature: finite(0, 1.5) },
  'POST /api/novels/:id/plot-twists': { chapterId: optionalIdentifier, premise: text(600), count: integer(1, 5), save: boolValue, model: text(120), temperature: finite(0, 1.5) },
  'POST /api/novels/:id/creative/what-if': { decision: text(600), whatIf: text(600), chapterId: optionalIdentifier, count: integer(1, 5), save: boolValue, model: text(120), temperature: finite(0, 1.5) },
  'POST /api/novels/:id/what-if': { decision: text(600), whatIf: text(600), chapterId: optionalIdentifier, count: integer(1, 5), save: boolValue, model: text(120), temperature: finite(0, 1.5) },
  'POST /api/novels/:id/creative/endings': { count: integer(2, 4), tone: text(80), chapterId: optionalIdentifier, model: text(120), temperature: finite(0, 1.5) },
  'POST /api/novels/:id/creative/endings/generate': { count: integer(2, 4), tone: text(80), chapterId: optionalIdentifier, model: text(120), temperature: finite(0, 1.5) },
  'PATCH /api/novels/:id/creative/endings/:endingId': { selected: boolValue, title: text(180, 1), summary: text(1800), beats: list(text(600), 6, false), notes: text(1500) },
  'POST /api/novels/:id/creative/foreshadowing': { title: text(200, 1), description: text(2000), kind: text(80), plantedChapter: nullable(integer(1)), plannedChapter: nullable(integer(1)), status: choice(['open', 'planted', 'scheduled', 'revealed', 'dismissed']), note: text(1500) },
  'PATCH /api/novels/:id/creative/foreshadowing/:clueId': { title: text(200, 1), description: text(2000), kind: text(80), plantedChapter: nullable(integer(1)), plannedChapter: nullable(integer(1)), status: choice(['open', 'planted', 'scheduled', 'revealed', 'dismissed']), note: text(1500) },
  'POST /api/novels/:id/creative/simulations': { characterId: identifier, situation: text(1200), question: text(1200), chapterId: optionalIdentifier, mode: choice(['auto', 'ai', 'local']), model: text(120), temperature: finite(0, 1.5) },
  'POST /api/novels/:id/creative/dialogue-analysis': { chapterId: optionalIdentifier, text: text(24000), ai: boolValue, model: text(120), temperature: finite(0, 1.5) },
  'POST /api/novels/:id/creative/critic': { chapterId: optionalIdentifier, text: text(24000), focus: text(80), ai: boolValue, model: text(120), temperature: finite(0, 1.5) },
  'POST /api/novels/:id/creative/memory/optimize': {},
  'POST /api/novels/:id/creative/memory/apply': { suggestionId: text(220), id: text(220) },
  'POST /api/novels/:id/creative/memory/summarize': { chapterId: optionalIdentifier, sentences: integer(2, 8), save: boolValue },
  'POST /api/novels/:id/creative/branch-plan': { decision: text(500), whatIf: text(500), chapterId: optionalIdentifier, name: text(120), branchName: text(120), createBranch: boolValue },
};
const required = {
  'POST /api/novels': ['title'], 'POST /api/novels/:id/entities': ['name', 'type'], 'POST /api/novels/:id/relationships': ['from', 'to', 'label'], 'POST /api/novels/:id/secrets': ['title'], 'POST /api/novels/:id/vault': ['title'], 'POST /api/novels/:id/chapters': ['title'], 'POST /api/novels/:id/chat': ['characterId', 'message'], 'POST /api/novels/:id/chat/:messageId/notes': ['characterId'], 'POST /api/novels/:id/chat/:messageId/canon': ['characterId'], 'POST /api/novels/:id/branches': ['name'], 'POST /api/novels/:id/branches/:branchId/merge': ['ideas'], 'POST /api/novels/:id/events': ['title'], 'POST /api/novels/:id/memory': ['text'], 'POST /api/novels/:id/assets': ['name', 'url'], 'POST /api/novels/:id/memories': ['title', 'body'], 'POST /api/novels/:id/plot': ['name'], 'POST /api/novels/:id/plot/:versionId/nodes': ['title'], 'POST /api/novels/:id/plot/:versionId/nodes/:nodeId/connect': ['targetNodeId'], 'POST /api/novels/:id/plot/:versionId/nodes/:nodeId/disconnect': ['targetNodeId'], 'POST /api/novels/:id/coauthor': ['action'], 'POST /api/novels/:id/worlds3d': ['name'], 'POST /api/novels/:id/worlds3d/:worldId/objects': ['name'], 'PUT /api/novels/:id/worlds3d/:worldId/layout': ['objects'], 'POST /api/novels/:id/worlds3d/:worldId/objects/:objectId/connect': ['targetObjectId'], 'POST /api/novels/:id/worlds3d/:worldId/objects/:objectId/disconnect': ['targetObjectId'], 'POST /api/novels/:id/characters/:characterId/design/outfits': ['name', 'params'], 'POST /api/novels/:id/scenes3d/from-template': ['templateId'],
  'POST /api/novels/:id/locations': ['name'],
  'POST /api/novels/:id/world-bible/entries': ['kind', 'title'],
  'POST /api/novels/:id/timeline/events': ['title'],
  'POST /api/novels/:id/timeline/events/:eventId/dependencies': ['dependsOn'],
  'POST /api/novels/:id/timeline/periods': ['name'],
  'POST /api/novels/:id/timeline/timelines': ['name'],
  'POST /api/novels/:id/images/upload': ['dataUrl'],
  'POST /api/novels/:id/images/:imageId/crop': ['width', 'height'],
  'POST /api/novels/:id/images/:imageId/resize': ['width', 'height'],
  'POST /api/novels/:id/images/:imageId/background': ['background'],
  'POST /api/rooms': ['novelId', 'name'],
  'POST /api/rooms/:roomId/invites': ['email'],
  'POST /api/rooms/:roomId/invites/accept': ['token'],
  'POST /api/rooms/accept-invite': ['token'],
  'POST /api/rooms/:roomId/comments': ['text'],
  'POST /api/rooms/:roomId/suggestions': ['chapterId', 'originalText', 'suggestedText'],
  'PUT /api/reader/:id/companion/progress': ['chapterId'],
  'PUT /api/reader/:id/companion/level': ['level'],
  'POST /api/reader/:id/companion/marks': ['chapterId'],
  'POST /api/reader/:id/companion/highlights': ['chapterId', 'text'],
  'POST /api/reader/:id/companion/notes': ['text'],
  'POST /api/reader/:id/companion/questions': ['text'],
  'POST /api/reader/:id/progress': ['chapterId'],
  'POST /api/reading-lists': ['name'],
  'POST /api/reading-lists/:id/stories': ['novelId'],
  'POST /api/collections': ['name'],
  'POST /api/collections/:collectionId/items': ['novelId'],
};
const getBranch = (novel, id) => { const branch = novel.branches.find(b => b.id === id); if (!branch) throw fail(404, 'Branch not found.'); return branch; };
const entity = (data, id, label = 'Entity', character = false) => { const found = data.entities.find(e => e.id === id); if (!found) throw fail(404, `${label} not found.`); if (character && found.type !== 'Character') throw fail(400, 'This entity is not a character.'); return found; };

export function validateRequest(req, store) {
  const key = `${req.method} ${req.route.path}`;
  const body = req.body ?? {};
  const modelUpload = key === 'POST /api/novels/:id/characters/:characterId/design/model' || key === 'PUT /api/novels/:id/characters/:characterId/design/model/chunks/:uploadId/:index' || key === 'POST /api/novels/:id/assets3d/model';
  if (!modelUpload && req.body !== undefined && !plain(req.body)) throw fail(400, 'The request body must be a JSON object.');
  for (const [name, value] of Object.entries(req.params)) identifier(value, name === 'id' ? 'story ID' : name.replace(/Id$/, ' ID'));
  if (body.branchId !== undefined) identifier(body.branchId, 'branch ID');
  if (req.query.branchId !== undefined) identifier(req.query.branchId, 'branch ID');
  if (body.branchId && req.query.branchId && body.branchId !== req.query.branchId) throw fail(400, 'Conflicting branch IDs.');
  // Only /api/novels/* routes treat `:id` as a story id. Trash, rooms and reader
  // routes carry their own ids (a trashed story is deliberately not in store.novels).
  const novel = String(req.route?.path || '').startsWith('/api/novels') && req.params.id ? store.novel(req.params.id) : null;
  const current = novel ? getBranch(novel, body.branchId || req.query.branchId || novel.activeBranchId || novel.mainBranchId) : null;
  if (current) req.inkverseBranchId = current.id;
  if (modelUpload) return; // raw model bytes: identifiers/branch checked above, payload validated by the upload handler
  if (novel && req.params.branchId) getBranch(novel, req.params.branchId);
  if (novel && body.targetId !== undefined) { identifier(body.targetId, 'target branch ID'); getBranch(novel, body.targetId); }
  if (key === 'GET /api/novels/:id/compare') {
    for (const name of ['left', 'right']) if (req.query[name] !== undefined) { identifier(req.query[name], `${name} branch ID`); getBranch(novel, req.query[name]); }
    if (req.query.left && req.query.right && req.query.left === req.query.right) throw fail(400, 'Choose two different branches to compare.');
    if (!req.query.right && !novel.branches.some(b => b.id !== (req.query.left || novel.mainBranchId))) throw fail(400, 'A second branch is required to compare.');
  }
  if (req.method === 'GET') return;
  const schema = schemas[key] || {};
  const allowed = new Set([...Object.keys(schema), ...(novel ? ['branchId'] : [])]);
  for (const field of Object.keys(body)) if (!allowed.has(field)) throw fail(400, 'Unknown request field.');
  for (const field of required[key] || []) if (body[field] === undefined) throw fail(400, `Missing ${field}.`);
  for (const [field, validator] of Object.entries(schema)) if (body[field] !== undefined) body[field] = validator(body[field], field);
  if ((key === 'POST /api/novels/:id/generate' || key === 'POST /api/novels/:id/generate/stream') && !body.prompt && !body.input) throw fail(400, 'Add a rough scene idea before generating.');
  if (key === 'POST /api/novels/:id/visuals/generate' && (!body.kind || !body.prompt)) throw fail(400, 'Choose a visual type and enter a prompt.');
  if (key === 'PATCH /api/novels/:id/entities/:entityId' && body.type !== undefined) { const existing = entity(current.data, req.params.entityId); if (existing.type !== body.type) throw fail(400, 'An entity type cannot be changed.'); }
  if (key === 'PATCH /api/novels/:id/entities/:entityId' && (body.psychology || body.state || body.profile) && entity(current.data, req.params.entityId).type !== 'Character') throw fail(400, 'Only characters have psychology and state.');
  if (key === 'POST /api/novels/:id/relationships') { entity(current.data, body.from, 'Source entity'); entity(current.data, body.to, 'Target entity'); }
  if (['POST /api/novels/:id/events', 'PATCH /api/novels/:id/events/:eventId'].includes(key) && body.entityIds) for (const id of body.entityIds) entity(current.data, id);
  if (['POST /api/novels/:id/secrets', 'POST /api/novels/:id/assets', 'PATCH /api/novels/:id/assets/:assetId'].includes(key) && body.entityId) entity(current.data, body.entityId);
  if (['POST /api/novels/:id/chat', 'POST /api/novels/:id/chat/:messageId/notes', 'POST /api/novels/:id/chat/:messageId/canon'].includes(key)) entity(current.data, body.characterId, 'Character', true);
  if (key === 'POST /api/novels/:id/characters/:characterId/state') entity(current.data, req.params.characterId, 'Character', true);
  if (String(req.route?.path || '').includes('/characters/:characterId/lab/')) entity(current.data, req.params.characterId, 'Character', true);
  if (['POST /api/novels/:id/vault', 'PATCH /api/novels/:id/vault/:secretId'].includes(key) && body.knowledge) for (const id of Object.keys(body.knowledge)) entity(current.data, id, 'Character', true);
  if (['POST /api/novels/:id/vault', 'PATCH /api/novels/:id/vault/:secretId'].includes(key) && body.storyEvents) for (const id of body.storyEvents) { if (!(current.data.timeline || []).some(event => event.id === id)) throw fail(404, 'Story event not found.'); }
  if (key === 'POST /api/novels/:id/relationships/:relationshipId/evolve' && !(current.data.relationships || []).some(item => item.id === req.params.relationshipId)) throw fail(404, 'Connection not found.');
  if (key === 'PATCH /api/novels/:id/secrets/:secretId') {
    if ((body.characterId !== undefined) !== (body.knowledge !== undefined)) throw fail(400, 'Provide both characterId and knowledge.');
    if (body.characterId) entity(current.data, body.characterId, 'Character', true);
    if (body.knowledgeMap) for (const id of Object.keys(body.knowledgeMap)) entity(current.data, id, 'Character', true);
  }
  const stateValue = body.state;
  if (stateValue?.relationshipTrust) for (const id of Object.keys(stateValue.relationshipTrust)) entity(current.data, id, 'Character', true);
  if (key === 'POST /api/novels/:id/branches' && novel.branches.some(b => b.name.toLowerCase() === body.name.toLowerCase())) throw fail(409, 'A branch with this name already exists.');
  if (key === 'POST /api/novels/:id/branches' && body.forkChapter > 0 && (current.data.chapters.length ? !current.data.chapters.some(c => c.number === body.forkChapter) : body.forkChapter !== 1)) throw fail(400, 'Fork chapter does not exist in this branch.');
  if (key === 'POST /api/novels/:id/chapters' && body.number !== undefined && current.data.chapters.some(c => c.number === body.number)) throw fail(400, 'A chapter with this number already exists.');
  if (key === 'POST /api/novels/:id/conflicts/:conflictId/resolve') {
    if (!detectConflicts(current.data).some(issue => issue.id === req.params.conflictId) && !(current.data.dismissedConflicts || []).includes(req.params.conflictId)) throw fail(404, 'Conflict not found.');
  }
  req.body = body;
}
