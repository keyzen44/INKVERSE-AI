import { useCallback, useEffect, useRef, useState } from 'react';
import { uploadModelInChunks } from './modelUpload';
import { Camera, Check, Copy, Download, Eye, FileText, History, Layers, Maximize, Plus, Redo2, RotateCcw, Save, Shirt, Shuffle, Sparkles, Trash2, Undo2, Upload, X } from 'lucide-react';
import { computeMeshStats, collectGeometries, type MeshStats } from './meshStats';
import { toCharacterSpec, fromCharacterSpec, formatHeight } from './characterSpec';
import { SHEET_TEMPLATES, composeReferenceSheet, sheetToPdfBlob } from './referenceSheet';
import { api, apiUrl, getApiToken } from './api';
import { useApp } from './context';
import { Badge, Button, Field, PageHeading } from './ui';
import { FALLBACK_DESIGN, buildFigure, type DesignParams } from './figure3d';
import { profileBudget, effectiveProfile, getProfileSetting, setProfileSetting, watchContextLoss, watchVisibility } from './perf3d';
import { createStudioRenderer, disposeObjectTree } from './sceneKit';
import PerfHud, { usePerfHudSetting } from './PerfHud';

interface Version extends DesignParams { label?: string; at?: string; }
interface Outfit { id: string; name: string; params: Partial<DesignParams>; createdAt?: string; }
interface DesignEntry { entityId: string; current: DesignParams; versions: Version[]; outfits: Outfit[]; updatedAt?: string; model?: { name: string; format: string; size: number; uploadedAt: string } | null; }
interface CharacterPreset { id: string; name: string; params: Partial<DesignParams>; createdAt?: string; }
const JOINT_SLIDERS: { key: string; label: string }[] = [
  { key: 'armLz', label: 'Left arm raise' }, { key: 'armRz', label: 'Right arm raise' },
  { key: 'elbowL', label: 'Left elbow bend' }, { key: 'elbowR', label: 'Right elbow bend' },
  { key: 'headYaw', label: 'Head yaw' }, { key: 'headPitch', label: 'Head pitch' },
  { key: 'legLx', label: 'Left leg swing' }, { key: 'legRx', label: 'Right leg swing' },
];
const PROCEDURAL_MOTIONS = [
  { id: 'none', label: 'None (static pose)' }, { id: 'idle', label: 'Idle breathing' },
  { id: 'wave', label: 'Wave' }, { id: 'walk', label: 'Walk in place' }, { id: 'run', label: 'Run in place' },
  { id: 'sit', label: 'Sit (on an invisible chair)' }, { id: 'talk', label: 'Talking' },
  { id: 'think', label: 'Thinking' }, { id: 'look', label: 'Looking around' },
  { id: 'turn', label: 'Turntable spin (360°)' }, { id: 'celebrate', label: 'Celebrate' },
];

const HAIR_STYLES = ['bald', 'buzz', 'short', 'bob', 'curly', 'layered', 'long', 'hime', 'ponytail', 'twintails', 'braid', 'bun', 'mohawk'];
const POSES = ['stand', 'heroic', 'relaxed', 'action', 'seated', 'a-pose', 't-pose'];
const VIEW_MODES = [
  { id: 'shaded', label: 'Shaded' },
  { id: 'wireframe', label: 'Wireframe' },
  { id: 'overlay', label: 'Shaded + wire' },
  { id: 'flow', label: 'Edge-flow' },
] as const;
const TOPOLOGY_OPTIONS = [
  { id: 'a', label: 'a · Soft' },
  { id: 'b', label: 'b · Defined' },
  { id: 'c', label: 'c · Stylized minimal' },
  { id: 'd', label: 'd · Anime simple' },
];
const BUILD_TYPE_OPTIONS = ['neutral', 'lean', 'athletic', 'feminine', 'curvy', 'heavy'];
const EXPRESSIONS = ['neutral', 'smile', 'happy', 'serious', 'fierce', 'angry', 'sad', 'surprised', 'confused', 'nervous', 'determined', 'tired', 'embarrassed'];
const EXPRESSION_LABELS: Record<string, string> = { neutral: 'Neutral', smile: 'Smiling', happy: 'Happy', serious: 'Serious', fierce: 'Fierce', angry: 'Angry', sad: 'Sad', surprised: 'Surprised', confused: 'Confused', nervous: 'Nervous', determined: 'Determined', tired: 'Tired', embarrassed: 'Embarrassed' };
const LIGHTING_OPTIONS = [
  { id: 'studio', label: 'Studio' },
  { id: 'cinematic', label: 'Cinematic' },
  { id: 'daylight', label: 'Daylight' },
  { id: 'sunset', label: 'Sunset' },
  { id: 'night', label: 'Night' },
  { id: 'anime', label: 'Anime Illustration' },
] as const;
const LIGHTINGS = LIGHTING_OPTIONS.map(x => x.id);
const LIGHTING_ALIASES: Record<string, string> = { warm: 'sunset', noir: 'night', moonlit: 'night' };
const REALISM_PRESETS = [
  { id: 'classic-anime', label: 'Classic Anime', note: 'Cel bands, graphic eyes and a crisp outline.' },
  { id: 'semi-realistic', label: 'Semi-Realistic Anime', note: 'PBR skin and cloth, hair cards, soft outline.' },
  { id: 'cinematic-anime', label: 'Cinematic Anime', note: 'Full material detail, strong three-point light, fine outline.' },
  { id: 'realistic-3d', label: 'Realistic 3D', note: 'No cel outline; densest face, eyes and hair cards.' },
  { id: 'stylized-game', label: 'Stylized Game Character', note: 'Game-friendly PBR with a readable silhouette.' },
] as const;
const ACCESSORIES = ['glasses', 'hat', 'earring', 'earrings', 'necklace', 'cloak', 'sword', 'headphones', 'gloves', 'belt', 'bracelet'];
const TOPS = ['sleeveless', 'shirt', 'hoodie', 'jacket', 'dress', 'tunic', 'armor', 'robe'];
const BOTTOMS = ['cargo', 'jeans', 'trousers', 'shorts', 'skirt', 'leggings', 'formal', 'fantasy'];
const SHOE_STYLES = ['sneakers', 'boots', 'platform', 'formal', 'flats'];
const EYE_SHAPES = ['round', 'almond', 'narrow', 'anime'];
const BACKDROPS = [
  { id: '', label: 'Follow lighting' }, { id: '#232733', label: 'Charcoal' }, { id: '#241a45', label: 'Violet studio' },
  { id: '#0f2a26', label: 'Deep teal' }, { id: '#0c0e14', label: 'Noir' }, { id: '#8b93a5', label: 'Light grey' },
];
const STUDIO_PRESETS: { id: string; name: string; blurb: string; params: Partial<DesignParams> }[] = [
  { id: 'silver-amber-studio', name: 'Silver-Gray · Amber Eyes', blurb: 'The studio reference: layered silver-gray hair with a side-parted fringe, golden-amber anime eyes, white raglan tee with black sleeves and collar, loose black cargo trousers, black sneakers with pale soles.', params: { figureStyle: 'anime', styleShader: 'toon', styleOutline: true, realismPreset: 'semi-realistic', skinDetail: 0.78, eyeRealism: 0.9, hairRealism: 0.84, facialDetail: 0.9, materialRoughness: 0.56, lightingIntensity: 1.08, outlineStrength: 0.3, outlineWidth: 1.1, height: 1.78, build: 3, buildType: 'athletic', skinTone: '#f0d2b8', eyeColor: '#d99a2b', hairStyle: 'layered', hairColor: '#b7bcc6', hairHighlight: '#e6e8ee', hairGradient: true, hairLength: 1.12, hairVolume: 1.02, hairFringe: 0.9, bangs: true, faceWidth: 1, faceLength: 1.02, jawSharpness: 0.55, jawWidth: 0.94, chinLength: 1.05, cheekFullness: 0.92, foreheadHeight: 1.02, eyeScale: 1.12, eyeSpacing: 1, eyeWidth: 1.14, eyeAngle: 0.07, eyeShape: 'almond', irisSize: 1.08, pupilShape: 'round', eyelashStyle: 'natural', browThickness: 0.75, browAngle: 0.05, noseSize: 0.55, nosePosition: 0, noseShape: 'small', mouthWidth: 0.92, mouthPosition: 0, lipFullness: 0.82, earSize: 0.9, earPosition: 0, outfitTop: 'shirt', outfitBottom: 'cargo', outfitColor: '#f2f1ec', sleeveColor: '#16171b', collarColor: '#16171b', bottomColor: '#202127', shoeStyle: 'sneakers', shoeColor: '#16171b', accentColor: '#c9a45c', pose: 'relaxed', expression: 'serious', expressionIntensity: 0.7, accessories: [], lighting: 'studio', backdrop: '#31343f' } },
  { id: 'gothic-streetwear', name: 'Gothic Streetwear', blurb: 'The reference look: short layered black hair, headphones, sleeveless top, cargo pants, platform shoes.', params: { height: 1.68, build: 2, headScale: 1.08, eyeScale: 1.18, skinTone: '#f3d5b8', eyeColor: '#4a3560', hairStyle: 'layered', hairColor: '#14100e', outfitTop: 'sleeveless', outfitBottom: 'cargo', outfitColor: '#17181d', bottomColor: '#26282f', shoeStyle: 'platform', shoeColor: '#101114', accentColor: '#8e2f26', pose: 'relaxed', expression: 'serious', expressionIntensity: 0.7, accessories: ['headphones', 'gloves', 'belt'], lighting: 'studio', backdrop: '#4b3f63' } },
  { id: 'fantasy-warrior', name: 'Fantasy Warrior', blurb: 'Armoured hero with cloak and sword.', params: { height: 1.86, build: 4, muscle: 0.5, hairStyle: 'short', hairColor: '#4a3220', outfitTop: 'armor', outfitBottom: 'trousers', outfitColor: '#5a4632', accentColor: '#c9a45c', shoeStyle: 'boots', pose: 'heroic', expression: 'serious', accessories: ['cloak', 'sword', 'belt'], lighting: 'warm' } },
  { id: 'cyberpunk', name: 'Cyberpunk Character', blurb: 'Neon-streaked hair, jacket, metallic accents.', params: { height: 1.74, build: 2, hairStyle: 'short', hairColor: '#23202e', hairHighlight: '#35e0d0', outfitTop: 'jacket', outfitBottom: 'jeans', outfitColor: '#1d2440', bottomColor: '#1a2033', accentColor: '#35e0d0', shoeStyle: 'sneakers', shoeColor: '#2a2f45', materialFinish: 'glossy', expression: 'serious', accessories: ['glasses'], lighting: 'noir' } },
  { id: 'modern-student', name: 'Modern Student', blurb: 'Everyday casual: tee, jeans, sneakers.', params: { height: 1.7, build: 2, hairStyle: 'bun', hairColor: '#3a2a1c', outfitTop: 'shirt', outfitBottom: 'jeans', outfitColor: '#7a4a8c', bottomColor: '#33506b', shoeStyle: 'sneakers', shoeColor: '#e8e4da', pose: 'relaxed', expression: 'smile' } },
  { id: 'royal-fantasy', name: 'Royal Fantasy Character', blurb: 'Regal gown/robe with gold jewellery.', params: { height: 1.72, build: 2, hairStyle: 'bun', hairColor: '#d9b96a', outfitTop: 'dress', outfitBottom: 'skirt', outfitColor: '#5b2a6e', bottomColor: '#4a2260', shoeColor: '#c9a45c', shoeStyle: 'formal', accentColor: '#c9a45c', expression: 'serious', accessories: ['necklace', 'earrings'], lighting: 'warm' } },
  { id: 'sci-fi-explorer', name: 'Sci-Fi Explorer', blurb: 'Hooded explorer with satin technical wear and boots.', params: { height: 1.8, build: 3, hairStyle: 'buzz', hairColor: '#2a2d33', outfitTop: 'hoodie', outfitBottom: 'cargo', outfitColor: '#3c4a3a', bottomColor: '#33393a', shoeStyle: 'boots', materialFinish: 'satin', expression: 'neutral', accessories: ['glasses'], lighting: 'daylight' } },
  { id: 'anime-protagonist', name: 'Anime Protagonist', blurb: 'Feminine anime heroine: ponytail, big anime eyes, frill dress.', params: { height: 1.62, build: 2, buildType: 'feminine', headScale: 1.08, eyeScale: 1.2, eyeShape: 'anime', skinTone: '#ecc39f', eyeColor: '#33506b', hairStyle: 'ponytail', hairColor: '#e8763f', hairHighlight: '#ffb35c', bangs: true, blush: 0.5, lipFullness: 1.1, mouthTopology: 'd', outfitTop: 'dress', outfitBottom: 'skirt', outfitColor: '#e86a92', bottomColor: '#e86a92', accentColor: '#ffd166', shoeStyle: 'flats', shoeColor: '#7a3b54', expression: 'happy', pose: 'relaxed', lighting: 'studio' } },
  { id: 'sakura-idol', name: 'Sakura Idol', blurb: 'Pink twintails and frills — a bright idol look.', params: { height: 1.58, build: 2, buildType: 'feminine', headScale: 1.1, eyeScale: 1.25, eyeShape: 'anime', skinTone: '#ecc39f', eyeColor: '#7a4a8c', hairStyle: 'twintails', hairColor: '#f2a7c3', hairHighlight: '#ffd3e2', bangs: true, blush: 0.75, lipFullness: 1.15, mouthTopology: 'd', outfitTop: 'dress', outfitBottom: 'skirt', outfitColor: '#f7c8d0', bottomColor: '#f7c8d0', accentColor: '#c94a6a', shoeStyle: 'flats', shoeColor: '#a03a54', expression: 'happy', expressionIntensity: 0.9, pose: 'relaxed', accessories: ['earrings'], lighting: 'warm' } },
  { id: 'moon-priestess', name: 'Moon Priestess', blurb: 'Serene hime cut in a white-and-crimson shrine robe.', params: { height: 1.66, build: 2, buildType: 'feminine', headScale: 1.05, eyeScale: 1.15, eyeShape: 'anime', skinTone: '#ecc39f', eyeColor: '#6e2430', hairStyle: 'hime', hairColor: '#1c1c22', bangs: true, blush: 0.15, lipFullness: 1.0, mouthTopology: 'd', outfitTop: 'robe', outfitBottom: 'skirt', outfitColor: '#e8e4da', bottomColor: '#b03a3a', accentColor: '#b03a3a', shoeStyle: 'flats', shoeColor: '#8a2f2f', expression: 'serious', expressionIntensity: 0.6, pose: 'stand', accessories: ['necklace', 'earrings'], lighting: 'moonlit' } },
  { id: 'violet-witch', name: 'Violet Witch', blurb: 'Curvy sorceress with long violet hair and a pointed hat.', params: { height: 1.7, build: 3, buildType: 'curvy', headScale: 1.04, eyeScale: 1.18, eyeShape: 'anime', skinTone: '#ddab7e', eyeColor: '#2e4a3a', hairStyle: 'long', hairColor: '#6b4a9e', hairHighlight: '#a884e0', blush: 0.35, lipFullness: 1.2, mouthTopology: 'd', outfitTop: 'dress', outfitBottom: 'skirt', outfitColor: '#3d2466', bottomColor: '#3d2466', accentColor: '#c9a45c', shoeStyle: 'boots', shoeColor: '#241a38', expression: 'smile', pose: 'relaxed', accessories: ['hat', 'necklace'], lighting: 'warm' } },
  { id: 'mysterious-villain', name: 'Mysterious Villain', blurb: 'Silver hair, dark cloak, fierce expression, moonlit.', params: { height: 1.82, build: 3, hairStyle: 'long', hairColor: '#b9bdc9', eyeColor: '#7a2f3a', outfitTop: 'robe', outfitBottom: 'trousers', outfitColor: '#14161f', bottomColor: '#101218', accentColor: '#7a2f3a', shoeStyle: 'boots', expression: 'fierce', accessories: ['cloak'], lighting: 'moonlit', backdrop: '#0c0e14' } },
];
const SKIN_TONES = ['#f3d5b8', '#ecc39f', '#ddab7e', '#c98d64', '#a9713f', '#7d4f2a', '#53331b'];
const EYE_COLORS = ['#4a3521', '#2e4a3a', '#33506b', '#6b4a2f', '#555b66', '#7a4a8c'];

/** Release Three.js GPU allocations before replacing generated or imported models. */

type LightSetup = {
  bg: string; key: number; fill: number; rim: number;
  keyColor: string; fillColor: string; rimColor: string;
  keyPos: [number, number, number]; fillPos: [number, number, number]; rimPos: [number, number, number];
  hemiSky: string; hemiGround: string; hemi: number; exposure: number; env: number;
  /** CC0 Poly Haven HDRI used for image-based lighting (`public/assets/hdri`). */
  hdri: string;
  /** Y rotation (radians) applied to the environment so the key side reads right. */
  envRotation: number;
};
const LIGHT_SETUPS: Record<string, LightSetup> = {
  studio: {
    bg: '#232733', key: 1.55, fill: 0.42, rim: 0.95,
    keyColor: '#fff2e2', fillColor: '#bcd4ff', rimColor: '#c9a6ff',
    keyPos: [4.3, 4.5, 2.9], fillPos: [-4.2, 2.4, 3.2], rimPos: [-2.4, 3.4, -4.6],
    hemiSky: '#dfe8ff', hemiGround: '#2c2620', hemi: 0.16, exposure: 0.98, env: 0.62,
    hdri: 'monochrome_studio_02_1k.hdr', envRotation: 0.6,
  },
  cinematic: {
    bg: '#12141b', key: 1.85, fill: 0.24, rim: 1.3,
    keyColor: '#ffe1bf', fillColor: '#7f9dff', rimColor: '#ff9b6b',
    keyPos: [3.8, 4.6, 3.4], fillPos: [-4.5, 2.0, 2.4], rimPos: [-2.8, 3.6, -4.8],
    hemiSky: '#8fa3c8', hemiGround: '#1b1714', hemi: 0.1, exposure: 1.0, env: 0.42,
    hdri: 'ferndale_studio_04_1k.hdr', envRotation: 2.4,
  },
  daylight: {
    bg: '#9bb8cf', key: 1.6, fill: 0.6, rim: 0.45,
    keyColor: '#fffaf0', fillColor: '#d8e9ff', rimColor: '#ffe8cf',
    keyPos: [3.5, 5.8, 3.6], fillPos: [-3.8, 3.0, 2.8], rimPos: [-1.8, 3.8, -4.2],
    hemiSky: '#e8f3ff', hemiGround: '#66705c', hemi: 0.22, exposure: 0.92, env: 0.72,
    hdri: 'blouberg_sunrise_2_1k.hdr', envRotation: 0.4,
  },
  sunset: {
    bg: '#4b2d2b', key: 1.7, fill: 0.32, rim: 1.15,
    keyColor: '#ffb46d', fillColor: '#627cff', rimColor: '#ff6f47',
    keyPos: [4.2, 3.2, 2.6], fillPos: [-4.0, 2.2, 3.0], rimPos: [-2.2, 3.2, -4.4],
    hemiSky: '#ffb77c', hemiGround: '#24182a', hemi: 0.18, exposure: 1.0, env: 0.6,
    hdri: 'venice_sunset_1k.hdr', envRotation: -0.6,
  },
  night: {
    bg: '#0b1020', key: 1.15, fill: 0.28, rim: 1.4,
    keyColor: '#9db6ff', fillColor: '#435a9e', rimColor: '#65c4ff',
    keyPos: [3.2, 4.4, 3.8], fillPos: [-4.0, 2.0, 2.6], rimPos: [-2.4, 3.0, -4.8],
    hemiSky: '#6d86c8', hemiGround: '#080b16', hemi: 0.12, exposure: 1.16, env: 0.55,
    hdri: 'moonless_golf_1k.hdr', envRotation: 0.9,
  },
  anime: {
    bg: '#3b2c4f', key: 1.45, fill: 0.55, rim: 0.85,
    keyColor: '#fff1dc', fillColor: '#b9d8ff', rimColor: '#ff9ad5',
    keyPos: [3.0, 5.0, 4.0], fillPos: [-3.8, 2.6, 3.2], rimPos: [-2.2, 3.6, -4.2],
    hemiSky: '#f0e6ff', hemiGround: '#35283f', hemi: 0.16, exposure: 0.95, env: 0.55,
    hdri: 'monochrome_studio_02_1k.hdr', envRotation: 3.1,
  },
};
LIGHT_SETUPS.warm = LIGHT_SETUPS.sunset;
LIGHT_SETUPS.noir = LIGHT_SETUPS.night;
LIGHT_SETUPS.moonlit = LIGHT_SETUPS.night;

/** Height (radians) the realistic lid shell swings through to shut the eye. */
const LID_CLOSE_X = 0.9;

/**
 * Applies a blink to one upper-lid pivot. Two lid constructions exist:
 * the anime figure slides a shutter down over the aperture (`userData.openY`
 * is the open height), the realistic figure rotates a lid shell on a pivot
 * (`userData.blinkMode === 'rotate'`, rest tilt in `userData.restX`).
 */
function blinkLid(lid: any, closed: number) {
  if (!lid) return;
  if (lid.userData?.blinkMode === 'rotate') {
    lid.rotation.x = (Number(lid.userData?.restX) || 0) + closed * LID_CLOSE_X;
    lid.position.y = 0;
    return;
  }
  lid.rotation.x = 0;
  lid.position.y = (Number(lid.userData?.openY) || 0) * (1 - closed);
}

/**
 * CC0 Poly Haven HDRIs from `public/assets/hdri`, baked to PMREM once per file and
 * cached for the life of the page. Real image-based lighting gives the PBR
 * materials actual reflections instead of the procedural room probe; the
 * procedural probe stays as the offline fallback.
 */
const HDRI_ENV_CACHE = new Map<string, any>();
const HDRI_ENV_PENDING = new Map<string, Promise<any>>();
async function loadHdriEnvironment(THREE: any, renderer: any, file: string) {
  const url = `/assets/hdri/${file}`;
  const cached = HDRI_ENV_CACHE.get(url);
  if (cached) return cached;
  const pending = HDRI_ENV_PENDING.get(url);
  if (pending) return pending;
  const promise = (async () => {
    const { HDRLoader } = await import('three/addons/loaders/HDRLoader.js');
    const texture = await new HDRLoader().loadAsync(url);
    texture.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromEquirectangular(texture).texture;
    pmrem.dispose();
    texture.dispose();
    HDRI_ENV_CACHE.set(url, env);
    return env;
  })().catch(error => { HDRI_ENV_PENDING.delete(url); throw error; });
  HDRI_ENV_PENDING.set(url, promise);
  return promise;
}

export default function CharacterStudioPage() {
  const { story, toast, mutate } = useApp();
  const characters = story.data.entities.filter(e => e.type === 'Character');
  const [characterId, setCharacterId] = useState(characters[0]?.id || '');
  const [design, setDesign] = useState<DesignEntry | null>(null);
  const [params, setParams] = useState<DesignParams>({ ...FALLBACK_DESIGN });
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState('');
  const [outfitName, setOutfitName] = useState('');
  const [turntable, setTurntable] = useState(true);

  const mountRef = useRef<HTMLDivElement>(null);
  const figureRef = useRef<any>(null);
  const sceneRef = useRef<any>(null);
  const paramsRef = useRef<DesignParams>(params);
  paramsRef.current = params;
  const turntableRef = useRef(true);
  turntableRef.current = turntable;
  const modelImportedRef = useRef(false);
  const modelMixerRef = useRef<any>(null);
  const modelFileRef = useRef<HTMLInputElement | null>(null);
  const [importedModel, setImportedModel] = useState<string | null>(null);
  const modelActionsRef = useRef<any[]>([]);
  const [savedModel, setSavedModel] = useState<DesignEntry['model']>(null);
  const [modelClips, setModelClips] = useState<string[]>([]);
  const [clipIndex, setClipIndex] = useState(0);
  const clipIndexRef = useRef(0);
  clipIndexRef.current = clipIndex;
  const [rigInfo, setRigInfo] = useState('');
  const [boneList, setBoneList] = useState<string[]>([]);
  const [selectedBone, setSelectedBone] = useState('');
  const boneByNameRef = useRef<Map<string, any>>(new Map());
  const perfFramesRef = useRef(0);
const [charAiPrompt, setCharAiPrompt] = useState('');
  const [charAiSuggestion, setCharAiSuggestion] = useState<{ patch: any; summary: string } | null>(null);
  const [aiExtra, setAiExtra] = useState<{ names: string[]; traits: string[]; personality: string; backstory: string; appearance: string } | null>(null);
  // Topology inspector / turnaround / reference sheet state
  const [renderQuality, setRenderQuality] = useState<string>(() => getProfileSetting());
  const [viewMode, setViewMode] = useState<'shaded' | 'wireframe' | 'overlay' | 'flow'>('shaded');
  const [loopHighlight, setLoopHighlight] = useState(false);
  const [figureTick, setFigureTick] = useState(0);
  const [meshStats, setMeshStats] = useState<MeshStats | null>(null);
  const [subdivUI, setSubdivUI] = useState(0);
  const [turnPose, setTurnPose] = useState('a-pose');
  const [turnBg, setTurnBg] = useState<'light' | 'transparent'>('light');
  const [turnShadow, setTurnShadow] = useState(true);
  const [turnBusy, setTurnBusy] = useState(false);
  const [turnPreview, setTurnPreview] = useState<string | null>(null);
  const [sheetTemplateId, setSheetTemplateId] = useState('portrait-tall');
  const [sheetScale, setSheetScale] = useState(2);
  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetPreview, setSheetPreview] = useState<string | null>(null);
  const [refColors, setRefColors] = useState<string[]>([]);
  const overlayRef = useRef<any[]>([]);
  const markerRef = useRef<any[]>([]);
  const wireframeMatsRef = useRef<Array<{ mat: any; wireframe: boolean }>>([]);
  const turnViewsRef = useRef<Record<string, HTMLCanvasElement>>({});
  const turnStripRef = useRef<HTMLCanvasElement | null>(null);
  const sheetCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const refImageInputRef = useRef<HTMLInputElement | null>(null);
  const hashStr = (text: string) => { let h = 7; for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
  const suggestCharacter = () => {
    const text = charAiPrompt.toLowerCase();
    const patch: any = {};
    const notes: string[] = [];
    const acc = (a: string) => { patch.accessories = [...new Set([...(patch.accessories || []), a])]; };
    const has = (re: RegExp) => re.test(text);
    if (/\btall\b|towering/.test(text)) { patch.height = 1.95; notes.push('tall (1.95m)'); }
    if (/\bshort\b|petite/.test(text)) { patch.height = 1.55; notes.push('short (1.55m)'); }
    if (/muscular|buff|huge/.test(text)) { patch.muscle = 0.85; patch.build = 5; notes.push('muscular build'); }
    else if (/athletic/.test(text)) { patch.muscle = 0.55; patch.build = 4; notes.push('athletic build'); }
    if (/slim|lean|slender/.test(text)) { patch.build = 1; patch.muscle = 0.1; notes.push('slim build'); }
    const ageMatch = text.match(/(\d{1,3})[\s-]year[\s-]old/);
    if (ageMatch) { const age = Number(ageMatch[1]); if (age >= 3 && age <= 120) { patch.age = age; notes.push(`age ${age}`); } }
    if (/athletic|sporty/.test(text)) patch.buildType = 'athletic';
    else if (/curvy/.test(text)) patch.buildType = 'curvy';
    else if (/heavy[\s-]built|stocky/.test(text)) patch.buildType = 'heavy';
    else if (/lean|slim|slender/.test(text)) patch.buildType = 'lean';
    if (patch.buildType) notes.push(`${patch.buildType} build type`);
    // Hair
    if (/braid/.test(text)) { patch.hairStyle = 'braid'; notes.push('braided hair'); }
    else if (/twin ?tails|pigtails/.test(text)) { patch.hairStyle = 'twintails'; notes.push('twin-tail hair'); }
    else if (/long hair|long black|flowing hair/.test(text)) { patch.hairStyle = patch.hairStyle || 'long'; patch.hairLength = 1.45; notes.push('long hair'); }
    else if (/ponytail/.test(text)) { patch.hairStyle = 'ponytail'; notes.push('ponytail'); }
    else if (/bun\b/.test(text)) { patch.hairStyle = 'bun'; notes.push('bun hairstyle'); }
    else if (/layered|shaggy|messy hair/.test(text)) { patch.hairStyle = 'layered'; notes.push('layered haircut'); }
    else if (/swept[\s-]back|slicked/.test(text)) { patch.hairStyle = 'short'; notes.push('swept-back hair'); }
    else if (/bob cut|bob hairstyle/.test(text)) { patch.hairStyle = 'layered'; notes.push('bob haircut'); }
    else if (/short hair|short black/.test(text)) { patch.hairStyle = patch.hairStyle || 'short'; notes.push('short hair'); }
    if (/mohawk/.test(text)) { patch.hairStyle = 'mohawk'; notes.push('mohawk'); }
    if (/bald|shaved/.test(text)) { patch.hairStyle = 'bald'; notes.push('bald'); }
    if (/bangs|fringe/.test(text)) { patch.bangs = true; notes.push('bangs'); }
    if (/blonde|blond/.test(text)) { patch.hairColor = '#d9b96a'; notes.push('blonde hair'); }
    if (/red hair|ginger/.test(text)) { patch.hairColor = '#a34a24'; notes.push('red hair'); }
    if (/dark hair|black hair/.test(text)) { patch.hairColor = '#1c1712'; notes.push('dark hair'); }
    if (/silver|white hair|grey hair|gray hair/.test(text)) {
      patch.hairColor = '#b9bdc9'; patch.hairHighlight = '#e6e8ee'; patch.hairGradient = true;
      if (!patch.hairStyle) patch.hairStyle = 'layered';
      notes.push('silver layered hair');
    }
    if (/amber eyes|golden eyes|gold eyes/.test(text)) { patch.eyeColor = '#d99a2b'; patch.irisSize = 1.08; notes.push('golden-amber eyes'); }
    if (/sharp eyes|narrow eyes/.test(text)) { patch.eyeShape = 'almond'; patch.eyeAngle = 0.07; notes.push('sharp almond eyes'); }
    if (/raglan/.test(text)) { patch.outfitTop = 'shirt'; patch.outfitColor = '#f2f1ec'; patch.sleeveColor = '#16171b'; patch.collarColor = '#16171b'; notes.push('white raglan with black sleeves and collar'); }
    if (/black (cargo )?(pants|trousers)|loose black pants/.test(text)) { patch.outfitBottom = 'cargo'; patch.bottomColor = '#202127'; notes.push('loose black trousers'); }
    if (/light soles|pale soles|white soles/.test(text)) { patch.shoeStyle = 'sneakers'; patch.shoeColor = '#16171b'; notes.push('black sneakers with pale soles'); }
    if (/pink hair/.test(text)) { patch.hairColor = '#d977ab'; notes.push('pink hair'); }
    if (/highlight|streak/.test(text)) { patch.hairHighlight = '#35e0d0'; notes.push('teal hair highlight'); }
    // Eyes & face
    if (/green eyes/.test(text)) { patch.eyeColor = '#3f7a4a'; notes.push('green eyes'); }
    if (/blue eyes/.test(text)) { patch.eyeColor = '#3a5f8a'; notes.push('blue eyes'); }
    if (/violet eyes|purple eyes/.test(text)) { patch.eyeColor = '#7a4a8c'; notes.push('violet eyes'); }
    if (/red eyes/.test(text)) { patch.eyeColor = '#8a2f3a'; notes.push('red eyes'); }
    if (/grey eyes|gray eyes/.test(text)) { patch.eyeColor = '#6b7280'; notes.push('grey eyes'); }
    if (/brown eyes/.test(text)) { patch.eyeColor = '#4a3521'; notes.push('brown eyes'); }
    if (/big eyes|anime eyes/.test(text)) { patch.eyeScale = 1.25; patch.eyeShape = 'anime'; notes.push('large expressive eyes'); }
    if (/pale skin|fair skin/.test(text)) { patch.skinTone = '#f3d5b8'; notes.push('pale skin'); }
    if (/tan skin|tanned/.test(text)) { patch.skinTone = '#ddab7e'; notes.push('tan skin'); }
    if (/dark skin/.test(text)) { patch.skinTone = '#7d4f2a'; notes.push('dark skin'); }
    if (/deep skin|ebony/.test(text)) { patch.skinTone = '#53331b'; notes.push('deep skin'); }
    if (/elf|pointed ears/.test(text)) { patch.earSize = 1.3; notes.push('larger ears'); }
    if (/anime|cel[\s-]?shad/.test(text)) {
      patch.mouthTopology = 'd'; patch.noseTopology = 'd'; patch.figureStyle = 'anime';
      patch.styleShader = 'toon'; patch.styleOutline = true; patch.eyeShape = 'almond';
      notes.push('anime cel-shaded figure');
    }
    // Outfit pieces
    if (/sleeveless|tank top/.test(text)) { patch.outfitTop = 'sleeveless'; notes.push('sleeveless top'); }
    if (/hoodie/.test(text)) { patch.outfitTop = 'hoodie'; notes.push('hoodie'); }
    if (/jacket|leather jacket/.test(text)) { patch.outfitTop = 'jacket'; notes.push('jacket'); }
    if (/dress|gown/.test(text)) { patch.outfitTop = 'dress'; notes.push('dress'); }
    if (/armor|armour/.test(text)) { patch.outfitTop = 'armor'; notes.push('armour'); }
    if (/robe/.test(text)) { patch.outfitTop = 'robe'; notes.push('robe'); }
    if (/cargo/.test(text)) { patch.outfitBottom = 'cargo'; notes.push('cargo pants'); }
    if (/jeans|denim/.test(text)) { patch.outfitBottom = 'jeans'; patch.bottomColor = patch.bottomColor || '#33506b'; notes.push('jeans'); }
    if (/shorts/.test(text)) { patch.outfitBottom = 'shorts'; notes.push('shorts'); }
    if (/skirt/.test(text)) { patch.outfitBottom = 'skirt'; notes.push('skirt'); }
    if (/suit|formal trousers|formal pants/.test(text)) { patch.outfitBottom = 'formal'; notes.push('formal pants'); }
    if (/leggings/.test(text)) { patch.outfitBottom = 'leggings'; notes.push('leggings'); }
    if (/raglan/.test(text)) { patch.outfitTop = 'shirt'; notes.push('raglan shirt'); }
    if (/joggers|jogging pants/.test(text)) { patch.outfitBottom = 'leggings'; notes.push('joggers'); }
    if (/platform shoes|platform boots|chunky shoes/.test(text)) { patch.shoeStyle = 'platform'; notes.push('platform shoes'); }
    if (/boots/.test(text)) { patch.shoeStyle = patch.shoeStyle || 'boots'; notes.push('boots'); }
    if (/sneakers|trainers/.test(text)) { patch.shoeStyle = 'sneakers'; notes.push('sneakers'); }
    if (/dark (clothes|outfit|uniform)|tactical|black clothes|gothic/.test(text)) { patch.outfitColor = '#23272e'; notes.push(/gothic/.test(text) ? 'gothic dark outfit' : 'dark outfit'); }
    if (/red (clothes|outfit|cloak|dress|armor)/.test(text)) { patch.outfitColor = '#8e2f26'; notes.push('red outfit'); }
    if (/blue (clothes|outfit|robes|armor)/.test(text)) { patch.outfitColor = '#2f4d8e'; notes.push('blue outfit'); }
    if (/green (clothes|outfit|cloak)/.test(text)) { patch.outfitColor = '#2f5d3a'; notes.push('green outfit'); }
    if (/white (clothes|outfit|robes)/.test(text)) { patch.outfitColor = '#d8d4c8'; notes.push('white outfit'); }
    if (/gold|golden/.test(text) && !/hair/.test(text)) { patch.accentColor = '#c9a45c'; notes.push('gold accents'); }
    // Accessories (merged on apply)
    if (/headphones|headset/.test(text)) { acc('headphones'); notes.push('headphones'); }
    if (/glasses|spectacles/.test(text)) { acc('glasses'); notes.push('glasses'); }
    if (/necklace|pendant|choker/.test(text)) { acc('necklace'); notes.push('necklace'); }
    if (/gloves/.test(text)) { acc('gloves'); notes.push('gloves'); }
    if (/belt/.test(text)) { acc('belt'); notes.push('belt'); }
    if (/bracelet/.test(text)) { acc('bracelet'); notes.push('bracelet'); }
    if (/earrings/.test(text)) { acc('earrings'); notes.push('earrings'); }
    else if (/earring/.test(text)) { acc('earring'); notes.push('earring'); }
    if (/helmet|hooded|hood/.test(text)) { acc('hat'); notes.push('headwear (hat)'); }
    if (/cloak|cape/.test(text)) { acc('cloak'); notes.push('cloak'); }
    if (/sword|blade|katana/.test(text)) { acc('sword'); notes.push('sword'); }
    // Finish, mood, pose, lighting
    if (/metal|futuristic|robot|cyber|mech/.test(text)) { patch.materialFinish = 'metallic'; notes.push('metallic finish'); }
    if (/smile|cheerful|happy|joyful/.test(text)) { patch.expression = 'happy'; patch.expressionIntensity = 0.8; notes.push('happy expression'); }
    if (/fierce|angry|stern/.test(text)) { patch.expression = /angry/.test(text) ? 'angry' : 'fierce'; notes.push('fierce expression'); }
    if (/sad|somber|grim/.test(text)) { patch.expression = 'sad'; notes.push('somber expression'); }
    else if (/serious|confident|stoic/.test(text)) { patch.expression = 'serious'; notes.push('serious expression'); }
    if (/nervous|anxious|shy/.test(text)) { patch.expression = 'nervous'; notes.push('nervous expression'); }
    if (/surprised|startled/.test(text)) { patch.expression = 'surprised'; notes.push('surprised expression'); }
    if (/heroic|warrior|paladin|knight/.test(text)) { patch.pose = 'heroic'; notes.push('heroic pose'); }
    if (/mysterious|enigmatic|villain/.test(text)) { patch.lighting = 'moonlit'; notes.push('moonlit presentation'); }
    if (!Object.keys(patch).length) {
      setCharAiSuggestion(null); setAiExtra(null);
      toast('The assistant could not map that description to supported parameters — try build, hair, eyes, outfit pieces, accessories, or expression.', 'error');
      return;
    }
    // --- generated extras (local templates, seeded by the prompt) ---
    const seed = hashStr(text);
    const namePools: Record<string, string[]> = {
      fantasy: ['Rowan Ashveil', 'Seraphine Vale', 'Thorne Calder', 'Isolde March', 'Kael Thornwood', 'Miriel Dawn'],
      japanese: ['Yuki Amamiya', 'Ren Tachibana', 'Sora Kirishima', 'Hina Morikawa', 'Daichi Aoyama', 'Mei Fujiwara'],
      scifi: ['Nova Vireo', 'Juno Callisto', 'Echo Meridian', 'Vega Solace', 'Orin Drax', 'Lyra Voss-9'],
      modern: ['Alex Rivera', 'Maya Chen', 'Jordan Ellis', 'Sam Okafor', 'Riley Novak', 'Noor Haddad'],
    };
    const poolKey = /elf|knight|wizard|warrior|medieval|fantasy|dragon/.test(text) ? 'fantasy' : /japan|anime|shrine|samurai|ninja/.test(text) ? 'japanese' : /cyber|robot|space|sci-?fi|android|mech/.test(text) ? 'scifi' : 'modern';
    const pool = namePools[poolKey];
    const names = [0, 1, 2].map(i => pool[(seed + i * 3) % pool.length]);
    const traitMap: [RegExp, string][] = [
      [/confident|bold|fearless/, 'confident'], [/mysterious|enigmatic|secretive/, 'guarded'], [/cheerful|happy|joyful|bubbly/, 'warm'],
      [/fierce|angry|stern|intense/, 'intense'], [/quiet|reserved|shy|nervous/, 'reserved'], [/kind|gentle|caring/, 'kind-hearted'],
      [/clever|smart|sharp|genius/, 'sharp-minded'], [/rebellious|defiant/, 'defiant'], [/loyal/, 'loyal'], [/sarcastic|witty/, 'wry'],
    ];
    const traits = traitMap.filter(([re]) => re.test(text)).map(([, t]) => t);
    if (!traits.length) traits.push(['thoughtful', 'determined', 'curious'][seed % 3]);
    const strong = traits[0].charAt(0).toUpperCase() + traits[0].slice(1);
    const personality = `${strong} and ${traits[1] || 'loyal'} beneath the surface; tends to ${/warrior|knight|fighter/.test(text) ? 'act first and plan second' : /quiet|reserved|shy/.test(text) ? 'watch a room before speaking' : 'hide doubt behind dry humour'}.`;
    const backstoryTemplates = [
      `Raised far from where the story finds them, {name} learned early that survival favours the adaptable. A single turning point — a loss, a betrayal, or an impossible choice — split their life into before and after, and the skills honed chasing that old wound now shape every decision.`,
      `{name} grew up in the shadow of someone else's ambition. Kept close, watched closely, they nevertheless carved out a private life of small rebellions. When the moment came to finally leave, they took only what they could carry — and a promise they have not yet had to keep.`,
      `Nobody in {name}'s hometown talks about where they went for those three years. The versions they offer rarely match, and most people have stopped asking. What is certain: they came back different, and whatever they found out there is still finding them.`,
      `An ordinary beginning, interrupted. {name} was on an unremarkable path until the day everything changed — and the person who walked away from that day has been running toward something, or away from it, ever since.`,
    ];
    const backstory = backstoryTemplates[seed % backstoryTemplates.length].replace('{name}', names[0]);
    const p = { ...paramsRef.current, ...patch };
    const hairWords: Record<string, string> = { bald: 'bald', buzz: 'close-cropped', short: 'short', layered: 'short layered', long: 'long', ponytail: 'ponytail', twintails: 'twin-tail', braid: 'braided', bun: 'bun', mohawk: 'mohawk' };
    const eyeWords: Record<string, string> = { '#3f7a4a': 'green', '#3a5f8a': 'blue', '#7a4a8c': 'violet', '#8a2f3a': 'red', '#6b7280': 'grey', '#4a3521': 'brown' };
    const appearance = `A ${Number(p.age) > 0 ? `${Math.round(Number(p.age))}-year-old ` : ''}${p.buildType && p.buildType !== 'neutral' ? `${p.buildType} ` : ''}${Number(p.height) >= 1.9 ? 'tall' : Number(p.height) <= 1.6 ? 'petite' : ''} ${p.build >= 4 ? 'powerfully built' : p.build <= 1 ? 'slim' : ''} figure with ${hairWords[p.hairStyle] || p.hairStyle} hair and ${eyeWords[p.eyeColor] || 'dark'} eyes, wearing a ${p.outfitTop} and ${p.outfitBottom}${(patch.accessories || []).length ? `, accessorised with ${[...new Set(patch.accessories)].join(', ')}` : ''}.`.replace(/\s+/g, ' ').trim();
    setCharAiSuggestion({ patch, summary: notes.join(' · ') });
    setAiExtra({ names, traits, personality, backstory, appearance });
  };
  const applyCharacterSuggestion = () => {
    if (!charAiSuggestion) return;
    const { accessories, ...rest } = charAiSuggestion.patch;
    const mergedAcc = accessories ? [...new Set([...(paramsRef.current.accessories || []), ...accessories])] : undefined;
    set(mergedAcc ? { ...rest, accessories: mergedAcc } : rest);
    toast(`Applied: ${charAiSuggestion.summary}.`);
    setCharAiSuggestion(null);
    setCharAiPrompt('');
  };
  const applyAiName = (name: string) => act(async () => {
    await mutate(`/entities/${character.id}`, 'PATCH', { name });
    toast(`Character renamed to ${name}.`);
  });
  const applyAiAppearance = () => act(async () => {
    if (!aiExtra) return;
    await mutate(`/entities/${character.id}`, 'PATCH', {
      description: aiExtra.appearance,
      profile: { ...(character.profile || {}), hair: `${paramsRef.current.hairStyle} hair`, eyes: `${paramsRef.current.eyeColor} eyes`, clothing: `${paramsRef.current.outfitTop} with ${paramsRef.current.outfitBottom}` },
    });
    toast('Appearance written to the character profile.');
  });
  const applyAiBackstory = () => act(async () => {
    if (!aiExtra) return;
    await mutate(`/entities/${character.id}`, 'PATCH', {
      profile: { ...(character.profile || {}), background: aiExtra.backstory, strengths: aiExtra.traits.join(', ') },
    });
    toast('Backstory and traits written to the character profile.');
  });
  const [perfHud, togglePerfHud] = usePerfHudSetting();
  const [animPlaying, setAnimPlaying] = useState(false);
  const [animSpeed, setAnimSpeed] = useState(1);
  const animSpeedRef = useRef(1);
  animSpeedRef.current = animSpeed;
  const [animLoop, setAnimLoop] = useState(true);
  const animLoopRef = useRef(true);
  animLoopRef.current = animLoop;
  const [clipTime, setClipTime] = useState(0);
  const [clipDuration, setClipDuration] = useState(0);
  const [proceduralAnim, setProceduralAnim] = useState('none');
  const proceduralAnimRef = useRef('none');
  proceduralAnimRef.current = proceduralAnim;
  const baseJointRotRef = useRef<Map<string, { x: number; y: number; z: number }>>(new Map());
  const motionTimeRef = useRef(0);
  const camTweenRef = useRef(0);
  const baseFigureRef = useRef({ y: 0, rx: 0, rz: 0 });
  const undoStackRef = useRef<DesignParams[]>([]);
  const redoStackRef = useRef<DesignParams[]>([]);
  const lastHistoryPushRef = useRef(0);
  const [historyTick, setHistoryTick] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const jsonImportRef = useRef<HTMLInputElement | null>(null);
  const [presets, setPresets] = useState<CharacterPreset[]>([]);
  const [presetName, setPresetName] = useState('');
  const [showBefore, setShowBefore] = useState(false);
  const compareBackupRef = useRef<DesignParams | null>(null);
  const [sceneReady, setSceneReady] = useState(false);
  const savedLoadKeyRef = useRef('');

  const character = characters.find(c => c.id === characterId) || characters[0];

  const rebuildFigure = useCallback(() => {
    const refs = sceneRef.current;
    if (!refs) return;
    const lightingKey = LIGHTING_ALIASES[paramsRef.current.lighting] || paramsRef.current.lighting;
    const setup = LIGHT_SETUPS[lightingKey] || LIGHT_SETUPS.studio;
    const lightBoost = Math.max(0.4, Math.min(1.8, Number(paramsRef.current.lightingIntensity) || 1));
    refs.scene.background = new refs.THREE.Color(paramsRef.current.backdrop || setup.bg);
    if (refs.ground) {
      refs.ground.material.color.set(paramsRef.current.backdrop || setup.bg);
      refs.ground.material.color.offsetHSL(0, 0, paramsRef.current.backdrop ? -0.05 : -0.12);
    }
    refs.key.color.set(setup.keyColor); refs.fill.color.set(setup.fillColor); refs.rim.color.set(setup.rimColor);
    refs.key.intensity = setup.key * lightBoost;
    refs.fill.intensity = setup.fill * lightBoost;
    refs.rim.intensity = setup.rim * lightBoost;
    refs.key.position.set(...setup.keyPos); refs.fill.position.set(...setup.fillPos); refs.rim.position.set(...setup.rimPos);
    if (refs.hemi) {
      refs.hemi.color.set(setup.hemiSky); refs.hemi.groundColor.set(setup.hemiGround);
      refs.hemi.intensity = setup.hemi * lightBoost;
    }
    if (refs.renderer) refs.renderer.toneMappingExposure = setup.exposure * (0.92 + lightBoost * 0.08);
    if (refs.scene) refs.scene.environmentIntensity = setup.env * (0.8 + lightBoost * 0.2);
    if (refs.setEnvironment) refs.setEnvironment(setup);
    if (modelImportedRef.current) return; // an imported GLB stays until explicitly cleared
    disposeObjectTree(refs.figureGroup);
    const figure = buildFigure(refs.THREE, paramsRef.current);
    refs.figureGroup.add(figure);
    figureRef.current = figure;
    (window as any).__INKVERSE_STUDIO_FIGURE__ = figure;
    setFigureTick(t => t + 1);
    const joints = figure.userData?.joints || {};
    const base = new Map<string, { x: number; y: number; z: number }>();
    for (const [name, joint] of Object.entries<any>(joints)) {
      base.set(name, { x: joint.rotation.x, y: joint.rotation.y, z: joint.rotation.z });
    }
    baseJointRotRef.current = base;
    baseFigureRef.current = { y: figure.position.y, rx: figure.rotation.x, rz: figure.rotation.z };
    setRigInfo(`Procedural rig · ${Object.keys(joints).length} joints (shoulders, elbows, hips, head)`);
    refs.renderOnce?.();
  }, []);

  // Every slider pushes a new params object per input event; rebuilding the
  // procedural figure (190 hair cards + SSS materials) on each one janks the
  // drag. Coalesce to at most one rebuild per frame — rebuildFigure reads
  // paramsRef, so the newest values always win.
  const rebuildRafRef = useRef(0);
  useEffect(() => {
    if (rebuildRafRef.current) return;
    rebuildRafRef.current = requestAnimationFrame(() => {
      rebuildRafRef.current = 0;
      rebuildFigure();
    });
  }, [params, rebuildFigure]);

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    (async () => {
      const THREE = await import('three');
      const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
      if (disposed || !mountRef.current) return;
      const mount = mountRef.current;
      const budget = profileBudget();
      const renderer = createStudioRenderer(THREE, 1.05, { alpha: true });
      renderer.domElement.setAttribute('aria-label', 'Interactive 3D character preview. Drag to orbit and scroll to zoom.');
      renderer.domElement.style.touchAction = 'pan-y';
      renderer.setSize(mount.clientWidth, mount.clientHeight);
      mount.appendChild(renderer.domElement);
      const unwatchContext = watchContextLoss(renderer.domElement, mount);
      const scene = new THREE.Scene();
      // Studio backdrop: soft radial purple gradient (keeps the moody identity,
      // replaces the flat clear colour with an intentional cyclorama feel).
      const bgCanvas = document.createElement('canvas');
      bgCanvas.width = 512; bgCanvas.height = 512;
      const bgCtx = bgCanvas.getContext('2d')!;
      const bgGrad = bgCtx.createRadialGradient(256, 205, 60, 256, 256, 420);
      bgGrad.addColorStop(0, '#574c80');
      bgGrad.addColorStop(0.55, '#383150');
      bgGrad.addColorStop(1, '#211c33');
      bgCtx.fillStyle = bgGrad;
      bgCtx.fillRect(0, 0, 512, 512);
      const bgTex = new THREE.CanvasTexture(bgCanvas);
      bgTex.colorSpace = THREE.SRGBColorSpace;
      scene.background = bgTex;
      // Image-based lighting. A procedural room probe is set immediately so the
      // first frame is never unlit, then replaced by the CC0 HDRI of the active
      // preset (public/assets/hdri, Poly Haven CC0).
      const setEnvironment = (setup: LightSetup) => {
        const apply = (env: any) => {
          if (disposed) return;
          scene.environment = env;
          scene.environmentIntensity = setup.env * (0.8 + Math.max(0.4, Math.min(1.8, Number(paramsRef.current.lightingIntensity) || 1)) * 0.2);
          scene.environmentRotation.set(0, setup.envRotation, 0);
          renderer.render(scene, camera);
        };
        loadHdriEnvironment(THREE, renderer, setup.hdri).then(apply).catch(() => undefined);
      };
      try {
        const { RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js');
        const pmrem = new THREE.PMREMGenerator(renderer);
        scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        scene.environmentIntensity = 0.5;
        pmrem.dispose();
      } catch { /* environment is an enhancement; the light rig still carries the scene */ }
      // ~40mm-equivalent lens (FOV 34): less distortion at close range; the
      // position is pushed back by tan(21deg)/tan(17deg) ~= 1.2555 to keep framing.
      const camera = new THREE.PerspectiveCamera(34, mount.clientWidth / mount.clientHeight, 0.1, 100);
      camera.position.set(1.945, 1.163, 2.887);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.addEventListener('start', () => cancelAnimationFrame(camTweenRef.current));
      controls.enableDamping = true;
      controls.target.set(0, 0.95, 0);
      controls.minDistance = 1.2; controls.maxDistance = 9;
      const key = new THREE.DirectionalLight(0xffffff, 1.5);
      key.position.set(3, 5, 4);
      key.castShadow = budget.shadows;
      if (budget.shadows) { key.shadow.mapSize.set(budget.pixelRatioCap > 1.5 ? 1024 : 512, budget.pixelRatioCap > 1.5 ? 1024 : 512); key.shadow.camera.near = 0.1; key.shadow.camera.far = 12; key.shadow.bias = -0.0002; key.shadow.normalBias = 0.02; }
      const fill = new THREE.DirectionalLight(0xcfe0ff, 0.45);
      fill.position.set(-4, 2, 3);
      const rim = new THREE.DirectionalLight(0xc084fc, 1.15);
      rim.position.set(-2.5, 3.2, -4.5);
      const hemi = new THREE.HemisphereLight(0xdfe8ff, 0x2c2620, 0.25);
      scene.add(key, fill, rim, hemi);
      const floorCanvas = document.createElement('canvas');
      floorCanvas.width = 256; floorCanvas.height = 256;
      const floorCtx = floorCanvas.getContext('2d')!;
      const floorGrad = floorCtx.createRadialGradient(128, 128, 10, 128, 128, 128);
      floorGrad.addColorStop(0, '#ffffff');
      floorGrad.addColorStop(0.62, '#9a9a9a');
      floorGrad.addColorStop(1, '#000000');
      floorCtx.fillStyle = floorGrad;
      floorCtx.fillRect(0, 0, 256, 256);
      const floorAlpha = new THREE.CanvasTexture(floorCanvas);
      const ground = new THREE.Mesh(new THREE.CircleGeometry(3.4, 48), new THREE.MeshStandardMaterial({ color: '#373152', roughness: 0.72, metalness: 0.05, alphaMap: floorAlpha, transparent: true, envMapIntensity: 0.55 }));
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = -0.01;
      ground.receiveShadow = budget.shadows;
      scene.add(ground);
      const figureGroup = new THREE.Group();
      scene.add(figureGroup);
      let composer: any = null;
      let postEnabled = false;
      const renderFrame = () => { if (postEnabled && composer) composer.render(); else renderer.render(scene, camera); };
      sceneRef.current = { THREE, scene, camera, renderer, controls, key, fill, rim, hemi, figureGroup, ground, renderFrame, setEnvironment,
        renderOnce: () => { controls.update(); renderer.render(scene, camera); },
        setRenderQuality: (profile: string) => {
          const b = profileBudget(profile as any);
          renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, b.pixelRatioCap));
          renderer.setSize(mount.clientWidth, mount.clientHeight);
          const shadowsChanged = renderer.shadowMap.enabled !== b.shadows || key.castShadow !== b.shadows;
          renderer.shadowMap.enabled = b.shadows;
          key.castShadow = b.shadows;
          ground.receiveShadow = b.shadows;
          scene.traverse((node: any) => { if (node.isMesh && node !== ground) { node.castShadow = b.shadows; node.receiveShadow = b.shadows; if (shadowsChanged && node.material) node.material.needsUpdate = true; } });
          if (composer) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(mount.clientWidth, mount.clientHeight); }
          postEnabled = (profile === 'high' || profile === 'ultra') && !!composer;
          renderFrame();
        } };
      setSceneReady(true);
      rebuildFigure();
      let raf = 0;
      // three 0.188 deprecates Clock in favour of Timer; connect() keeps deltas
      // small when the tab was hidden, and reset() replaces Clock#start().
      const clock = new THREE.Timer();
      clock.connect(document);
      let viewportVisible = true;
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      // Post-processing: composer created once, enabled on High/Ultra profiles:
      // target (AA resolve) + subtle bloom. Captures never use this path.
      try {
          const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }] = await Promise.all([
            import('three/addons/postprocessing/EffectComposer.js'),
            import('three/addons/postprocessing/RenderPass.js'),
            import('three/addons/postprocessing/UnrealBloomPass.js'),
            import('three/addons/postprocessing/OutputPass.js'),
          ]);
          const drawSize = renderer.getDrawingBufferSize(new THREE.Vector2());
          const composerTarget = new THREE.WebGLRenderTarget(drawSize.x, drawSize.y, { samples: 4, type: THREE.HalfFloatType });
          composer = new EffectComposer(renderer, composerTarget);
          composer.addPass(new RenderPass(scene, camera));
          composer.addPass(new UnrealBloomPass(new THREE.Vector2(drawSize.x, drawSize.y), 0.22, 0.65, 0.85));
          composer.addPass(new OutputPass());
          composer.setSize(mount.clientWidth, mount.clientHeight);
          postEnabled = ['high', 'ultra'].includes(effectiveProfile());
        } catch { composer = null; postEnabled = false; }
      // controls.update() re-dispatches 'change', so on the reduced-motion path
      // (where this is the 'change' handler) the nested call recursed until the
      // stack blew and the frame was never drawn. Guard re-entrancy.
      let renderingOnChange = false;
      const renderOnce = () => {
        if (renderingOnChange) return;
        renderingOnChange = true;
        try { controls.update(); renderFrame(); } finally { renderingOnChange = false; }
      };
      let elapsed = 0;
      const loop = () => {
        if (!viewportVisible) { raf = 0; return; }
        raf = requestAnimationFrame(loop);
        perfFramesRef.current++;
        clock.update(performance.now());
        const delta = Math.min(clock.getDelta(), 0.05);
        elapsed += delta;
        modelMixerRef.current?.update(delta);
        const activeAction = modelActionsRef.current[clipIndexRef.current];
        if (activeAction?.isRunning && activeAction.isRunning()) {
          const t = Math.round((activeAction.time || 0) * 10) / 10;
          setClipTime(prev => (Math.abs(prev - t) > 0.09 ? t : prev));
        }
        // Procedural motion drives the named joint pivots around their saved base pose.
        const motion = proceduralAnimRef.current;
        const joints = (!modelImportedRef.current && figureRef.current?.userData?.joints) || null;
        const faceParts = (!modelImportedRef.current && figureRef.current?.userData?.faceParts) || null;
        if (!reducedMotion && joints) {
          const base = baseJointRotRef.current;
          for (const [name, joint] of Object.entries<any>(joints)) {
            const b = base.get(name);
            if (b) { joint.rotation.x = b.x; joint.rotation.y = b.y; joint.rotation.z = b.z; }
          }
          if (figureRef.current) { figureRef.current.position.y = baseFigureRef.current.y; figureRef.current.rotation.x = baseFigureRef.current.rx; figureRef.current.rotation.z = baseFigureRef.current.rz ?? 0; }
          if (faceParts) {
            faceParts.eyes?.forEach((eye: any, i: number) => {
              if (!eye) return;
              eye.scale.y = faceParts.realisticEyes ? 1 : (faceParts.eyeBaseY?.[i] ?? eye.scale.y);
              eye.rotation.y = 0; eye.rotation.x = 0;
            });
            if (faceParts.mouth) faceParts.mouth.scale.set(1, 1, 1);
            faceParts.eyelids?.forEach((lid: any) => blinkLid(lid, 0));
          }
          if (motion !== 'none') {
            motionTimeRef.current += delta * animSpeedRef.current;
            const t = motionTimeRef.current;
            const H = Number(paramsRef.current.height) || 1.75;
            if (motion === 'idle') {
              const breath = Math.sin(t * 1.4);
              if (joints.shoulderL) joints.shoulderL.rotation.z += breath * 0.035;
              if (joints.shoulderR) joints.shoulderR.rotation.z -= breath * 0.035;
              if (joints.head) {
                joints.head.rotation.y += Math.sin(t * 0.6) * 0.09;
                joints.head.rotation.x += breath * 0.015;
                joints.head.rotation.z += Math.sin(t * 0.45) * 0.02;
              }
              if (joints.handL) joints.handL.rotation.z = Math.sin(t * 0.9 + 0.6) * 0.035;
              if (joints.handR) joints.handR.rotation.z = Math.sin(t * 0.9) * 0.03;
              if (figureRef.current) {
                figureRef.current.position.y = baseFigureRef.current.y + breath * 0.0035 * H;
                figureRef.current.rotation.z = (baseFigureRef.current.rz ?? 0) + Math.sin(t * 0.5) * 0.008;
              }
              if (faceParts?.eyes) {
                const saccade = Math.sin(t * 0.43) * 0.035 + Math.sin(t * 1.7) * 0.008;
                faceParts.eyes.forEach((eye: any) => { if (eye) { eye.rotation.y = saccade; eye.rotation.x = Math.sin(t * 0.31) * 0.018; } });
              }
            } else if (motion === 'wave') {
              if (joints.shoulderR) joints.shoulderR.rotation.z += 2.05 + Math.sin(t * 5) * 0.16;
              if (joints.elbowR) joints.elbowR.rotation.x = -0.25 + Math.sin(t * 5) * 0.4;
            } else if (motion === 'walk' || motion === 'run') {
              const freq = motion === 'run' ? 8.6 : 5.2, amp = motion === 'run' ? 0.85 : 0.55;
              const swing = Math.sin(t * freq);
              if (joints.legL) joints.legL.rotation.x += swing * amp;
              if (joints.legR) joints.legR.rotation.x -= swing * amp;
              if (joints.kneeL) joints.kneeL.rotation.x += Math.max(0, Math.sin(t * freq - 0.9)) * (motion === 'run' ? 1.0 : 0.65);
              if (joints.kneeR) joints.kneeR.rotation.x += Math.max(0, Math.sin(t * freq + Math.PI - 0.9)) * (motion === 'run' ? 1.0 : 0.65);
              if (joints.shoulderL) joints.shoulderL.rotation.x -= swing * amp * 0.75;
              if (joints.shoulderR) joints.shoulderR.rotation.x += swing * amp * 0.75;
              if (motion === 'run') {
                if (joints.elbowL) joints.elbowL.rotation.x += -1.15;
                if (joints.elbowR) joints.elbowR.rotation.x += -1.15;
                if (figureRef.current) figureRef.current.rotation.x = baseFigureRef.current.rx + 0.1;
              }
            } else if (motion === 'sit') {
              if (joints.legL) joints.legL.rotation.x += -1.35;
              if (joints.legR) joints.legR.rotation.x += -1.35;
              if (joints.kneeL) joints.kneeL.rotation.x += 1.35;
              if (joints.kneeR) joints.kneeR.rotation.x += 1.35;
              if (figureRef.current) figureRef.current.position.y = baseFigureRef.current.y - H * 0.34;
              if (joints.shoulderL) joints.shoulderL.rotation.x += -0.45;
              if (joints.shoulderR) joints.shoulderR.rotation.x += -0.45;
              if (joints.elbowL) joints.elbowL.rotation.x += -0.35;
              if (joints.elbowR) joints.elbowR.rotation.x += -0.35;
              if (joints.head) joints.head.rotation.x += 0.08 + Math.sin(t * 0.8) * 0.03;
            } else if (motion === 'talk') {
              if (joints.head) { joints.head.rotation.x += Math.sin(t * 6.5) * 0.05; joints.head.rotation.y += Math.sin(t * 0.9) * 0.12; }
              if (joints.shoulderL) joints.shoulderL.rotation.z += Math.sin(t * 3.2) * 0.05;
              if (joints.shoulderR) joints.shoulderR.rotation.z -= Math.sin(t * 3.2 + 1) * 0.05;
              if (faceParts?.mouth) faceParts.mouth.scale.y = 1 + (Math.sin(t * 11) * 0.5 + Math.sin(t * 5.3) * 0.5) * 0.75;
            } else if (motion === 'think') {
              if (joints.head) { joints.head.rotation.x += 0.3; joints.head.rotation.z += 0.12; }
              if (joints.shoulderR) joints.shoulderR.rotation.x += -0.35;
              if (joints.elbowR) joints.elbowR.rotation.x += -2.0;
              if (joints.shoulderL) joints.shoulderL.rotation.x += -0.15;
              if (joints.elbowL) joints.elbowL.rotation.x += -0.5;
            } else if (motion === 'look') {
              if (joints.head) { joints.head.rotation.y += Math.sin(t * 0.7) * 0.55; joints.head.rotation.x += Math.sin(t * 1.35 + 1) * 0.13; }
            } else if (motion === 'turn' && figureRef.current) {
              figureRef.current.rotation.y = t * 1.8;
            } else if (motion === 'celebrate') {
              if (joints.shoulderL) joints.shoulderL.rotation.z += 2.15 + Math.sin(t * 6) * 0.22;
              if (joints.shoulderR) joints.shoulderR.rotation.z -= 2.15 + Math.sin(t * 6 + 0.6) * 0.22;
              if (joints.elbowL) joints.elbowL.rotation.x = -0.3 + Math.sin(t * 6) * 0.35;
              if (joints.elbowR) joints.elbowR.rotation.x = -0.3 + Math.sin(t * 6 + 0.6) * 0.35;
              if (figureRef.current) figureRef.current.position.y = baseFigureRef.current.y + Math.abs(Math.sin(t * 3)) * H * 0.035;
            }
            // Blinking overlays calm clips (eye base scale captured at build).
            if (faceParts?.eyes && ['idle', 'talk', 'think', 'look', 'sit'].includes(motion)) {
              // Double-blink timing with a short, smooth close rather than a
              // hard 12-fps scale step. A second quick blink every few cycles
              // keeps the idle from looking mechanical.
              const cycle = (t + 0.8) % 4.6;
              const second = (t + 2.7) % 9.4 < 0.13;
              const raw = cycle < 0.13 ? cycle / 0.13 : 1;
              const blinkScale = second ? 0.15 : (cycle < 0.13 ? 1 - Math.sin(raw * Math.PI) * 0.88 : 1);
              const closed = 1 - blinkScale;
              faceParts.eyelids?.forEach((lid: any) => blinkLid(lid, closed));
              faceParts.eyes.forEach((eye: any, i: number) => {
                if (eye) eye.scale.y = (faceParts.eyeBaseY?.[i] ?? 1) * blinkScale;
              });
            }
            // Hair sway: ponytail/twintails/braid/long falls follow the body motion.
            const hairPivots = (figureRef.current as any)?.userData?.hairMotion as any[] | undefined;
            if (hairPivots?.length) {
              const swayAmp = motion === 'idle' ? 0.55 : motion === 'walk' ? 1.1 : motion === 'run' ? 1.5 : motion === 'turn' ? 1.3 : 0.6;
              for (const hp of hairPivots) {
                if (!hp?.obj) continue;
                const ph = hp.phase || 0, fr = hp.freq || 2.2, am = (hp.amp || 0.08) * swayAmp;
                hp.obj.rotation.x = (hp.baseX || 0) + Math.sin(t * fr + ph) * am;
                hp.obj.rotation.z = (hp.baseZ || 0) + Math.sin(t * fr * 0.83 + ph + 1.3) * am * 0.7;
              }
            }
          }
        }
        if (!reducedMotion && turntableRef.current && figureRef.current && motion !== 'turn') figureRef.current.rotation.y += delta * 0.48;
        controls.update();
        renderFrame();
      };
      if (reducedMotion) {
        controls.enableDamping = false;
        renderOnce();
        controls.addEventListener('change', renderOnce);
      } else loop();
      const unwatchReducedMotion = () => controls.removeEventListener('change', renderOnce);
      const unwatchVisibility = watchVisibility(mount, visible => {
        viewportVisible = visible;
        if (visible && !reducedMotion && !raf) { clock.reset(); loop(); }
        else if (reducedMotion && visible) renderOnce();
      });
      const resize = () => {
        if (!mount.clientWidth || !mount.clientHeight) return;
        renderer.setSize(mount.clientWidth, mount.clientHeight);
        composer?.setSize(mount.clientWidth, mount.clientHeight);
        camera.aspect = mount.clientWidth / mount.clientHeight;
        camera.updateProjectionMatrix();
        if (reducedMotion) renderOnce();
      };
      const observer = new ResizeObserver(resize);
      observer.observe(mount);
      cleanup = () => {
        unwatchVisibility();
        unwatchReducedMotion();
        unwatchContext();
        cancelAnimationFrame(raf);
        if (sceneRef.current?.scene) disposeObjectTree(sceneRef.current.scene);
        observer.disconnect();
        controls.dispose();
        clock.dispose();
        renderer.dispose();
        mount.removeChild(renderer.domElement);
        sceneRef.current = null;
      };
    })();
    return () => { disposed = true; cleanup?.(); };
  }, [rebuildFigure]);

  const tweenCamera = (pos: [number, number, number], target: [number, number, number]) => {
    const refs = sceneRef.current;
    if (!refs) return;
    cancelAnimationFrame(camTweenRef.current);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      refs.camera.position.set(pos[0], pos[1], pos[2]);
      refs.controls.target.set(target[0], target[1], target[2]);
      refs.controls.update();
      return;
    }
    const p0 = refs.camera.position.clone(); const t0 = refs.controls.target.clone();
    const p1 = new refs.THREE.Vector3(pos[0], pos[1], pos[2]);
    const t1 = new refs.THREE.Vector3(target[0], target[1], target[2]);
    const start = performance.now(); const dur = 650;
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      refs.camera.position.lerpVectors(p0, p1, e);
      refs.controls.target.lerpVectors(t0, t1, e);
      refs.controls.update();
      if (k < 1) camTweenRef.current = requestAnimationFrame(step);
    };
    camTweenRef.current = requestAnimationFrame(step);
  };

  const applyRenderQuality = (value: string) => {
    setProfileSetting(value as any);
    setRenderQuality(value);
    const eff = value === 'auto' ? effectiveProfile() : value;
    (sceneRef.current as any)?.setRenderQuality?.(eff);
  };

  const resetCamera = () => {
    const H = Number(paramsRef.current.height) || 1.75;
    tweenCamera([H * 0.89, H * 0.60, H * 1.31], [0, H * 0.54, 0]); // framed for the 34deg lens
  };

  const setCameraView = (name: string) => {
    const H = Number(paramsRef.current.height) || 1.75;
    const ty = H * 0.54;
    const views: Record<string, { pos: [number, number, number]; tgt: [number, number, number] }> = {
      front: { pos: [0, ty + 0.2, 4.3], tgt: [0, ty, 0] },
      profile: { pos: [4.3, ty + 0.2, 0], tgt: [0, ty, 0] },
      back: { pos: [0, ty + 0.2, -4.3], tgt: [0, ty, 0] },
      face: { pos: [0, H * 0.92, H * 0.56], tgt: [0, H * 0.85, 0] },
      threequarter: { pos: [2.4, 1.5, 3.4], tgt: [0, ty, 0] },
      top: { pos: [0.01, 5.2, 0.01], tgt: [0, ty, 0] },
    };
    const v = views[name] || views.threequarter;
    const sComp = 0.796; // inverse of tan(21deg)/tan(17deg): keep preset framing on the 34deg lens
    tweenCamera(
      [v.tgt[0] + (v.pos[0] - v.tgt[0]) * sComp, v.tgt[1] + (v.pos[1] - v.tgt[1]) * sComp, v.tgt[2] + (v.pos[2] - v.tgt[2]) * sComp],
      v.tgt,
    );
  };

  // Real GLB/glTF models (Phase B): preview + persist to the character
  // library. Uploads are raw bytes validated server-side (magic bytes,
  // 25 MB cap, no external references) and stored in object storage;
  // downloads stream back through the same novel-scoped route. Meshopt and
  // Draco decoders are wired (Draco decoder files served from /draco/).
  const createModelLoader = async () => {
    const [{ GLTFLoader }, meshopt]: any[] = await Promise.all([
      import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/libs/meshopt_decoder.module.js').catch(() => null),
    ]);
    const loader = new GLTFLoader();
    const decoder = meshopt?.MeshoptDecoder || meshopt?.default;
    if (decoder) loader.setMeshoptDecoder(decoder);
    try {
      const { DRACOLoader } = await import('three/addons/loaders/DRACOLoader.js');
      const draco = new DRACOLoader();
      draco.setDecoderPath('/draco/');
      loader.setDRACOLoader(draco);
    } catch { /* Draco optional — Meshopt/uncompressed models still load */ }
    return loader;
  };

  const showModel = (gltf: any) => {
    const refs = sceneRef.current;
    if (!refs) return false;
    const model = gltf.scene || new refs.THREE.Group(); // parseable files without scenes still show an empty stage
    const box = new refs.THREE.Box3().setFromObject(model);
    const size = new refs.THREE.Vector3(); box.getSize(size);
    const center = new refs.THREE.Vector3(); box.getCenter(center);
    const fit = size.y > 0 ? 1.7 / size.y : 1;
    model.scale.setScalar(fit);
    model.position.set(-center.x * fit, -box.min.y * fit, -center.z * fit);
    disposeObjectTree(refs.figureGroup);
    refs.figureGroup.add(model);
    model.traverse((node: any) => { if (node.isMesh) { node.castShadow = profileBudget().shadows; node.receiveShadow = profileBudget().shadows; } });
    figureRef.current = model;
    modelImportedRef.current = true;
    const clips = (gltf.animations || []) as any[];
    let bones = 0; let skinned = 0; let meshes = 0;
    const boneMap = new Map<string, any>();
    model.traverse((node: any) => {
      if (node.isBone) { bones++; if (node.name && !boneMap.has(node.name)) boneMap.set(node.name, node); }
      if (node.isSkinnedMesh) skinned++;
      if (node.isMesh) meshes++;
    });
    boneByNameRef.current = boneMap;
    setBoneList([...boneMap.keys()].slice(0, 200));
    setSelectedBone(prev => (prev && boneMap.has(prev) ? prev : [...boneMap.keys()][0] || ''));
    const savedPose = (params.skeletonPose || {}) as Record<string, { x: number; y: number; z: number }>;
    for (const [boneName, rot] of Object.entries(savedPose)) {
      const bone = boneMap.get(boneName);
      if (bone) bone.rotation.set(refs.THREE.MathUtils.degToRad(rot.x || 0), refs.THREE.MathUtils.degToRad(rot.y || 0), refs.THREE.MathUtils.degToRad(rot.z || 0));
    }
    setRigInfo(`Imported rig · ${bones} bones · ${skinned} skinned meshes · ${meshes} meshes · ${clips.length} clips${bones === 0 ? ' · warning: no skeleton found' : ''}`);
    modelActionsRef.current = [];
    setModelClips(clips.map(c => c.name || ''));
    setClipIndex(0);
    setClipTime(0);
    setClipDuration(clips[0]?.duration || 0);
    const THREE_NS = refs.THREE;
    if (clips.length) {
      const mixer = new THREE_NS.AnimationMixer(model);
      modelMixerRef.current = mixer;
      modelActionsRef.current = clips.map((clip: any) => {
        const action = mixer.clipAction(clip);
        action.setLoop(animLoopRef.current ? THREE_NS.LoopRepeat : THREE_NS.LoopOnce, animLoopRef.current ? Infinity : 1);
        action.timeScale = animSpeedRef.current;
        return action;
      });
      modelActionsRef.current[0].play();
      setAnimPlaying(true);
    } else {
      modelMixerRef.current = null;
      setAnimPlaying(false);
    }
    return true;
  };

  const rotateBone = (axis: 'x' | 'y' | 'z', degrees: number) => {
    const bone = boneByNameRef.current.get(selectedBone);
    const THREE_NS = sceneRef.current?.THREE;
    if (!bone || !THREE_NS) return;
    bone.rotation[axis] = THREE_NS.MathUtils.degToRad(degrees);
    setParams(p => ({
      ...p,
      skeletonPose: { ...(p.skeletonPose || {}), [selectedBone]: { ...((p.skeletonPose || {})[selectedBone] || { x: 0, y: 0, z: 0 }), [axis]: degrees } },
    }));
  };
  const resetSkeletonPose = () => {
    const saved = (params.skeletonPose || {}) as Record<string, unknown>;
    for (const boneName of Object.keys(saved)) boneByNameRef.current.get(boneName)?.rotation.set(0, 0, 0);
    setParams(p => ({ ...p, skeletonPose: {} }));
  };

  const playClip = (index: number) => {
    const previous = modelActionsRef.current[clipIndexRef.current];
    setClipIndex(index);
    const THREE_NS = sceneRef.current?.THREE;
    modelActionsRef.current.forEach((action: any, i: number) => {
      if (i === index) {
        action.reset();
        if (THREE_NS) action.setLoop(animLoopRef.current ? THREE_NS.LoopRepeat : THREE_NS.LoopOnce, animLoopRef.current ? Infinity : 1);
        action.timeScale = animSpeedRef.current;
        action.play();
        if (previous && previous !== action && previous.isRunning?.()) action.crossFadeFrom(previous, 0.35, false);
        setClipDuration(action.getClip?.().duration || 0);
        setClipTime(0);
        setAnimPlaying(true);
      } else if (action !== previous) action.stop();
    });
  };

  const toggleAnimPause = () => {
    const action = modelActionsRef.current[clipIndexRef.current];
    if (!action) return;
    action.paused = !action.paused;
    setAnimPlaying(!action.paused);
  };

  const stopAnim = () => {
    const action = modelActionsRef.current[clipIndexRef.current];
    if (!action) return;
    action.stop();
    setAnimPlaying(false);
    setClipTime(0);
  };

  const setSpeed = (value: number) => {
    setAnimSpeed(value);
    modelActionsRef.current.forEach((action: any) => { action.timeScale = value; });
  };

  const setLooping = (value: boolean) => {
    setAnimLoop(value);
    const THREE_NS = sceneRef.current?.THREE;
    if (THREE_NS) modelActionsRef.current.forEach((action: any) => action.setLoop(value ? THREE_NS.LoopRepeat : THREE_NS.LoopOnce, value ? Infinity : 1));
  };

  const scrubAnim = (value: number) => {
    const action = modelActionsRef.current[clipIndexRef.current];
    setClipTime(value);
    if (!action) return;
    action.time = value;
    action.paused = true;
    setAnimPlaying(false);
    modelMixerRef.current?.update(0);
  };

  const modelEndpoint = (id: string) => `/novels/${story.id}/characters/${id}/design/model?branchId=${story.branchId}`;

  const loadModelFromBlob = async (blob: Blob) => {
    if (!sceneRef.current) return false;
    const head = await blob.slice(0, 4096).text().catch(() => '');
    if (/^v\s+-?[\d.]/m.test(head) && /^f\s+[\d/]/m.test(head)) {
      const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
      const text = await blob.text();
      const sceneObj = new OBJLoader().parse(text);
      return showModel({ scene: sceneObj, animations: [] });
    }
    const loader = await createModelLoader();
    const url = URL.createObjectURL(blob);
    try {
      const gltf = await loader.loadAsync(url);
      return showModel(gltf);
    } finally { URL.revokeObjectURL(url); }
  };

  const importModel = async (file: File) => {
    const refs = sceneRef.current;
    if (!refs || !character) return;
    if (file.size > 25 * 1024 * 1024) { toast('That model is larger than 25 MB — export a lighter GLB (Meshopt compression helps a lot).', 'error'); return; }
    setBusy('…');
    try {
      let gltf: any;
      if (file.name.toLowerCase().endsWith('.obj')) {
        const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
        gltf = { scene: new OBJLoader().parse(await file.text()), animations: [] };
      } else {
        const loader = await createModelLoader();
        const url = URL.createObjectURL(file);
        try { gltf = await loader.loadAsync(url); } finally { URL.revokeObjectURL(url); }
      }
      if (!showModel(gltf)) throw new Error('3D stage is not ready yet');
      setImportedModel(file.name);
      const clipCount = (gltf.animations || []).length;
      try {
        const token = getApiToken();
        let data: any;
        if (file.size > 3 * 1024 * 1024) {
          const basePath = `/novels/${story.id}/characters/${character.id}/design/model`;
          data = await uploadModelInChunks(basePath, `branchId=${encodeURIComponent(story.branchId)}`, file, token, fraction => setBusy(`Uploading ${Math.round(fraction * 100)}%…`));
        } else {
          const response = await fetch(apiUrl(modelEndpoint(character.id)), {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream', 'x-model-name': encodeURIComponent(file.name), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
            body: file,
          });
          data = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(data.error || 'Upload failed.');
        }
        if (!data.model) throw new Error('The server did not confirm the saved model.');
        setSavedModel(data.model);
        savedLoadKeyRef.current = `${character.id}:${data.model.name}:${data.model.uploadedAt}`;
        toast(`Saved “${file.name}” to ${character.name}'s model library${clipCount ? ` — playing “${gltf.animations[0].name || 'clip 1'}”` : ' (static model)'}.`);
      } catch (uploadError: any) {
        toast(`Previewing “${file.name}” here, but saving failed: ${uploadError?.message || 'server rejected the upload'}. Use a self-contained .glb under 25 MB.`, 'error');
      }
    } catch (error: any) {
      toast(`Could not load that model (${error?.message || 'invalid GLB/glTF'}). Meshopt and Draco compressed models are supported.`, 'error');
    } finally { setBusy(''); }
  };

  const removeModel = async () => {
    const hadSaved = Boolean(savedModel);
    modelImportedRef.current = false;
    modelMixerRef.current = null;
    modelActionsRef.current = [];
    setModelClips([]);
    setImportedModel(null);
    boneByNameRef.current = new Map();
    setBoneList([]);
    setSelectedBone('');
    if (hadSaved && character) {
      setSavedModel(null);
      savedLoadKeyRef.current = '';
      try { await api(modelEndpoint(character.id), { method: 'DELETE', body: JSON.stringify({ branchId: story.branchId }) }); }
      catch { /* preview already cleared; the server copy may already be gone */ }
    }
    rebuildFigure();
    toast(hadSaved ? 'Saved model removed — back to the procedural figure.' : 'Back to the procedural figure.');
  };

  // Load the character's saved model once the stage and design are ready.
  useEffect(() => {
    if (!sceneReady || !savedModel || !character) return;
    const key = `${character.id}:${savedModel.name}:${savedModel.uploadedAt}`;
    if (savedLoadKeyRef.current === key) return;
    savedLoadKeyRef.current = key;
    void (async () => {
      try {
        const token = getApiToken();
        const response = await fetch(apiUrl(modelEndpoint(character.id)), { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        if (!response.ok) throw new Error('download failed');
        const blob = await response.blob();
        if (await loadModelFromBlob(blob)) setImportedModel(savedModel.name);
      } catch {
        savedLoadKeyRef.current = '';
        toast('Could not load the saved 3D model for this character.', 'error');
      }
    })();
  }, [sceneReady, savedModel, character?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadDesign = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const result: any = await api(`/novels/${story.id}/characters/${id}/design?branchId=${story.branchId}`);
      setDesign(result.design || null);
      setParams({ ...FALLBACK_DESIGN, ...(result.design?.current || result.defaults || {}) });
      setSavedModel(result.design?.model || null);
      setImportedModel(null);
      modelImportedRef.current = false;
      modelMixerRef.current = null;
      modelActionsRef.current = [];
      setModelClips([]);
      setAnimPlaying(false);
      setClipTime(0);
      setClipDuration(0);
      savedLoadKeyRef.current = '';
      rebuildFigure();
    } catch { setDesign(null); }
  }, [story.id, story.branchId]);

  useEffect(() => { void loadDesign(character?.id || ''); }, [character?.id, loadDesign]);

  const act = async (fn: () => Promise<void>) => {
    setBusy('…');
    try { await fn(); } catch (error: any) { toast(error?.message || 'Something went wrong.', 'error'); }
    setBusy('');
  };

  const set = (patch: Partial<DesignParams>) => {
    setParams(current => {
      const now = Date.now();
      if (now - lastHistoryPushRef.current > 600) {
        undoStackRef.current.push(current);
        if (undoStackRef.current.length > 60) undoStackRef.current.shift();
        lastHistoryPushRef.current = now;
      }
      redoStackRef.current = [];
      return { ...current, ...patch };
    });
    setHistoryTick(t => t + 1);
  };
  const canUndo = undoStackRef.current.length > 0 && historyTick >= 0;
  const canRedo = redoStackRef.current.length > 0 && historyTick >= 0;
  const randomizeDesign = () => {
    const pick = <T,>(values: T[]): T => values[Math.floor(Math.random() * values.length)];
    const hairColors = ['#1c1712', '#3a2a1c', '#b9bdc9', '#d9b96a', '#a34a24', '#6b4a9e', '#33506b', '#d977ab'];
    const outfitColors = ['#f2f1ec', '#23272e', '#3f6d8e', '#7a4a8c', '#b03a3a', '#2f5d3a', '#c9a45c'];
    const bottoms = ['cargo', 'jeans', 'trousers', 'shorts', 'skirt', 'leggings'];
    set({
      figureStyle: 'anime', styleShader: 'toon', styleOutline: true,
      height: 1.55 + Math.random() * 0.35,
      build: 1 + Math.floor(Math.random() * 4),
      buildType: pick(BUILD_TYPE_OPTIONS),
      skinTone: pick(SKIN_TONES), eyeColor: pick(EYE_COLORS),
      eyeScale: 0.95 + Math.random() * 0.32, eyeShape: pick(EYE_SHAPES), eyeWidth: 0.9 + Math.random() * 0.25,
      irisSize: 0.85 + Math.random() * 0.3, eyelashStyle: pick(['natural', 'dramatic']),
      faceWidth: 0.92 + Math.random() * 0.14, faceLength: 0.95 + Math.random() * 0.12,
      jawSharpness: 0.3 + Math.random() * 0.55, jawWidth: 0.85 + Math.random() * 0.22,
      cheekFullness: 0.85 + Math.random() * 0.2, lipFullness: 0.7 + Math.random() * 0.4,
      mouthWidth: 0.85 + Math.random() * 0.25, browThickness: 0.65 + Math.random() * 0.35,
      noseSize: 0.5 + Math.random() * 0.35,
      hairStyle: pick(HAIR_STYLES.filter(h => h !== 'bald')), hairColor: pick(hairColors),
      hairHighlight: pick(hairColors), hairGradient: true, hairLength: 0.7 + Math.random() * 0.8,
      hairVolume: 0.85 + Math.random() * 0.35, hairFringe: 0.5 + Math.random() * 0.45, bangs: true,
      outfitTop: pick(TOPS), outfitBottom: pick(bottoms), outfitColor: pick(outfitColors),
      sleeveColor: pick(hairColors), collarColor: pick(hairColors),
      bottomColor: pick(['#202127', '#26303e', '#344b66', '#3a2a1c', '#4a2260']),
      shoeStyle: pick(SHOE_STYLES), shoeColor: pick(['#16171b', '#2a2f45', '#e8e4da', '#7a3b54']),
      accentColor: pick(['#c9a45c', '#35e0d0', '#b03a3a', '#8e2f26', '#7a4a8c']),
      expression: pick(EXPRESSIONS), pose: pick(POSES),
      accessories: Math.random() > 0.5 ? [pick(ACCESSORIES)] : [],
      lighting: pick(LIGHTINGS),
    });
    setShowBefore(false);
    toast('Randomized a coherent anime design — undo restores the previous look.');
  };
  const toggleBeforeAfter = () => {
    if (!design) { toast('Save a design first to compare before and after.', 'error'); return; }
    if (!showBefore) {
      compareBackupRef.current = paramsRef.current;
      setParams({ ...FALLBACK_DESIGN, ...design.current });
      setShowBefore(true);
      toast('Showing the saved “before” design. Press Before / after again to return to your edits.');
    } else {
      if (compareBackupRef.current) setParams(compareBackupRef.current);
      setShowBefore(false);
      toast('Back to your current edits.');
    }
  };
  const undoDesign = () => {
    const prev = undoStackRef.current.pop();
    if (!prev) return;
    redoStackRef.current.push(paramsRef.current);
    setParams(prev);
    setHistoryTick(t => t + 1);
  };
  const redoDesign = () => {
    const next = redoStackRef.current.pop();
    if (!next) return;
    undoStackRef.current.push(paramsRef.current);
    setParams(next);
    setHistoryTick(t => t + 1);
  };

  const saveDesign = (extra?: Partial<DesignParams>, saveLabel?: string) => act(async () => {
    if (!character) return;
    const payload = { ...paramsRef.current, ...(extra || {}), accessories: paramsRef.current.accessories };
    const result: any = await api(`/novels/${story.id}/characters/${character.id}/design`, {
      method: 'PUT',
      body: JSON.stringify({ branchId: story.branchId, ...payload, label: saveLabel || label || undefined }),
    });
    setDesign(result.design);
    setParams(result.design.current);
    toast('Design saved — the previous version is kept in history.');
  });

  const restoreVersion = (version: Version) => act(async () => {
    const { label: _label, at: _at, ...fields } = version as any;
    void _label; void _at;
    await saveDesign(fields, `Restored version from ${version.at ? new Date(version.at).toLocaleDateString() : 'history'}`);
  });
  const slugFor = () => (character?.name || 'character').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'character';
  const downloadBlob = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = name; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const exportPNG = () => {
    const refs = sceneRef.current;
    if (!refs) return;
    refs.renderOnce?.();
    refs.renderer.domElement.toBlob((blob: Blob | null) => {
      if (blob) { downloadBlob(blob, `${slugFor()}.png`); toast('Preview PNG exported.'); }
      else toast('PNG export failed — the preview was not ready.', 'error');
    }, 'image/png');
  };
  const stripNoExport = (root: any) => {
    const removed: Array<{ node: any; parent: any }> = [];
    root.traverse((n: any) => { if (n.userData?.noExport && n.parent) removed.push({ node: n, parent: n.parent }); });
    for (const { node, parent } of removed) parent.remove(node);
    return { count: removed.length, restore: () => { for (const { node, parent } of removed) parent.add(node); } };
  };
  const exportGLB = async () => {
    const refs = sceneRef.current;
    if (!refs || !figureRef.current) { toast('No figure is loaded to export yet.', 'error'); return; }
    const strip = stripNoExport(figureRef.current);
    try {
      const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
      const result: any = await new GLTFExporter().parseAsync(figureRef.current, { binary: true });
      downloadBlob(new Blob([result], { type: 'model/gltf-binary' }), `${slugFor()}.glb`);
      toast(`GLB exported: posed meshes with materials${strip.count ? ` (${strip.count} outline/inspector layers excluded)` : ''}. Skeletal animation is not baked into the export — use PNG/JSON to share animated previews.`);
    } catch (error: any) { toast(`GLB export failed: ${error.message || error}`, 'error'); }
    finally { strip.restore(); }
  };
  const exportJSON = () => {
    const spec = toCharacterSpec(paramsRef.current, character.name);
    downloadBlob(new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' }), `${slugFor()}-spec-v2.json`);
    toast('Character spec v2 exported (meta, head, body, outfit, hair, eyes, style, palette).');
  };
  const importJSON = async (file: File) => {
    try {
      const data = JSON.parse(await file.text());
      const raw = data && typeof data === 'object' && data.params && typeof data.params === 'object' ? data.params : data;
      const patch = fromCharacterSpec(raw);
      if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.keys(patch).length) throw new Error('bad shape');
      set(patch as Partial<DesignParams>);
      toast('Design configuration imported (flat params or spec v2) — review it, then Save design.');
    } catch { toast('Could not import that JSON configuration.', 'error'); }
  };
  const duplicateCharacter = () => act(async () => {
    const created: any = await mutate('/entities', 'POST', { name: `${character.name} (copy)`, type: 'Character', description: character.description || '', profile: character.profile || {}, psychology: character.psychology || {} });
    const ids = new Set(characters.map(c => c.id));
    const copy = ((created.data?.entities || []) as any[]).find(e => e.type === 'Character' && !ids.has(e.id));
    if (!copy) throw new Error('Copy created but could not be located — refresh the page.');
    await api(`/novels/${story.id}/characters/${copy.id}/design`, { method: 'PUT', body: JSON.stringify({ branchId: story.branchId, ...paramsRef.current, label: `Duplicated from ${character.name}` }) });
    setCharacterId(copy.id);
    toast(`Duplicated as “${copy.name}” with the current design.`);
  });
  useEffect(() => {
    const onFull = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFull);
    return () => document.removeEventListener('fullscreenchange', onFull);
  }, []);
  const toggleFullscreen = () => {
    const el = mountRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else el.requestFullscreen?.().catch(() => toast('Fullscreen is not available in this browser.', 'error'));
  };
  useEffect(() => { undoStackRef.current = []; redoStackRef.current = []; setHistoryTick(t => t + 1); }, [characterId]);
  useEffect(() => { motionTimeRef.current = 0; }, [proceduralAnim]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
      const target = event.target as HTMLElement;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      event.preventDefault();
      if (event.shiftKey) redoDesign(); else undoDesign();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const createOutfit = () => act(async () => {
    if (!character || !outfitName.trim()) return;
    const result: any = await api(`/novels/${story.id}/characters/${character.id}/design/outfits`, {
      method: 'POST',
      body: JSON.stringify({ branchId: story.branchId, name: outfitName.trim(), params: { outfitTop: params.outfitTop, outfitBottom: params.outfitBottom, outfitColor: params.outfitColor, accentColor: params.accentColor, accessories: params.accessories } }),
    });
    setDesign(result.design);
    setOutfitName('');
    toast('Outfit saved.');
  });

  const applyOutfit = (outfit: Outfit) => act(async () => {
    if (!character) return;
    const result: any = await api(`/novels/${story.id}/characters/${character.id}/design/outfits/${outfit.id}/apply`, { method: 'POST', body: JSON.stringify({ branchId: story.branchId }) });
    setDesign(result.design);
    setParams(result.design.current);
    toast(`“${outfit.name}” applied.`);
  });

  const deleteOutfit = (outfit: Outfit) => act(async () => {
    if (!character) return;
    if (!confirm(`Delete outfit “${outfit.name}”?`)) return;
    const result: any = await api(`/novels/${story.id}/characters/${character.id}/design/outfits/${outfit.id}`, { method: 'DELETE', body: JSON.stringify({ branchId: story.branchId }) });
    setDesign(result.design);
    toast('Outfit deleted.');
  });

  const loadPresets = useCallback(async () => {
    try {
      const result: any = await api(`/novels/${story.id}/character-presets?branchId=${story.branchId}`);
      setPresets(result.presets || []);
    } catch { setPresets([]); }
  }, [story.id, story.branchId]);

  useEffect(() => { void loadPresets(); }, [loadPresets]);

  const savePreset = () => act(async () => {
    if (!presetName.trim()) return;
    const result: any = await api(`/novels/${story.id}/character-presets`, {
      method: 'POST',
      body: JSON.stringify({ branchId: story.branchId, name: presetName.trim(), params: { ...paramsRef.current } }),
    });
    setPresets(result.presets || []);
    setPresetName('');
    toast(`Preset “${result.preset?.name || presetName.trim()}” saved for every character.`);
  });

  const applyPreset = (preset: CharacterPreset) => {
    setParams({ ...FALLBACK_DESIGN, ...preset.params });
    toast(`Preset “${preset.name}” loaded — press Save design to apply it to ${character.name}.`);
  };

  const deletePreset = (preset: CharacterPreset) => act(async () => {
    if (!confirm(`Delete preset “${preset.name}”?`)) return;
    const result: any = await api(`/novels/${story.id}/character-presets/${preset.id}`, { method: 'DELETE', body: JSON.stringify({ branchId: story.branchId }) });
    setPresets(result.presets || []);
    toast('Preset deleted.');
  });

  if (!character) {
    return <><PageHeading eyebrow="PHASE 2 · 3D CHARACTER CREATOR" title="3D character creator" description="Design each character's appearance once, then reuse it across scenes." /><p className="muted">Add a character to your story first — designs attach to characters.</p></>;
  }

  // --- Topology inspector: view modes, loop highlight, stats ---
  useEffect(() => {
    const refs = sceneRef.current;
    const figure = figureRef.current;
    for (const node of overlayRef.current) { node.parent?.remove(node); node.material?.dispose?.(); }
    overlayRef.current = [];
    for (const node of markerRef.current) { node.parent?.remove(node); node.material?.dispose?.(); node.geometry?.dispose?.(); }
    markerRef.current = [];
    for (const saved of wireframeMatsRef.current) saved.mat.wireframe = saved.wireframe;
    wireframeMatsRef.current = [];
    if (!refs || !figure || !figure.userData?.joints) return; // topology tools target the procedural figure
    const THREE = refs.THREE;
    if (viewMode === 'wireframe') {
      const seen = new Set<any>();
      figure.traverse((n: any) => {
        if (n.isMesh && n.material && !n.userData?.noExport && !seen.has(n.material)) {
          seen.add(n.material);
          wireframeMatsRef.current.push({ mat: n.material, wireframe: n.material.wireframe });
          n.material.wireframe = true;
        }
      });
    }
    if (viewMode === 'overlay' || viewMode === 'flow' || loopHighlight) {
      const baseColor = viewMode === 'flow' ? '#35e0d0' : '#aeb9c6';
      const tagColors: Record<string, string> = { eye: '#ff5da2', mouth: '#ffc857', brow: '#4cc9f0', jaw: '#7ee081', nose: '#ff9f43', ear: '#b388ff', skull: '#64748b' };
      figure.traverse((n: any) => {
        if (!n.isMesh || !n.geometry || n.userData?.noExport) return;
        const tag = n.userData?.feature as string | undefined;
        const tagged = Boolean(tag && tagColors[tag]);
        const color = loopHighlight ? (tagColors[tag || ''] || '#8fa3b8') : baseColor;
        const overlay = new THREE.Mesh(n.geometry, new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: loopHighlight ? (tagged ? 0.95 : 0.3) : 0.45 }));
        overlay.userData.noExport = true;
        overlay.userData.overlay = true;
        overlay.raycast = () => {};
        n.add(overlay);
        overlayRef.current.push(overlay);
      });
    }
    if (loopHighlight) {
      const size = (Number(paramsRef.current.height) || 1.75) * 0.035;
      for (const joint of Object.values<any>(figure.userData.joints || {})) {
        const marker = new THREE.Mesh(
          new THREE.SphereGeometry(size, 10, 8),
          new THREE.MeshBasicMaterial({ color: '#ff5da2', wireframe: true, depthTest: false, transparent: true, opacity: 0.9 }),
        );
        marker.renderOrder = 999;
        marker.userData.noExport = true;
        marker.raycast = () => {};
        joint.add(marker);
        markerRef.current.push(marker);
      }
    }
  }, [viewMode, loopHighlight, figureTick]);

  useEffect(() => {
    setMeshStats(figureRef.current ? computeMeshStats(collectGeometries(figureRef.current)) : null);
  }, [figureTick, importedModel]);

  useEffect(() => { setSubdivUI(Math.round(Number(params.subdivisionLevel) || 0)); }, [params.subdivisionLevel]);

  // --- Capture helpers (turnaround + reference sheet) ---
  const withCleanCapture = (fn: () => HTMLCanvasElement | null) => {
    const nodes = [...overlayRef.current, ...markerRef.current];
    for (const n of nodes) n.visible = false;
    for (const saved of wireframeMatsRef.current) saved.mat.wireframe = false;
    const out = fn();
    for (const n of nodes) n.visible = true;
    if (viewMode === 'wireframe') for (const saved of wireframeMatsRef.current) saved.mat.wireframe = true;
    return out;
  };
  const copyWebglCanvas = (): HTMLCanvasElement | null => {
    const refs = sceneRef.current;
    if (!refs) return null;
    const src = refs.renderer.domElement;
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    c.getContext('2d')?.drawImage(src, 0, 0);
    return c;
  };
  const applyCaptureBackdrop = (bg: 'light' | 'transparent', shadow: boolean) => {
    const refs = sceneRef.current!;
    const prev = { background: refs.scene.background, groundVisible: refs.ground?.visible ?? true, clearAlpha: refs.renderer.getClearAlpha() };
    refs.scene.background = bg === 'transparent' ? null : new refs.THREE.Color('#e9e7e2');
    refs.renderer.setClearAlpha(bg === 'transparent' ? 0 : 1);
    if (refs.ground) refs.ground.visible = shadow;
    return prev;
  };
  const restoreBackdrop = (prev: any) => {
    const refs = sceneRef.current;
    if (!refs || !prev) return;
    refs.scene.background = prev.background;
    refs.renderer.setClearAlpha(prev.clearAlpha);
    if (refs.ground) refs.ground.visible = prev.groundVisible;
  };
  const withCaptureSize = (w: number, h: number, pr: number, render: () => HTMLCanvasElement | null) => {
    const refs = sceneRef.current!;
    const prevSize = refs.renderer.getSize(new refs.THREE.Vector3());
    const prevPR = refs.renderer.getPixelRatio();
    refs.renderer.setPixelRatio(pr);
    refs.renderer.setSize(w, h, false);
    const out = render();
    refs.renderer.setPixelRatio(prevPR);
    refs.renderer.setSize(prevSize.x, prevSize.y, false);
    return out;
  };
  const captureOrtho = (dirName: string, w: number, h: number, pr: number, bg: 'light' | 'transparent', shadow: boolean, frustumFactor = 1.24): HTMLCanvasElement | null => {
    const refs = sceneRef.current;
    if (!refs || !figureRef.current) return null;
    const THREE = refs.THREE;
    const H = Number(paramsRef.current.height) || 1.75;
    const fh = H * frustumFactor, fw = fh * (w / h);
    const cam = new THREE.OrthographicCamera(-fw / 2, fw / 2, fh / 2, -fh / 2, 0.1, 60);
    const dirs: Record<string, [number, number, number]> = { front: [0, 0, 1], side: [1, 0, 0], back: [0, 0, -1], tqf: [0.72, 0.16, 0.72], tqb: [0.72, 0.16, -0.72] };
    const d = dirs[dirName] || dirs.front;
    const len = Math.hypot(d[0], d[1], d[2]);
    const cy = H * 0.52;
    cam.position.set((d[0] / len) * 10, cy + (d[1] / len) * 10, (d[2] / len) * 10);
    cam.lookAt(0, cy, 0);
    const prev = applyCaptureBackdrop(bg, shadow);
    const out = withCaptureSize(w, h, pr, () => withCleanCapture(() => { refs.renderer.render(refs.scene, cam); return copyWebglCanvas(); }));
    restoreBackdrop(prev);
    return out;
  };
  const capturePersp = (pos: [number, number, number], tgt: [number, number, number], w: number, h: number, pr: number, bg: 'light' | 'transparent', shadow: boolean): HTMLCanvasElement | null => {
    const refs = sceneRef.current;
    if (!refs || !figureRef.current) return null;
    const prevPos = refs.camera.position.clone();
    const prevTgt = refs.controls.target.clone();
    const prevAspect = refs.camera.aspect;
    refs.camera.aspect = w / h;
    refs.camera.updateProjectionMatrix();
    const csComp = 0.796; // match the viewport framing on the 34deg lens
    refs.camera.position.set(tgt[0] + (pos[0] - tgt[0]) * csComp, tgt[1] + (pos[1] - tgt[1]) * csComp, tgt[2] + (pos[2] - tgt[2]) * csComp);
    refs.controls.target.set(tgt[0], tgt[1], tgt[2]);
    const prev = applyCaptureBackdrop(bg, shadow);
    const out = withCaptureSize(w, h, pr, () => withCleanCapture(() => { refs.renderOnce?.(); return copyWebglCanvas(); }));
    restoreBackdrop(prev);
    refs.camera.position.copy(prevPos);
    refs.controls.target.copy(prevTgt);
    refs.camera.aspect = prevAspect;
    refs.camera.updateProjectionMatrix();
    refs.controls.update();
    return out;
  };
  const cropCanvas = (src: HTMLCanvasElement, fx: number, fy: number, fw: number, fh: number) => {
    const c = document.createElement('canvas');
    c.width = Math.max(2, Math.round(src.width * fw));
    c.height = Math.max(2, Math.round(src.height * fh));
    c.getContext('2d')?.drawImage(src, src.width * fx, src.height * fy, src.width * fw, src.height * fh, 0, 0, c.width, c.height);
    return c;
  };
  const contentBounds = (src: HTMLCanvasElement, bg = [233, 231, 226]) => {
    const ctx = src.getContext('2d');
    if (!ctx) return { x: 0, y: 0, w: 1, h: 1 };
    const { width, height } = src;
    const data = ctx.getImageData(0, 0, width, height).data;
    let minX = width, minY = height, maxX = 0, maxY = 0;
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        const i = (y * width + x) * 4;
        if (data[i + 3] < 20) continue;
        const dist = Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]);
        if (dist < 44) continue;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
    if (maxX <= minX || maxY <= minY) return { x: 0, y: 0, w: 1, h: 1 };
    return { x: minX / width, y: minY / height, w: (maxX - minX) / width, h: (maxY - minY) / height };
  };
  const cropBounds = (src: HTMLCanvasElement, box: { x: number; y: number; w: number; h: number }, fx: number, fy: number, fw: number, fh: number) =>
    cropCanvas(src, box.x + box.w * fx, box.y + box.h * fy, box.w * fw, box.h * fh);
  const waitForFigureRebuild = async (prev: any) => {
    for (let i = 0; i < 80; i++) {
      if (figureRef.current && figureRef.current !== prev) return true;
      await new Promise(r => setTimeout(r, 50));
    }
    return false;
  };

  const captureTurnaround = async () => {
    if (!sceneRef.current || !figureRef.current || turnBusy) return;
    setTurnBusy(true);
    try {
      const prevPose = paramsRef.current.pose;
      if (prevPose !== turnPose) {
        const before = figureRef.current;
        set({ pose: turnPose });
        await waitForFigureRebuild(before);
      }
      const fig = figureRef.current;
      if (!fig) throw new Error('figure not ready');
      const prevRotY = fig.rotation.y;
      fig.rotation.y = 0;
      const views: Record<string, HTMLCanvasElement | null> = {};
      for (const dir of ['front', 'side', 'back', 'tqf', 'tqb']) views[dir] = captureOrtho(dir, 640, 900, 2, turnBg, turnShadow);
      fig.rotation.y = prevRotY;
      if (prevPose !== turnPose) set({ pose: prevPose }); // restore the user's pose after the shoot
      turnViewsRef.current = Object.fromEntries(Object.entries(views).filter(([, v]) => v)) as Record<string, HTMLCanvasElement>;
      const strip = document.createElement('canvas');
      strip.width = 640 * 5; strip.height = 900 + 44;
      const ctx = strip.getContext('2d')!;
      ctx.fillStyle = turnBg === 'transparent' ? '#f3f1ec' : '#e9e7e2';
      ctx.fillRect(0, 0, strip.width, strip.height);
      const labels: Record<string, string> = { front: 'Front', side: 'Side', back: 'Back', tqf: '¾ front', tqb: '¾ back' };
      ['front', 'side', 'back', 'tqf', 'tqb'].forEach((dir, i) => {
        const c = views[dir];
        if (c) ctx.drawImage(c, i * 640, 0);
        ctx.fillStyle = '#33353d';
        ctx.font = '600 26px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(labels[dir], i * 640 + 320, 900 + 32);
      });
      ctx.textAlign = 'left';
      turnStripRef.current = strip;
      setTurnPreview(strip.toDataURL('image/png'));
      toast('Turnaround captured — download individual views or the combined strip.');
    } catch (e: any) { toast(`Turnaround capture failed: ${e.message || e}`, 'error'); }
    finally { setTurnBusy(false); }
  };
  const downloadTurnView = (dir: string) => {
    const c = turnViewsRef.current[dir];
    if (c) c.toBlob(b => { if (b) downloadBlob(b, `${slugFor()}-turnaround-${dir}.png`); });
  };
  const downloadTurnStrip = () => {
    turnStripRef.current?.toBlob(b => { if (b) downloadBlob(b, `${slugFor()}-turnaround-strip.png`); });
  };

  const generateReferenceSheet = async () => {
    if (!sceneRef.current || !figureRef.current || sheetBusy) {
      if (!sheetBusy) toast('Load the studio preview first.', 'error');
      return;
    }
    setSheetBusy(true);
    try {
      const template = SHEET_TEMPLATES.find(t => t.id === sheetTemplateId) || SHEET_TEMPLATES[0];
      const H = Number(paramsRef.current.height) || 1.75;
      const prC = Math.min(sheetScale, 3);
      const images: Record<string, HTMLCanvasElement | undefined> = {};
      const fig = figureRef.current;
      const prevRotY = fig.rotation.y;
      fig.rotation.y = 0;
      const turnRegion = template.regions.find(r => r.id === 'turnFront');
      const turnW = 800;
      const turnH = turnRegion ? Math.max(200, Math.round(turnW / (turnRegion.w / turnRegion.h))) : 680;
      images.turnFront = captureOrtho('front', turnW, turnH, prC, 'light', false) || undefined;
      images.turnSide = captureOrtho('side', turnW, turnH, prC, 'light', false) || undefined;
      images.turnBack = captureOrtho('back', turnW, turnH, prC, 'light', false) || undefined;
      const heroRegion = template.regions.find(r => r.id === 'hero');
      const heroH = 720;
      const heroW = heroRegion ? Math.max(200, Math.round(heroH * (heroRegion.w / heroRegion.h))) : 480;
      images.hero = captureOrtho('tqf', heroW, heroH, prC, 'light', true, 1.12) || undefined;
      const facePos = (az: number): [number, number, number] => [Math.sin(az) * H * 0.62, H * 0.9, Math.cos(az) * H * 0.62];
      const faceTgt: [number, number, number] = [0, H * 0.87, 0];
      images.faceFront = capturePersp(facePos(0), faceTgt, 760, 760, prC, 'light', false) || undefined;
      images.faceThreeQuarter = capturePersp(facePos(0.65), faceTgt, 760, 760, prC, 'light', false) || undefined;
      {
        const head = (fig.userData?.joints || {}).head;
        const saved = head ? { x: head.rotation.x, y: head.rotation.y, z: head.rotation.z } : null;
        if (head) head.rotation.x -= 0.55; // look up
        images.faceUp = capturePersp(facePos(0), faceTgt, 760, 760, prC, 'light', false) || undefined;
        if (head && saved) { head.rotation.x = saved.x; head.rotation.y = saved.y; head.rotation.z = saved.z; }
      }
      const prevExpr = paramsRef.current.expression || 'neutral';
      const altExpr = (prevExpr === 'smile' || prevExpr === 'happy') ? 'serious' : 'happy';
      {
        const before = figureRef.current;
        set({ expression: altExpr });
        if (await waitForFigureRebuild(before)) {
          const altFig = figureRef.current!;
          const ar = altFig.rotation.y;
          altFig.rotation.y = 0;
          images.faceAlt = capturePersp(facePos(0), faceTgt, 760, 760, prC, 'light', false) || undefined;
          altFig.rotation.y = ar;
        }
        set({ expression: prevExpr });
        await waitForFigureRebuild(figureRef.current);
      }
      if (figureRef.current) figureRef.current.rotation.y = prevRotY;
      if (images.faceFront) images.eyeCrop = cropCanvas(images.faceFront, 0.30, 0.35, 0.42, 0.20);
      if (images.turnFront) {
        // Derive callout crops from the actual silhouette rather than assuming
        // fixed head/limb positions, so every figure style crops correctly.
        const box = contentBounds(images.turnFront);
        images.calloutCollar = cropBounds(images.turnFront, box, 0.20, 0.10, 0.60, 0.20);
        images.calloutSleeve = cropBounds(images.turnFront, box, 0.00, 0.22, 0.38, 0.34);
        images.calloutPants = cropBounds(images.turnFront, box, 0.22, 0.48, 0.56, 0.36);
        images.calloutFootwear = cropBounds(images.turnFront, box, 0.18, 0.86, 0.64, 0.14);
      }
      const spec = toCharacterSpec(paramsRef.current, character.name);
      const { cm, feetInches } = formatHeight(Number(paramsRef.current.height) || 1.75);
      const canvas = composeReferenceSheet(template, images, {
        name: character.name,
        age: Number(paramsRef.current.age) || 0,
        heightCm: cm,
        feetInches,
        build: paramsRef.current.buildType || 'neutral',
        notes: (character.description || '').slice(0, 220),
        palette: spec.palette,
      }, sheetScale);
      sheetCanvasRef.current = canvas;
      setSheetPreview(canvas.toDataURL('image/jpeg', 0.72));
      toast('Reference sheet composed — export PNG, PDF or the v2 spec JSON below.');
    } catch (e: any) { toast(`Reference sheet failed: ${e.message || e}`, 'error'); }
    finally { setSheetBusy(false); }
  };
  const downloadSheetPNG = () => {
    sheetCanvasRef.current?.toBlob(b => { if (b) downloadBlob(b, `${slugFor()}-reference-sheet.png`); });
  };
  const downloadSheetPDF = async () => {
    const c = sheetCanvasRef.current;
    if (!c) return;
    try {
      const blob = await sheetToPdfBlob(c);
      downloadBlob(blob, `${slugFor()}-reference-sheet.pdf`);
      toast('Reference sheet PDF exported (A4 page, sheet full-bleed).');
    } catch (e: any) { toast(`PDF export failed: ${e.message || e}`, 'error'); }
  };
  const downloadSpecJSON = () => {
    const spec = toCharacterSpec(paramsRef.current, character.name);
    downloadBlob(new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' }), `${slugFor()}-spec-v2.json`);
    toast('Character spec v2 JSON exported.');
  };

  // Reference-image colours: local dominant-colour extraction (no vision model connected).
  const extractRefColors = async (file: File) => {
    try {
      const url = URL.createObjectURL(file);
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('image load failed'));
        img.src = url;
      });
      const c = document.createElement('canvas');
      c.width = 48; c.height = 48;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0, 48, 48);
      URL.revokeObjectURL(url);
      const data = ctx.getImageData(0, 0, 48, 48).data;
      const buckets = new Map<string, { r: number; g: number; b: number; n: number }>();
      for (let i = 0; i < data.length; i += 16) {
        const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
        if (a < 200) continue;
        const key = `${r >> 5},${g >> 5},${b >> 5}`;
        const cur = buckets.get(key) || { r: 0, g: 0, b: 0, n: 0 };
        cur.r += r; cur.g += g; cur.b += b; cur.n++;
        buckets.set(key, cur);
      }
      const toHex = (r: number, g: number, b: number) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
      const ranked = [...buckets.values()].map(b => {
        const r = b.r / b.n, g = b.g / b.n, bl = b.b / b.n;
        return { hex: toHex(r, g, bl), n: b.n, lum: 0.299 * r + 0.587 * g + 0.114 * bl, sat: Math.max(r, g, bl) - Math.min(r, g, bl) };
      }).sort((x, y) => y.n - x.n);
      if (!ranked.length) throw new Error('no usable pixels');
      const main = ranked[0];
      const dark = [...ranked].filter(x => x.lum < 90).sort((x, y) => y.n - x.n)[0] || main;
      const accent = [...ranked].filter(x => x.sat > 70).sort((x, y) => y.sat - x.sat)[0] || ranked[1] || main;
      const light = [...ranked].filter(x => x.lum > 170).sort((x, y) => y.n - x.n)[0];
      const colors = [dark.hex, main.hex, accent.hex];
      if (light && !colors.includes(light.hex)) colors.push(light.hex);
      setRefColors(colors.filter((v, i, a) => a.indexOf(v) === i).slice(0, 4));
      toast('Colours extracted locally from your image — review the swatches, then apply as suggestions.');
    } catch { toast('Could not read that reference image.', 'error'); }
  };
  const applyRefColors = () => {
    if (refColors.length < 2) return;
    const [dark, main, accent] = refColors;
    set({ hairColor: dark, outfitColor: main, bottomColor: dark, accentColor: accent || main });
    toast('Reference colours applied (hair, outfit, bottom, accent) — adjust freely, then Save design.');
  };

  const scrollToSection = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  const titleCase = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);

  return (
    <>
      <PageHeading eyebrow="PHASE 2 · 3D CHARACTER CREATOR" title="3D character creator" description="A persistent visual identity for every character: face, body, hair, wardrobe, accessories, expressions and animation — versioned, saved to the story, and reused across every 3D scene. The anime cel engine builds a smooth, cel-shaded figure from procedural geometry; imported GLB models remain available alongside it." />
      <div className="studio3d-layout">
        <section className="card studio3d-main">
          <div className="studio3d-toolbar">
            <Field label="Character"><select value={character.id} onChange={e => setCharacterId(e.target.value)}>{characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
            <Button icon={Undo2} onClick={undoDesign} disabled={!canUndo} aria-label="Undo design change">Undo</Button>
            <Button icon={Redo2} onClick={redoDesign} disabled={!canRedo} aria-label="Redo design change">Redo</Button>
            <Field label="Version label (optional)"><input value={label} onChange={e => setLabel(e.target.value)} placeholder="e.g. Winter arc" aria-label="Version label" /></Field>
            <Button icon={Save} variant="primary" onClick={() => void saveDesign()} disabled={Boolean(busy)}>Save design</Button>
            <Button icon={Download} onClick={exportPNG}>Export PNG</Button>
            <Button icon={Download} onClick={() => void exportGLB()}>Export GLB</Button>
            <Button icon={Download} onClick={exportJSON}>Export JSON</Button>
            <input ref={jsonImportRef} type="file" accept=".json,application/json" className="hidden-file-input" aria-label="Import design JSON" onChange={e => { const f = e.target.files?.[0]; if (f) void importJSON(f); e.target.value = ''; }} />
            <Button icon={Upload} onClick={() => jsonImportRef.current?.click()}>Import JSON</Button>
            <Button icon={Copy} onClick={duplicateCharacter} disabled={Boolean(busy)}>Duplicate character</Button>
            <Button icon={Shuffle} onClick={randomizeDesign}>Randomize</Button>
            <Button icon={Eye} onClick={toggleBeforeAfter} aria-pressed={showBefore} disabled={!design}>{showBefore ? 'Return to edits' : 'Before / after'}</Button>
            <Button icon={Maximize} onClick={toggleFullscreen} aria-pressed={isFullscreen}>{isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}</Button>
            <input ref={modelFileRef} type="file" accept=".glb,.gltf,.obj,model/gltf-binary,model/gltf+json,model/obj" className="hidden-file-input" aria-label="Import GLB model file" onChange={e => { const f = e.target.files?.[0]; if (f) void importModel(f); e.target.value = ''; }} />
            {importedModel ? (
              <span className="chip">Model: {importedModel}{savedModel ? ' · saved' : ''}<button type="button" aria-label={savedModel ? 'Remove saved model and use procedural figure' : 'Use procedural figure instead'} onClick={() => void removeModel()}><X size={13} /></button></span>
            ) : (
              <Button icon={Upload} onClick={() => modelFileRef.current?.click()} disabled={Boolean(busy)}>Import GLB model</Button>
            )}
            {modelClips.length > 1 && (
              <Field label="Animation clip"><select value={clipIndex} onChange={e => playClip(Number(e.target.value))} aria-label="Model animation clip">{modelClips.map((clip, i) => <option key={`${clip}-${i}`} value={i}>{clip || `Clip ${i + 1}`}</option>)}</select></Field>
            )}
            <span className="muted small">GLB exports posed meshes with materials (animation is not baked in). GLB/glTF imports (Meshopt + Draco) save to this character's library — up to 25 MB. The procedural designer always remains available.</span>
          </div>
          <div ref={mountRef} className="scene-viewport" role="img" aria-label={`3D preview of ${character.name}. Drag to orbit, scroll to zoom, right-drag to pan.`} />
          <div className="studio3d-bottombar">
            <Field label="Animation preview"><select value={proceduralAnim} onChange={e => setProceduralAnim(e.target.value)} aria-label="Procedural motion">{PROCEDURAL_MOTIONS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select></Field>
            <span className="chip-row" role="group" aria-label="Camera views">
              <button type="button" className="chip" onClick={() => setCameraView('front')}>Front</button>
              <button type="button" className="chip" onClick={() => setCameraView('profile')}>Profile</button>
              <button type="button" className="chip" onClick={() => setCameraView('back')}>Back</button>
              <button type="button" className="chip" onClick={() => setCameraView('face')}>Face close-up</button>
              <button type="button" className="chip" onClick={() => setCameraView('threequarter')}>¾ view</button>
              <button type="button" className="chip" onClick={() => setCameraView('top')}>Top</button>
            </span>
            <Button icon={Camera} onClick={resetCamera}>Reset camera</Button>
            <label className="check-row"><input type="checkbox" checked={turntable} onChange={e => setTurntable(e.target.checked)} /> Turntable</label>
            <span className="chip-group-label">Backdrop</span>
            <span className="swatch-row" role="group" aria-label="Viewport backdrop">{BACKDROPS.map(b => <button key={b.id || 'follow'} type="button" className={`swatch ${(params.backdrop || '') === b.id ? 'swatch-active' : ''}`} style={{ background: b.id || '#232733' }} aria-label={`Backdrop ${b.label}`} aria-pressed={(params.backdrop || '') === b.id} onClick={() => set({ backdrop: b.id })} />)}</span>
            <Button onClick={togglePerfHud} aria-pressed={perfHud}>Perf HUD</Button>
          </div>
          {perfHud && <PerfHud label="Character" getStats={() => ({ frames: perfFramesRef.current, calls: sceneRef.current?.renderer?.info?.render?.calls || 0, triangles: sceneRef.current?.renderer?.info?.render?.triangles || 0 })} />}
          <p className="muted small">Design defaults are seeded from {character.name}'s profile (for example a stated height like “182 cm” or 5'9”). {design ? 'A saved design exists — edits are versioned on save.' : 'No saved design yet — saving creates the first version.'} Designs feed the Cinematic Scene Composer automatically.</p>

          <h3 className="studio3d-subtitle"><History size={16} /> Version history</h3>
          <div className="stack-list">
            {(design?.versions || []).slice().reverse().map((version, index) => (
              <div key={index} className="list-row">
                <span><strong>{version.label || 'Earlier design'}</strong><span className="muted small"> · {version.at ? new Date(version.at).toLocaleString() : ''} · {Number(version.height).toFixed(2)} m, {version.hairStyle}</span></span>
                <Button icon={RotateCcw} onClick={() => void restoreVersion(version)}>Restore</Button>
              </div>
            ))}
            {(design?.versions || []).length === 0 && <p className="muted small">No earlier versions — each save after the first keeps a snapshot here.</p>}
          </div>
        </section>

        <aside className="studio3d-side">
          <div className="studio3d-tabs" role="group" aria-label="Character creator sections">
            {[['char-sec-presets', 'Presets'], ['char-sec-face', 'Face'], ['char-sec-realism', 'Realism'], ['char-sec-body', 'Body'], ['char-sec-hair', 'Hair'], ['char-sec-clothing', 'Clothing'], ['char-sec-accessories', 'Accessories'], ['char-sec-expressions', 'Expressions'], ['char-sec-topology', 'Topology'], ['char-sec-animation', 'Animation'], ['char-sec-turnaround', 'Turnaround'], ['char-sec-sheet', 'Reference Sheet'], ['char-sec-ai', 'AI Generator']].map(([id, label]) => (
              <button key={id} type="button" className="chip" onClick={() => scrollToSection(id)}>{label}</button>
            ))}
          </div>

          <section className="card char-sec-scroll" id="char-sec-presets">
            <h3>Character presets</h3>
            <p className="muted small">Editable starter characters — apply one, tweak it, then Save design. “Silver-Gray · Amber Eyes” is the studio reference look (layered silver hair, golden-amber eyes, white raglan with black sleeves and collar, loose black trousers, black sneakers with pale soles).</p>
            <div className="stack-list">
              {STUDIO_PRESETS.map(preset => (
                <div key={preset.id} className="list-row">
                  <span><strong>{preset.name}</strong><span className="muted small"> · {preset.blurb}</span></span>
                  <Button icon={Check} onClick={() => { setParams({ ...FALLBACK_DESIGN, ...preset.params }); undoStackRef.current = []; setHistoryTick(t => t + 1); toast(`Preset “${preset.name}” loaded — press Save design to apply it to ${character.name}.`); }}>Apply</Button>
                </div>
              ))}
            </div>
            <h3 className="form-section-title">Your presets</h3>
            <p className="muted small">Full-design presets shared by every character in this story.</p>
            <div className="inline-form">
              <Field label="Preset name"><input value={presetName} onChange={e => setPresetName(e.target.value)} placeholder="Weathered scout" /></Field>
              <Button icon={Plus} onClick={savePreset} disabled={!presetName.trim() || Boolean(busy)}>Save current as preset</Button>
            </div>
            <div className="stack-list">
              {presets.map(preset => (
                <div key={preset.id} className="list-row">
                  <span><strong>{preset.name}</strong><span className="muted small"> · {Number(preset.params.height || 0).toFixed(2)} m, {preset.params.hairStyle || ''}</span></span>
                  <span className="button-row tight">
                    <Button icon={Check} onClick={() => applyPreset(preset)}>Apply</Button>
                    <Button icon={Trash2} variant="danger" onClick={() => void deletePreset(preset)}>Delete</Button>
                  </span>
                </div>
              ))}
              {presets.length === 0 && <p className="muted small">No shared presets yet.</p>}
            </div>
          </section>

          <section className="card char-sec-scroll" id="char-sec-face">
            <h3>Face</h3>
            <Field label={`Face width · ${Number(params.faceWidth ?? 1).toFixed(2)}×`}><input type="range" min={0.82} max={1.18} step={0.01} value={params.faceWidth ?? 1} aria-label="Face width" onChange={e => set({ faceWidth: Number(e.target.value) })} /></Field>
            <Field label={`Face length · ${Number(params.faceLength ?? 1).toFixed(2)}×`}><input type="range" min={0.86} max={1.16} step={0.01} value={params.faceLength ?? 1} aria-label="Face length" onChange={e => set({ faceLength: Number(e.target.value) })} /></Field>
            <Field label={`Jaw width · ${Number(params.jawWidth || 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.4} step={0.01} value={params.jawWidth || 1} aria-label="Jaw width" onChange={e => set({ jawWidth: Number(e.target.value) })} /></Field>
            <Field label={`Jaw sharpness · ${Math.round(Number(params.jawSharpness ?? 0.65) * 100)}%`}><input type="range" min={0} max={1} step={0.01} value={params.jawSharpness ?? 0.65} aria-label="Jaw sharpness" onChange={e => set({ jawSharpness: Number(e.target.value) })} /></Field>
            <Field label={`Forehead height · ${Number(params.foreheadHeight ?? 1).toFixed(2)}×`}><input type="range" min={0.85} max={1.16} step={0.01} value={params.foreheadHeight ?? 1} aria-label="Forehead height" onChange={e => set({ foreheadHeight: Number(e.target.value) })} /></Field>
            <Field label="Chin shape"><select value={params.chinShape || 'soft'} onChange={e => set({ chinShape: e.target.value })} aria-label="Chin shape"><option value="soft">Soft anime</option><option value="pointed">Pointed</option><option value="round">Round</option><option value="square">Square (stylised)</option></select></Field>
            <Field label={`Chin length · ${Number(params.chinLength || 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.4} step={0.01} value={params.chinLength || 1} aria-label="Chin length" onChange={e => set({ chinLength: Number(e.target.value) })} /></Field>
            <Field label={`Cheek fullness · ${Number(params.cheekFullness || 1).toFixed(2)}×`}><input type="range" min={0.8} max={1.3} step={0.01} value={params.cheekFullness || 1} aria-label="Cheek fullness" onChange={e => set({ cheekFullness: Number(e.target.value) })} /></Field>
            <Field label={`Nose size · ${Number(params.noseSize || 1).toFixed(2)}×`}><input type="range" min={0.45} max={1.4} step={0.01} value={params.noseSize || 1} aria-label="Nose size" onChange={e => set({ noseSize: Number(e.target.value) })} /></Field>
            <Field label={`Ear size · ${Number(params.earSize || 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.4} step={0.01} value={params.earSize || 1} aria-label="Ear size" onChange={e => set({ earSize: Number(e.target.value) })} /></Field>
            <Field label={`Eye size · ${Number(params.eyeScale || 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.4} step={0.01} value={params.eyeScale || 1} aria-label="Eye size" onChange={e => set({ eyeScale: Number(e.target.value) })} /></Field>
            <Field label={`Eye spacing · ${Number(params.eyeSpacing || 1).toFixed(2)}×`}><input type="range" min={0.8} max={1.25} step={0.01} value={params.eyeSpacing || 1} aria-label="Eye spacing" onChange={e => set({ eyeSpacing: Number(e.target.value) })} /></Field>
            <Field label="Eye shape"><select value={params.eyeShape || 'round'} onChange={e => set({ eyeShape: e.target.value })} aria-label="Eye shape">{EYE_SHAPES.map(x => <option key={x} value={x}>{titleCase(x)}</option>)}</select></Field>
            <Field label={`Eye width · ${Number(params.eyeWidth ?? 1.08).toFixed(2)}×`}><input type="range" min={0.75} max={1.35} step={0.01} value={params.eyeWidth ?? 1.08} aria-label="Eye width" onChange={e => set({ eyeWidth: Number(e.target.value) })} /></Field>
            <Field label={`Eye angle · ${Number(params.eyeAngle ?? 0.05).toFixed(2)}`}><input type="range" min={-0.28} max={0.28} step={0.01} value={params.eyeAngle ?? 0.05} aria-label="Eye angle" onChange={e => set({ eyeAngle: Number(e.target.value) })} /></Field>
            <Field label={`Iris size · ${Number(params.irisSize ?? 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.3} step={0.01} value={params.irisSize ?? 1} aria-label="Iris size" onChange={e => set({ irisSize: Number(e.target.value) })} /></Field>
            <Field label="Pupil shape"><select value={params.pupilShape || 'round'} onChange={e => set({ pupilShape: e.target.value })} aria-label="Pupil shape"><option value="round">Round</option><option value="slit">Slit</option></select></Field>
            <Field label="Eyelash style"><select value={params.eyelashStyle || 'natural'} onChange={e => set({ eyelashStyle: e.target.value })} aria-label="Eyelash style"><option value="natural">Natural</option><option value="dramatic">Dramatic</option><option value="none">None</option></select></Field>
            <Field label={`Brow thickness · ${Number(params.browThickness || 1).toFixed(2)}×`}><input type="range" min={0.6} max={1.6} step={0.01} value={params.browThickness || 1} aria-label="Brow thickness" onChange={e => set({ browThickness: Number(e.target.value) })} /></Field>
            <Field label={`Brow angle · ${Number(params.browAngle ?? 0).toFixed(2)}`}><input type="range" min={-0.35} max={0.35} step={0.01} value={params.browAngle ?? 0} aria-label="Brow angle" onChange={e => set({ browAngle: Number(e.target.value) })} /></Field>
            <Field label={`Lip fullness · ${Number(params.lipFullness || 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.5} step={0.01} value={params.lipFullness || 1} aria-label="Lip fullness" onChange={e => set({ lipFullness: Number(e.target.value) })} /></Field>
            <Field label={`Mouth width · ${Number(params.mouthWidth ?? 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.4} step={0.01} value={params.mouthWidth ?? 1} aria-label="Mouth width" onChange={e => set({ mouthWidth: Number(e.target.value) })} /></Field>
            <Field label={`Mouth position · ${Number(params.mouthPosition ?? 0).toFixed(2)}`}><input type="range" min={-0.12} max={0.12} step={0.01} value={params.mouthPosition ?? 0} aria-label="Mouth position" onChange={e => set({ mouthPosition: Number(e.target.value) })} /></Field>
            <Field label={`Nose position · ${Number(params.nosePosition ?? 0).toFixed(2)}`}><input type="range" min={-0.12} max={0.12} step={0.01} value={params.nosePosition ?? 0} aria-label="Nose position" onChange={e => set({ nosePosition: Number(e.target.value) })} /></Field>
            <Field label="Nose shape"><select value={params.noseShape || 'small'} onChange={e => set({ noseShape: e.target.value })} aria-label="Nose shape"><option value="small">Small anime</option><option value="button">Button</option><option value="straight">Straight bridge</option></select></Field>
            <Field label={`Ear position · ${Number(params.earPosition ?? 0).toFixed(2)}`}><input type="range" min={-0.12} max={0.12} step={0.01} value={params.earPosition ?? 0} aria-label="Ear position" onChange={e => set({ earPosition: Number(e.target.value) })} /></Field>
            <Field label="Ear shape"><select value={params.earShape || 'round'} onChange={e => set({ earShape: e.target.value })} aria-label="Ear shape"><option value="round">Round</option><option value="pointed">Pointed (fantasy)</option></select></Field>
            <Field label={`Blush · ${Math.round(Number(params.blush || 0) * 100)}%`}><input type="range" min={0} max={1} step={0.01} value={params.blush || 0} aria-label="Blush" onChange={e => set({ blush: Number(e.target.value) })} /></Field>
            <Field label="Figure style"><span className="chip-row" role="group" aria-label="Figure style">{['realistic', 'anime', 'blocky'].map(x => <button key={x} type="button" className={`chip ${(params.figureStyle || 'realistic') === x ? 'chip-active' : ''}`} aria-pressed={(params.figureStyle || 'realistic') === x} onClick={() => set({ figureStyle: x, ...(x === 'anime' ? { styleShader: 'toon', styleOutline: true, realismPreset: params.realismPreset || 'semi-realistic', hairStyle: params.hairStyle === 'buzz' ? 'layered' : params.hairStyle } : {}) })}>{x === 'realistic' ? 'Realistic' : x === 'anime' ? 'Anime cel' : 'Blocky (legacy)'}</button>)}</span></Field>
            {params.figureStyle !== 'anime' && (<>
              <Field label="Head construction"><select value={params.construction || 'sphere'} onChange={e => set({ construction: e.target.value })} aria-label="Head construction"><option value="sphere">Sphere base</option><option value="box">Box-subdivision base</option></select></Field>
              <Field label="Mouth topology"><select value={params.mouthTopology || 'a'} onChange={e => set({ mouthTopology: e.target.value })} aria-label="Mouth topology">{TOPOLOGY_OPTIONS.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}</select></Field>
              <Field label="Nose topology"><select value={params.noseTopology || 'a'} onChange={e => set({ noseTopology: e.target.value })} aria-label="Nose topology">{TOPOLOGY_OPTIONS.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}</select></Field>
              <p className="muted small">Construction swaps the cranium's underlying quad flow (sphere lat/long vs spherified box grid) — face layout stays identical. Mouth/nose presets reshape the lip line and nose geometry; expressions still drive the final shape. Compare them in Face close-up with the Topology inspector's wireframe.</p>
            </>)}
            {params.figureStyle === 'anime' && <p className="muted small">Anime cel engine active: the head, eyes, lashes, brows, nose, mouth and ears are built from the sliders above. Legacy sphere/box topology presets are hidden because they do not apply to this mesh.</p>}
            <Field label="Skin tone"><span className="swatch-row">{SKIN_TONES.map(tone => <button key={tone} type="button" className={`swatch ${params.skinTone === tone ? 'swatch-active' : ''}`} style={{ background: tone }} aria-label={`Skin tone ${tone}`} aria-pressed={params.skinTone === tone} onClick={() => set({ skinTone: tone })} />)}<input type="color" value={params.skinTone} onChange={e => set({ skinTone: e.target.value })} aria-label="Custom skin tone" /></span></Field>
            <Field label="Eye colour"><span className="swatch-row">{EYE_COLORS.map(c => <button key={c} type="button" className={`swatch ${params.eyeColor === c ? 'swatch-active' : ''}`} style={{ background: c }} aria-label={`Eye colour ${c}`} aria-pressed={params.eyeColor === c} onClick={() => set({ eyeColor: c })} />)}<input type="color" value={params.eyeColor} onChange={e => set({ eyeColor: e.target.value })} aria-label="Custom eye colour" /></span></Field>
          </section>

          <section className="card char-sec-scroll" id="char-sec-realism">
            <h3><Sparkles size={15} /> Realism &amp; materials</h3>
            <p className="muted small">These presets change the generated geometry, PBR materials, eye and hair construction, outline and light rig. They are not cosmetic labels: switch to Classic Anime for cel bands, or Realistic 3D for the densest mesh and no outline.</p>
            <Field label="Style preset">
              <span className="chip-row" role="group" aria-label="Realism preset">
                {REALISM_PRESETS.map(p => (
                  <button key={p.id} type="button" className={`chip ${(params.realismPreset || 'semi-realistic') === p.id ? 'chip-active' : ''}`} aria-pressed={(params.realismPreset || 'semi-realistic') === p.id} onClick={() => set({ realismPreset: p.id, styleOutline: p.id !== 'realistic-3d', outlineStrength: p.id === 'classic-anime' ? 0.9 : p.id === 'realistic-3d' ? 0 : p.id === 'cinematic-anime' ? 0.28 : 0.35 })}>{p.label}</button>
                ))}
              </span>
            </Field>
            <p className="muted small">{REALISM_PRESETS.find(p => p.id === (params.realismPreset || 'semi-realistic'))?.note || REALISM_PRESETS[1].note}</p>
            {params.figureStyle !== 'anime' && <p className="muted small">These five presets rebuild the anime-cel engine — cel bands, hair cards, densest face and eye detail. The Realistic figure keeps its own PBR head, eyes and hair, so selecting a preset here mainly changes the outline; switch Figure style to Anime cel to see the full preset.</p>}
            <Field label={`Skin detail · ${Math.round(Number(params.skinDetail ?? 0.7) * 100)}%`}><input type="range" min={0} max={1} step={0.01} value={params.skinDetail ?? 0.7} aria-label="Skin detail" onChange={e => set({ skinDetail: Number(e.target.value) })} /></Field>
            <Field label={`Eye realism · ${Math.round(Number(params.eyeRealism ?? 0.8) * 100)}%`}><input type="range" min={0} max={1} step={0.01} value={params.eyeRealism ?? 0.8} aria-label="Eye realism" onChange={e => set({ eyeRealism: Number(e.target.value) })} /></Field>
            <Field label={`Hair realism · ${Math.round(Number(params.hairRealism ?? 0.72) * 100)}%`}><input type="range" min={0} max={1} step={0.01} value={params.hairRealism ?? 0.72} aria-label="Hair realism" onChange={e => set({ hairRealism: Number(e.target.value) })} /></Field>
            <Field label={`Facial detail · ${Math.round(Number(params.facialDetail ?? 0.8) * 100)}%`}><input type="range" min={0} max={1} step={0.01} value={params.facialDetail ?? 0.8} aria-label="Facial detail" onChange={e => set({ facialDetail: Number(e.target.value) })} /></Field>
            <Field label={`Material roughness · ${Number(params.materialRoughness ?? 0.58).toFixed(2)}`}><input type="range" min={0.2} max={0.95} step={0.01} value={params.materialRoughness ?? 0.58} aria-label="Material roughness" onChange={e => set({ materialRoughness: Number(e.target.value) })} /></Field>
            <Field label={`Lighting intensity · ${Number(params.lightingIntensity ?? 1).toFixed(2)}×`}><input type="range" min={0.4} max={1.8} step={0.01} value={params.lightingIntensity ?? 1} aria-label="Lighting intensity" onChange={e => set({ lightingIntensity: Number(e.target.value) })} /></Field>
            <Field label={`Outline strength · ${Math.round(Number(params.outlineStrength ?? 0.35) * 100)}%`}><input type="range" min={0} max={1} step={0.01} value={params.outlineStrength ?? 0.35} aria-label="Outline strength" onChange={e => set({ outlineStrength: Number(e.target.value), styleOutline: Number(e.target.value) > 0 })} /></Field>
          </section>

          <section className="card char-sec-scroll" id="char-sec-body">
            <h3>Body</h3>
            <Field label={`Height · ${Number(params.height).toFixed(2)} m`}><input type="range" min={1.1} max={2.4} step={0.01} value={params.height} onChange={e => set({ height: Number(e.target.value) })} /></Field>
            <Field label={`Build · ${params.build} of 5`}><input type="range" min={1} max={5} step={1} value={params.build} onChange={e => set({ build: Number(e.target.value) })} /></Field>
            <Field label="Build type"><span className="chip-row" role="group" aria-label="Build type">{BUILD_TYPE_OPTIONS.map(x => <button key={x} type="button" className={`chip ${(params.buildType || 'neutral') === x ? 'chip-active' : ''}`} aria-pressed={(params.buildType || 'neutral') === x} onClick={() => set({ buildType: x })}>{titleCase(x)}</button>)}</span></Field>
            <Field label={`Muscle · ${Math.round(Number(params.muscle || 0) * 100)}%`}><input type="range" min={0} max={1} step={0.01} value={params.muscle || 0} aria-label="Muscle definition" onChange={e => set({ muscle: Number(e.target.value) })} /></Field>
            <Field label={`Shoulder width · ${Number(params.breadth || 1).toFixed(2)}×`}><input type="range" min={0.8} max={1.3} step={0.01} value={params.breadth || 1} aria-label="Shoulder width" onChange={e => set({ breadth: Number(e.target.value) })} /></Field>
            <Field label={`Hip width · ${Number(params.hipScale || 1).toFixed(2)}×`}><input type="range" min={0.8} max={1.35} step={0.01} value={params.hipScale || 1} aria-label="Hip width" onChange={e => set({ hipScale: Number(e.target.value) })} /></Field>
            <Field label={`Head size · ${Number(params.headScale || 1).toFixed(2)}×`}><input type="range" min={0.8} max={1.3} step={0.01} value={params.headScale || 1} onChange={e => set({ headScale: Number(e.target.value) })} /></Field>
            <Field label={`Arm length · ${Number(params.armLength || 1).toFixed(2)}×`}><input type="range" min={0.85} max={1.15} step={0.01} value={params.armLength || 1} aria-label="Arm length" onChange={e => set({ armLength: Number(e.target.value) })} /></Field>
            <Field label={`Leg length · ${Number(params.legLength || 1).toFixed(2)}×`}><input type="range" min={0.85} max={1.15} step={0.01} value={params.legLength || 1} aria-label="Leg length" onChange={e => set({ legLength: Number(e.target.value) })} /></Field>
            <Field label={`Hand size · ${Number(params.handScale || 1).toFixed(2)}×`}><input type="range" min={0.8} max={1.3} step={0.01} value={params.handScale || 1} aria-label="Hand size" onChange={e => set({ handScale: Number(e.target.value) })} /></Field>
            <Field label={`Torso length · ${Number(params.torsoLength ?? 1).toFixed(2)}×`}><input type="range" min={0.85} max={1.16} step={0.01} value={params.torsoLength ?? 1} aria-label="Torso length" onChange={e => set({ torsoLength: Number(e.target.value) })} /></Field>
            <Field label={`Foot size · ${Number(params.footScale ?? 1).toFixed(2)}×`}><input type="range" min={0.8} max={1.25} step={0.01} value={params.footScale ?? 1} aria-label="Foot size" onChange={e => set({ footScale: Number(e.target.value) })} /></Field>
            <Field label="Age (reference sheet)"><input type="number" min={0} max={120} step={1} value={params.age || 0} aria-label="Age" onChange={e => set({ age: Math.max(0, Math.min(120, Math.round(Number(e.target.value) || 0))) })} /></Field>
            {params.figureStyle !== 'anime' && (<>
              <Field label="Material finish"><select value={params.materialFinish || 'matte'} onChange={e => set({ materialFinish: e.target.value })}><option value="matte">Matte</option><option value="satin">Satin</option><option value="glossy">Glossy</option><option value="metallic">Metallic</option></select></Field>
              <Field label={`Surface roughness · ${Number(params.roughness ?? 0.75).toFixed(2)}`}><input type="range" min={0} max={1} step={0.01} value={params.roughness ?? 0.75} aria-label="Surface roughness" onChange={e => set({ roughness: Number(e.target.value) })} /></Field>
              <Field label={`Surface metalness · ${Number(params.metalness ?? 0).toFixed(2)}`}><input type="range" min={0} max={1} step={0.01} value={params.metalness ?? 0} aria-label="Surface metalness" onChange={e => set({ metalness: Number(e.target.value) })} /></Field>
            </>)}
          </section>

          <section className="card char-sec-scroll" id="char-sec-hair">
            <h3>Hair</h3>
            <Field label="Hair style"><select value={params.hairStyle} onChange={e => set({ hairStyle: e.target.value })}>{HAIR_STYLES.map(x => <option key={x} value={x}>{titleCase(x)}</option>)}</select></Field>
            <Field label={`Hair length · ${Number(params.hairLength || 1).toFixed(2)}×`}><input type="range" min={0.5} max={1.8} step={0.01} value={params.hairLength || 1} aria-label="Hair length" onChange={e => set({ hairLength: Number(e.target.value) })} /></Field>
            <Field label={`Hair volume · ${Number(params.hairVolume ?? 1).toFixed(2)}×`}><input type="range" min={0.65} max={1.5} step={0.01} value={params.hairVolume ?? 1} aria-label="Hair volume" onChange={e => set({ hairVolume: Number(e.target.value) })} /></Field>
            <Field label={`Fringe density · ${Math.round(Number(params.hairFringe ?? 0.85) * 100)}%`}><input type="range" min={0} max={1} step={0.01} value={params.hairFringe ?? 0.85} aria-label="Fringe density" onChange={e => set({ hairFringe: Number(e.target.value) })} /></Field>
            <label className="check-row"><input type="checkbox" checked={Boolean(params.bangs)} onChange={e => set({ bangs: e.target.checked })} /> Bangs (fringe)</label>
            <label className="check-row"><input type="checkbox" checked={params.hairGradient !== false} onChange={e => set({ hairGradient: e.target.checked })} /> Gradient / highlight tips</label>
            <Field label="Hair colour"><input type="color" value={params.hairColor} onChange={e => set({ hairColor: e.target.value })} /></Field>
            <Field label="Hair highlight"><span className="swatch-row"><input type="color" value={params.hairHighlight || '#35e0d0'} onChange={e => set({ hairHighlight: e.target.value })} aria-label="Hair highlight colour" /><button type="button" className="button subtle" onClick={() => set({ hairHighlight: '' })}>None</button></span></Field>
            <p className="muted small">Every hairstyle is real 3D geometry on the figure. Length scales falls, tails and braids; the highlight adds a second tone layer.</p>
          </section>

          <section className="card char-sec-scroll" id="char-sec-clothing">
            <h3>Clothing</h3>
            <Field label="Top"><select value={params.outfitTop} onChange={e => set({ outfitTop: e.target.value })}>{TOPS.map(x => <option key={x} value={x}>{titleCase(x)}</option>)}</select></Field>
            <Field label="Bottom"><select value={params.outfitBottom} onChange={e => set({ outfitBottom: e.target.value })}>{BOTTOMS.map(x => <option key={x} value={x}>{titleCase(x)}</option>)}</select></Field>
            <Field label="Footwear"><select value={params.shoeStyle || 'flats'} onChange={e => set({ shoeStyle: e.target.value })} aria-label="Footwear style">{SHOE_STYLES.map(x => <option key={x} value={x}>{titleCase(x)}</option>)}</select></Field>
            <div className="field-grid-2">
              <Field label="Outfit colour"><input type="color" value={params.outfitColor} onChange={e => set({ outfitColor: e.target.value })} /></Field>
              <Field label="Bottom colour"><input type="color" value={params.bottomColor || '#26303e'} onChange={e => set({ bottomColor: e.target.value })} aria-label="Bottom colour" /></Field>
              <Field label="Accent colour"><input type="color" value={params.accentColor} onChange={e => set({ accentColor: e.target.value })} /></Field>
              <Field label="Shoe colour"><input type="color" value={params.shoeColor || '#23252c'} onChange={e => set({ shoeColor: e.target.value })} aria-label="Shoe colour" /></Field>
              <Field label="Sleeve colour"><input type="color" value={params.sleeveColor || '#17181d'} onChange={e => set({ sleeveColor: e.target.value })} aria-label="Sleeve colour" /></Field>
              <Field label="Collar colour"><input type="color" value={params.collarColor || '#17181d'} onChange={e => set({ collarColor: e.target.value })} aria-label="Collar colour" /></Field>
            </div>
            <p className="muted small">Garments are modelled to the figure's proportions and follow its pose and procedural animation. Sleeveless and shirt styles leave forearms bare; cargo adds thigh pockets; dresses and robes add a modelled gown.</p>
            <h3 className="form-section-title"><Shirt size={15} /> Outfits</h3>
            <div className="inline-form">
              <Field label="Outfit name"><input value={outfitName} onChange={e => setOutfitName(e.target.value)} placeholder="Storm gear" /></Field>
              <Button icon={Plus} onClick={createOutfit} disabled={!outfitName.trim() || Boolean(busy)}>Save current outfit</Button>
            </div>
            <div className="stack-list">
              {(design?.outfits || []).map(outfit => (
                <div key={outfit.id} className="list-row">
                  <span><strong>{outfit.name}</strong><span className="muted small"> · {outfit.params.outfitTop || ''} in {outfit.params.outfitColor || ''}</span></span>
                  <span className="button-row tight">
                    <Button icon={Check} onClick={() => void applyOutfit(outfit)}>Apply</Button>
                    <Button icon={Trash2} variant="danger" onClick={() => void deleteOutfit(outfit)}>Delete</Button>
                  </span>
                </div>
              ))}
              {(design?.outfits || []).length === 0 && <p className="muted small">No saved outfits yet. Set the outfit fields, name it, and save.</p>}
            </div>
            <Field label="Preview lighting"><select value={LIGHTING_ALIASES[params.lighting] || params.lighting} onChange={e => set({ lighting: e.target.value })} aria-label="Preview lighting">{LIGHTING_OPTIONS.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}</select></Field>
            <Field label="Render quality"><select value={renderQuality} onChange={e => applyRenderQuality(e.target.value)} aria-label="Render quality"><option value="auto">Auto</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="ultra">Ultra</option></select></Field>
          </section>

          <section className="card char-sec-scroll" id="char-sec-accessories">
            <h3>Accessories</h3>
            <Field label="Accessories">
              <span className="check-grid">{ACCESSORIES.map(a => (
                <label key={a} className="check-row"><input type="checkbox" checked={params.accessories.includes(a)} onChange={e => set({ accessories: e.target.checked ? [...params.accessories, a] : params.accessories.filter(x => x !== a) })} />{titleCase(a)}</label>
              ))}</span>
            </Field>
            <Field label="Glove colour"><input type="color" value={params.gloveColor || '#1c1e24'} onChange={e => set({ gloveColor: e.target.value })} aria-label="Glove colour" /></Field>
            <p className="muted small">Headphones sit over the hair; gloves recolour the hands with cuffs; belt adds a buckled strap at the waist. Accessories ride the head/torso pivots, so poses and animation carry them.</p>
          </section>

          <section className="card char-sec-scroll" id="char-sec-expressions">
            <h3>Expressions</h3>
            <span className="chip-row" role="group" aria-label="Facial expressions">
              {EXPRESSIONS.map(x => (
                <button key={x} type="button" className={`chip ${params.expression === x ? 'chip-active' : ''}`} aria-pressed={params.expression === x} onClick={() => set({ expression: x })}>{EXPRESSION_LABELS[x] || titleCase(x)}</button>
              ))}
            </span>
            <Field label={`Expression intensity · ${Math.round(Number(params.expressionIntensity ?? 1) * 100)}%`}><input type="range" min={0} max={1} step={0.01} value={params.expressionIntensity ?? 1} aria-label="Expression intensity" onChange={e => set({ expressionIntensity: Number(e.target.value) })} /></Field>
            <p className="muted small">Expressions reshape brows, eyes and mouth geometry; intensity blends from neutral. Try Face close-up to judge them.</p>
          </section>

          <section className="card char-sec-scroll" id="char-sec-topology">
            <h3><Layers size={15} /> Topology &amp; style</h3>
            <Field label="View mode"><span className="chip-row" role="group" aria-label="Topology view mode">{VIEW_MODES.map(m => <button key={m.id} type="button" className={`chip ${viewMode === m.id ? 'chip-active' : ''}`} aria-pressed={viewMode === m.id} onClick={() => setViewMode(m.id)}>{m.label}</button>)}</span></Field>
            <label className="check-row"><input type="checkbox" checked={loopHighlight} onChange={e => setLoopHighlight(e.target.checked)} /> Highlight feature loops (eye patch, mouth, brow, jaw, nose, ears + joint pivots)</label>
            <Field label={`Subdivision preview · level ${subdivUI} of 3`}><input type="range" min={0} max={3} step={1} value={subdivUI} aria-label="Subdivision preview level" onChange={e => setSubdivUI(Number(e.target.value))} onPointerUp={() => set({ subdivisionLevel: subdivUI })} onBlur={() => set({ subdivisionLevel: subdivUI })} /></Field>
            {params.figureStyle === 'anime' ? (
              <label className="check-row"><input type="checkbox" checked={params.styleOutline !== false} onChange={e => set({ styleOutline: e.target.checked })} /> Cel outline</label>
            ) : (
              <Field label="Shader style"><span className="chip-row" role="group" aria-label="Shader style">
                <button type="button" className={`chip ${(params.styleShader || 'flat') === 'flat' ? 'chip-active' : ''}`} aria-pressed={(params.styleShader || 'flat') === 'flat'} onClick={() => set({ styleShader: 'flat', styleOutline: false })}>Flat low-poly</button>
                <button type="button" className={`chip ${(params.styleShader || 'flat') === 'toon' ? 'chip-active' : ''}`} aria-pressed={(params.styleShader || 'flat') === 'toon'} onClick={() => set({ styleShader: 'toon', styleOutline: true })}>Toon + outline</button>
                <button type="button" className={`chip ${(params.styleShader || 'flat') === 'soft' ? 'chip-active' : ''}`} aria-pressed={(params.styleShader || 'flat') === 'soft'} onClick={() => set({ styleShader: 'soft', styleOutline: false })}>Soft realistic</button>
              </span></Field>
            )}
            <Field label={`Outline thickness · ${Number(params.outlineWidth ?? 1).toFixed(2)}×`}><input type="range" min={0.4} max={2} step={0.05} value={params.outlineWidth ?? 1} aria-label="Outline thickness" onChange={e => set({ outlineWidth: Number(e.target.value), styleOutline: true })} /></Field>
            <p className="muted small">Head: {params.construction === 'box' ? 'box-subdivision cranium' : 'sphere cranium'} · Mouth topology {titleCase(params.mouthTopology || 'a')} · Nose topology {titleCase(params.noseTopology || 'a')}{importedModel ? ' — view modes target the procedural figure; stats below cover the imported model too.' : ''}</p>
            {meshStats && <div className="stack-list" aria-label="Mesh statistics">
              <div className="list-row"><span>Meshes</span><strong>{meshStats.meshes}</strong></div>
              <div className="list-row"><span>Vertices (welded)</span><strong>{meshStats.vertices.toLocaleString()}</strong></div>
              <div className="list-row"><span>Triangles</span><strong>{meshStats.triangles.toLocaleString()}</strong></div>
              <div className="list-row"><span>Quads detected</span><strong>{meshStats.quads.toLocaleString()}</strong></div>
              <div className="list-row"><span>Quad ratio</span><strong>{Math.round(meshStats.quadRatio * 100)}%</strong></div>
              <div className="list-row"><span>Ungrouped triangles</span><strong>{meshStats.ungroupedTriangles.toLocaleString()}</strong></div>
              <div className="list-row"><span>N-gons</span><strong>{meshStats.nGons}</strong></div>
              {meshStats.warnings.map(w => <p className="muted small" key={w}>{w}</p>)}
            </div>}
            <p className="muted small">Statistics are computed from the live geometry: vertices welded by position, triangles paired into quads when they share a diagonal. The subdivision slider tessellates the base mesh for a smooth preview (levels 0–3) — a preview pass, not surface subdivision; exports include the previewed geometry. Outline/inspector layers are excluded from GLB export.</p>
          </section>

          <section className="card char-sec-scroll" id="char-sec-animation">
            <h3>Animation &amp; pose</h3>
            <p className="muted small">Procedural previews run in the bottom bar (motion menu, speed follows the Rig controls below). Imported models play their own clips with crossfade transport.</p>
            <Field label="Pose"><select value={params.pose} onChange={e => set({ pose: e.target.value })}>{POSES.map(x => <option key={x} value={x}>{titleCase(x)}</option>)}</select></Field>
            <p className="muted small">Joint editor (procedural figure) — overrides the pose preset per joint, in degrees. Saved with the design.</p>
            {JOINT_SLIDERS.map(joint => (
              <Field key={joint.key} label={`${joint.label} · ${Math.round(Number(params.poseJoints?.[joint.key] || 0))}°`}>
                <input type="range" min={-180} max={180} step={1} value={params.poseJoints?.[joint.key] || 0} aria-label={joint.label}
                  onChange={e => set({ poseJoints: { ...(params.poseJoints || {}), [joint.key]: Number(e.target.value) } })} />
              </Field>
            ))}
            <label className="check-row">
              <input type="checkbox" checked={Boolean(params.ikTarget)} onChange={e => set({ ikTarget: e.target.checked ? (params.ikTarget || { x: 0.35, y: -0.35 }) : null })} />
              Right-arm IK target
            </label>
            {params.ikTarget && <>
              <Field label={`Hand target X · ${(params.ikTarget.x).toFixed(2)} m`}><input type="range" min={-0.8} max={0.8} step={0.05} value={params.ikTarget.x} aria-label="IK hand target X" onChange={e => set({ ikTarget: { x: Number(e.target.value), y: params.ikTarget!.y } })} /></Field>
              <Field label={`Hand target Y · ${(params.ikTarget.y).toFixed(2)} m`}><input type="range" min={-1} max={0.2} step={0.05} value={params.ikTarget.y} aria-label="IK hand target Y" onChange={e => set({ ikTarget: { x: params.ikTarget!.x, y: Number(e.target.value) } })} /></Field>
            </>}
            <h3 className="form-section-title">Rig &amp; animation</h3>
            <p className="muted small" role="status">{rigInfo || 'Rig report appears after the preview loads.'}</p>
            {boneList.length > 0 && (
              <>
                <Field label="Skeleton bone"><select value={selectedBone} aria-label="Skeleton bone" onChange={e => setSelectedBone(e.target.value)}>{boneList.map(name => <option key={name} value={name}>{name}</option>)}</select></Field>
                <div className="field-grid-2">
                  <Field label={`Bone X · ${Math.round(Number(params.skeletonPose?.[selectedBone]?.x || 0))}°`}><input type="range" min={-180} max={180} step={1} value={params.skeletonPose?.[selectedBone]?.x || 0} aria-label="Bone rotation X" onChange={e => rotateBone('x', Number(e.target.value))} /></Field>
                  <Field label={`Bone Y · ${Math.round(Number(params.skeletonPose?.[selectedBone]?.y || 0))}°`}><input type="range" min={-180} max={180} step={1} value={params.skeletonPose?.[selectedBone]?.y || 0} aria-label="Bone rotation Y" onChange={e => rotateBone('y', Number(e.target.value))} /></Field>
                  <Field label={`Bone Z · ${Math.round(Number(params.skeletonPose?.[selectedBone]?.z || 0))}°`}><input type="range" min={-180} max={180} step={1} value={params.skeletonPose?.[selectedBone]?.z || 0} aria-label="Bone rotation Z" onChange={e => rotateBone('z', Number(e.target.value))} /></Field>
                </div>
                <div className="button-row tight"><Button onClick={resetSkeletonPose}>Reset skeleton pose</Button></div>
                <p className="muted small">FK bone rotations save with the design and reapply on load. Playing clips still drives the skeleton.</p>
              </>
            )}
            {importedModel ? <>
              <div className="button-row">
                <Button onClick={toggleAnimPause} disabled={!modelActionsRef.current.length}>{animPlaying ? 'Pause animation' : 'Play animation'}</Button>
                <Button onClick={stopAnim} disabled={!modelActionsRef.current.length}>Stop animation</Button>
              </div>
              <Field label={`Playback speed · ${animSpeed}×`}><input type="range" min={0.25} max={2} step={0.25} value={animSpeed} aria-label="Animation speed" onChange={e => setSpeed(Number(e.target.value))} /></Field>
              <label className="check-row"><input type="checkbox" checked={animLoop} onChange={e => setLooping(e.target.checked)} /> Loop clip</label>
              {clipDuration > 0 && <Field label={`Timeline · ${clipTime.toFixed(1)}s / ${clipDuration.toFixed(1)}s`}>
                <input type="range" min={0} max={clipDuration} step={0.1} value={Math.min(clipTime, clipDuration)} aria-label="Animation timeline scrubber" onChange={e => scrubAnim(Number(e.target.value))} />
              </Field>}
              <p className="muted small">Switching clips crossfades between actions. Scrubbing pauses playback.</p>
            </> : <>
              <Field label={`Preview speed · ${animSpeed}×`}><input type="range" min={0.25} max={2} step={0.25} value={animSpeed} aria-label="Procedural playback speed" onChange={e => setSpeed(Number(e.target.value))} /></Field>
              <p className="muted small">Procedural motions (idle, wave, walk, run, sit, talk, think, look around, turn, celebrate) drive the figure's named joints around the saved pose, with blinking on calm clips. Two-bone IK runs on the right arm; imported skeletons use FK clip playback.</p>
            </>}
          </section>

          <section className="card char-sec-scroll" id="char-sec-turnaround">
            <h3><Camera size={15} /> Turnaround renderer</h3>
            <p className="muted small">Orthographic Front / Side / Back / ¾ views on a neutral background, captured from the live figure with the current expression and outfit. The shoot pose (A-pose or T-pose) is applied for the capture and your saved pose is restored afterwards.</p>
            <Field label="Shoot pose"><select value={turnPose} onChange={e => setTurnPose(e.target.value)} aria-label="Turnaround pose"><option value="a-pose">A-pose</option><option value="t-pose">T-pose</option></select></Field>
            <Field label="Background"><select value={turnBg} onChange={e => setTurnBg(e.target.value as 'light' | 'transparent')} aria-label="Turnaround background"><option value="light">Studio light</option><option value="transparent">Transparent</option></select></Field>
            <label className="check-row"><input type="checkbox" checked={turnShadow} onChange={e => setTurnShadow(e.target.checked)} /> Ground shadow disc</label>
            <div className="button-row tight"><Button icon={Camera} onClick={() => void captureTurnaround()} disabled={turnBusy}>{turnBusy ? 'Capturing…' : 'Capture turnaround'}</Button></div>
            {turnPreview && <>
              <img className="sheet-preview" src={turnPreview} alt="Turnaround strip: front, side, back and three-quarter views of the character" />
              <div className="button-row tight">
                {(['front', 'side', 'back', 'tqf', 'tqb'] as const).map(dir => <Button key={dir} onClick={() => downloadTurnView(dir)}>{dir === 'tqf' ? '¾ front' : dir === 'tqb' ? '¾ back' : titleCase(dir)} PNG</Button>)}
                <Button icon={Download} onClick={downloadTurnStrip}>Strip PNG</Button>
              </div>
            </>}
          </section>

          <section className="card char-sec-scroll" id="char-sec-sheet">
            <h3><FileText size={15} /> Character reference sheet</h3>
            <p className="muted small">One-click sheet composed from live captures: hero pose, face close-ups (front, ¾, looking up, alternate expression), eye detail crop, outfit callouts, a turnaround strip, and a specification panel with the colour palette auto-extracted from the outfit slots. The alternate-expression capture flips the expression briefly and restores it. Export scale re-renders captures at matching density (4× captures at up to 3×).</p>
            <Field label="Template"><select value={sheetTemplateId} onChange={e => setSheetTemplateId(e.target.value)} aria-label="Reference sheet template">{SHEET_TEMPLATES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}</select></Field>
            <Field label="Export scale"><select value={sheetScale} onChange={e => setSheetScale(Number(e.target.value))} aria-label="Reference sheet scale"><option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option></select></Field>
            <div className="button-row tight"><Button icon={Sparkles} variant="primary" onClick={() => void generateReferenceSheet()} disabled={sheetBusy}>{sheetBusy ? 'Composing…' : 'Generate Reference Sheet'}</Button></div>
            {sheetPreview && <>
              <img className="sheet-preview" src={sheetPreview} alt="Generated character reference sheet with hero pose, face studies, turnaround and palette" />
              <div className="button-row tight">
                <Button icon={Download} onClick={downloadSheetPNG}>Sheet PNG</Button>
                <Button icon={Download} onClick={() => void downloadSheetPDF()}>Sheet PDF</Button>
                <Button icon={Download} onClick={downloadSpecJSON}>Spec JSON (v2)</Button>
              </div>
            </>}
          </section>

          <section className="card char-sec-scroll" id="char-sec-ai">
            <h3><Sparkles size={15} /> AI character generator</h3>
            <p className="muted small">Describe a character — the assistant maps your words to supported design parameters (text-to-parameters; no 3D model is generated from text, and nothing changes until you apply). It also drafts a name, personality, backstory and appearance you can write into the character profile.</p>
            <Field label="Character description"><textarea value={charAiPrompt} onChange={e => setCharAiPrompt(e.target.value)} rows={3} placeholder="A mysterious anime girl with short black hair, green eyes, gothic streetwear, oversized cargo pants, headphones, and a confident personality" aria-label="Character assistant description" /></Field>
            <div className="button-row tight">
              <Button icon={Sparkles} onClick={suggestCharacter}>Suggest design</Button>
              {charAiSuggestion && <Button onClick={applyCharacterSuggestion}>Apply suggestion</Button>}
            </div>
            {charAiSuggestion && <p className="muted small" role="status">Suggested: {charAiSuggestion.summary}</p>}
            {aiExtra && <>
              <h3 className="form-section-title">Suggested names</h3>
              <div className="button-row tight">
                {aiExtra.names.map(name => <Button key={name} onClick={() => void applyAiName(name)}>Use “{name}”</Button>)}
              </div>
              <h3 className="form-section-title">Personality</h3>
              <p className="muted small">{aiExtra.personality} Traits: {aiExtra.traits.join(', ')}.</p>
              <h3 className="form-section-title">Backstory</h3>
              <p className="muted small">{aiExtra.backstory}</p>
              <div className="button-row tight"><Button onClick={() => void applyAiBackstory()}>Write backstory to profile</Button></div>
              <h3 className="form-section-title">Appearance</h3>
              <p className="muted small">{aiExtra.appearance}</p>
              <div className="button-row tight"><Button onClick={() => void applyAiAppearance()}>Write appearance to profile</Button></div>
            </>}
            <h3 className="form-section-title">Reference image colours</h3>
            <p className="muted small">Upload a reference image to extract its dominant colours locally in your browser — no AI vision model is connected, so treat the result as colour suggestions (darkest cluster → hair &amp; bottoms, dominant → top, most saturated → accent), then adjust.</p>
            <input ref={refImageInputRef} type="file" accept="image/*" className="hidden-file-input" aria-label="Reference image file" onChange={e => { const f = e.target.files?.[0]; if (f) void extractRefColors(f); e.target.value = ''; }} />
            <div className="button-row tight">
              <Button icon={Upload} onClick={() => refImageInputRef.current?.click()}>Use reference image</Button>
              {refColors.length > 0 && <Button onClick={applyRefColors}>Apply extracted colours</Button>}
            </div>
            {refColors.length > 0 && <span className="swatch-row" role="group" aria-label="Extracted reference colours">{refColors.map(c => <span key={c} className="swatch" style={{ background: c }} title={c} aria-label={`Extracted colour ${c}`} />)}</span>}
          </section>
        </aside>
      </div>
    </>
  );
}
