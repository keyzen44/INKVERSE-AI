import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Check, Copy, Download, History, Maximize, Plus, Redo2, RotateCcw, Save, Shirt, Sparkles, Trash2, Undo2, Upload, X } from 'lucide-react';
import { api, getApiToken } from './api';
import { useApp } from './context';
import { Badge, Button, Field, PageHeading } from './ui';
import { FALLBACK_DESIGN, buildFigure, type DesignParams } from './figure3d';
import { profileBudget, watchContextLoss, watchVisibility } from './perf3d';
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

const HAIR_STYLES = ['bald', 'buzz', 'short', 'layered', 'long', 'ponytail', 'twintails', 'braid', 'bun', 'mohawk'];
const POSES = ['stand', 'heroic', 'relaxed', 'action', 'seated'];
const EXPRESSIONS = ['neutral', 'smile', 'happy', 'serious', 'fierce', 'angry', 'sad', 'surprised', 'confused', 'nervous'];
const EXPRESSION_LABELS: Record<string, string> = { neutral: 'Neutral', smile: 'Smile', happy: 'Happy', serious: 'Serious', fierce: 'Fierce', angry: 'Angry', sad: 'Sad', surprised: 'Surprised', confused: 'Confused', nervous: 'Nervous' };
const LIGHTINGS = ['studio', 'warm', 'noir', 'daylight', 'moonlit'];
const ACCESSORIES = ['glasses', 'hat', 'earring', 'earrings', 'necklace', 'cloak', 'sword', 'headphones', 'gloves', 'belt', 'bracelet'];
const TOPS = ['sleeveless', 'shirt', 'hoodie', 'jacket', 'dress', 'tunic', 'armor', 'robe'];
const BOTTOMS = ['cargo', 'jeans', 'trousers', 'shorts', 'skirt', 'leggings', 'formal', 'fantasy'];
const SHOE_STYLES = ['sneakers', 'boots', 'platform', 'formal', 'flats'];
const EYE_SHAPES = ['round', 'almond', 'narrow'];
const BACKDROPS = [
  { id: '', label: 'Follow lighting' }, { id: '#232733', label: 'Charcoal' }, { id: '#241a45', label: 'Violet studio' },
  { id: '#0f2a26', label: 'Deep teal' }, { id: '#0c0e14', label: 'Noir' }, { id: '#8b93a5', label: 'Light grey' },
];
const STUDIO_PRESETS: { id: string; name: string; blurb: string; params: Partial<DesignParams> }[] = [
  { id: 'gothic-streetwear', name: 'Gothic Streetwear', blurb: 'The reference look: short layered black hair, headphones, sleeveless top, cargo pants, platform shoes.', params: { height: 1.68, build: 2, headScale: 1.08, eyeScale: 1.18, skinTone: '#f3d5b8', eyeColor: '#4a3560', hairStyle: 'layered', hairColor: '#14100e', outfitTop: 'sleeveless', outfitBottom: 'cargo', outfitColor: '#17181d', bottomColor: '#26282f', shoeStyle: 'platform', shoeColor: '#101114', accentColor: '#8e2f26', pose: 'relaxed', expression: 'serious', expressionIntensity: 0.7, accessories: ['headphones', 'gloves', 'belt'], lighting: 'studio', backdrop: '#4b3f63' } },
  { id: 'fantasy-warrior', name: 'Fantasy Warrior', blurb: 'Armoured hero with cloak and sword.', params: { height: 1.86, build: 4, muscle: 0.5, hairStyle: 'short', hairColor: '#4a3220', outfitTop: 'armor', outfitBottom: 'trousers', outfitColor: '#5a4632', accentColor: '#c9a45c', shoeStyle: 'boots', pose: 'heroic', expression: 'serious', accessories: ['cloak', 'sword', 'belt'], lighting: 'warm' } },
  { id: 'cyberpunk', name: 'Cyberpunk Character', blurb: 'Neon-streaked hair, jacket, metallic accents.', params: { height: 1.74, build: 2, hairStyle: 'short', hairColor: '#23202e', hairHighlight: '#35e0d0', outfitTop: 'jacket', outfitBottom: 'jeans', outfitColor: '#1d2440', bottomColor: '#1a2033', accentColor: '#35e0d0', shoeStyle: 'sneakers', shoeColor: '#2a2f45', materialFinish: 'glossy', expression: 'serious', accessories: ['glasses'], lighting: 'noir' } },
  { id: 'modern-student', name: 'Modern Student', blurb: 'Everyday casual: tee, jeans, sneakers.', params: { height: 1.7, build: 2, hairStyle: 'bun', hairColor: '#3a2a1c', outfitTop: 'shirt', outfitBottom: 'jeans', outfitColor: '#7a4a8c', bottomColor: '#33506b', shoeStyle: 'sneakers', shoeColor: '#e8e4da', pose: 'relaxed', expression: 'smile' } },
  { id: 'royal-fantasy', name: 'Royal Fantasy Character', blurb: 'Regal gown/robe with gold jewellery.', params: { height: 1.72, build: 2, hairStyle: 'bun', hairColor: '#d9b96a', outfitTop: 'dress', outfitBottom: 'skirt', outfitColor: '#5b2a6e', bottomColor: '#4a2260', shoeColor: '#c9a45c', shoeStyle: 'formal', accentColor: '#c9a45c', expression: 'serious', accessories: ['necklace', 'earrings'], lighting: 'warm' } },
  { id: 'sci-fi-explorer', name: 'Sci-Fi Explorer', blurb: 'Hooded explorer with satin technical wear and boots.', params: { height: 1.8, build: 3, hairStyle: 'buzz', hairColor: '#2a2d33', outfitTop: 'hoodie', outfitBottom: 'cargo', outfitColor: '#3c4a3a', bottomColor: '#33393a', shoeStyle: 'boots', materialFinish: 'satin', expression: 'neutral', accessories: ['glasses'], lighting: 'daylight' } },
  { id: 'anime-protagonist', name: 'Anime Protagonist', blurb: 'Bright layered hair, big expressive eyes, energetic outfit.', params: { height: 1.72, build: 2, headScale: 1.12, eyeScale: 1.25, hairStyle: 'layered', hairColor: '#d97b3f', outfitTop: 'shirt', outfitBottom: 'shorts', outfitColor: '#d8d4c8', bottomColor: '#2f4d8e', shoeStyle: 'sneakers', shoeColor: '#c94a4a', expression: 'happy', pose: 'relaxed' } },
  { id: 'mysterious-villain', name: 'Mysterious Villain', blurb: 'Silver hair, dark cloak, fierce expression, moonlit.', params: { height: 1.82, build: 3, hairStyle: 'long', hairColor: '#b9bdc9', eyeColor: '#7a2f3a', outfitTop: 'robe', outfitBottom: 'trousers', outfitColor: '#14161f', bottomColor: '#101218', accentColor: '#7a2f3a', shoeStyle: 'boots', expression: 'fierce', accessories: ['cloak'], lighting: 'moonlit', backdrop: '#0c0e14' } },
];
const SKIN_TONES = ['#f3d5b8', '#ecc39f', '#ddab7e', '#c98d64', '#a9713f', '#7d4f2a', '#53331b'];
const EYE_COLORS = ['#4a3521', '#2e4a3a', '#33506b', '#6b4a2f', '#555b66', '#7a4a8c'];

/** Release Three.js GPU allocations before replacing generated or imported models. */

const LIGHT_SETUPS: Record<string, { bg: string; key: number; fill: number; rim: number }> = {
  studio: { bg: '#232733', key: 1.7, fill: 0.7, rim: 0.9 },
  warm: { bg: '#33241d', key: 1.5, fill: 0.55, rim: 0.7 },
  noir: { bg: '#0c0e14', key: 2.1, fill: 0.12, rim: 1.1 },
  daylight: { bg: '#7fa8c9', key: 1.9, fill: 1.0, rim: 0.5 },
  moonlit: { bg: '#101a33', key: 1.1, fill: 0.3, rim: 1.2 },
};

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
    // Hair
    if (/braid/.test(text)) { patch.hairStyle = 'braid'; notes.push('braided hair'); }
    else if (/twin ?tails|pigtails/.test(text)) { patch.hairStyle = 'twintails'; notes.push('twin-tail hair'); }
    else if (/long hair|long black|flowing hair/.test(text)) { patch.hairStyle = patch.hairStyle || 'long'; patch.hairLength = 1.45; notes.push('long hair'); }
    else if (/ponytail/.test(text)) { patch.hairStyle = 'ponytail'; notes.push('ponytail'); }
    else if (/bun\b/.test(text)) { patch.hairStyle = 'bun'; notes.push('bun hairstyle'); }
    else if (/layered|shaggy|messy hair/.test(text)) { patch.hairStyle = 'layered'; notes.push('layered haircut'); }
    else if (/short hair|short black/.test(text)) { patch.hairStyle = patch.hairStyle || 'short'; notes.push('short hair'); }
    if (/mohawk/.test(text)) { patch.hairStyle = 'mohawk'; notes.push('mohawk'); }
    if (/bald|shaved/.test(text)) { patch.hairStyle = 'bald'; notes.push('bald'); }
    if (/bangs|fringe/.test(text)) { patch.bangs = true; notes.push('bangs'); }
    if (/blonde|blond/.test(text)) { patch.hairColor = '#d9b96a'; notes.push('blonde hair'); }
    if (/red hair|ginger/.test(text)) { patch.hairColor = '#a34a24'; notes.push('red hair'); }
    if (/dark hair|black hair/.test(text)) { patch.hairColor = '#1c1712'; notes.push('dark hair'); }
    if (/silver|white hair|grey hair|gray hair/.test(text)) { patch.hairColor = '#b9bdc9'; notes.push('silver hair'); }
    if (/pink hair/.test(text)) { patch.hairColor = '#d977ab'; notes.push('pink hair'); }
    if (/highlight|streak/.test(text)) { patch.hairHighlight = '#35e0d0'; notes.push('teal hair highlight'); }
    // Eyes & face
    if (/green eyes/.test(text)) { patch.eyeColor = '#3f7a4a'; notes.push('green eyes'); }
    if (/blue eyes/.test(text)) { patch.eyeColor = '#3a5f8a'; notes.push('blue eyes'); }
    if (/violet eyes|purple eyes/.test(text)) { patch.eyeColor = '#7a4a8c'; notes.push('violet eyes'); }
    if (/red eyes/.test(text)) { patch.eyeColor = '#8a2f3a'; notes.push('red eyes'); }
    if (/grey eyes|gray eyes/.test(text)) { patch.eyeColor = '#6b7280'; notes.push('grey eyes'); }
    if (/brown eyes/.test(text)) { patch.eyeColor = '#4a3521'; notes.push('brown eyes'); }
    if (/big eyes|anime eyes/.test(text)) { patch.eyeScale = 1.25; notes.push('large expressive eyes'); }
    if (/pale skin|fair skin/.test(text)) { patch.skinTone = '#f3d5b8'; notes.push('pale skin'); }
    if (/tan skin|tanned/.test(text)) { patch.skinTone = '#ddab7e'; notes.push('tan skin'); }
    if (/dark skin/.test(text)) { patch.skinTone = '#7d4f2a'; notes.push('dark skin'); }
    if (/deep skin|ebony/.test(text)) { patch.skinTone = '#53331b'; notes.push('deep skin'); }
    if (/elf|pointed ears/.test(text)) { patch.earSize = 1.3; notes.push('larger ears'); }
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
    const appearance = `A ${Number(p.height) >= 1.9 ? 'tall' : Number(p.height) <= 1.6 ? 'petite' : ''} ${p.build >= 4 ? 'powerfully built' : p.build <= 1 ? 'slim' : ''} figure with ${hairWords[p.hairStyle] || p.hairStyle} hair and ${eyeWords[p.eyeColor] || 'dark'} eyes, wearing a ${p.outfitTop} and ${p.outfitBottom}${(patch.accessories || []).length ? `, accessorised with ${[...new Set(patch.accessories)].join(', ')}` : ''}.`.replace(/\s+/g, ' ').trim();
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
  const baseFigureRef = useRef({ y: 0, rx: 0 });
  const undoStackRef = useRef<DesignParams[]>([]);
  const redoStackRef = useRef<DesignParams[]>([]);
  const lastHistoryPushRef = useRef(0);
  const [historyTick, setHistoryTick] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const jsonImportRef = useRef<HTMLInputElement | null>(null);
  const [presets, setPresets] = useState<CharacterPreset[]>([]);
  const [presetName, setPresetName] = useState('');
  const [sceneReady, setSceneReady] = useState(false);
  const savedLoadKeyRef = useRef('');

  const character = characters.find(c => c.id === characterId) || characters[0];

  const rebuildFigure = useCallback(() => {
    const refs = sceneRef.current;
    if (!refs) return;
    const setup = LIGHT_SETUPS[paramsRef.current.lighting] || LIGHT_SETUPS.studio;
    refs.scene.background = new refs.THREE.Color(paramsRef.current.backdrop || setup.bg);
    if (paramsRef.current.backdrop && refs.ground) { refs.ground.material.color.set(paramsRef.current.backdrop); refs.ground.material.color.offsetHSL(0, 0, -0.05); }
    refs.key.intensity = setup.key;
    refs.fill.intensity = setup.fill;
    refs.rim.intensity = setup.rim;
    if (modelImportedRef.current) return; // an imported GLB stays until explicitly cleared
    disposeObjectTree(refs.figureGroup);
    const figure = buildFigure(refs.THREE, paramsRef.current);
    refs.figureGroup.add(figure);
    figureRef.current = figure;
    const joints = figure.userData?.joints || {};
    const base = new Map<string, { x: number; y: number; z: number }>();
    for (const [name, joint] of Object.entries<any>(joints)) {
      base.set(name, { x: joint.rotation.x, y: joint.rotation.y, z: joint.rotation.z });
    }
    baseJointRotRef.current = base;
    baseFigureRef.current = { y: figure.position.y, rx: figure.rotation.x };
    setRigInfo(`Procedural rig · ${Object.keys(joints).length} joints (shoulders, elbows, hips, head)`);
    refs.renderOnce?.();
  }, []);

  useEffect(() => { rebuildFigure(); }, [params, rebuildFigure]);

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    (async () => {
      const THREE = await import('three');
      const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
      if (disposed || !mountRef.current) return;
      const mount = mountRef.current;
      const budget = profileBudget();
      const renderer = createStudioRenderer(THREE);
      renderer.domElement.setAttribute('aria-label', 'Interactive 3D character preview. Drag to orbit and scroll to zoom.');
      renderer.domElement.style.touchAction = 'pan-y';
      renderer.setSize(mount.clientWidth, mount.clientHeight);
      mount.appendChild(renderer.domElement);
      const unwatchContext = watchContextLoss(renderer.domElement, mount);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#232733');
      const camera = new THREE.PerspectiveCamera(42, mount.clientWidth / mount.clientHeight, 0.1, 100);
      camera.position.set(1.55, 1.12, 2.3);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.addEventListener('start', () => cancelAnimationFrame(camTweenRef.current));
      controls.enableDamping = true;
      controls.target.set(0, 0.95, 0);
      controls.minDistance = 1.2; controls.maxDistance = 9;
      const key = new THREE.DirectionalLight(0xffffff, 1.7);
      key.position.set(3, 5, 4);
      key.castShadow = budget.shadows;
      if (budget.shadows) { key.shadow.mapSize.set(budget.pixelRatioCap > 1.5 ? 1024 : 512, budget.pixelRatioCap > 1.5 ? 1024 : 512); key.shadow.camera.near = 0.1; key.shadow.camera.far = 12; key.shadow.bias = -0.0002; }
      const fill = new THREE.DirectionalLight(0xcfe0ff, 0.7);
      fill.position.set(-4, 2, 3);
      const rim = new THREE.DirectionalLight(0xffe2b8, 0.9);
      rim.position.set(-2, 3, -4);
      scene.add(key, fill, rim, new THREE.HemisphereLight(0xdfe8ff, 0x2c2620, 0.55));
      const ground = new THREE.Mesh(new THREE.CircleGeometry(2.4, 40), new THREE.MeshStandardMaterial({ color: '#2e3442', roughness: 1 }));
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = -0.01;
      ground.receiveShadow = budget.shadows;
      scene.add(ground);
      const figureGroup = new THREE.Group();
      scene.add(figureGroup);
      sceneRef.current = { THREE, scene, camera, renderer, controls, key, fill, rim, figureGroup, ground, renderOnce: () => { controls.update(); renderer.render(scene, camera); } };
      setSceneReady(true);
      rebuildFigure();
      let raf = 0;
      const clock = new THREE.Clock();
      let viewportVisible = true;
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const renderOnce = () => { controls.update(); renderer.render(scene, camera); };
      let elapsed = 0;
      const loop = () => {
        if (!viewportVisible) { raf = 0; return; }
        raf = requestAnimationFrame(loop);
        perfFramesRef.current++;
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
          if (figureRef.current) { figureRef.current.position.y = baseFigureRef.current.y; figureRef.current.rotation.x = baseFigureRef.current.rx; }
          if (faceParts) {
            faceParts.eyes?.forEach((eye: any, i: number) => { if (eye) eye.scale.y = faceParts.eyeBaseY?.[i] ?? eye.scale.y; });
            if (faceParts.mouth) faceParts.mouth.scale.set(1, 1, 1);
          }
          if (motion !== 'none') {
            motionTimeRef.current += delta * animSpeedRef.current;
            const t = motionTimeRef.current;
            const H = Number(paramsRef.current.height) || 1.75;
            if (motion === 'idle') {
              if (joints.shoulderL) joints.shoulderL.rotation.z += Math.sin(t * 1.4) * 0.04;
              if (joints.shoulderR) joints.shoulderR.rotation.z -= Math.sin(t * 1.4) * 0.04;
              if (joints.head) joints.head.rotation.y += Math.sin(t * 0.6) * 0.09;
            } else if (motion === 'wave') {
              if (joints.shoulderR) joints.shoulderR.rotation.z += 2.05 + Math.sin(t * 5) * 0.16;
              if (joints.elbowR) joints.elbowR.rotation.x = -0.25 + Math.sin(t * 5) * 0.4;
            } else if (motion === 'walk' || motion === 'run') {
              const freq = motion === 'run' ? 8.6 : 5.2, amp = motion === 'run' ? 0.85 : 0.55;
              const swing = Math.sin(t * freq);
              if (joints.legL) joints.legL.rotation.x += swing * amp;
              if (joints.legR) joints.legR.rotation.x -= swing * amp;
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
              const blinkScale = (t % 3.4) < 0.12 ? 0.12 : 1;
              faceParts.eyes.forEach((eye: any, i: number) => { if (eye) eye.scale.y = (faceParts.eyeBaseY?.[i] ?? 1) * blinkScale; });
            }
          }
        }
        if (!reducedMotion && turntableRef.current && figureRef.current && motion !== 'turn') figureRef.current.rotation.y += delta * 0.48;
        controls.update();
        renderer.render(scene, camera);
      };
      if (reducedMotion) {
        controls.enableDamping = false;
        renderOnce();
        controls.addEventListener('change', renderOnce);
      } else loop();
      const unwatchReducedMotion = () => controls.removeEventListener('change', renderOnce);
      const unwatchVisibility = watchVisibility(mount, visible => {
        viewportVisible = visible;
        if (visible && !reducedMotion && !raf) { clock.start(); loop(); }
        else if (reducedMotion && visible) renderOnce();
      });
      const resize = () => {
        if (!mount.clientWidth || !mount.clientHeight) return;
        renderer.setSize(mount.clientWidth, mount.clientHeight);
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

  const resetCamera = () => {
    const H = Number(paramsRef.current.height) || 1.75;
    tweenCamera([H * 0.89, H * 0.64, H * 1.31], [0, H * 0.54, 0]);
  };

  const setCameraView = (name: string) => {
    const H = Number(paramsRef.current.height) || 1.75;
    const ty = H * 0.54;
    const views: Record<string, { pos: [number, number, number]; tgt: [number, number, number] }> = {
      front: { pos: [0, ty + 0.2, 4.3], tgt: [0, ty, 0] },
      profile: { pos: [4.3, ty + 0.2, 0], tgt: [0, ty, 0] },
      back: { pos: [0, ty + 0.2, -4.3], tgt: [0, ty, 0] },
      face: { pos: [H * 0.16, H * 0.92, H * 0.72], tgt: [0, H * 0.86, 0] },
      threequarter: { pos: [2.4, 1.5, 3.4], tgt: [0, ty, 0] },
      top: { pos: [0.01, 5.2, 0.01], tgt: [0, ty, 0] },
    };
    const v = views[name] || views.threequarter;
    tweenCamera(v.pos, v.tgt);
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
      draco.setDecoderConfig({ type: 'wasm' });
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
        const response = await fetch(`/api${modelEndpoint(character.id)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'x-model-name': encodeURIComponent(file.name), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: file,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Upload failed.');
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
        const response = await fetch(`/api${modelEndpoint(character.id)}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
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
  const exportGLB = async () => {
    const refs = sceneRef.current;
    if (!refs || !figureRef.current) { toast('No figure is loaded to export yet.', 'error'); return; }
    try {
      const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
      const result: any = await new GLTFExporter().parseAsync(figureRef.current, { binary: true });
      downloadBlob(new Blob([result], { type: 'model/gltf-binary' }), `${slugFor()}.glb`);
      toast('GLB exported: posed meshes with materials. Skeletal animation is not baked into the export — use PNG/JSON to share animated previews.');
    } catch (error: any) { toast(`GLB export failed: ${error.message || error}`, 'error'); }
  };
  const exportJSON = () => {
    downloadBlob(new Blob([JSON.stringify({ character: character.name, params: paramsRef.current }, null, 2)], { type: 'application/json' }), `${slugFor()}-design.json`);
    toast('Design configuration exported as JSON.');
  };
  const importJSON = async (file: File) => {
    try {
      const data = JSON.parse(await file.text());
      const patch = data && typeof data === 'object' && data.params && typeof data.params === 'object' ? data.params : data;
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('bad shape');
      set(patch as Partial<DesignParams>);
      toast('Design configuration imported — review it, then Save design.');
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

  const scrollToSection = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  const titleCase = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);

  return (
    <>
      <PageHeading eyebrow="PHASE 2 · 3D CHARACTER CREATOR" title="3D character creator" description="A persistent visual identity for every character: face, body, hair, wardrobe, accessories, expressions and animation — versioned, saved to the story, and reused across every 3D scene. Procedural figures are stylised mannequins; imported GLB models show the real asset." />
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
            {[['char-sec-presets', 'Presets'], ['char-sec-face', 'Face'], ['char-sec-body', 'Body'], ['char-sec-hair', 'Hair'], ['char-sec-clothing', 'Clothing'], ['char-sec-accessories', 'Accessories'], ['char-sec-expressions', 'Expressions'], ['char-sec-animation', 'Animation'], ['char-sec-ai', 'AI Generator']].map(([id, label]) => (
              <button key={id} type="button" className="chip" onClick={() => scrollToSection(id)}>{label}</button>
            ))}
          </div>

          <section className="card char-sec-scroll" id="char-sec-presets">
            <h3>Character presets</h3>
            <p className="muted small">Editable starter characters — apply one, tweak it, then Save design. The Gothic Streetwear preset matches the studio reference look.</p>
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
            <Field label={`Jaw width · ${Number(params.jawWidth || 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.4} step={0.01} value={params.jawWidth || 1} aria-label="Jaw width" onChange={e => set({ jawWidth: Number(e.target.value) })} /></Field>
            <Field label={`Chin length · ${Number(params.chinLength || 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.4} step={0.01} value={params.chinLength || 1} aria-label="Chin length" onChange={e => set({ chinLength: Number(e.target.value) })} /></Field>
            <Field label={`Cheek fullness · ${Number(params.cheekFullness || 1).toFixed(2)}×`}><input type="range" min={0.8} max={1.3} step={0.01} value={params.cheekFullness || 1} aria-label="Cheek fullness" onChange={e => set({ cheekFullness: Number(e.target.value) })} /></Field>
            <Field label={`Nose size · ${Number(params.noseSize || 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.4} step={0.01} value={params.noseSize || 1} aria-label="Nose size" onChange={e => set({ noseSize: Number(e.target.value) })} /></Field>
            <Field label={`Ear size · ${Number(params.earSize || 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.4} step={0.01} value={params.earSize || 1} aria-label="Ear size" onChange={e => set({ earSize: Number(e.target.value) })} /></Field>
            <Field label={`Eye size · ${Number(params.eyeScale || 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.4} step={0.01} value={params.eyeScale || 1} aria-label="Eye size" onChange={e => set({ eyeScale: Number(e.target.value) })} /></Field>
            <Field label={`Eye spacing · ${Number(params.eyeSpacing || 1).toFixed(2)}×`}><input type="range" min={0.8} max={1.25} step={0.01} value={params.eyeSpacing || 1} aria-label="Eye spacing" onChange={e => set({ eyeSpacing: Number(e.target.value) })} /></Field>
            <Field label="Eye shape"><select value={params.eyeShape || 'round'} onChange={e => set({ eyeShape: e.target.value })} aria-label="Eye shape">{EYE_SHAPES.map(x => <option key={x} value={x}>{titleCase(x)}</option>)}</select></Field>
            <Field label={`Brow thickness · ${Number(params.browThickness || 1).toFixed(2)}×`}><input type="range" min={0.6} max={1.6} step={0.01} value={params.browThickness || 1} aria-label="Brow thickness" onChange={e => set({ browThickness: Number(e.target.value) })} /></Field>
            <Field label={`Lip fullness · ${Number(params.lipFullness || 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.5} step={0.01} value={params.lipFullness || 1} aria-label="Lip fullness" onChange={e => set({ lipFullness: Number(e.target.value) })} /></Field>
            <Field label="Skin tone"><span className="swatch-row">{SKIN_TONES.map(tone => <button key={tone} type="button" className={`swatch ${params.skinTone === tone ? 'swatch-active' : ''}`} style={{ background: tone }} aria-label={`Skin tone ${tone}`} aria-pressed={params.skinTone === tone} onClick={() => set({ skinTone: tone })} />)}<input type="color" value={params.skinTone} onChange={e => set({ skinTone: e.target.value })} aria-label="Custom skin tone" /></span></Field>
            <Field label="Eye colour"><span className="swatch-row">{EYE_COLORS.map(c => <button key={c} type="button" className={`swatch ${params.eyeColor === c ? 'swatch-active' : ''}`} style={{ background: c }} aria-label={`Eye colour ${c}`} aria-pressed={params.eyeColor === c} onClick={() => set({ eyeColor: c })} />)}<input type="color" value={params.eyeColor} onChange={e => set({ eyeColor: e.target.value })} aria-label="Custom eye colour" /></span></Field>
          </section>

          <section className="card char-sec-scroll" id="char-sec-body">
            <h3>Body</h3>
            <Field label={`Height · ${Number(params.height).toFixed(2)} m`}><input type="range" min={1.1} max={2.4} step={0.01} value={params.height} onChange={e => set({ height: Number(e.target.value) })} /></Field>
            <Field label={`Build · ${params.build} of 5`}><input type="range" min={1} max={5} step={1} value={params.build} onChange={e => set({ build: Number(e.target.value) })} /></Field>
            <Field label={`Muscle · ${Math.round(Number(params.muscle || 0) * 100)}%`}><input type="range" min={0} max={1} step={0.01} value={params.muscle || 0} aria-label="Muscle definition" onChange={e => set({ muscle: Number(e.target.value) })} /></Field>
            <Field label={`Breadth · ${Number(params.breadth || 1).toFixed(2)}×`}><input type="range" min={0.8} max={1.3} step={0.01} value={params.breadth || 1} onChange={e => set({ breadth: Number(e.target.value) })} /></Field>
            <Field label={`Head size · ${Number(params.headScale || 1).toFixed(2)}×`}><input type="range" min={0.8} max={1.3} step={0.01} value={params.headScale || 1} onChange={e => set({ headScale: Number(e.target.value) })} /></Field>
            <Field label={`Arm length · ${Number(params.armLength || 1).toFixed(2)}×`}><input type="range" min={0.85} max={1.15} step={0.01} value={params.armLength || 1} aria-label="Arm length" onChange={e => set({ armLength: Number(e.target.value) })} /></Field>
            <Field label={`Leg length · ${Number(params.legLength || 1).toFixed(2)}×`}><input type="range" min={0.85} max={1.15} step={0.01} value={params.legLength || 1} aria-label="Leg length" onChange={e => set({ legLength: Number(e.target.value) })} /></Field>
            <Field label={`Hand size · ${Number(params.handScale || 1).toFixed(2)}×`}><input type="range" min={0.8} max={1.3} step={0.01} value={params.handScale || 1} aria-label="Hand size" onChange={e => set({ handScale: Number(e.target.value) })} /></Field>
            <Field label="Material finish"><select value={params.materialFinish || 'matte'} onChange={e => set({ materialFinish: e.target.value })}><option value="matte">Matte</option><option value="satin">Satin</option><option value="glossy">Glossy</option><option value="metallic">Metallic</option></select></Field>
            <Field label={`Surface roughness · ${Number(params.roughness ?? 0.75).toFixed(2)}`}><input type="range" min={0} max={1} step={0.01} value={params.roughness ?? 0.75} aria-label="Surface roughness" onChange={e => set({ roughness: Number(e.target.value) })} /></Field>
            <Field label={`Surface metalness · ${Number(params.metalness ?? 0).toFixed(2)}`}><input type="range" min={0} max={1} step={0.01} value={params.metalness ?? 0} aria-label="Surface metalness" onChange={e => set({ metalness: Number(e.target.value) })} /></Field>
          </section>

          <section className="card char-sec-scroll" id="char-sec-hair">
            <h3>Hair</h3>
            <Field label="Hair style"><select value={params.hairStyle} onChange={e => set({ hairStyle: e.target.value })}>{HAIR_STYLES.map(x => <option key={x} value={x}>{titleCase(x)}</option>)}</select></Field>
            <Field label={`Hair length · ${Number(params.hairLength || 1).toFixed(2)}×`}><input type="range" min={0.5} max={1.8} step={0.01} value={params.hairLength || 1} aria-label="Hair length" onChange={e => set({ hairLength: Number(e.target.value) })} /></Field>
            <label className="check-row"><input type="checkbox" checked={Boolean(params.bangs)} onChange={e => set({ bangs: e.target.checked })} /> Bangs (fringe)</label>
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
            <Field label="Preview lighting"><select value={params.lighting} onChange={e => set({ lighting: e.target.value })}>{LIGHTINGS.map(x => <option key={x} value={x}>{titleCase(x)}</option>)}</select></Field>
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
          </section>
        </aside>
      </div>
    </>
  );
}
