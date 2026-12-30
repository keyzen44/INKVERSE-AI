/*
 * Shared procedural 3D builders for the Phase 2 studio pages.
 *
 * `buildFigure` turns a character-design parameter set (the shape persisted
 * by PUT /characters/:id/design) into a stylised low-poly figure made of
 * Three.js primitives, scaled to the character's height in metres. It is a
 * visualisation aid for blocking and continuity — the design parameters are
 * the source of truth, not any rendered frame.
 *
 * `buildKindMesh` renders a world/scene object by kind (mountain, forest,
 * building, ...). Both helpers take the THREE namespace as a parameter so
 * pages can lazy-load the Three.js chunk with a dynamic import.
 */

import { skinMaterial, fabricMaterial, leatherMaterial, hairMaterial, plasticMaterial, metalMaterial, rubberMaterial } from './materialTextures';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildAnimeFigure } from './animeFigure';

/** Resting tilt of the realistic upper-lid pivot (a blink rotates it forward). */
const LID_REST_X = -0.09;

export interface DesignParams {
  height: number; build: number; skinTone: string; eyeColor: string;
  hairStyle: string; hairColor: string; outfitTop: string; outfitBottom: string;
  outfitColor: string; accentColor: string; pose: string; expression: string;
  accessories: string[]; lighting: string;
  /** Advanced 3D Evolution (additive, all optional for older saved designs). */
  headScale?: number; breadth?: number; materialFinish?: string;
  poseJoints?: Record<string, number>;
  ikTarget?: { x: number; y: number } | null;
  /** Evolution S2: facial proportions, limb lengths, muscle, material tuning. */
  noseSize?: number; earSize?: number; jawWidth?: number; chinLength?: number; eyeScale?: number;
  armLength?: number; legLength?: number; muscle?: number;
  roughness?: number; metalness?: number;
  skeletonPose?: Record<string, { x: number; y: number; z: number }>;
  /** Character Creator v2 (additive): face, hair, wardrobe, accessories. */
  eyeSpacing?: number; eyeShape?: string; browThickness?: number; lipFullness?: number;
  cheekFullness?: number; expressionIntensity?: number; handScale?: number; blush?: number;
  hairLength?: number; hairHighlight?: string; bangs?: boolean;
  bottomColor?: string; shoeColor?: string; shoeStyle?: string; backdrop?: string; gloveColor?: string;
  /** Topology pipeline v2 (additive): head construction, mouth/nose topology presets,
   * build type + hip width, reference age, shader style, subdivision preview level. */
  construction?: string; figureStyle?: string; mouthTopology?: string; noseTopology?: string;
  buildType?: string; hipScale?: number; age?: number;
  styleShader?: string; styleOutline?: boolean; subdivisionLevel?: number;
  /** Anime figure style (additive): face sculpting, iris/lash controls, hair
   * volume/fringe, garment layer colours, outline weight and body length. */
  faceWidth?: number; faceLength?: number; jawSharpness?: number; chinShape?: string; foreheadHeight?: number;
  eyeWidth?: number; eyeAngle?: number; irisSize?: number; pupilShape?: string; eyelashStyle?: string;
  browAngle?: number; eyebrowColor?: string; nosePosition?: number; noseShape?: string;
  mouthWidth?: number; mouthPosition?: number; earPosition?: number; earShape?: string;
  hairVolume?: number; hairFringe?: number; hairGradient?: boolean; torsoLength?: number; footScale?: number;
  sleeveColor?: string; collarColor?: string; outlineWidth?: number;
  /** Cinematic realism layer (additive): one preset plus independently
   * adjustable material/geometry detail. These select PBR materials, facial
   * density, hair cards, eye construction and outline weight in the anime
   * renderer; they are not cosmetic labels. */
  realismPreset?: string; skinDetail?: number; eyeRealism?: number; hairRealism?: number;
  facialDetail?: number; materialRoughness?: number; lightingIntensity?: number; outlineStrength?: number;
}

export const FALLBACK_DESIGN: DesignParams = {
  height: 1.75, build: 3, skinTone: '#c98d64', eyeColor: '#4a3521',
  hairStyle: 'short', hairColor: '#3a2a1c', outfitTop: 'tunic', outfitBottom: 'trousers',
  outfitColor: '#3f6d8e', accentColor: '#c9a45c', pose: 'stand', expression: 'neutral',
  accessories: [], lighting: 'studio',
  headScale: 1, breadth: 1, materialFinish: 'matte', poseJoints: {}, ikTarget: null,
  construction: 'sphere', figureStyle: 'realistic', mouthTopology: 'a', noseTopology: 'a', buildType: 'neutral',
  hipScale: 1, age: 0, styleShader: 'flat', styleOutline: false, subdivisionLevel: 0,
  // Anime style defaults (additive; older designs resolve to the same values).
  faceWidth: 1, faceLength: 1, jawSharpness: 0.65, chinShape: 'soft', foreheadHeight: 1,
  eyeWidth: 1.08, eyeAngle: 0.05, irisSize: 1, pupilShape: 'round', eyelashStyle: 'natural',
  browAngle: 0, eyebrowColor: '', nosePosition: 0, noseShape: 'small',
  mouthWidth: 1, mouthPosition: 0, earPosition: 0, earShape: 'round',
  hairVolume: 1, hairFringe: 0.85, hairGradient: true, torsoLength: 1, footScale: 1,
  sleeveColor: '#17181d', collarColor: '#17181d', outlineWidth: 1,
  realismPreset: 'semi-realistic', skinDetail: 0.7, eyeRealism: 0.8, hairRealism: 0.72,
  facialDetail: 0.8, materialRoughness: 0.58, lightingIntensity: 1, outlineStrength: 0.35,
};

/** Material finishes (mirrors sceneKit.MATERIAL_FINISHES values). */
export const FIGURE_FINISHES: Record<string, { roughness: number; metalness: number }> = {
  matte: { roughness: 0.9, metalness: 0.0 },
  satin: { roughness: 0.55, metalness: 0.1 },
  glossy: { roughness: 0.25, metalness: 0.25 },
  metallic: { roughness: 0.35, metalness: 0.9 },
};

/**
 * Two-bone IK in the arm's frontal (XY) plane. The arm rests pointing down
 * (-Y); rotations are about Z. Target is clamped to reach, so the result is
 * always finite. Returns shoulder/elbow rotation.z angles in radians.
 */
export function solveTwoBoneIK(l1: number, l2: number, tx: number, ty: number) {
  const a = Math.max(0.01, Math.abs(l1));
  const b = Math.max(0.01, Math.abs(l2));
  const maxReach = a + b - 0.001;
  let dist = Math.hypot(tx, ty);
  let cx = tx;
  let cy = ty;
  if (dist > maxReach) { const k = maxReach / (dist || 1); cx *= k; cy *= k; dist = maxReach; }
  if (dist < Math.abs(a - b) + 0.001) dist = Math.abs(a - b) + 0.001;
  const targetAngle = Math.atan2(cx, -cy);
  const cosAlpha = Math.max(-1, Math.min(1, (a * a + dist * dist - b * b) / (2 * a * dist)));
  const alpha = Math.acos(cosAlpha);
  const cosInterior = Math.max(-1, Math.min(1, (a * a + b * b - dist * dist) / (2 * a * b)));
  const interior = Math.acos(cosInterior);
  return { shoulder: targetAngle - alpha, elbow: Math.PI - interior, reachable: Math.hypot(tx, ty) <= a + b };
}

let toonGradientCache: any = null;
function toonGradient(THREE: any) {
  if (!toonGradientCache) {
    const data = new Uint8Array([90, 150, 210, 255]);
    toonGradientCache = new THREE.DataTexture(data, 4, 1, THREE.RedFormat);
    toonGradientCache.minFilter = THREE.NearestFilter;
    toonGradientCache.magFilter = THREE.NearestFilter;
    toonGradientCache.generateMipmaps = false;
    toonGradientCache.needsUpdate = true;
  }
  return toonGradientCache;
}

const mat = (THREE: any, color: string, flat = true, finish?: string, tune?: { roughness?: number; metalness?: number; style?: string }) => {
  const style = (tune as any)?.style || 'flat';
  if (style === 'toon') return new THREE.MeshToonMaterial({ color, gradientMap: toonGradient(THREE) });
  const f = FIGURE_FINISHES[finish || ''] || FIGURE_FINISHES.matte;
  return new THREE.MeshStandardMaterial({
    color,
    roughness: tune?.roughness !== undefined ? tune.roughness : f.roughness,
    metalness: tune?.metalness !== undefined ? tune.metalness : f.metalness,
    flatShading: style === 'soft' ? false : flat,
  });
};

function limb(THREE: any, length: number, radius: number, color: string, finish?: string, tune?: { roughness?: number; metalness?: number }) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.82, radius, length, 10), mat(THREE, color, true, finish, tune));
  mesh.position.y = -length / 2;
  const pivot = new THREE.Group();
  pivot.add(mesh);
  return pivot;
}

/** Build a stylised figure from design params. Total height ≈ design.height. */
export function buildFigure(THREE: any, design: DesignParams): any {
  const d = { ...FALLBACK_DESIGN, ...design };
  if (d.figureStyle === 'anime') return buildAnimeFigure(THREE, d);
  const H = Math.max(1.1, Math.min(2.4, Number(d.height) || 1.75));
  const BUILD_MODS: Record<string, { breadth: number; hip: number; muscle: number; jaw: number }> = {
    neutral: { breadth: 1, hip: 1, muscle: 1, jaw: 1 },
    lean: { breadth: 0.94, hip: 0.96, muscle: 0.75, jaw: 0.98 },
    athletic: { breadth: 1.06, hip: 0.99, muscle: 1.35, jaw: 1.03 },
    feminine: { breadth: 0.92, hip: 1.08, muscle: 0.55, jaw: 0.9 },
    curvy: { breadth: 0.95, hip: 1.22, muscle: 0.8, jaw: 0.93 },
    heavy: { breadth: 1.12, hip: 1.1, muscle: 1.15, jaw: 1.05 },
  };
  const buildMod = BUILD_MODS[d.buildType || 'neutral'] || BUILD_MODS.neutral;
  const femF = (d.buildType === 'feminine' || d.buildType === 'curvy') ? 1 : 0; // feminine silhouette shaping
  const muscle = Math.max(0, Math.min(1, (Number(d.muscle) || 0) * buildMod.muscle));
  const bulk = (0.8 + (Math.max(1, Math.min(5, Number(d.build) || 3)) - 1) * 0.16) * (1 + muscle * 0.25);
  const figure = new THREE.Group();
  const finish = d.materialFinish || 'matte';
  const tuneNum = (v: any) => (v !== undefined && Number.isFinite(Number(v)) ? Math.max(0, Math.min(1, Number(v))) : undefined);
  const tune = { roughness: tuneNum(d.roughness), metalness: tuneNum(d.metalness), style: d.styleShader || 'flat' };
  // Realistic builder (default) uses PBR material factories; 'blocky' keeps the legacy
  // flat-shaded primitives exactly. Toon shader style always uses the mat() path.
  const R = d.figureStyle !== 'blocky';
  const pbr = R && (d.styleShader || 'flat') !== 'toon' && finish !== 'metallic';
  const fabricRough = tune.roughness ?? FIGURE_FINISHES[finish]?.roughness ?? 0.88;
  const skin = pbr ? skinMaterial(THREE, d.skinTone) : mat(THREE, d.skinTone, true, finish, tune);
  const top = pbr ? fabricMaterial(THREE, d.outfitColor, fabricRough) : mat(THREE, d.outfitColor, true, finish, tune);
  const bottom = pbr ? fabricMaterial(THREE, shade(d.outfitColor, -28), fabricRough) : mat(THREE, shade(d.outfitColor, -28), true, finish, tune);
  const hair = pbr ? hairMaterial(THREE, d.hairColor) : mat(THREE, d.hairColor, true, finish, tune);
  const accent = mat(THREE, d.accentColor, true, finish, tune);
  const headScale = Math.max(0.8, Math.min(1.3, Number(d.headScale) || 1));
  const breadth = Math.max(0.7, Math.min(1.45, (Number(d.breadth) || 1) * buildMod.breadth));
  const faceScale = (v: any) => Math.max(0.7, Math.min(1.4, Number(v) || 1));
  const noseScale = faceScale(d.noseSize) * (femF ? 0.8 : 1); const earScale = faceScale(d.earSize) * (femF ? 0.92 : 1);
  const jawWidth = faceScale(d.jawWidth) * buildMod.jaw; const chinScale = faceScale(d.chinLength); const eyeScale = faceScale(d.eyeScale);
  const armScale = Math.max(0.85, Math.min(1.15, Number(d.armLength) || 1));
  const legScale = Math.max(0.85, Math.min(1.15, Number(d.legLength) || 1));
  const bulkX = bulk * breadth;
  const hipScaleF = Math.max(0.7, Math.min(1.5, (Number(d.hipScale) || 1) * buildMod.hip));

  const legLen = H * (R ? 0.49 : 0.46) * legScale;
  const torsoLen = H * 0.3;
  const headR = H * (R ? 0.0667 : 0.075) * headScale; // realistic ≈7.5 heads tall

  // Legs (pivot at hip height) — bottom-style variants.
  const hipY = legLen;
  const legPivots: any[] = [];
  const bottomColorHex = d.bottomColor || shade(d.outfitColor, -28);
  const bottomMat = pbr ? fabricMaterial(THREE, bottomColorHex, fabricRough) : mat(THREE, bottomColorHex, true, finish, tune);
  const legRadius = 0.045 * H * bulk * (d.outfitBottom === 'leggings' ? 0.8 : d.outfitBottom === 'cargo' ? 1.12 : 1);
  const kneePivots: any[] = [];
  for (const side of [-1, 1]) {
    let leg: any;
    if (R) {
      leg = new THREE.Group();
      const thighLen = legLen * 0.52;
      const calfLen = legLen - thighLen;
      const bareLegs = d.outfitBottom === 'skirt' || d.outfitBottom === 'shorts';
      const thighMat = d.outfitBottom === 'shorts' ? bottomMat : (d.outfitBottom === 'skirt' ? skin : bottomMat);
      const calfMat = bareLegs ? skin : bottomMat;
      const thighR = legRadius * 1.18 * (femF ? 1.07 : 1);
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(thighR, thighR * 0.8, thighLen, 14), thighMat);
      thigh.position.y = -thighLen / 2;
      leg.add(thigh);
      const knee = new THREE.Group();
      knee.position.y = -thighLen;
      const kneeBall = new THREE.Mesh(new THREE.SphereGeometry(thighR * 0.78, 12, 10), calfMat);
      knee.add(kneeBall);
      if (!bareLegs) {
        for (let ri = 0; ri < 2; ri++) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(thighR * (0.84 - ri * 0.05), 0.0075 * H, 6, 16), bottomMat);
          ring.rotation.x = Math.PI / 2;
          ring.position.y = 0.014 * H + ri * 0.017 * H;
          knee.add(ring);
        }
      }
      const calf = new THREE.Mesh(new THREE.CylinderGeometry(thighR * 0.78, thighR * (femF ? 0.44 : 0.5), calfLen, 14), calfMat);
      calf.position.y = -calfLen / 2;
      knee.add(calf);
      const calfBulge = new THREE.Mesh(new THREE.SphereGeometry(thighR * 0.6, 12, 10), calfMat);
      calfBulge.scale.set(0.9, 1.5, 0.9);
      calfBulge.position.set(0, -calfLen * 0.24, -thighR * 0.2);
      knee.add(calfBulge);
      leg.add(knee);
      kneePivots.push(knee);
    } else if (d.outfitBottom === 'shorts') {
      leg = new THREE.Group();
      const thighLen = legLen * 0.45;
      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(legRadius * 0.85, legRadius, thighLen, 10), bottomMat);
      thigh.position.y = -thighLen / 2;
      const shin = new THREE.Mesh(new THREE.CylinderGeometry(legRadius * 0.7, legRadius * 0.82, legLen - thighLen, 10), skin);
      shin.position.y = -(thighLen + (legLen - thighLen) / 2);
      leg.add(thigh, shin);
    } else {
      leg = limb(THREE, legLen, legRadius, d.outfitBottom === 'skirt' ? d.skinTone : bottomColorHex, finish, tune);
    }
    leg.position.set(side * 0.055 * H * bulkX * hipScaleF, hipY, 0);
    if (d.outfitBottom === 'cargo') {
      if (R) {
        const pouchMat = pbr ? leatherMaterial(THREE, shade(bottomColorHex, -14)) : mat(THREE, shade(bottomColorHex, -18), true, finish, tune);
        const pouch = new THREE.Group();
        const pBody = new THREE.Mesh(new THREE.SphereGeometry(0.062 * H, 12, 10), pouchMat);
        pBody.scale.set(0.42, 0.95, 0.72);
        pouch.add(pBody);
        const flap = new THREE.Mesh(new THREE.BoxGeometry(0.03 * H, 0.055 * H, 0.095 * H), pouchMat);
        flap.position.set(side * 0.012 * H, 0.045 * H, 0);
        pouch.add(flap);
        const strap = new THREE.Mesh(new THREE.BoxGeometry(0.012 * H, 0.1 * H, 0.02 * H), pbr ? leatherMaterial(THREE, shade(bottomColorHex, -30)) : pouchMat);
        strap.position.set(side * 0.032 * H, 0.01 * H, 0);
        pouch.add(strap);
        pouch.position.set(side * (legRadius * 1.18 + 0.014 * H), -legLen * 0.34, 0);
        leg.add(pouch);
      } else {
        const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.028 * H, 0.11 * H, 0.07 * H), mat(THREE, shade(bottomColorHex, -18), true, finish, tune));
        pocket.position.set(side * (legRadius + 0.012 * H), -legLen * 0.38, 0);
        leg.add(pocket);
      }
    }
    // Footwear (parented to the leg pivot so stride animation carries it).
    const shoeStyle = d.shoeStyle || 'flats';
    const shoeMat = mat(THREE, d.shoeColor || '#23252c', true, finish, tune);
    const shoe = new THREE.Group();
    const soleH = shoeStyle === 'platform' ? 0.055 * H : shoeStyle === 'sneakers' ? 0.028 * H : 0.016 * H;
    const upperH = shoeStyle === 'boots' ? 0.05 * H : 0.038 * H;
    if (R) {
      const soleMatR = rubberMaterial(THREE, shade(d.shoeColor || '#23252c', -6));
      const upperMatR = pbr ? leatherMaterial(THREE, d.shoeColor || '#23252c') : shoeMat;
      const sole = new THREE.Mesh(new THREE.CylinderGeometry(0.054 * H, 0.057 * H, soleH, 16), soleMatR);
      sole.scale.set(0.76, 1, 1.58);
      sole.position.set(0, -legLen + soleH / 2, 0.03 * H);
      shoe.add(sole);
      const upperR = new THREE.Mesh(new THREE.SphereGeometry(0.054 * H, 16, 12), upperMatR);
      upperR.scale.set(0.72, 0.52, 1.52);
      upperR.position.set(0, -legLen + soleH + upperH * 0.32, 0.022 * H);
      shoe.add(upperR);
      const toe = new THREE.Mesh(new THREE.SphereGeometry(0.05 * H, 14, 10), upperMatR);
      toe.scale.set(0.7, 0.4, 0.85);
      toe.position.set(0, -legLen + soleH + upperH * 0.28, 0.088 * H);
      shoe.add(toe);
      const heel = new THREE.Mesh(new THREE.BoxGeometry(0.06 * H, soleH * 1.2, 0.042 * H), soleMatR);
      heel.position.set(0, -legLen + soleH * 0.42, -0.042 * H);
      shoe.add(heel);
      const laceMat = mat(THREE, shade(d.shoeColor || '#23252c', 60), true, finish, tune);
      for (let li = 0; li < 3; li++) {
        const lace = new THREE.Mesh(new THREE.BoxGeometry(0.048 * H, 0.005 * H, 0.012 * H), laceMat);
        lace.position.set(0, -legLen + soleH + upperH * (0.66 + li * 0.16), 0.058 * H - li * 0.018 * H);
        lace.rotation.x = -0.55;
        shoe.add(lace);
      }
      const tongue = new THREE.Mesh(new THREE.BoxGeometry(0.04 * H, 0.05 * H, 0.014 * H), upperMatR);
      tongue.position.set(0, -legLen + soleH + upperH * 1.02, -0.004 * H);
      tongue.rotation.x = 0.35;
      shoe.add(tongue);
    } else {
      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.075 * H, soleH, 0.16 * H), shoeStyle === 'sneakers' ? mat(THREE, '#e8e4da', false) : shoeMat);
      sole.position.set(0, -legLen + soleH / 2, 0.028 * H);
      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.068 * H, upperH, 0.14 * H), shoeMat);
      upper.position.set(0, -legLen + soleH + upperH / 2 - 0.004 * H, 0.02 * H);
      shoe.add(sole, upper);
    }
    if (shoeStyle === 'boots') {
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(legRadius * 1.05, legRadius * 1.12, 0.17 * H, 10), shoeMat);
      shaft.position.y = -legLen + 0.11 * H;
      shoe.add(shaft);
    }
    leg.add(shoe);
    figure.add(leg);
    legPivots.push(leg);
  }
  if (d.outfitBottom === 'skirt' && d.outfitTop !== 'dress' && d.outfitTop !== 'robe') {
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.098 * H * bulk * hipScaleF, 0.16 * H * bulk * hipScaleF, legLen * 0.55, 16, 1, true), bottom);
    skirt.position.y = hipY - legLen * 0.24;
    figure.add(skirt);
    const skirtHem = new THREE.Mesh(new THREE.TorusGeometry(0.16 * H * bulk * hipScaleF * 0.995, 0.008 * H, 6, 24), accent);
    skirtHem.rotation.x = Math.PI / 2;
    skirtHem.position.y = hipY - legLen * 0.24 - legLen * 0.275;
    figure.add(skirtHem);
  }

  // Torso — realistic: lathe profile (waist/chest/shoulder slope); blocky: tapered cylinder.
  let torso: any;
  if (R) {
    const profile: Array<[number, number]> = femF ? [
      // Feminine hourglass: hip flare, pinched waist, rounded bust, sloping shoulders.
      [0.001, 0], [0.066, 0.004], [0.088, 0.03], [0.09, 0.07], [0.068, 0.125], [0.069, 0.155], [0.086, 0.2], [0.095, 0.228], [0.089, 0.255], [0.07, 0.28], [0.044, 0.297], [0.001, 0.302],
    ] : [
      [0.001, 0], [0.062, 0.004], [0.082, 0.035], [0.083, 0.09], [0.079, 0.14], [0.092, 0.2], [0.097, 0.24], [0.091, 0.268], [0.074, 0.29], [0.046, 0.3], [0.001, 0.304],
    ];
    const lathePts = profile.map(([r, y]) => new THREE.Vector2(Math.max(0.001, r * H * bulk), y * H));
    torso = new THREE.Mesh(new THREE.LatheGeometry(lathePts, 22), top);
    torso.position.y = hipY;
    torso.scale.set(breadth, 1, 0.8);
    figure.add(torso);
    const pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.088 * H * bulk, 18, 12), bottomMat);
    pelvis.scale.set(breadth * hipScaleF * 1.02, 0.82, 0.9);
    pelvis.position.y = hipY + 0.016 * H;
    figure.add(pelvis);
  } else {
    torso = new THREE.Mesh(new THREE.CylinderGeometry(0.085 * H * bulk, 0.07 * H * bulk, torsoLen, 14), top);
    torso.position.y = hipY + torsoLen / 2;
    torso.scale.x = breadth;
    figure.add(torso);
  }
  const shouldersY = hipY + torsoLen;
  // Belt / accent band — realistic: leather band + metal buckle + loops.
  if (R) {
    const waistR = 0.084 * H * bulk;
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(waistR + 0.004 * H, waistR + 0.008 * H, H * 0.032, 22), pbr ? leatherMaterial(THREE, '#241f1b') : accent);
    belt.scale.set(breadth * hipScaleF, 1, 0.82);
    belt.position.y = hipY + 0.072 * H;
    figure.add(belt);
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.052 * H, 0.036 * H, 0.013 * H), pbr ? metalMaterial(THREE, d.accentColor, 0.38) : accent);
    buckle.position.set(0, hipY + 0.072 * H, waistR * 0.82 + 0.008 * H);
    figure.add(buckle);
    const loopMat = pbr ? leatherMaterial(THREE, '#1b1713') : accent;
    for (const ang of [0.8, 2.35, 3.9, 5.45]) {
      const loop = new THREE.Mesh(new THREE.BoxGeometry(0.014 * H, 0.042 * H, 0.01 * H), loopMat);
      const lx = Math.cos(ang) * waistR * breadth * hipScaleF;
      const lz = Math.sin(ang) * waistR * 0.82;
      loop.position.set(lx, hipY + 0.072 * H, lz);
      loop.rotation.y = -ang;
      figure.add(loop);
    }
  } else {
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.075 * H * bulk, 0.075 * H * bulk, H * 0.03, 14), accent);
    belt.position.y = hipY + H * 0.02;
    belt.scale.x = hipScaleF;
    figure.add(belt);
  }
  // Top-style variants (legacy tunic/shirt keep the plain torso).
  if (d.outfitTop === 'dress' || d.outfitTop === 'robe') {
    const gown = new THREE.Mesh(new THREE.CylinderGeometry(0.082 * H * bulk, 0.17 * H * bulk, legLen * 0.62, 18, 1, true), d.outfitTop === 'robe' ? mat(THREE, shade(d.outfitColor, -32), true, finish, tune) : top);
    gown.position.y = hipY - legLen * 0.18;
    figure.add(gown);
    const gownHem = new THREE.Mesh(new THREE.TorusGeometry(0.17 * H * bulk * 0.995, 0.009 * H, 6, 26), accent);
    gownHem.rotation.x = Math.PI / 2;
    gownHem.position.y = hipY - legLen * 0.18 - legLen * 0.31;
    figure.add(gownHem);
    if (d.outfitTop === 'dress') {
      const sash = new THREE.Mesh(new THREE.TorusGeometry(0.088 * H * bulk, 0.016 * H, 8, 22), accent);
      sash.rotation.x = Math.PI / 2;
      sash.scale.set(breadth, 1, 0.82);
      sash.position.y = hipY + H * 0.075;
      figure.add(sash);
      for (const side of [-1, 1]) {
        const wing = new THREE.Mesh(new THREE.ConeGeometry(0.026 * H, 0.05 * H, 10), accent);
        wing.scale.set(1, 1, 0.45);
        wing.position.set(side * 0.028 * H, shouldersY - H * 0.105, 0.075 * H * bulk);
        wing.rotation.z = side * (Math.PI / 2 - 0.35);
        wing.rotation.x = -0.25;
        figure.add(wing);
        const puff = new THREE.Mesh(new THREE.SphereGeometry(0.033 * H * bulk, 12, 10), top);
        puff.scale.set(1, 0.8, 1);
        puff.position.set(side * 0.115 * H * bulkX, shouldersY - H * 0.026, 0);
        figure.add(puff);
      }
      const knot = new THREE.Mesh(new THREE.SphereGeometry(0.014 * H, 10, 8), accent);
      knot.position.set(0, shouldersY - H * 0.105, 0.078 * H * bulk);
      figure.add(knot);
    } else {
      const robeCollar = new THREE.Mesh(new THREE.TorusGeometry(0.06 * H * bulk, 0.011 * H, 8, 18), mat(THREE, shade(d.bottomColor || d.accentColor, -14), true, finish, tune));
      robeCollar.rotation.x = Math.PI / 2 - 0.52;
      robeCollar.position.y = shouldersY - H * 0.026;
      figure.add(robeCollar);
    }
  }
  if (d.outfitTop === 'hoodie') {
    const hood = new THREE.Mesh(new THREE.SphereGeometry(0.095 * H * bulk, 12, 10), top);
    hood.scale.set(1.15, 0.8, 0.75);
    hood.position.set(0, shouldersY + H * 0.012, -0.075 * H);
    figure.add(hood);
    const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.11 * H * bulk, 0.07 * H, 0.02 * H), mat(THREE, shade(d.outfitColor, -14), true, finish, tune));
    pocket.position.set(0, hipY + torsoLen * 0.32, 0.082 * H * bulk);
    figure.add(pocket);
  }
  if (d.outfitTop === 'jacket') {
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.062 * H * bulk, 0.018 * H, 8, 18), mat(THREE, shade(d.outfitColor, -22), true, finish, tune));
    collar.rotation.x = Math.PI / 2 - 0.35;
    collar.position.y = shouldersY - H * 0.012;
    figure.add(collar);
    const zip = new THREE.Mesh(new THREE.BoxGeometry(0.014 * H, torsoLen * 0.92, 0.008 * H), accent);
    zip.position.set(0, hipY + torsoLen / 2, 0.088 * H * bulk);
    figure.add(zip);
  }
  if (d.outfitTop === 'armor') {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.15 * H * bulk, torsoLen * 0.62, 0.03 * H), accent);
    plate.position.set(0, hipY + torsoLen * 0.58, 0.078 * H * bulk);
    figure.add(plate);
    for (const side of [-1, 1]) {
      const pad = new THREE.Mesh(new THREE.SphereGeometry(0.048 * H * bulk, 10, 8), accent);
      pad.position.set(side * 0.105 * H * bulkX, shouldersY + H * 0.005, 0);
      pad.scale.y = 0.75;
      figure.add(pad);
    }
  }

  // Arms (two-bone: shoulder pivot -> elbow pivot -> forearm + hand)
  const armLen = H * 0.34 * armScale;
  const upperLen = armLen * 0.55;
  const foreLen = armLen - upperLen;
  const buildArm = (side: number) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * (R ? 0.115 : 0.105) * H * bulkX, shouldersY - H * 0.02, 0);
    const sleeveless = d.outfitTop === 'sleeveless' || d.outfitTop === 'dress';
    const upperMat = sleeveless ? skin : top;
    const foreMat = sleeveless || d.outfitTop === 'shirt' ? skin : top;
    if (R) {
      const delt = new THREE.Mesh(new THREE.SphereGeometry(0.03 * H * bulk * (femF ? 0.88 : 1), 14, 10), upperMat);
      delt.scale.set(1.05, 1.3, 1.05);
      delt.position.y = -0.006 * H;
      shoulder.add(delt);
      const upperR = new THREE.Mesh(new THREE.CylinderGeometry((femF ? 0.025 : 0.027) * H * bulk, (femF ? 0.031 : 0.034) * H * bulk, upperLen, 14), upperMat);
      upperR.position.y = -upperLen / 2;
      shoulder.add(upperR);
    } else {
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.03 * H * bulk, 0.034 * H * bulk, upperLen, 10), upperMat);
      upper.position.y = -upperLen / 2;
      shoulder.add(upper);
    }
    const elbow = new THREE.Group();
    elbow.position.y = -upperLen;
    shoulder.add(elbow);
    const handScaleF = Math.max(0.8, Math.min(1.3, Number(d.handScale) || 1));
    const gloveHex = (d as any).gloveColor || '#1c1e24';
    const handMat = (d.accessories || []).includes('gloves')
      ? (pbr ? leatherMaterial(THREE, gloveHex) : mat(THREE, gloveHex, true, finish, tune))
      : skin;
    if (R) {
      const elb = new THREE.Mesh(new THREE.SphereGeometry(0.026 * H * bulk, 12, 10), foreMat);
      elbow.add(elb);
      const foreR = new THREE.Mesh(new THREE.CylinderGeometry(0.019 * H * bulk, 0.027 * H * bulk, foreLen, 14), foreMat);
      foreR.position.y = -foreLen / 2;
      elbow.add(foreR);
      const wrist = new THREE.Mesh(new THREE.SphereGeometry(0.019 * H * bulk, 10, 8), handMat);
      wrist.position.y = -foreLen;
      elbow.add(wrist);
      const handG = new THREE.Group();
      handG.position.y = -foreLen - 0.014 * H;
      const palm = new THREE.Mesh(new THREE.SphereGeometry(0.034 * H * handScaleF, 12, 10), handMat);
      palm.scale.set(0.82, 1.05, 0.45);
      handG.add(palm);
      const fingerGeo = new THREE.CapsuleGeometry(0.0082 * H * handScaleF, 0.03 * H * handScaleF, 3, 8);
      for (let f = 0; f < 4; f++) {
        const finger = new THREE.Mesh(fingerGeo, handMat);
        finger.position.set((f - 1.5) * 0.0175 * H * handScaleF, -0.044 * H * handScaleF, 0.005 * H);
        finger.rotation.x = -0.38; // gentle curl
        handG.add(finger);
      }
      const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.009 * H * handScaleF, 0.024 * H * handScaleF, 3, 8), handMat);
      thumb.position.set(-side * 0.03 * H * handScaleF, -0.016 * H, 0.01 * H);
      thumb.rotation.z = side * 0.75;
      thumb.rotation.x = -0.3;
      handG.add(thumb);
      elbow.add(handG);
    } else {
      const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.025 * H * bulk, 0.03 * H * bulk, foreLen, 10), foreMat);
      fore.position.y = -foreLen / 2;
      elbow.add(fore);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.032 * H * handScaleF, 10, 8), handMat);
      hand.position.y = -foreLen;
      elbow.add(hand);
    }
    figure.add(shoulder);
    return { shoulder, elbow };
  };
  const armLa = buildArm(-1);
  const armRa = buildArm(1);
  const armL = armLa.shoulder;
  const armR = armRa.shoulder;

  if (R) {
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(headR * (femF ? 0.42 : 0.5), headR * (femF ? 0.54 : 0.64), H * 0.078, 14), skin);
    neck.position.y = shouldersY + H * 0.03;
    figure.add(neck);
    const traps = new THREE.Mesh(new THREE.SphereGeometry(0.07 * H * bulk, 16, 10), skin);
    traps.scale.set(breadth * 0.95, 0.24, 0.75);
    traps.position.set(0, shouldersY - H * 0.006, -0.032 * H);
    figure.add(traps);
  }

  // Head
  const neckY = shouldersY + H * (R ? 0.045 : 0.015);
  const head = new THREE.Group();
  head.position.y = neckY + headR * 0.95 - (femF ? headR * 0.12 : 0);
  let skullGeo: any;
  if (d.construction === 'box' && !R) {
    // Subdivided box spherified onto the same sphere the lat/long cranium uses:
    // identical surface + face layout, different (box-grid) quad flow.
    skullGeo = new THREE.BoxGeometry(headR * 2, headR * 2, headR * 2, 8, 8, 8);
    const posAttr = skullGeo.attributes.position;
    const tmpV = new THREE.Vector3();
    for (let i = 0; i < posAttr.count; i++) {
      tmpV.fromBufferAttribute(posAttr, i).normalize().multiplyScalar(headR);
      posAttr.setXYZ(i, tmpV.x, tmpV.y, tmpV.z);
    }
    skullGeo.computeVertexNormals();
  } else {
    skullGeo = new THREE.SphereGeometry(headR, 18, 14);
  }
  const skull = new THREE.Mesh(skullGeo, skin);
  skull.scale.y = 1.12;
  skull.scale.x = jawWidth;
  skull.userData.feature = 'skull';
  skull.userData.construction = (d.construction === 'box' && !R) ? 'box' : 'sphere';
  head.add(skull);
  if (femF) {
    // Egg-shaped feminine taper: pinch the lower cranium toward the chin
    // (smooth vertex displacement — no extra mesh, no visible seam).
    const taperPos = skullGeo.attributes.position;
    const pinchAmt = 0.3 * Math.max(0.75, Math.min(1.3, chinScale));
    for (let vi = 0; vi < taperPos.count; vi++) {
      const ty = Math.max(0, Math.min(1, -taperPos.getY(vi) / headR));
      const ss = ty * ty * (3 - 2 * ty);
      taperPos.setX(vi, taperPos.getX(vi) * (1 - pinchAmt * ss));
      taperPos.setZ(vi, taperPos.getZ(vi) * (1 - pinchAmt * 0.7 * ss));
    }
    skullGeo.computeVertexNormals();
  }
  // Eyes + brows + mouth, shaped by expression preset × intensity.
  const cl01 = (v: number) => Math.max(0, Math.min(1, v));
  const exprI = cl01(Number(d.expressionIntensity ?? 1));
  const SHAPES: Record<string, { browAng: number; browY: number; mouthW: number; mouthH: number; mouthRot: number; eyeY: number }> = {
    neutral: { browAng: 0, browY: 0, mouthW: 0.42, mouthH: 0.14, mouthRot: 0, eyeY: 1 },
    smile: { browAng: 0, browY: 0.05, mouthW: 0.56, mouthH: 0.13, mouthRot: 0, eyeY: 0.78 },
    happy: { browAng: 0, browY: 0.11, mouthW: 0.62, mouthH: 0.2, mouthRot: 0, eyeY: 0.55 },
    sad: { browAng: 0.5, browY: 0.04, mouthW: 0.4, mouthH: 0.13, mouthRot: 0, eyeY: 0.9 },
    angry: { browAng: -0.55, browY: -0.07, mouthW: 0.4, mouthH: 0.1, mouthRot: 0, eyeY: 0.62 },
    fierce: { browAng: -0.5, browY: -0.05, mouthW: 0.4, mouthH: 0.09, mouthRot: 0, eyeY: 0.66 },
    serious: { browAng: -0.12, browY: -0.03, mouthW: 0.38, mouthH: 0.1, mouthRot: 0, eyeY: 0.95 },
    surprised: { browAng: 0, browY: 0.15, mouthW: 0.22, mouthH: 0.22, mouthRot: 0, eyeY: 1.3 },
    confused: { browAng: 0.25, browY: 0.12, mouthW: 0.36, mouthH: 0.12, mouthRot: 0.18, eyeY: 1 },
    nervous: { browAng: 0.32, browY: 0.08, mouthW: 0.3, mouthH: 0.09, mouthRot: 0, eyeY: 1.08 },
  };
  const shp = SHAPES[d.expression] || SHAPES.neutral;
  const neu = SHAPES.neutral;
  const blend = (k: keyof typeof neu) => neu[k] + (shp[k] - neu[k]) * exprI;
  if (R) {
    // Realistic face: layered eyes (eyeball/iris/pupil/catchlight), sculpted nose,
    // lips, detailed ears. Expression preset still drives brows/mouth via shp/blend.
    const eyeSpacingFR = Math.max(0.8, Math.min(1.25, Number(d.eyeSpacing) || 1));
    const eyeShapeR: Record<string, [number, number]> = { round: [1, 1], almond: [1.3, 0.78], narrow: [1.12, 0.52], anime: [0.95, 1.28] };
    const isAnimeEye = (d.eyeShape || 'round') === 'anime';
    const [esxR, esyR] = eyeShapeR[d.eyeShape || 'round'] || [1, 1];
    const browThickR = Math.max(0.6, Math.min(1.6, Number(d.browThickness) || 1)) * (femF ? 0.72 : 1);
    const lipFR = Math.max(0.7, Math.min(1.5, Number(d.lipFullness) || 1));
    const browMatR = pbr ? hairMaterial(THREE, shade(d.hairColor, -25)) : mat(THREE, shade(d.hairColor, -20), true, finish, tune);
    const eyeballMat = pbr ? new THREE.MeshPhysicalMaterial({ color: '#f4efe6', roughness: 0.14, clearcoat: 1, clearcoatRoughness: 0.18 }) : mat(THREE, '#f5f1e8', false);
    const irisMat = pbr ? new THREE.MeshPhysicalMaterial({ color: new THREE.Color(d.eyeColor), roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.1 }) : mat(THREE, d.eyeColor, false);
    const pupilMat = pbr ? new THREE.MeshPhysicalMaterial({ color: '#0a0806', roughness: 0.15, clearcoat: 1 }) : mat(THREE, '#0a0806', false);
    const limbalMat = mat(THREE, '#241610', false);
    const catchMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const lashMat = mat(THREE, '#2b1c11', false);
    const eyeCapGeo = (radius: number, theta: number) => {
      const g = new THREE.SphereGeometry(radius, 20, 10, 0, Math.PI * 2, 0, theta);
      g.rotateX(Math.PI / 2);
      return g;
    };
    // Blink is applied to the whole eye group (sclera + iris + pupil + lids),
    // not just the eyeball: squashing the sclera alone left the iris/pupil
    // domes floating at full size over a collapsed white.
    const eyeGroupsR: any[] = [];
    const browMeshesR: any[] = [];
    const lidPivots: any[] = [];
    const erBase = headR * 0.115 * eyeScale * (femF ? 1.28 : 1);
    for (const side of [-1, 1]) {
      const er = erBase;
      const ex = side * headR * 0.37 * jawWidth * eyeSpacingFR * (femF ? 0.94 : 1);
      const ey = headR * (femF ? 0.03 : 0.1);
      const ez = headR * 0.805;
      const eyeGroup = new THREE.Group();
      eyeGroup.position.set(ex, ey, ez);
      const eyeScaleV = new THREE.Vector3(esxR, esyR * blend('eyeY'), 0.85);
      const eyeball = new THREE.Mesh(new THREE.SphereGeometry(er, 18, 14), eyeballMat);
      eyeball.scale.copy(eyeScaleV);
      eyeball.userData.feature = 'eye';
      eyeGroup.add(eyeball);
      eyeGroupsR.push(eyeGroup);
      const limbal = new THREE.Mesh(eyeCapGeo(er * 1.012, isAnimeEye ? 0.78 : 0.66), limbalMat);
      limbal.scale.copy(eyeScaleV);
      eyeGroup.add(limbal);
      const iris = new THREE.Mesh(eyeCapGeo(er * 1.02, isAnimeEye ? 0.7 : 0.58), irisMat);
      iris.scale.copy(eyeScaleV);
      iris.userData.feature = 'eye';
      eyeGroup.add(iris);
      const pupil = new THREE.Mesh(eyeCapGeo(er * 1.03, 0.3), pupilMat);
      pupil.scale.copy(eyeScaleV);
      eyeGroup.add(pupil);
      const catch1 = new THREE.Mesh(new THREE.SphereGeometry(er * 0.065, 8, 6), catchMat);
      catch1.position.set(-side * er * 0.28, er * 0.4, er * 0.82);
      if (isAnimeEye) catch1.scale.setScalar(1.45);
      eyeGroup.add(catch1);
      if (isAnimeEye) {
        const catch2 = new THREE.Mesh(new THREE.SphereGeometry(er * 0.04, 8, 6), catchMat);
        catch2.position.set(side * er * 0.32, -er * 0.38, er * 0.8);
        eyeGroup.add(catch2);
      }
      // Upper eyelid on a pivot (blink rotates it down); lower lid shelf.
      const lidPivot = new THREE.Group();
      lidPivot.rotation.x = LID_REST_X;
      // The studio render loop blinks lids either by sliding a shutter
      // (userData.openY, anime figure) or by rotating the lid shell down
      // over the eye (blinkMode 'rotate', realistic figure).
      lidPivot.userData.blinkMode = 'rotate';
      lidPivot.userData.restX = LID_REST_X;
      const lid = new THREE.Mesh(new THREE.SphereGeometry(er * 1.07, 16, 12), skin);
      lid.scale.set(esxR * 1.12, Math.max(0.28, esyR * (isAnimeEye ? 0.34 : 0.66)), 0.95);
      lid.position.set(0, er * (isAnimeEye ? 0.72 : 0.43), er * 0.1);
      lid.userData.feature = 'eye';
      lidPivot.add(lid);
      eyeGroup.add(lidPivot);
      lidPivots.push(lidPivot);
      const lowerLid = new THREE.Mesh(new THREE.SphereGeometry(er * 1.04, 14, 10), skin);
      lowerLid.scale.set(esxR * 1.08, 0.3, 0.8);
      lowerLid.position.set(0, -er * (isAnimeEye ? 0.98 : 0.72), er * 0.42);
      eyeGroup.add(lowerLid);
      const lash = new THREE.Mesh(new THREE.TorusGeometry(er * 0.94, er * (isAnimeEye ? 0.052 : 0.032), 6, 20, Math.PI * 0.95), lashMat);
      lash.scale.set(esxR, Math.max(0.45, esyR), 1);
      lash.position.set(0, er * 0.06, er * 0.62);
      lash.rotation.z = Math.PI * 0.525;
      eyeGroup.add(lash);
      head.add(eyeGroup);
      // Brow: tapered capsule hugging the brow ridge.
      const brow = new THREE.Mesh(new THREE.CapsuleGeometry(headR * 0.03 * browThickR, headR * 0.2, 3, 8), browMatR);
      brow.position.set(side * headR * 0.38 * jawWidth * eyeSpacingFR, headR * ((femF ? 0.47 : 0.42) + blend('browY')), headR * 0.87);
      brow.rotation.z = Math.PI / 2 - side * blend('browAng') * (d.expression === 'confused' && side === 1 ? 0.25 : 1) - side * 0.06;
      brow.rotation.x = -0.3;
      brow.scale.set(1, 1, 0.55);
      brow.userData.feature = 'brow';
      head.add(brow);
      browMeshesR.push(brow);
    }
    // Cheekbones: gentle masses under the eyes.
    for (const side of [-1, 1]) {
      const cheek = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.26, 12, 10), skin);
      cheek.position.set(side * headR * 0.52 * jawWidth, -headR * 0.22, headR * 0.55);
      cheek.scale.set(0.9, 0.8, 0.55);
      cheek.userData.feature = 'jaw';
      head.add(cheek);
    }
    // Blush: soft translucent cheek discs (anime-style emphasis, slider-driven).
    const blushAmt = Math.max(0, Math.min(1, Number(d.blush) || 0));
    if (blushAmt > 0.02) {
      const blushMat = new THREE.MeshStandardMaterial({ color: '#f0857a', roughness: 0.85, transparent: true, opacity: 0.52 * blushAmt, depthWrite: false });
      for (const side of [-1, 1]) {
        const blushDisc = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.17, 12, 10), blushMat);
        blushDisc.position.set(side * headR * 0.56 * jawWidth, -headR * 0.3, headR * 0.74);
        blushDisc.scale.set(1, 0.62, 0.3);
        blushDisc.rotation.y = side * 0.55;
        blushDisc.userData.feature = 'blush';
        head.add(blushDisc);
      }
    }
    // Sculpted nose: bridge + tip + base + nostrils (scaled by the nose-size slider).
    const noseParts: any[] = [];
    const bridge = new THREE.Mesh(new THREE.CapsuleGeometry(headR * (femF ? 0.05 : 0.07) * noseScale, headR * (femF ? 0.22 : 0.3) * noseScale, 3, 10), skin);
    bridge.position.set(0, headR * 0.1, headR * 0.99);
    bridge.rotation.x = 0.25;
    bridge.scale.set(0.85, 1, 0.75);
    noseParts.push(bridge);
    const tipN = new THREE.Mesh(new THREE.SphereGeometry(headR * (femF ? 0.08 : 0.1) * noseScale, 12, 10), skin);
    tipN.position.set(0, -headR * 0.24, headR * 1.03);
    tipN.scale.set(1, 0.85, 0.95);
    noseParts.push(tipN);
    const baseN = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.16 * noseScale, 12, 10), skin);
    baseN.position.set(0, -headR * 0.36, headR * 0.94);
    baseN.scale.set(1.3, 0.62, 0.8);
    noseParts.push(baseN);
    const nostrilMat = mat(THREE, shade(d.skinTone, -95), false);
    for (const side of [-1, 1]) {
      const nostril = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.04 * noseScale, 8, 6), nostrilMat);
      nostril.position.set(side * headR * 0.09 * noseScale, -headR * 0.41, headR * 0.98);
      nostril.scale.set(1, 0.45, 0.6);
      noseParts.push(nostril);
    }
    noseParts.forEach(n => { n.userData.feature = 'nose'; head.add(n); });
    // Lips: fuller geometry driven by lip-fullness slider + expression width.
    const lipColorHex = '#' + new THREE.Color(d.skinTone).lerp(new THREE.Color('#a2503c'), 0.7).getHexString();
    const lipMat = pbr ? new THREE.MeshPhysicalMaterial({ color: lipColorHex, roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.5 }) : mat(THREE, lipColorHex, false);
    const mouthDarkMat = mat(THREE, '#3d231a', false);
    const mouthGroup = new THREE.Group();
    mouthGroup.position.set(0, -headR * 0.59, headR * 1.0);
    mouthGroup.userData.feature = 'mouth';
    const mouthWScale = (blend('mouthW') / 0.42) * lipFR * (femF ? 0.88 : 1);
    const isArcExpr = (d.expression === 'smile' || d.expression === 'happy' || d.expression === 'sad') && exprI > 0.35;
    if (isArcExpr) {
      const arc = new THREE.Mesh(new THREE.TorusGeometry(headR * (femF ? 0.18 : 0.24) * lipFR, headR * (femF ? 0.033 : 0.042) * lipFR, 8, 20, Math.PI), lipMat);
      arc.rotation.z = d.expression === 'sad' ? 0 : Math.PI;
      if (d.expression === 'happy') arc.scale.set(1.15, 1.25, 1);
      arc.position.set(0, headR * 0.1, headR * 0.05);
      mouthGroup.add(arc);
      const lowLipA = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.12 * lipFR, 12, 10), lipMat);
      lowLipA.scale.set(1.4 * mouthWScale, femF ? 0.38 : 0.5, 0.55);
      lowLipA.position.set(0, -headR * 0.07, headR * 0.04);
      mouthGroup.add(lowLipA);
    } else {
      const upLip = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.145 * lipFR, 14, 10), lipMat);
      upLip.scale.set(2.0 * mouthWScale, 0.5, 0.55);
      upLip.position.set(0, headR * 0.045, headR * 0.05);
      mouthGroup.add(upLip);
      const lowLip = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.14 * lipFR, 14, 10), lipMat);
      lowLip.scale.set(1.85 * mouthWScale, 0.62, 0.6);
      lowLip.position.set(0, -headR * 0.055, headR * 0.055);
      mouthGroup.add(lowLip);
      const lineH = Math.max(0.006, blend('mouthH') * headR * 0.1);
      const mouthLine = new THREE.Mesh(new THREE.BoxGeometry(headR * 0.52 * mouthWScale, lineH, headR * 0.05), mouthDarkMat);
      mouthLine.position.set(0, -headR * 0.005, headR * 0.075);
      mouthLine.rotation.z = blend('mouthRot');
      mouthGroup.add(mouthLine);
      const cavity = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.1, 12, 10), mouthDarkMat);
      const openAmt = Math.max(0, blend('mouthH') - 0.16);
      cavity.scale.set(1.1 * mouthWScale, 0.22 + openAmt * 3.2, 0.4);
      cavity.position.set(0, -headR * 0.01, headR * 0.04);
      mouthGroup.add(cavity);
    }
    head.add(mouthGroup);
    // Detailed ears: outer shell + helix rim.
    const earMatInner = pbr ? skinMaterial(THREE, shade(d.skinTone, -14)) : skin;
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.2 * earScale, 12, 10), skin);
      ear.position.set(side * headR * (femF ? 0.95 : 1.0) * jawWidth, -headR * 0.02, 0);
      ear.scale.set(0.5, 1.05, 0.72);
      ear.userData.feature = 'ear';
      head.add(ear);
      const helix = new THREE.Mesh(new THREE.TorusGeometry(headR * 0.125 * earScale, headR * 0.035, 6, 14), earMatInner);
      helix.position.set(side * headR * 1.06 * jawWidth, headR * 0.0, headR * 0.02);
      helix.rotation.y = Math.PI / 2;
      helix.scale.set(1, 1.25, 0.7);
      head.add(helix);
    }
    figure.userData.faceParts = { eyes: eyeGroupsR, brows: browMeshesR, mouth: mouthGroup, eyelids: lidPivots, eyeBaseY: eyeGroupsR.map(e => e.scale.y) };
  } else {
  const eyeMat = mat(THREE, d.eyeColor, false, finish, tune);
  const eyeSpacingF = Math.max(0.8, Math.min(1.25, Number(d.eyeSpacing) || 1));
  const eyeShapeScale: Record<string, [number, number]> = { round: [1, 1], almond: [1.3, 0.75], narrow: [1.1, 0.5] };
  const [esx, esy] = eyeShapeScale[d.eyeShape || 'round'] || [1, 1];
  const eyeMeshes: any[] = [];
  const browMeshes: any[] = [];
  const browThick = Math.max(0.6, Math.min(1.6, Number(d.browThickness) || 1));
  const browMat = mat(THREE, d.hairColor === '#3a2a1c' ? '#2a1e14' : d.hairColor, true, finish, tune);
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.115 * eyeScale, 10, 8), eyeMat);
    eye.position.set(side * headR * 0.36 * jawWidth * eyeSpacingF, headR * 0.08, headR * 0.92);
    eye.scale.set(esx, esy * blend('eyeY'), 0.7);
    eye.userData.feature = 'eye';
    head.add(eye);
    eyeMeshes.push(eye);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(headR * 0.34, headR * 0.07 * browThick, headR * 0.05), browMat);
    brow.position.set(side * headR * 0.36 * jawWidth * eyeSpacingF, headR * (0.36 + blend('browY')), headR * 0.95);
    brow.rotation.z = -side * blend('browAng') * (d.expression === 'confused' && side === 1 ? 0.25 : 1);
    brow.userData.feature = 'brow';
    head.add(brow);
    browMeshes.push(brow);
  }
  const lipF = Math.max(0.7, Math.min(1.5, Number(d.lipFullness) || 1));
  // Mouth topology presets: a soft · b defined · c stylized-minimal · d anime-simple.
  // They scale the arc/line geometry; the expression preset still drives shape + intensity.
  const mouthMod: Record<string, { w: number; tube: number; h: number; y: number; color: string }> = {
    a: { w: 1, tube: 1, h: 1, y: 0, color: '#7c4a3a' },
    b: { w: 1.05, tube: 1.55, h: 1.15, y: 0, color: '#8a4636' },
    c: { w: 0.92, tube: 0.5, h: 0.55, y: 0.015, color: '#6e3f30' },
    d: { w: 0.62, tube: 0.85, h: 0.8, y: 0.05, color: '#96604c' },
  };
  const mm = mouthMod[d.mouthTopology || 'a'] || mouthMod.a;
  let mouth: any;
  if ((d.expression === 'smile' || d.expression === 'happy' || d.expression === 'sad') && exprI > 0.35) {
    mouth = new THREE.Mesh(new THREE.TorusGeometry(headR * 0.3 * lipF * mm.w, headR * 0.045 * lipF * mm.tube, 8, 20, Math.PI), mat(THREE, mm.color, false));
    mouth.rotation.z = d.expression === 'sad' ? 0 : Math.PI;
    if (d.expression === 'happy') mouth.scale.set(1.15, 1.25, 1);
    mouth.position.set(0, -headR * 0.38 + headR * mm.y, headR * 0.93);
  } else {
    mouth = new THREE.Mesh(
      new THREE.BoxGeometry(headR * blend('mouthW') * lipF * mm.w, headR * blend('mouthH') * (0.75 + 0.25 * lipF) * mm.h, headR * 0.06),
      mat(THREE, mm.color, false),
    );
    mouth.rotation.z = blend('mouthRot');
    mouth.position.set(0, -headR * 0.42 + headR * mm.y, headR * 0.94);
  }
  mouth.userData.feature = 'mouth';
  mouth.userData.topology = d.mouthTopology || 'a';
  head.add(mouth);
  figure.userData.faceParts = { eyes: eyeMeshes, brows: browMeshes, mouth, eyeBaseY: eyeMeshes.map(e => e.scale.y) };
  // Facial proportions (Evolution S2): nose, ears, jaw mass, chin.
  // Nose topology presets: a soft (small cone) · b defined (bridge + tip) ·
  // c stylized-minimal (tiny nub) · d anime-simple (small wedge).
  const noseTopo = d.noseTopology || 'a';
  if (noseTopo === 'b') {
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(headR * 0.11, headR * 0.42 * noseScale, headR * 0.07), skin);
    bridge.position.set(0, headR * 0.16, headR * 0.9);
    bridge.rotation.x = 0.18;
    bridge.userData.feature = 'nose';
    head.add(bridge);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(headR * 0.13 * noseScale, headR * 0.4 * noseScale, 8), skin);
    tip.rotation.x = Math.PI / 2;
    tip.position.set(0, -headR * 0.1, headR * (0.9 + 0.13 * noseScale));
    tip.userData.feature = 'nose';
    head.add(tip);
  } else if (noseTopo === 'c') {
    const nub = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.1 * noseScale, 8, 6), skin);
    nub.scale.set(0.8, 0.62, 0.7);
    nub.position.set(0, -headR * 0.07, headR * 0.94);
    nub.userData.feature = 'nose';
    head.add(nub);
  } else if (noseTopo === 'd') {
    const wedge = new THREE.Mesh(new THREE.ConeGeometry(headR * 0.11 * noseScale, headR * 0.24 * noseScale, 6), skin);
    wedge.rotation.x = Math.PI / 2;
    wedge.scale.set(1, 1, 0.6);
    wedge.position.set(0, -headR * 0.08, headR * (0.9 + 0.08 * noseScale));
    wedge.userData.feature = 'nose';
    head.add(wedge);
  } else {
    const nose = new THREE.Mesh(new THREE.ConeGeometry(headR * 0.14 * noseScale, headR * 0.34 * noseScale, 8), skin);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, -headR * 0.08, headR * (0.9 + 0.12 * noseScale));
    nose.userData.feature = 'nose';
    head.add(nose);
  }
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.16 * earScale, 8, 8), skin);
    ear.position.set(side * headR * 0.98 * jawWidth, headR * 0.02, 0);
    ear.scale.set(0.55, 1, 0.8);
    ear.userData.feature = 'ear';
    head.add(ear);
  }
  }
  const cheekF = Math.max(0.8, Math.min(1.3, Number(d.cheekFullness) || 1));
  const jaw = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.62, 12, 10), skin);
  jaw.position.set(0, -headR * 0.52, headR * 0.38);
  jaw.scale.set(jawWidth * cheekF, chinScale * 0.8, cheekF);
  jaw.userData.feature = 'jaw';
  head.add(jaw);
  const chin = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.2 * chinScale, 8, 8), skin);
  chin.position.set(0, -headR * (0.72 + 0.1 * chinScale), headR * 0.62);
  chin.userData.feature = 'jaw';
  head.add(chin);

  // Hair
  addHair(THREE, head, d, headR, hair, R);
  figure.userData.hairMotion = head.userData.hairMotion || [];
  // Accessories
  addAccessories(THREE, head, figure, armR, armRa.elbow, d, headR, accent, H, shouldersY, pbr);
  figure.add(head);

  // Named joint pivots (rig) — consumed by pose editing, IK and procedural animation.
  figure.userData.joints = {
    shoulderL: armL, elbowL: armLa.elbow, shoulderR: armR, elbowR: armRa.elbow,
    legL: legPivots[0], legR: legPivots[1], head,
    ...(R ? { kneeL: kneePivots[0], kneeR: kneePivots[1] } : {}),
  };
  figure.userData.armSegments = { upperLen, foreLen, armLen };

  // Pose adjustments
  applyPose(figure, armL, armR, d.pose, H, figure.userData.joints, d);

  // Subdivision preview (levels 1-3): midpoint-subdivide every mesh geometry
  // (welded, indexed, smooth normals) — a smoothed preview of the low-poly
  // base mesh, honestly tessellation rather than a Catmull-Clark surface.
  const subdivLevel = Math.max(0, Math.min(3, Math.round(Number(d.subdivisionLevel) || 0)));
  if (subdivLevel > 0) {
    let triBudget = 900000;
    figure.traverse((node: any) => {
      if (!node.isMesh || !node.geometry || triBudget <= 0) return;
      const src = node.geometry.index ? node.geometry : node.geometry;
      const triCount = (src.index ? src.index.count : src.attributes.position.count) / 3;
      const factor = Math.pow(4, subdivLevel);
      if (triCount * factor > triBudget) return;
      triBudget -= triCount * factor;
      let geo = node.geometry;
      for (let i = 0; i < subdivLevel; i++) geo = subdivideOnce(THREE, geo);
      node.geometry = geo;
    });
  }

  // Toon outline (inverted hull), tagged so exporters/inspector can strip it.
  if ((d.styleShader || 'flat') === 'toon' && d.styleOutline) {
    const outlines: any[] = [];
    figure.traverse((node: any) => { if (node.isMesh && node.geometry) outlines.push(node); });
    // Outline strength drives the hull inflation (it used to be ignored here, so
    // the slider behaved as an on/off switch on the realistic figure).
    const hullScale = 1.005 + Math.max(0, Math.min(1, Number(d.outlineStrength ?? 0.35))) * 0.05;
    for (const mesh of outlines) {
      const hull = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ color: 0x14151a, side: THREE.BackSide }));
      hull.scale.setScalar(hullScale);
      hull.userData.noExport = true;
      hull.userData.outline = true;
      hull.raycast = () => {};
      mesh.add(hull);
    }
  }
  return figure;
}

/** One midpoint-subdivision pass over an indexed BufferGeometry (shared edge
 * midpoints stay welded, so normals remain smooth). Position/normal/uv are
 * interpolated; other attributes are dropped (figure materials don't use them). */
function subdivideOnce(THREE: any, geometry: any) {
  const pos = geometry.attributes.position;
  const idx = geometry.index ? geometry.index.array : null;
  const triCount = Math.floor((idx ? idx.length : pos.count) / 3);
  const get = (i: number) => ({ x: pos.getX(i), y: pos.getY(i), z: pos.getZ(i) });
  const positions: number[] = [];
  const vertIndex = new Map<string, number>();
  const vertId = (p: { x: number; y: number; z: number }) => {
    const key = `${p.x.toFixed(5)},${p.y.toFixed(5)},${p.z.toFixed(5)}`;
    const hit = vertIndex.get(key);
    if (hit !== undefined) return hit;
    const id = positions.length / 3;
    positions.push(p.x, p.y, p.z);
    vertIndex.set(key, id);
    return id;
  };
  const midCache = new Map<string, number>();
  const midId = (a: number, b: number) => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    const hit = midCache.get(key);
    if (hit !== undefined) return hit;
    const pa = get(a), pb = get(b);
    const id = vertId({ x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2, z: (pa.z + pb.z) / 2 });
    midCache.set(key, id);
    return id;
  };
  const indices: number[] = [];
  for (let t = 0; t < triCount; t++) {
    const a = idx ? idx[t * 3] : t * 3;
    const b = idx ? idx[t * 3 + 1] : t * 3 + 1;
    const c = idx ? idx[t * 3 + 2] : t * 3 + 2;
    const va = vertId(get(a)), vb = vertId(get(b)), vc = vertId(get(c));
    const ab = midId(a, b), bc = midId(b, c), ca = midId(c, a);
    indices.push(va, ab, ca, ab, vb, bc, bc, vc, ca, ca, bc, ab);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setIndex(indices);
  out.computeVertexNormals();
  return out;
}

function addHair(THREE: any, head: any, d: DesignParams, headR: number, hair: any, realistic: boolean = false) {
  if (d.hairStyle === 'bald') return;
  if (realistic) {
    // Realistic hair: swept-back cap with vertex-lifted hairline + tousled spike
    // clumps (the character's signature spiky style). Styles reuse the same cap.
    const lenR = Math.max(0.5, Math.min(1.8, Number(d.hairLength) || 1));
    let seed = 987654321;
    const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const hpOn = (d.accessories || []).includes('headphones');
    const hairParts: any[] = []; // static hair geometry, merged into one mesh below
    const hairMotion: any[] = []; // sway pivots (ponytail, falls, ...) driven by the studio idle loop
    const style = d.hairStyle;
    const capThetaR = style === 'buzz' ? 0.4 : style === 'mohawk' ? 0.3 : style === 'long' || style === 'bob' || style === 'hime' ? 0.58 : 0.5;
    const capGeo = new THREE.SphereGeometry(headR * 1.04, 22, 16, 0, Math.PI * 2, 0, Math.PI * capThetaR);
    // Lift the front hairline up/back so the face stays open (fixes low-fringe look).
    const posA = capGeo.attributes.position;
    const liftAmt = (style === 'bob' ? 0.3 : style === 'hime' ? 0.22 : 0.62) * (d.bangs ? 0.45 : 1);
    for (let vi = 0; vi < posA.count; vi++) {
      const vx = posA.getX(vi), vy = posA.getY(vi), vz = posA.getZ(vi);
      if (vz > 0) {
        const t = Math.min(1, vz / (headR * 1.04));
        const lift = t * t * liftAmt * headR;
        posA.setY(vi, vy + (vy < headR * 0.45 ? lift : lift * 0.35));
      }
    }
    capGeo.computeVertexNormals();
    const capR = new THREE.Mesh(capGeo, hair);
    capR.position.y = headR * 0.14;
    capR.scale.set(1.02, 1.12, 1.02);
    capR.rotation.x = -0.1;
    hairParts.push(capR);
    if (d.hairHighlight) {
      const hi = new THREE.Mesh(new THREE.SphereGeometry(headR * 1.065, 18, 12, 0, Math.PI * 2, 0, Math.PI * capThetaR * 0.55), mat(THREE, d.hairHighlight, true, d.materialFinish as string));
      hi.position.y = headR * 0.16;
      hi.scale.set(1.02, 1.12, 1.02);
      hi.rotation.x = -0.1;
      head.add(hi);
    }
    const spike = (basePos: any, dirIn: any, lenMul: number, thickMul = 1) => {
      const dir = dirIn.clone().normalize();
      const len = headR * (0.2 + rnd() * 0.13) * lenMul;
      const geo = new THREE.ConeGeometry(headR * (0.115 + rnd() * 0.04) * thickMul, len, 7);
      geo.translate(0, len / 2, 0);
      const m = new THREE.Mesh(geo, hair);
      m.position.copy(basePos).addScaledVector(dir, -headR * 0.07);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      m.rotateX((rnd() - 0.5) * 0.22);
      m.rotateZ((rnd() - 0.5) * 0.22);
      hairParts.push(m);
      return m;
    };
    const surfPoint = (dir: any) => new THREE.Vector3(dir.x * headR * 1.0, headR * 0.14 + dir.y * headR * 1.14, dir.z * headR * 1.0);
    if (style === 'mohawk') {
      for (let i = 0; i < 8; i++) {
        const t = i / 7;
        const ang = -0.9 + t * 1.9; // front-top to back-top arc
        const dir = new THREE.Vector3(0, Math.cos(ang), Math.sin(ang) * -1 + (t < 0.5 ? 0.55 : -0.2)).normalize();
        const fin = spike(surfPoint(new THREE.Vector3(0, 1, dir.z * 0.9)), dir, 1.35 * lenR, 1.15);
        fin.scale.x = 0.42;
      }
    } else if (style !== 'buzz' && style !== 'bob' && style !== 'hime') {
      const count = style === 'layered' ? 30 : style === 'curly' ? 0 : ['ponytail', 'twintails', 'bun', 'long', 'braid'].includes(style) ? 10 : 24;
      for (let i = 0; i < count; i++) {
        let dir = new THREE.Vector3(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
        let guard = 0;
        while ((dir.y < 0.3 || (dir.z > 0.4 && dir.y < 0.66)) && guard++ < 12) {
          dir = new THREE.Vector3(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
        }
        dir.normalize();
        let lenMul = (0.55 + 0.45 * Math.max(0, dir.y)) * (style === 'layered' ? 1.25 : 1) * lenR * (['ponytail', 'twintails', 'bun', 'long', 'braid'].includes(style) ? 0.62 : 1);
        if (hpOn && Math.abs(dir.z) < 0.35 && dir.y > 0.6) lenMul *= 0.3; // band presses spikes flat
        spike(surfPoint(dir), dir, lenMul);
      }
      // Tousled fringe: spikes swept up-forward at the hairline + sideburns.
      for (const fx of [-0.45, -0.18, 0.12, 0.42]) {
        const dir = new THREE.Vector3(fx, 0.75, 0.66).normalize();
        spike(surfPoint(new THREE.Vector3(fx * 0.8, 0.62, 0.75)), dir, 0.7 * lenR);
      }
      for (const side of [-1, 1]) {
        const sb = new THREE.Mesh(new THREE.ConeGeometry(headR * 0.09, headR * 0.18 * lenR, 5), hair);
        sb.position.set(side * headR * 0.92, headR * 0.28, headR * 0.24);
        sb.rotation.x = Math.PI + 0.35;
        sb.rotation.z = side * 0.2;
        hairParts.push(sb);
      }
    }
    if (style === 'curly') {
      for (let i = 0; i < 18; i++) {
        let dir = new THREE.Vector3(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
        let guard = 0;
        while ((dir.y < 0.05 || (dir.z > 0.5 && dir.y < 0.55)) && guard++ < 12) dir = new THREE.Vector3(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
        dir.normalize();
        const puff = new THREE.Mesh(new THREE.SphereGeometry(headR * (0.15 + rnd() * 0.07), 10, 8), hair);
        puff.position.copy(surfPoint(dir)).addScaledVector(dir, headR * 0.02);
        puff.scale.set(1, 0.85, 1);
        hairParts.push(puff);
      }
    }
    if (style === 'long' || style === 'layered') {
      const bridgeFall = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.92, 14, 10), hair);
      bridgeFall.scale.set(1.0, 1.02, 0.78);
      bridgeFall.position.set(0, -headR * 0.2, -headR * 0.4);
      hairParts.push(bridgeFall);
      // Tapered back panel on a sway pivot (replaces the old ellipsoid slab).
      const fallPivot = new THREE.Group();
      fallPivot.position.set(0, headR * 0.55, -headR * 0.55);
      const fallLen = headR * 2.0 * lenR;
      const fall = new THREE.Mesh(new THREE.CylinderGeometry(headR * 0.58, headR * 0.3, fallLen, 14), hair);
      fall.scale.set(1.3, 1, 0.52);
      fall.position.set(0, -fallLen / 2 + headR * 0.1, -headR * 0.12);
      fallPivot.add(fall);
      head.add(fallPivot);
      hairMotion.push({ obj: fallPivot, phase: 0.4, amp: 0.045, freq: 2.1, baseX: 0, baseZ: 0 });
      // Front side locks falling over the shoulders.
      for (const side of [-1, 1]) {
        const lockLen = headR * (style === 'long' ? 1.7 : 1.1) * lenR;
        const lock = new THREE.Mesh(new THREE.CylinderGeometry(headR * 0.2, headR * 0.11, lockLen, 10), hair);
        lock.scale.set(1, 1, 0.55);
        lock.position.set(side * headR * 0.82, headR * 0.32 - lockLen / 2, headR * 0.52);
        lock.rotation.z = -side * 0.08;
        hairParts.push(lock);
      }
    }
    if (style === 'hime') {
      // Hime cut: blunt curved fringe + long straight side locks + back panel.
      const fringe = new THREE.Mesh(new THREE.SphereGeometry(headR * 1.05, 20, 8, Math.PI / 2 - 1.12, 2.24, 0.5, 0.6), hair);
      fringe.scale.set(1.02, 1.12, 1.02);
      fringe.position.y = headR * 0.14;
      fringe.rotation.x = -0.1;
      hairParts.push(fringe);
      for (const side of [-1, 1]) {
        const lockLen = headR * 2.1 * lenR;
        const lock = new THREE.Mesh(new THREE.CylinderGeometry(headR * 0.24, headR * 0.16, lockLen, 10), hair);
        lock.scale.set(1, 1, 0.6);
        lock.position.set(side * headR * 0.9, headR * 0.42 - lockLen / 2, headR * 0.3);
        hairParts.push(lock);
      }
      const backPivot = new THREE.Group();
      backPivot.position.set(0, headR * 0.5, -headR * 0.5);
      const backLen = headR * 2.3 * lenR;
      const backPanel = new THREE.Mesh(new THREE.CylinderGeometry(headR * 0.66, headR * 0.4, backLen, 14), hair);
      backPanel.scale.set(1.25, 1, 0.5);
      backPanel.position.set(0, -backLen / 2 + headR * 0.05, -headR * 0.18);
      backPivot.add(backPanel);
      head.add(backPivot);
      hairMotion.push({ obj: backPivot, phase: 0.2, amp: 0.04, freq: 1.9, baseX: 0, baseZ: 0 });
    }
    if (d.bangs && !['buzz', 'mohawk', 'bob', 'hime', 'curly', 'bald'].includes(style)) {
      // Curved fringe shell following the forehead (replaces the old box fringe).
      const fringe = new THREE.Mesh(new THREE.SphereGeometry(headR * 1.05, 20, 8, Math.PI / 2 - 1.08, 2.16, 0.5, 0.65), hair);
      fringe.scale.set(1.02, 1.12, 1.02);
      fringe.position.y = headR * 0.14;
      fringe.rotation.x = -0.1;
      hairParts.push(fringe);
    }
    if (style === 'bob') {
      for (const side of [-1, 1]) {
        const panel = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.55, 12, 10), hair);
        panel.scale.set(0.45, 1.35, 1.0);
        panel.position.set(side * headR * 0.88, -headR * 0.3, headR * 0.05);
        hairParts.push(panel);
      }
      const backBob = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.95, 14, 10), hair);
      backBob.scale.set(1.05, 1.15, 0.85);
      backBob.position.set(0, -headR * 0.25, -headR * 0.35);
      hairParts.push(backBob);
    }
    const tailRun = (from: any, to: any, r0: number, r1: number, n: number, pivot?: any) => {
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0 : i / (n - 1);
        const seg = new THREE.Mesh(new THREE.SphereGeometry(headR * (r0 + (r1 - r0) * t), 10, 8), hair);
        seg.position.lerpVectors(from, to, t);
        seg.position.z -= Math.sin(t * Math.PI) * headR * 0.12;
        if (pivot) { seg.position.sub(pivot.position); pivot.add(seg); }
        else hairParts.push(seg);
      }
    };
    if (style === 'ponytail') {
      const tie = new THREE.Mesh(new THREE.TorusGeometry(headR * 0.2, headR * 0.06, 6, 14), mat(THREE, d.accentColor || '#c9a45c', false));
      tie.position.set(0, headR * 0.5, -headR * 0.88);
      tie.rotation.x = 0.7;
      head.add(tie);
      const ponyPivot = new THREE.Group();
      ponyPivot.position.set(0, headR * 0.5, -headR * 0.9);
      head.add(ponyPivot);
      tailRun(new THREE.Vector3(0, headR * 0.5, -headR * 0.9), new THREE.Vector3(0, headR * (0.5 - 1.9 * lenR), -headR * 1.15), 0.3, 0.16, 9, ponyPivot);
      hairMotion.push({ obj: ponyPivot, phase: 0, amp: 0.09, freq: 2.6, baseX: 0, baseZ: 0 });
    }
    if (style === 'twintails') {
      for (const side of [-1, 1]) {
        const tie = new THREE.Mesh(new THREE.TorusGeometry(headR * 0.18, headR * 0.055, 6, 14), mat(THREE, d.accentColor || '#c9a45c', false));
        tie.position.set(side * headR * 0.98, headR * 0.42, -headR * 0.15);
        tie.rotation.z = side * 1.2;
        head.add(tie);
        const twinPivot = new THREE.Group();
        twinPivot.position.set(side * headR * 1.0, headR * 0.4, -headR * 0.18);
        head.add(twinPivot);
        tailRun(new THREE.Vector3(side * headR * 1.0, headR * 0.4, -headR * 0.18), new THREE.Vector3(side * headR * 1.15, headR * (0.4 - 1.8 * lenR), -headR * 0.35), 0.28, 0.15, 9, twinPivot);
        hairMotion.push({ obj: twinPivot, phase: side < 0 ? 0 : 0.7, amp: 0.085, freq: 2.8, baseX: 0, baseZ: -side * 0.04 });
      }
    }
    if (style === 'braid') {
      const tie = new THREE.Mesh(new THREE.TorusGeometry(headR * 0.16, headR * 0.05, 6, 12), mat(THREE, d.accentColor || '#c9a45c', false));
      tie.position.set(0, headR * (0.5 - 1.7 * lenR), -headR * 1.1);
      const braidPivot = new THREE.Group();
      braidPivot.position.set(0, headR * 0.45, -headR * 0.92);
      tie.position.sub(braidPivot.position);
      braidPivot.add(tie);
      head.add(braidPivot);
      for (let i = 0; i < 7; i++) {
        const t = i / 6;
        const seg = new THREE.Mesh(new THREE.SphereGeometry(headR * (0.27 - t * 0.11), 10, 8), hair);
        seg.position.set((i % 2 ? 1 : -1) * headR * 0.06, headR * (0.45 - t * 1.8 * lenR), -headR * (0.92 + t * 0.25));
        seg.position.sub(braidPivot.position);
        seg.scale.set(1, 1.15, 1);
        braidPivot.add(seg);
      }
      hairMotion.push({ obj: braidPivot, phase: 0.3, amp: 0.07, freq: 2.3, baseX: 0, baseZ: 0 });
    }
    if (style === 'bun') {
      const bun = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.4, 14, 10), hair);
      bun.position.set(0, headR * 1.0, -headR * 0.48);
      hairParts.push(bun);
      const tieB = new THREE.Mesh(new THREE.TorusGeometry(headR * 0.3, headR * 0.05, 6, 16), mat(THREE, d.accentColor || '#c9a45c', false));
      tieB.position.set(0, headR * 0.82, -headR * 0.42);
      tieB.rotation.x = 1.1;
      head.add(tieB);
    }
    if (hairParts.length) {
      // One draw call for all static hair (spikes/cap/fall/tails share the hair
      // material); if a future geometry ever fails to merge, fall back to parts.
      const geos = hairParts.map(m => { m.updateMatrix(); return m.geometry.clone().applyMatrix4(m.matrix); });
      const mergedHair = mergeGeometries(geos, false);
      if (mergedHair) head.add(new THREE.Mesh(mergedHair, hair));
      else hairParts.forEach(m => head.add(m));
    }
    head.userData.hairMotion = hairMotion;
    return;
  }

  const len = Math.max(0.5, Math.min(1.8, Number(d.hairLength) || 1));
  const capTheta = d.hairStyle === 'buzz' ? 0.38 : d.hairStyle === 'layered' ? 0.42 : 0.44;
  const cap = new THREE.Mesh(new THREE.SphereGeometry(headR * 1.06, 18, 12, 0, Math.PI * 2, 0, Math.PI * capTheta), hair);
  cap.position.y = headR * 0.12;
  cap.scale.y = 1.12;
  cap.rotation.x = -0.12; // raise the front hairline above the brows, keep coverage at the back
  head.add(cap);
  if (d.hairHighlight) {
    const hi = new THREE.Mesh(new THREE.SphereGeometry(headR * 1.085, 18, 12, 0, Math.PI * 2, 0, Math.PI * capTheta * 0.62), mat(THREE, d.hairHighlight, true, d.materialFinish as string));
    hi.position.y = headR * 0.14;
    hi.scale.y = 1.12;
    hi.rotation.x = -0.12;
    head.add(hi);
  }
  if (d.hairStyle === 'layered') {
    for (let i = -2; i <= 2; i++) {
      const lock = new THREE.Mesh(new THREE.BoxGeometry(headR * 0.3, headR * (0.5 + (i === 0 ? 0.12 : 0)), headR * 0.16), hair);
      lock.position.set(i * headR * 0.34, headR * (i === 0 ? 0.66 : 0.62), headR * 0.88);
      lock.rotation.x = 0.3;
      lock.rotation.z = -i * 0.12;
      head.add(lock);
    }
    const back = new THREE.Mesh(new THREE.BoxGeometry(headR * 1.7, headR * 0.9 * len, headR * 0.4), hair);
    back.position.set(0, -headR * 0.18, -headR * 0.85);
    head.add(back);
  }
  if (d.bangs && !['buzz', 'mohawk'].includes(d.hairStyle)) {
    const fringe = new THREE.Mesh(new THREE.SphereGeometry(headR * 1.05, 16, 8, Math.PI / 2 - 1.08, 2.16, 0.55, 0.6), hair);
    fringe.scale.set(1.02, 1.12, 1.02);
    fringe.position.y = headR * 0.12;
    fringe.rotation.x = -0.12;
    head.add(fringe);
  }
  if (d.hairStyle === 'long') {
    const fall = new THREE.Mesh(new THREE.BoxGeometry(headR * 1.5, headR * 2.4 * len, headR * 0.5), hair);
    fall.position.set(0, -headR * (0.15 + 1.2 * len) + headR * 0.3, -headR * 0.82);
    head.add(fall);
  }
  if (d.hairStyle === 'ponytail') {
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(headR * 0.22, headR * 0.3, headR * 1.9 * len, 8), hair);
    tail.position.set(0, headR * 0.42 - headR * 0.95 * len, -headR * 1.05);
    tail.rotation.x = 0.18;
    head.add(tail);
  }
  if (d.hairStyle === 'twintails') {
    for (const side of [-1, 1]) {
      const tail = new THREE.Mesh(new THREE.CylinderGeometry(headR * 0.24, headR * 0.34, headR * 1.8 * len, 8), hair);
      tail.position.set(side * headR * 1.02, headR * 0.3 - headR * 0.9 * len, -headR * 0.18);
      tail.rotation.z = side * 0.16;
      head.add(tail);
      const tie = new THREE.Mesh(new THREE.TorusGeometry(headR * 0.17, headR * 0.07, 6, 12), mat(THREE, d.accentColor || '#c9a45c', false));
      tie.position.set(side * headR * 1.0, headR * 0.42, -headR * 0.16);
      head.add(tie);
    }
  }
  if (d.hairStyle === 'braid') {
    const segments = 6;
    for (let i = 0; i < segments; i++) {
      const seg = new THREE.Mesh(new THREE.SphereGeometry(headR * (0.3 - i * 0.025) * (1 + (i % 2) * 0.12), 8, 8), hair);
      seg.position.set((i % 2 ? 1 : -1) * headR * 0.07, headR * (0.35 - i * 0.34 * len), -headR * (0.95 + i * 0.03));
      head.add(seg);
    }
  }
  if (d.hairStyle === 'bun') {
    const bun = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.42, 12, 10), hair);
    bun.position.set(0, headR * 1.08, -headR * 0.45);
    head.add(bun);
  }
  if (d.hairStyle === 'mohawk') {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(headR * 0.28, headR * 0.85 * len, headR * 1.7), hair);
    fin.position.y = headR * (0.72 + 0.42 * len);
    head.add(fin);
  }
}
function addAccessories(THREE: any, head: any, figure: any, armR: any, elbowR: any, d: DesignParams, headR: number, accent: any, H: number, shouldersY: number, pbr: boolean = false) {
  const accessories = d.accessories || [];
  if (accessories.includes('glasses')) {
    for (const side of [-1, 1]) {
      const lens = new THREE.Mesh(new THREE.TorusGeometry(headR * 0.3, headR * 0.05, 8, 20), mat(THREE, '#22242c', false));
      lens.position.set(side * headR * 0.38, headR * 0.08, headR * 0.98);
      head.add(lens);
    }
  }
  if (accessories.includes('hat')) {
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(headR * 1.55, headR * 1.55, headR * 0.14, 18), accent);
    brim.position.y = headR * 0.78;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(headR * 0.85, headR * 0.95, headR * 0.9, 14), accent);
    crown.position.y = headR * 1.25;
    head.add(brim, crown);
  }
  if (accessories.includes('earring')) {
    const earring = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.12, 8, 8), mat(THREE, '#e8c96a', false));
    earring.position.set(headR * 1.05, -headR * 0.25, 0);
    head.add(earring);
  }
  if (accessories.includes('necklace')) {
    const chain = new THREE.Mesh(new THREE.TorusGeometry(H * 0.045, headR * 0.07, 8, 24), mat(THREE, '#e8c96a', false));
    chain.position.y = shouldersY - H * 0.01;
    chain.rotation.x = Math.PI / 2 - 0.25;
    figure.add(chain);
  }
  if (accessories.includes('cloak')) {
    const cloak = new THREE.Mesh(new THREE.ConeGeometry(H * 0.21, H * 0.62, 16, 1, true), mat(THREE, shade(d.outfitColor, -45)));
    cloak.position.set(0, shouldersY - H * 0.26, -H * 0.045);
    figure.add(cloak);
  }
  if (accessories.includes('headphones')) {
    if (pbr) {
      // Realistic: glossy band, padded cups w/ foam cushions, yokes, accent rings.
      const bandMat = plasticMaterial(THREE, '#1d1f26');
      const foamMat = rubberMaterial(THREE, '#141519');
      const band = new THREE.Mesh(new THREE.TorusGeometry(headR * 1.14, headR * 0.1, 10, 28, Math.PI), bandMat);
      band.position.y = headR * 0.16;
      band.scale.set(1, 1, 0.72);
      head.add(band);
      for (const side of [-1, 1]) {
        const cupG = new THREE.Group();
        cupG.position.set(side * headR * 1.14, headR * 0.05, headR * 0.02);
        const shell = new THREE.Mesh(new THREE.CylinderGeometry(headR * 0.37, headR * 0.37, headR * 0.18, 20), bandMat);
        shell.rotation.z = Math.PI / 2;
        cupG.add(shell);
        const capOuter = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.37, 18, 12), bandMat);
        capOuter.scale.set(0.42, 1, 1);
        capOuter.position.x = side * headR * 0.07;
        cupG.add(capOuter);
        const cushion = new THREE.Mesh(new THREE.TorusGeometry(headR * 0.28, headR * 0.1, 10, 20), foamMat);
        cushion.rotation.y = Math.PI / 2;
        cushion.position.x = -side * headR * 0.1;
        cupG.add(cushion);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(headR * 0.21, headR * 0.04, 8, 22), accent);
        ring.rotation.y = Math.PI / 2;
        ring.position.x = side * headR * 0.2;
        cupG.add(ring);
        const dot = new THREE.Mesh(new THREE.CylinderGeometry(headR * 0.07, headR * 0.07, headR * 0.03, 12), accent);
        dot.rotation.z = Math.PI / 2;
        dot.position.x = side * headR * 0.22;
        cupG.add(dot);
        head.add(cupG);
        const yoke = new THREE.Mesh(new THREE.BoxGeometry(headR * 0.09, headR * 0.34, headR * 0.08), bandMat);
        yoke.position.set(side * headR * 1.14, headR * 0.34, headR * 0.02);
        yoke.rotation.z = -side * 0.14;
        head.add(yoke);
      }
    } else {
      const bandMat = mat(THREE, '#1d1f26', false);
      const band = new THREE.Mesh(new THREE.TorusGeometry(headR * 1.08, headR * 0.09, 8, 24, Math.PI), bandMat);
      band.position.y = headR * 0.18;
      head.add(band);
      for (const side of [-1, 1]) {
        const cup = new THREE.Mesh(new THREE.CylinderGeometry(headR * 0.34, headR * 0.34, headR * 0.24, 14), bandMat);
        cup.rotation.z = Math.PI / 2;
        cup.position.set(side * headR * 1.08, headR * 0.1, 0);
        head.add(cup);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(headR * 0.2, headR * 0.045, 8, 18), accent);
        ring.rotation.y = Math.PI / 2;
        ring.position.set(side * headR * 1.22, headR * 0.1, 0);
        head.add(ring);
      }
    }
  }
  if (accessories.includes('earrings')) {
    for (const side of [-1, 1]) {
      const stud = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.11, 8, 8), mat(THREE, '#e8c96a', false));
      stud.position.set(side * headR * 1.02, -headR * 0.28, 0);
      head.add(stud);
    }
  }
  if (accessories.includes('belt')) {
    const beltBand = new THREE.Mesh(new THREE.CylinderGeometry(0.082 * H, 0.082 * H, H * 0.045, 14), mat(THREE, '#26221e', true));
    beltBand.position.y = shouldersY - H * 0.3 + H * 0.03;
    figure.add(beltBand);
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.045 * H, 0.03 * H, 0.012 * H), accent);
    buckle.position.set(0, shouldersY - H * 0.3 + H * 0.03, 0.082 * H);
    figure.add(buckle);
  }
  if (accessories.includes('bracelet') && elbowR) {
    const bracelet = new THREE.Mesh(new THREE.TorusGeometry(H * 0.032, H * 0.008, 8, 18), mat(THREE, '#d8b45e', false));
    bracelet.rotation.x = Math.PI / 2;
    bracelet.position.y = -H * 0.17;
    elbowR.add(bracelet);
  }
  if (accessories.includes('gloves') && elbowR) {
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(H * 0.036, H * 0.04, H * 0.05, 10), mat(THREE, (d as any).gloveColor || '#1c1e24', true));
    cuff.position.y = -H * 0.13;
    elbowR.add(cuff);
  }
  if (accessories.includes('sword')) {
    const sword = new THREE.Group();
    const blade = new THREE.Mesh(new THREE.BoxGeometry(H * 0.016, H * 0.34, H * 0.004), mat(THREE, '#c8ccd6', false));
    blade.position.y = -H * 0.2;
    const guard = new THREE.Mesh(new THREE.BoxGeometry(H * 0.07, H * 0.014, H * 0.014), accent);
    guard.position.y = -H * 0.03;
    sword.add(blade, guard);
    sword.position.y = -H * 0.34;
    armR.add(sword);
  }
}

function applyPose(figure: any, armL: any, armR: any, pose: string, H: number, joints: any = {}, d: any = {}) {
  if (pose === 'heroic') {
    armL.rotation.z = 0.85; armR.rotation.z = -0.5; armR.rotation.x = -1.25; // hand near hip, other raised out
  } else if (pose === 'action') {
    armR.rotation.x = -2.4; armL.rotation.x = 0.7; armL.rotation.z = 0.3;
    figure.rotation.y = -0.3;
  } else if (pose === 'relaxed') {
    armL.rotation.z = 0.18; armR.rotation.z = -0.18; armL.rotation.x = 0.12; armR.rotation.x = -0.08;
    figure.rotation.z = 0.03; // contrapposto weight shift
    if (joints.head) joints.head.rotation.z = -0.025;
    if (joints.legL) joints.legL.rotation.x = 0.05;
  } else if (pose === 't-pose') {
    armL.rotation.z = 1.45; armR.rotation.z = -1.45; // arms horizontal for turnarounds
    if (joints.elbowL) joints.elbowL.rotation.x = 0;
    if (joints.elbowR) joints.elbowR.rotation.x = 0;
  } else if (pose === 'a-pose') {
    armL.rotation.z = 0.72; armR.rotation.z = -0.72; // arms ~40° out — turnaround standard
    if (joints.elbowL) joints.elbowL.rotation.x = 0;
    if (joints.elbowR) joints.elbowR.rotation.x = 0;
  } else if (pose === 'seated') {
    figure.position.y = -H * 0.42;
    armL.rotation.x = -0.5; armR.rotation.x = -0.5;
  } else {
    armL.rotation.z = 0.08; armR.rotation.z = -0.08;
  }
  // Natural slight elbow bend (forward, -X rotation), deeper for action poses.
  if (joints.elbowL) joints.elbowL.rotation.x = pose === 'action' ? -0.5 : -0.12;
  if (joints.elbowR) joints.elbowR.rotation.x = pose === 'action' ? -0.9 : -0.12;
  // Saved joint-map overrides (degrees) supersede the preset.
  const pj = d.poseJoints || {};
  const deg = (v: any) => (Number(v) || 0) * Math.PI / 180;
  if (pj.armLz !== undefined) armL.rotation.z = deg(pj.armLz);
  if (pj.armLx !== undefined) armL.rotation.x = deg(pj.armLx);
  if (pj.armRz !== undefined) armR.rotation.z = deg(pj.armRz);
  if (pj.armRx !== undefined) armR.rotation.x = deg(pj.armRx);
  if (pj.elbowL !== undefined && joints.elbowL) joints.elbowL.rotation.x = -deg(pj.elbowL);
  if (pj.elbowR !== undefined && joints.elbowR) joints.elbowR.rotation.x = -deg(pj.elbowR);
  if (pj.headYaw !== undefined && joints.head) joints.head.rotation.y = deg(pj.headYaw);
  if (pj.headPitch !== undefined && joints.head) joints.head.rotation.x = deg(pj.headPitch);
  if (pj.legLx !== undefined && joints.legL) joints.legL.rotation.x = deg(pj.legLx);
  if (pj.legRx !== undefined && joints.legR) joints.legR.rotation.x = deg(pj.legR);
  // Two-bone IK for the right arm (frontal plane), applied last.
  const seg = figure.userData?.armSegments;
  if (seg && joints.elbowR && d.ikTarget && typeof d.ikTarget === 'object') {
    const sol = solveTwoBoneIK(seg.upperLen, seg.foreLen, Number(d.ikTarget.x) || 0, Number(d.ikTarget.y) || -0.3);
    armR.rotation.z = sol.shoulder;
    joints.elbowR.rotation.z = sol.elbow;
    joints.elbowR.rotation.x = 0;
  }
}

/** Darken/lighten a hex colour by percent (-100..100). */
export function shade(hex: string, percent: number): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!match) return hex;
  const num = parseInt(match[1], 16);
  const amt = Math.round(2.55 * percent);
  const clamp = (v: number) => Math.max(0, Math.min(255, v));
  const r = clamp((num >> 16) + amt), g = clamp(((num >> 8) & 0xff) + amt), b = clamp((num & 0xff) + amt);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

export const KIND_COLORS: Record<string, string> = {
  location: '#a18cf5', building: '#7bb8f5', mountain: '#9aa3b2', forest: '#4fae7a',
  river: '#4f9fd8', ocean: '#2f6fb8', landmark: '#e9ad68', custom: '#60dfbd',
};

/** Low-poly mesh for a world-builder / scene object kind. */
export function buildKindMesh(THREE: any, kind: string, color?: string | null, scale = 1, finish?: string): any {
  const group = new THREE.Group();
  const c = color || KIND_COLORS[kind] || '#60dfbd';
  const m = mat(THREE, c, true, finish);
  const dark = mat(THREE, shade(c, -25), true, finish);
  switch (kind) {
    case 'mountain': {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(1.15, 2.3, 7), m);
      cone.position.y = 1.15;
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.8, 7), mat(THREE, '#e8ecf2'));
      cap.position.y = 2.05;
      group.add(cone, cap);
      break;
    }
    case 'forest': {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 0.7, 8), mat(THREE, '#6b4a2f'));
      trunk.position.y = 0.35;
      const crown = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.7, 9), m);
      crown.position.y = 1.45;
      group.add(trunk, crown);
      break;
    }
    case 'building': {
      const base = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.95, 0.95), m);
      base.position.y = 0.48;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(0.95, 0.55, 4), dark);
      roof.position.y = 1.22; roof.rotation.y = Math.PI / 4;
      group.add(base, roof);
      break;
    }
    case 'river': {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.06, 0.7), new THREE.MeshStandardMaterial({ color: c, roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.85 }));
      strip.position.y = 0.04;
      group.add(strip);
      break;
    }
    case 'ocean': {
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 0.08, 28), new THREE.MeshStandardMaterial({ color: c, roughness: 0.2, transparent: true, opacity: 0.8 }));
      disc.position.y = 0.05;
      group.add(disc);
      break;
    }
    case 'landmark': {
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.65), m);
      gem.position.y = 1.15;
      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.58, 0.5, 10), dark);
      plinth.position.y = 0.25;
      group.add(gem, plinth);
      break;
    }
    case 'location': {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.25, 8), dark);
      pole.position.y = 0.62;
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 12), m);
      orb.position.y = 1.42;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.045, 8, 28), m);
      ring.rotation.x = Math.PI / 2; ring.position.y = 0.05;
      group.add(pole, orb, ring);
      break;
    }
    default: {
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.55), m);
      rock.position.y = 0.5;
      group.add(rock);
    }
  }
  group.scale.setScalar(Math.max(0.3, Math.min(4, Number(scale) || 1)));
  return group;
}

/**
 * Canvas-texture sprite label used above figures and objects.
 *
 * The texture is sized to the measured text instead of a fixed 512x128 sheet,
 * so short names are not stretched and long titles are not clipped, and the
 * sprite keeps the texture's aspect ratio (the old fixed 2.4 x 0.6 quad
 * squashed every label horizontally). A soft pill sits behind the text so a
 * name stays readable over a bright sky, fog or a glowing node; the texture is
 * tagged sRGB so colours match the rest of the scene.
 *
 * `scale` still means "relative label height" (1 ≈ 0.62 world units tall), and
 * `sprite.userData.labelWorld` reports the world-space size so scene helpers
 * can keep labels at a constant on-screen size and drop overlapping ones.
 */
let labelMetricsContext: CanvasRenderingContext2D | null = null;
const LABEL_FONT = '600 56px system-ui, -apple-system, "Segoe UI", sans-serif';
const LABEL_HEIGHT = 96;

function measureLabelText(text: string) {
  if (!labelMetricsContext) {
    const canvas = document.createElement('canvas');
    labelMetricsContext = canvas.getContext('2d');
  }
  if (!labelMetricsContext) return text.length * 28;
  labelMetricsContext.font = LABEL_FONT;
  return labelMetricsContext.measureText(text).width;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.max(0, Math.min(radius, Math.min(width, height) / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function makeLabel(THREE: any, text: string, color = '#ffffff', scale = 1, options: { maxChars?: number; background?: boolean } = {}): any {
  const content = String(text ?? '').trim() || ' ';
  const maxChars = Math.max(4, options.maxChars ?? 26);
  const label = content.length > maxChars ? `${content.slice(0, maxChars - 1)}…` : content;
  const textWidth = measureLabelText(label);
  const canvasWidth = Math.max(72, Math.min(1024, Math.ceil(textWidth + 44)));
  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth; canvas.height = LABEL_HEIGHT;
  const ctx = canvas.getContext('2d')!;
  if (options.background !== false) {
    ctx.fillStyle = 'rgba(9, 12, 20, 0.72)';
    roundRectPath(ctx, 3, 9, canvasWidth - 6, LABEL_HEIGHT - 18, 26);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.font = LABEL_FONT;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.9)'; ctx.shadowBlur = 10;
  ctx.fillStyle = color;
  ctx.fillText(label, canvasWidth / 2, LABEL_HEIGHT / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  if (THREE.SRGBColorSpace) texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
  const worldHeight = 0.62 * scale;
  const worldWidth = worldHeight * (canvasWidth / LABEL_HEIGHT);
  sprite.scale.set(worldWidth, worldHeight, 1);
  sprite.userData.labelWorld = { width: worldWidth, height: worldHeight };
  return sprite;
}
