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
  cheekFullness?: number; expressionIntensity?: number; handScale?: number;
  hairLength?: number; hairHighlight?: string; bangs?: boolean;
  bottomColor?: string; shoeColor?: string; shoeStyle?: string; backdrop?: string; gloveColor?: string;
  /** Topology pipeline v2 (additive): head construction, mouth/nose topology presets,
   * build type + hip width, reference age, shader style, subdivision preview level. */
  construction?: string; mouthTopology?: string; noseTopology?: string;
  buildType?: string; hipScale?: number; age?: number;
  styleShader?: string; styleOutline?: boolean; subdivisionLevel?: number;
}

export const FALLBACK_DESIGN: DesignParams = {
  height: 1.75, build: 3, skinTone: '#c98d64', eyeColor: '#4a3521',
  hairStyle: 'short', hairColor: '#3a2a1c', outfitTop: 'tunic', outfitBottom: 'trousers',
  outfitColor: '#3f6d8e', accentColor: '#c9a45c', pose: 'stand', expression: 'neutral',
  accessories: [], lighting: 'studio',
  headScale: 1, breadth: 1, materialFinish: 'matte', poseJoints: {}, ikTarget: null,
  construction: 'sphere', mouthTopology: 'a', noseTopology: 'a', buildType: 'neutral',
  hipScale: 1, age: 0, styleShader: 'flat', styleOutline: false, subdivisionLevel: 0,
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
  const H = Math.max(1.1, Math.min(2.4, Number(d.height) || 1.75));
  const BUILD_MODS: Record<string, { breadth: number; hip: number; muscle: number }> = {
    neutral: { breadth: 1, hip: 1, muscle: 1 },
    lean: { breadth: 0.94, hip: 0.96, muscle: 0.75 },
    athletic: { breadth: 1.06, hip: 0.99, muscle: 1.35 },
    curvy: { breadth: 0.97, hip: 1.18, muscle: 0.9 },
    heavy: { breadth: 1.12, hip: 1.1, muscle: 1.15 },
  };
  const buildMod = BUILD_MODS[d.buildType || 'neutral'] || BUILD_MODS.neutral;
  const muscle = Math.max(0, Math.min(1, (Number(d.muscle) || 0) * buildMod.muscle));
  const bulk = (0.8 + (Math.max(1, Math.min(5, Number(d.build) || 3)) - 1) * 0.16) * (1 + muscle * 0.25);
  const figure = new THREE.Group();
  const finish = d.materialFinish || 'matte';
  const tuneNum = (v: any) => (v !== undefined && Number.isFinite(Number(v)) ? Math.max(0, Math.min(1, Number(v))) : undefined);
  const tune = { roughness: tuneNum(d.roughness), metalness: tuneNum(d.metalness), style: d.styleShader || 'flat' };
  const skin = mat(THREE, d.skinTone, true, finish, tune);
  const top = mat(THREE, d.outfitColor, true, finish, tune);
  const bottom = mat(THREE, shade(d.outfitColor, -28), true, finish, tune);
  const hair = mat(THREE, d.hairColor, true, finish, tune);
  const accent = mat(THREE, d.accentColor, true, finish, tune);
  const headScale = Math.max(0.8, Math.min(1.3, Number(d.headScale) || 1));
  const breadth = Math.max(0.7, Math.min(1.45, (Number(d.breadth) || 1) * buildMod.breadth));
  const faceScale = (v: any) => Math.max(0.7, Math.min(1.4, Number(v) || 1));
  const noseScale = faceScale(d.noseSize); const earScale = faceScale(d.earSize);
  const jawWidth = faceScale(d.jawWidth); const chinScale = faceScale(d.chinLength); const eyeScale = faceScale(d.eyeScale);
  const armScale = Math.max(0.85, Math.min(1.15, Number(d.armLength) || 1));
  const legScale = Math.max(0.85, Math.min(1.15, Number(d.legLength) || 1));
  const bulkX = bulk * breadth;
  const hipScaleF = Math.max(0.7, Math.min(1.5, (Number(d.hipScale) || 1) * buildMod.hip));

  const legLen = H * 0.46 * legScale;
  const torsoLen = H * 0.3;
  const headR = H * 0.075 * headScale;

  // Legs (pivot at hip height) — bottom-style variants.
  const hipY = legLen;
  const legPivots: any[] = [];
  const bottomColorHex = d.bottomColor || shade(d.outfitColor, -28);
  const bottomMat = mat(THREE, bottomColorHex, true, finish, tune);
  const legRadius = 0.045 * H * bulk * (d.outfitBottom === 'leggings' ? 0.8 : d.outfitBottom === 'cargo' ? 1.12 : 1);
  for (const side of [-1, 1]) {
    let leg: any;
    if (d.outfitBottom === 'shorts') {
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
      const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.028 * H, 0.11 * H, 0.07 * H), mat(THREE, shade(bottomColorHex, -18), true, finish, tune));
      pocket.position.set(side * (legRadius + 0.012 * H), -legLen * 0.38, 0);
      leg.add(pocket);
    }
    // Footwear (parented to the leg pivot so stride animation carries it).
    const shoeStyle = d.shoeStyle || 'flats';
    const shoeMat = mat(THREE, d.shoeColor || '#23252c', true, finish, tune);
    const shoe = new THREE.Group();
    const soleH = shoeStyle === 'platform' ? 0.055 * H : shoeStyle === 'sneakers' ? 0.028 * H : 0.016 * H;
    const upperH = shoeStyle === 'boots' ? 0.05 * H : 0.038 * H;
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.075 * H, soleH, 0.16 * H), shoeStyle === 'sneakers' ? mat(THREE, '#e8e4da', false) : shoeMat);
    sole.position.set(0, -legLen + soleH / 2, 0.028 * H);
    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.068 * H, upperH, 0.14 * H), shoeMat);
    upper.position.set(0, -legLen + soleH + upperH / 2 - 0.004 * H, 0.02 * H);
    shoe.add(sole, upper);
    if (shoeStyle === 'boots') {
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(legRadius * 1.05, legRadius * 1.12, 0.17 * H, 10), shoeMat);
      shaft.position.y = -legLen + 0.11 * H;
      shoe.add(shaft);
    }
    leg.add(shoe);
    figure.add(leg);
    legPivots.push(leg);
  }
  if (d.outfitBottom === 'skirt') {
    const skirt = new THREE.Mesh(new THREE.ConeGeometry(0.16 * H * bulk * hipScaleF, legLen * 0.55, 14, 1, true), bottom);
    skirt.position.y = hipY - legLen * 0.24;
    figure.add(skirt);
  }

  // Torso
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.085 * H * bulk, 0.07 * H * bulk, torsoLen, 14), top);
  torso.position.y = hipY + torsoLen / 2;
  torso.scale.x = breadth;
  figure.add(torso);
  const shouldersY = hipY + torsoLen;
  // Belt / accent band
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.075 * H * bulk, 0.075 * H * bulk, H * 0.03, 14), accent);
  belt.position.y = hipY + H * 0.02;
  belt.scale.x = hipScaleF;
  figure.add(belt);
  // Top-style variants (legacy tunic/shirt keep the plain torso).
  if (d.outfitTop === 'dress' || d.outfitTop === 'robe') {
    const gown = new THREE.Mesh(new THREE.ConeGeometry(0.17 * H * bulk, legLen * 0.62, 14, 1, true), d.outfitTop === 'robe' ? mat(THREE, shade(d.outfitColor, -32), true, finish, tune) : top);
    gown.position.y = hipY - legLen * 0.18;
    figure.add(gown);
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
    shoulder.position.set(side * 0.105 * H * bulkX, shouldersY - H * 0.02, 0);
    const sleeveless = d.outfitTop === 'sleeveless' || d.outfitTop === 'dress';
    const upperMat = sleeveless ? skin : top;
    const foreMat = sleeveless || d.outfitTop === 'shirt' ? skin : top;
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.03 * H * bulk, 0.034 * H * bulk, upperLen, 10), upperMat);
    upper.position.y = -upperLen / 2;
    shoulder.add(upper);
    const elbow = new THREE.Group();
    elbow.position.y = -upperLen;
    shoulder.add(elbow);
    const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.025 * H * bulk, 0.03 * H * bulk, foreLen, 10), foreMat);
    fore.position.y = -foreLen / 2;
    elbow.add(fore);
    const handScaleF = Math.max(0.8, Math.min(1.3, Number(d.handScale) || 1));
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.032 * H * handScaleF, 10, 8), (d.accessories || []).includes('gloves') ? mat(THREE, (d as any).gloveColor || '#1c1e24', true, finish, tune) : skin);
    hand.position.y = -foreLen;
    elbow.add(hand);
    figure.add(shoulder);
    return { shoulder, elbow };
  };
  const armLa = buildArm(-1);
  const armRa = buildArm(1);
  const armL = armLa.shoulder;
  const armR = armRa.shoulder;

  // Head
  const neckY = shouldersY + H * 0.015;
  const head = new THREE.Group();
  head.position.y = neckY + headR * 0.95;
  let skullGeo: any;
  if (d.construction === 'box') {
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
  skull.userData.construction = d.construction === 'box' ? 'box' : 'sphere';
  head.add(skull);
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
  addHair(THREE, head, d, headR, hair);
  // Accessories
  addAccessories(THREE, head, figure, armR, armRa.elbow, d, headR, accent, H, shouldersY);
  figure.add(head);

  // Named joint pivots (rig) — consumed by pose editing, IK and procedural animation.
  figure.userData.joints = {
    shoulderL: armL, elbowL: armLa.elbow, shoulderR: armR, elbowR: armRa.elbow,
    legL: legPivots[0], legR: legPivots[1], head,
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
    for (const mesh of outlines) {
      const hull = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ color: 0x14151a, side: THREE.BackSide }));
      hull.scale.setScalar(1.035);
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

function addHair(THREE: any, head: any, d: DesignParams, headR: number, hair: any) {
  if (d.hairStyle === 'bald') return;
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
    const fringe = new THREE.Mesh(new THREE.BoxGeometry(headR * 1.45, headR * 0.38, headR * 0.2), hair);
    fringe.position.set(0, headR * 0.42, headR * 0.9);
    fringe.rotation.x = 0.22;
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
function addAccessories(THREE: any, head: any, figure: any, armR: any, elbowR: any, d: DesignParams, headR: number, accent: any, H: number, shouldersY: number) {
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

/** Canvas-texture sprite label used above figures and objects. */
export function makeLabel(THREE: any, text: string, color = '#ffffff', scale = 1): any {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.font = '600 52px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.85)'; ctx.shadowBlur = 14;
  ctx.fillStyle = color;
  const label = text.length > 26 ? `${text.slice(0, 25)}…` : text;
  ctx.fillText(label, 256, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
  sprite.scale.set(2.4 * scale, 0.6 * scale, 1);
  return sprite;
}
