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
}

export const FALLBACK_DESIGN: DesignParams = {
  height: 1.75, build: 3, skinTone: '#c98d64', eyeColor: '#4a3521',
  hairStyle: 'short', hairColor: '#3a2a1c', outfitTop: 'tunic', outfitBottom: 'trousers',
  outfitColor: '#3f6d8e', accentColor: '#c9a45c', pose: 'stand', expression: 'neutral',
  accessories: [], lighting: 'studio',
  headScale: 1, breadth: 1, materialFinish: 'matte', poseJoints: {}, ikTarget: null,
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

const mat = (THREE: any, color: string, flat = true, finish?: string, tune?: { roughness?: number; metalness?: number }) => {
  const f = FIGURE_FINISHES[finish || ''] || FIGURE_FINISHES.matte;
  return new THREE.MeshStandardMaterial({
    color,
    roughness: tune?.roughness !== undefined ? tune.roughness : f.roughness,
    metalness: tune?.metalness !== undefined ? tune.metalness : f.metalness,
    flatShading: flat,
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
  const muscle = Math.max(0, Math.min(1, Number(d.muscle) || 0));
  const bulk = (0.8 + (Math.max(1, Math.min(5, Number(d.build) || 3)) - 1) * 0.16) * (1 + muscle * 0.25);
  const figure = new THREE.Group();
  const finish = d.materialFinish || 'matte';
  const tuneNum = (v: any) => (v !== undefined && Number.isFinite(Number(v)) ? Math.max(0, Math.min(1, Number(v))) : undefined);
  const tune = { roughness: tuneNum(d.roughness), metalness: tuneNum(d.metalness) };
  const skin = mat(THREE, d.skinTone, true, finish, tune);
  const top = mat(THREE, d.outfitColor, true, finish, tune);
  const bottom = mat(THREE, shade(d.outfitColor, -28), true, finish, tune);
  const hair = mat(THREE, d.hairColor, true, finish, tune);
  const accent = mat(THREE, d.accentColor, true, finish, tune);
  const headScale = Math.max(0.8, Math.min(1.3, Number(d.headScale) || 1));
  const breadth = Math.max(0.8, Math.min(1.3, Number(d.breadth) || 1));
  const faceScale = (v: any) => Math.max(0.7, Math.min(1.4, Number(v) || 1));
  const noseScale = faceScale(d.noseSize); const earScale = faceScale(d.earSize);
  const jawWidth = faceScale(d.jawWidth); const chinScale = faceScale(d.chinLength); const eyeScale = faceScale(d.eyeScale);
  const armScale = Math.max(0.85, Math.min(1.15, Number(d.armLength) || 1));
  const legScale = Math.max(0.85, Math.min(1.15, Number(d.legLength) || 1));
  const bulkX = bulk * breadth;

  const legLen = H * 0.46 * legScale;
  const torsoLen = H * 0.3;
  const headR = H * 0.075 * headScale;

  // Legs (pivot at hip height)
  const hipY = legLen;
  const legPivots: any[] = [];
  for (const side of [-1, 1]) {
    const leg = limb(THREE, legLen, 0.045 * H * bulk, d.outfitBottom === 'skirt' ? d.skinTone : shade(d.outfitColor, -28), finish, tune);
    leg.position.set(side * 0.055 * H * bulkX, hipY, 0);
    figure.add(leg);
    legPivots.push(leg);
  }
  if (d.outfitBottom === 'skirt') {
    const skirt = new THREE.Mesh(new THREE.ConeGeometry(0.16 * H * bulk, legLen * 0.55, 14, 1, true), bottom);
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
  figure.add(belt);

  // Arms (two-bone: shoulder pivot -> elbow pivot -> forearm + hand)
  const armLen = H * 0.34 * armScale;
  const upperLen = armLen * 0.55;
  const foreLen = armLen - upperLen;
  const buildArm = (side: number) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.105 * H * bulkX, shouldersY - H * 0.02, 0);
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.03 * H * bulk, 0.034 * H * bulk, upperLen, 10), top);
    upper.position.y = -upperLen / 2;
    shoulder.add(upper);
    const elbow = new THREE.Group();
    elbow.position.y = -upperLen;
    shoulder.add(elbow);
    const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.025 * H * bulk, 0.03 * H * bulk, foreLen, 10), top);
    fore.position.y = -foreLen / 2;
    elbow.add(fore);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.032 * H, 10, 8), skin);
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
  const skull = new THREE.Mesh(new THREE.SphereGeometry(headR, 18, 14), skin);
  skull.scale.y = 1.12;
  skull.scale.x = jawWidth;
  head.add(skull);
  // Eyes
  const eyeMat = mat(THREE, d.eyeColor, false);
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.11 * eyeScale, 8, 8), eyeMat);
    eye.position.set(side * headR * 0.36 * jawWidth, headR * 0.08, headR * 0.92);
    head.add(eye);
  }
  // Mouth line varies with expression
  const mouthW = d.expression === 'surprised' ? headR * 0.22 : headR * 0.42;
  const mouth = new THREE.Mesh(
    new THREE.BoxGeometry(mouthW, headR * (d.expression === 'fierce' || d.expression === 'serious' ? 0.09 : 0.14), headR * 0.06),
    mat(THREE, '#7c4a3a', false),
  );
  mouth.position.set(0, -headR * 0.42, headR * 0.94);
  if (d.expression === 'sad') mouth.rotation.z = Math.PI;
  head.add(mouth);
  // Facial proportions (Evolution S2): nose, ears, jaw mass, chin.
  const nose = new THREE.Mesh(new THREE.ConeGeometry(headR * 0.14 * noseScale, headR * 0.34 * noseScale, 8), skin);
  nose.rotation.x = Math.PI / 2;
  nose.position.set(0, -headR * 0.08, headR * (0.9 + 0.12 * noseScale));
  head.add(nose);
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.16 * earScale, 8, 8), skin);
    ear.position.set(side * headR * 0.98 * jawWidth, headR * 0.02, 0);
    ear.scale.set(0.55, 1, 0.8);
    head.add(ear);
  }
  const jaw = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.62, 12, 10), skin);
  jaw.position.set(0, -headR * 0.52, headR * 0.38);
  jaw.scale.set(jawWidth, chinScale * 0.8, 1);
  head.add(jaw);
  const chin = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.2 * chinScale, 8, 8), skin);
  chin.position.set(0, -headR * (0.72 + 0.1 * chinScale), headR * 0.62);
  head.add(chin);

  // Hair
  addHair(THREE, head, d, headR, hair);
  // Accessories
  addAccessories(THREE, head, figure, armR, d, headR, accent, H, shouldersY);
  figure.add(head);

  // Named joint pivots (rig) — consumed by pose editing, IK and procedural animation.
  figure.userData.joints = {
    shoulderL: armL, elbowL: armLa.elbow, shoulderR: armR, elbowR: armRa.elbow,
    legL: legPivots[0], legR: legPivots[1], head,
  };
  figure.userData.armSegments = { upperLen, foreLen, armLen };

  // Pose adjustments
  applyPose(figure, armL, armR, d.pose, H, figure.userData.joints, d);
  return figure;
}

function addHair(THREE: any, head: any, d: DesignParams, headR: number, hair: any) {
  if (d.hairStyle === 'bald') return;
  const cap = new THREE.Mesh(new THREE.SphereGeometry(headR * 1.06, 18, 12, 0, Math.PI * 2, 0, Math.PI * (d.hairStyle === 'buzz' ? 0.42 : 0.55)), hair);
  cap.position.y = headR * 0.12;
  cap.scale.y = 1.12;
  head.add(cap);
  if (d.hairStyle === 'long') {
    const fall = new THREE.Mesh(new THREE.BoxGeometry(headR * 1.5, headR * 2.4, headR * 0.5), hair);
    fall.position.set(0, -headR * 0.9, -headR * 0.82);
    head.add(fall);
  }
  if (d.hairStyle === 'ponytail') {
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(headR * 0.22, headR * 0.3, headR * 1.9, 8), hair);
    tail.position.set(0, -headR * 0.75, -headR * 1.05);
    tail.rotation.x = 0.18;
    head.add(tail);
  }
  if (d.hairStyle === 'bun') {
    const bun = new THREE.Mesh(new THREE.SphereGeometry(headR * 0.42, 12, 10), hair);
    bun.position.set(0, headR * 1.08, -headR * 0.45);
    head.add(bun);
  }
  if (d.hairStyle === 'mohawk') {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(headR * 0.28, headR * 0.85, headR * 1.7), hair);
    fin.position.y = headR * 1.15;
    head.add(fin);
  }
}

function addAccessories(THREE: any, head: any, figure: any, armR: any, d: DesignParams, headR: number, accent: any, H: number, shouldersY: number) {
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
