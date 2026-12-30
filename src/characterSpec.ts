/*
 * Character spec v2 <-> flat DesignParams mapping.
 *
 * The studio stores designs as a flat parameter set (single source of truth,
 * already server-cleansed). The versioned v2 spec is the portable JSON
 * boundary: export produces {version:2, meta, head, body, outfit[], hair,
 * eyes, style, palette}; import accepts that shape (or the older flat shape).
 * The server applies the same flattening in cleanDesignParams — this module
 * mirrors it client-side so imports preview correctly before saving.
 */
import type { DesignParams } from './figure3d';
import { FALLBACK_DESIGN, shade } from './figure3d';

export interface PaletteEntry { label: string; hex: string }

export interface CharacterSpecV2 {
  version: 2;
  meta: { name: string; age: number; heightCm: number; build: string };
  head: { construction: string; mouthTopology: string; noseTopology: string; morphs: Record<string, number | string> };
  body: { morphs: Record<string, number | string>; subdivisionLevel: number };
  outfit: Array<{ slot: string; assetId: string; colorHex: string }>;
  hair: { assetId: string; colorHex: string };
  eyes: { colorHex: string; morphs: Record<string, number | string> };
  style: { shader: string; outline: boolean; figureStyle?: string; outlineWidth?: number; realismPreset?: string; skinDetail?: number; eyeRealism?: number; hairRealism?: number; facialDetail?: number; materialRoughness?: number; lightingIntensity?: number; outlineStrength?: number };
  palette: PaletteEntry[];
}

/** Palette auto-extracted from the design's material slots (reference-sheet swatches). */
export function derivePalette(p: DesignParams): PaletteEntry[] {
  const d = { ...FALLBACK_DESIGN, ...p };
  const bottom = d.bottomColor || shade(d.outfitColor, -28);
  const sleeves = (d.outfitTop === 'sleeveless' || d.outfitTop === 'dress' || d.outfitTop === 'robe') ? d.skinTone : (d.sleeveColor || d.outfitColor);
  const entries: PaletteEntry[] = [
    { label: 'Hair', hex: d.hairColor },
    { label: 'Eyes', hex: d.eyeColor },
    { label: 'Skin', hex: d.skinTone },
    { label: 'Shirt', hex: d.outfitColor },
    { label: 'Sleeves', hex: sleeves },
    { label: 'Pants', hex: bottom },
    { label: 'Shoes', hex: d.shoeColor || '#23252c' },
    { label: 'Accent', hex: d.accentColor },
  ];
  if (d.hairHighlight) entries.splice(1, 0, { label: 'Hair highlight', hex: d.hairHighlight });
  return entries;
}

export function toCharacterSpec(p: DesignParams, characterName: string): CharacterSpecV2 {
  const d = { ...FALLBACK_DESIGN, ...p };
  const outfit: CharacterSpecV2['outfit'] = [
    { slot: 'top', assetId: d.outfitTop, colorHex: d.outfitColor, sleeveColorHex: d.sleeveColor || d.outfitColor, collarColorHex: d.collarColor || d.sleeveColor || d.outfitColor } as any,
    { slot: 'bottom', assetId: d.outfitBottom, colorHex: d.bottomColor || shade(d.outfitColor, -28) },
    { slot: 'footwear', assetId: d.shoeStyle || 'flats', colorHex: d.shoeColor || '#23252c' },
  ];
  for (const acc of d.accessories || []) {
    outfit.push({ slot: 'accessories', assetId: acc, colorHex: acc === 'gloves' ? (d.gloveColor || '#1c1e24') : d.accentColor });
  }
  return {
    version: 2,
    meta: {
      name: characterName,
      age: Math.round(Number(d.age) || 0),
      heightCm: Math.round(Number(d.height) * 100),
      build: d.buildType || 'neutral',
    },
    head: {
      construction: d.construction || 'sphere',
      mouthTopology: d.mouthTopology || 'a',
      noseTopology: d.noseTopology || 'a',
      morphs: {
        jawWidth: d.jawWidth ?? 1, chinLength: d.chinLength ?? 1, cheekFullness: d.cheekFullness ?? 1,
        noseSize: d.noseSize ?? 1, earSize: d.earSize ?? 1, lipFullness: d.lipFullness ?? 1, browThickness: d.browThickness ?? 1,
        faceWidth: d.faceWidth ?? 1, faceLength: d.faceLength ?? 1, jawSharpness: d.jawSharpness ?? 0.65,
        foreheadHeight: d.foreheadHeight ?? 1, chinShape: d.chinShape || 'soft',
        nosePosition: d.nosePosition ?? 0, noseShape: d.noseShape || 'small',
        mouthWidth: d.mouthWidth ?? 1, mouthPosition: d.mouthPosition ?? 0,
        earPosition: d.earPosition ?? 0, earShape: d.earShape || 'round',
      },
    },
    body: {
      morphs: {
        build: d.build, muscle: d.muscle ?? 0, shoulderWidth: d.breadth ?? 1, hipScale: d.hipScale ?? 1,
        armLength: d.armLength ?? 1, legLength: d.legLength ?? 1, headScale: d.headScale ?? 1, handScale: d.handScale ?? 1,
        torsoLength: d.torsoLength ?? 1, footScale: d.footScale ?? 1,
      },
      subdivisionLevel: d.subdivisionLevel ?? 0,
    },
    outfit,
    hair: { assetId: d.hairStyle, colorHex: d.hairColor, gradientHex: d.hairGradient === false ? d.hairColor : (d.hairHighlight || d.hairColor), volume: d.hairVolume ?? 1, fringe: d.hairFringe ?? 0.85 } as any,
    eyes: { colorHex: d.eyeColor, morphs: { eyeScale: d.eyeScale ?? 1, eyeSpacing: d.eyeSpacing ?? 1, eyeShape: d.eyeShape || 'round', eyeWidth: d.eyeWidth ?? 1.08, eyeAngle: d.eyeAngle ?? 0.05, irisSize: d.irisSize ?? 1, pupilShape: d.pupilShape || 'round', eyelashStyle: d.eyelashStyle || 'natural', browAngle: d.browAngle ?? 0, eyebrowColor: d.eyebrowColor || '' } },
    style: {
      shader: d.styleShader || 'flat', outline: Boolean(d.styleOutline), outlineWidth: d.outlineWidth ?? 1, figureStyle: d.figureStyle || 'realistic',
      realismPreset: d.realismPreset || 'semi-realistic', skinDetail: d.skinDetail ?? 0.7, eyeRealism: d.eyeRealism ?? 0.8,
      hairRealism: d.hairRealism ?? 0.72, facialDetail: d.facialDetail ?? 0.8, materialRoughness: d.materialRoughness ?? 0.58,
      lightingIntensity: d.lightingIntensity ?? 1, outlineStrength: d.outlineStrength ?? 0.35,
    } as any,
    palette: derivePalette(p),
  };
}

const BUILD_TYPES = ['neutral', 'lean', 'athletic', 'feminine', 'curvy', 'heavy'];
const TOPOLOGIES = ['a', 'b', 'c', 'd'];

/** Map a v2 spec (or pass through a flat params object) to a DesignParams patch. */
export function fromCharacterSpec(input: any): Partial<DesignParams> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  if (input.version !== 2 && !input.head && !input.meta) return input as Partial<DesignParams>;
  const obj = (v: any) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const meta = obj(input.meta), head = obj(input.head), body = obj(input.body);
  const eyes = obj(input.eyes), hair = obj(input.hair), style = obj(input.style);
  const morphs = { ...obj(head.morphs), ...obj(body.morphs), ...obj(eyes.morphs) };
  const out: any = {};
  for (const key of ['jawWidth', 'chinLength', 'cheekFullness', 'noseSize', 'earSize', 'lipFullness', 'eyeScale', 'eyeSpacing', 'browThickness', 'muscle', 'breadth', 'hipScale', 'armLength', 'legLength', 'headScale', 'handScale']) {
    if (morphs[key] !== undefined) out[key] = morphs[key];
  }
  if (morphs.shoulderWidth !== undefined && out.breadth === undefined) out.breadth = morphs.shoulderWidth;
  if (morphs.hipWidth !== undefined && out.hipScale === undefined) out.hipScale = morphs.hipWidth;
  if (typeof morphs.eyeShape === 'string') out.eyeShape = morphs.eyeShape;
  for (const key of ['faceWidth', 'faceLength', 'jawSharpness', 'foreheadHeight', 'nosePosition', 'mouthWidth', 'mouthPosition', 'earPosition', 'eyeWidth', 'eyeAngle', 'irisSize', 'browAngle', 'torsoLength', 'footScale']) {
    if (morphs[key] !== undefined) out[key] = morphs[key];
  }
  for (const key of ['chinShape', 'noseShape', 'earShape', 'pupilShape', 'eyelashStyle']) {
    if (typeof morphs[key] === 'string') out[key] = morphs[key];
  }
  if (typeof (hair as any).volume === 'number') out.hairVolume = (hair as any).volume;
  if (typeof (hair as any).fringe === 'number') out.hairFringe = (hair as any).fringe;
  if (typeof (hair as any).gradientHex === 'string') {
    out.hairHighlight = (hair as any).gradientHex;
    out.hairGradient = (hair as any).gradientHex.toLowerCase() !== String(hair.colorHex || '').toLowerCase();
  }
  if (typeof (style as any).outlineWidth === 'number') out.outlineWidth = (style as any).outlineWidth;
  if (['classic-anime', 'semi-realistic', 'cinematic-anime', 'realistic-3d', 'stylized-game'].includes((style as any).realismPreset)) out.realismPreset = (style as any).realismPreset;
  for (const key of ['skinDetail', 'eyeRealism', 'hairRealism', 'facialDetail', 'materialRoughness', 'lightingIntensity', 'outlineStrength']) {
    if (Number.isFinite(Number((style as any)[key]))) out[key] = Number((style as any)[key]);
  }
  if (typeof morphs.eyebrowColor === 'string') out.eyebrowColor = morphs.eyebrowColor;
  if ((style as any).figureStyle === 'anime' || (style as any).figureStyle === 'realistic' || (style as any).figureStyle === 'blocky') out.figureStyle = (style as any).figureStyle;
  if (Number.isFinite(Number(meta.heightCm))) out.height = Number(meta.heightCm) / 100;
  if (meta.age !== undefined) out.age = meta.age;
  if (BUILD_TYPES.includes(meta.build)) out.buildType = meta.build;
  if (head.construction === 'box' || head.construction === 'box-subdivision') out.construction = 'box';
  else if (head.construction === 'sphere') out.construction = 'sphere';
  if (TOPOLOGIES.includes(head.mouthTopology)) out.mouthTopology = head.mouthTopology;
  if (TOPOLOGIES.includes(head.noseTopology)) out.noseTopology = head.noseTopology;
  if (body.subdivisionLevel !== undefined) out.subdivisionLevel = body.subdivisionLevel;
  if (typeof hair.assetId === 'string') out.hairStyle = hair.assetId;
  if (typeof hair.colorHex === 'string') out.hairColor = hair.colorHex;
  if (typeof eyes.colorHex === 'string') out.eyeColor = eyes.colorHex;
  if (['flat', 'toon', 'soft'].includes(style.shader)) out.styleShader = style.shader;
  if (typeof style.outline === 'boolean') out.styleOutline = style.outline;
  if (Array.isArray(input.outfit)) for (const item of input.outfit) {
    if (!item || typeof item !== 'object') continue;
    if (item.slot === 'top') { if (item.assetId) out.outfitTop = item.assetId; if (item.colorHex) out.outfitColor = item.colorHex; if (item.sleeveColorHex) out.sleeveColor = item.sleeveColorHex; if (item.collarColorHex) out.collarColor = item.collarColorHex; }
    else if (item.slot === 'bottom') { if (item.assetId) out.outfitBottom = item.assetId; if (item.colorHex) out.bottomColor = item.colorHex; }
    else if (item.slot === 'footwear' || item.slot === 'shoes') { if (item.assetId) out.shoeStyle = item.assetId; if (item.colorHex) out.shoeColor = item.colorHex; }
  }
  return out;
}

/** Format metres as `168 cm · 5'6"`. */
export function formatHeight(heightM: number): { cm: number; feetInches: string } {
  const cm = Math.round(heightM * 100);
  const totalInches = heightM / 0.0254;
  const feet = Math.floor(totalInches / 12);
  const inches = Math.round(totalInches - feet * 12);
  return { cm, feetInches: `${feet}'${inches}"` };
}
