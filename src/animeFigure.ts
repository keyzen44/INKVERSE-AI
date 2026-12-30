/*
 * Anime cel-shaded figure builder.
 *
 * This is an additive figure style for the Character Studio. It builds a
 * smooth, stylised character from procedural geometry: a tapered anime head,
 * layered eye construction, individually modelled hair clumps, a fitted
 * body with clothing volumes, and a two-bone arm/leg rig. Existing realistic
 * and blocky styles are untouched; designs saved without `figureStyle: 'anime'`
 * keep their previous renderer.
 */
import type { DesignParams } from './figure3d';
import { applySubsurfaceScattering, buildHairFlowCards, createFabricMaps, createHairCardGeometry, createHairCardTexture, createIrisTexture, createScleraTexture, createSkinMaps, sculptHeadGeometry } from './realism';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const n = (v: any, fallback = 1) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const hex = (v: string, fallback: string) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : fallback);

function shade(hexColor: string, amount: number) {
  const match = /^#?([0-9a-f]{6})$/i.exec(hexColor || '');
  if (!match) return hexColor;
  const value = parseInt(match[1], 16);
  const c = (shift: number) => clamp(((value >> shift) & 0xff) + Math.round(2.55 * amount), 0, 255);
  return `#${((c(16) << 16) | (c(8) << 8) | c(0)).toString(16).padStart(6, '0')}`;
}

function makeGradient(THREE: any, bands: number[]) {
  const data = new Uint8Array(bands);
  const texture = new THREE.DataTexture(data, bands.length, 1, THREE.RedFormat);
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

function seeded(seedText: string) {
  let seed = 2166136261;
  for (const char of seedText) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  return () => {
    seed += 0x6D2B79F5;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function loft(THREE: any, rings: Array<{ y: number; r: number }>, segments = 24, zScale = 1) {
  const positions: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      positions.push(Math.cos(a) * ring.r, ring.y, Math.sin(a) * ring.r * zScale);
      uvs.push(i / segments, r / Math.max(1, rings.length - 1));
    }
  }
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < segments; i++) {
      const next = (i + 1) % segments;
      const a = r * segments + i;
      const b = r * segments + next;
      const c = (r + 1) * segments + i;
      const d = (r + 1) * segments + next;
      indices.push(a, c, b, b, c, d);
    }
  }
  // Cap the ends with a fan so the limb/torso never looks hollow in profile.
  for (const [ringIndex, direction] of [[0, -1], [rings.length - 1, 1]] as const) {
    const ring = rings[ringIndex];
    const start = positions.length / 3;
    positions.push(0, ring.y, 0);
    uvs.push(0.5, ringIndex === 0 ? 0 : 1);
    for (let i = 0; i < segments; i++) {
      const a = ringIndex * segments + i;
      const b = ringIndex * segments + ((i + 1) % segments);
      if (direction < 0) indices.push(start, b, a);
      else indices.push(start, a, b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function taperedStrand(
  THREE: any,
  points: any[],
  rootRadius: number,
  tipRadius: number,
  rootColor: any,
  tipColor: any,
  radial = 6,
  pathSegments = 12,
  flatten = 1,
) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5);
  const frames = curve.computeFrenetFrames(pathSegments, false);
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= pathSegments; i++) {
    const t = i / pathSegments;
    const point = curve.getPointAt(t);
    const radius = rootRadius + (tipRadius - rootRadius) * Math.pow(t, 0.72);
    const normal = frames.normals[i];
    const binormal = frames.binormals[i];
    const color = rootColor.clone().lerp(tipColor, Math.pow(t, 0.75));
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      positions.push(
        point.x + normal.x * Math.cos(a) * radius + binormal.x * Math.sin(a) * radius * flatten,
        point.y + normal.y * Math.cos(a) * radius + binormal.y * Math.sin(a) * radius * flatten,
        point.z + normal.z * Math.cos(a) * radius + binormal.z * Math.sin(a) * radius * flatten,
      );
      colors.push(color.r, color.g, color.b);
    }
  }
  for (let i = 0; i < pathSegments; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * radial + j;
      const b = i * radial + ((j + 1) % radial);
      const c = (i + 1) * radial + j;
      const d = (i + 1) * radial + ((j + 1) % radial);
      indices.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function tube(THREE: any, points: any[], radius: number, material: any, segments = 16, radial = 5) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5);
  return new THREE.Mesh(new THREE.TubeGeometry(curve, segments, radius, radial, false), material);
}

function expressionShape(name: string, intensity: number) {
  const base = { browY: 0, browTilt: 0, eyeOpen: 1, mouthCurve: 0.1, mouthOpen: 0, mouthTilt: 0, browAsym: 0 };
  const presets: Record<string, Partial<typeof base>> = {
    neutral: {},
    smile: { browY: 0.02, mouthCurve: 0.38, mouthOpen: 0.04 },
    happy: { browY: 0.09, eyeOpen: 0.78, mouthCurve: 0.55, mouthOpen: 0.26 },
    serious: { browY: -0.04, browTilt: 0.16, eyeOpen: 0.84, mouthCurve: -0.04 },
    fierce: { browY: -0.08, browTilt: 0.29, eyeOpen: 0.7, mouthCurve: -0.1 },
    angry: { browY: -0.12, browTilt: 0.36, eyeOpen: 0.66, mouthCurve: -0.22 },
    sad: { browY: 0.1, browTilt: -0.22, eyeOpen: 0.74, mouthCurve: -0.3 },
    surprised: { browY: 0.2, eyeOpen: 1.24, mouthCurve: 0.04, mouthOpen: 0.55 },
    confused: { browY: 0.05, browTilt: -0.08, browAsym: 0.24, eyeOpen: 0.9, mouthCurve: 0.03, mouthTilt: 0.18 },
    nervous: { browY: 0.08, browTilt: -0.16, eyeOpen: 0.82, mouthCurve: 0.02, mouthTilt: -0.14 },
    embarrassed: { browY: 0.12, browTilt: -0.2, eyeOpen: 0.62, mouthCurve: 0.12, mouthOpen: 0.08 },
    determined: { browY: -0.06, browTilt: 0.25, eyeOpen: 0.94, mouthCurve: 0.02 },
    tired: { browY: 0.05, browTilt: -0.06, eyeOpen: 0.52, mouthCurve: -0.08 },
  };
  const target = { ...base, ...(presets[name] || {}) };
  const mix = (value: number) => value * clamp(intensity, 0, 1);
  return {
    browY: mix(target.browY), browTilt: mix(target.browTilt), eyeOpen: 1 + mix(target.eyeOpen - 1),
    mouthCurve: mix(target.mouthCurve), mouthOpen: mix(target.mouthOpen), mouthTilt: mix(target.mouthTilt), browAsym: mix(target.browAsym),
  };
}

/**
 * Open hair shell with a face-shaped hairline: high across the forehead,
 * low around the sides and lower still at the nape. This is the base layer
 * that the clump/petal system sits on, so the hair never reads as a sphere
 * helmet and never covers the eyes.
 */
function hairShellGeometry(THREE: any, headR: number, faceWidth: number, faceLength: number, rootColor: any, tipColor: any, backTheta = 0.66) {
  const segments = 56;
  const rows = 16;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    for (let s = 0; s <= segments; s++) {
      const phi = (s / segments) * Math.PI * 2;
      const frontness = (Math.sin(phi) + 1) / 2;
      const thetaMax = Math.PI * (0.27 + (backTheta - 0.27) * (1 - frontness));
      const theta = Math.PI * 0.015 + v * thetaMax;
      // A little low-frequency ripple keeps the scalp layer from reading as a
      // moulded helmet once the cards sit on top of it.
      const ripple = 1 + 0.016 * Math.sin(phi * 5.1 + theta * 3.3) + 0.009 * Math.sin(phi * 11.3 - theta * 7.1);
      const radius = headR * (1.05 + Math.sin(theta) * 0.02) * ripple;
      const x = Math.sin(theta) * Math.cos(phi) * radius * faceWidth;
      const y = Math.cos(theta) * radius * 1.01 + headR * 0.03;
      const z = Math.sin(theta) * Math.sin(phi) * radius * 0.99;
      positions.push(x, y, z);
      // Root-to-tip gradient: darker at the hairline, lighter over the crown.
      const mix = Math.min(1, Math.max(0, 0.22 + v * 0.78));
      const color = rootColor.clone().lerp(tipColor, mix * 0.55);
      colors.push(color.r, color.g, color.b);
    }
  }
  for (let r = 0; r < rows; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * (segments + 1) + s;
      const b = a + 1;
      const c = a + segments + 1;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function buildAnimeFigure(THREE: any, design: DesignParams) {
  const d: any = { ...design };
  const H = clamp(n(d.height, 1.75), 1.1, 2.4);
  const headScale = clamp(n(d.headScale, 1), 0.8, 1.3);
  const breadth = clamp(n(d.breadth, 1), 0.8, 1.3);
  const hipWidth = clamp(n(d.hipScale, 1), 0.8, 1.35);
  const faceWidth = clamp(n(d.faceWidth, 1), 0.82, 1.18);
  const faceLength = clamp(n(d.faceLength, 1), 0.86, 1.16);
  const jawWidth = clamp(n(d.jawWidth, 1), 0.72, 1.35);
  const jawSharp = clamp(n(d.jawSharpness, 0.65), 0, 1);
  const chinLength = clamp(n(d.chinLength, 1), 0.78, 1.28);
  const cheekFullness = clamp(n(d.cheekFullness, 1), 0.8, 1.3);
  const forehead = clamp(n(d.foreheadHeight, 1), 0.85, 1.16);
  const eyeScale = clamp(n(d.eyeScale, 1.12), 0.75, 1.35);
  const eyeSpacing = clamp(n(d.eyeSpacing, 1), 0.8, 1.25);
  const eyeWidth = clamp(n(d.eyeWidth, 1.08), 0.75, 1.35);
  const eyeAngle = clamp(n(d.eyeAngle, 0.05), -0.28, 0.28);
  const irisSize = clamp(n(d.irisSize, 1), 0.7, 1.3);
  const browThickness = clamp(n(d.browThickness, 0.8), 0.5, 1.8);
  const browAngle = clamp(n(d.browAngle, 0), -0.35, 0.35);
  const noseSize = clamp(n(d.noseSize, 0.7), 0.45, 1.35);
  const nosePosition = clamp(n(d.nosePosition, 0), -0.12, 0.12);
  const mouthWidth = clamp(n(d.mouthWidth, 1), 0.7, 1.4);
  const mouthPosition = clamp(n(d.mouthPosition, 0), -0.12, 0.12);
  const lipFullness = clamp(n(d.lipFullness, 0.85), 0.5, 1.5);
  const earSize = clamp(n(d.earSize, 0.95), 0.6, 1.4);
  const earPosition = clamp(n(d.earPosition, 0), -0.12, 0.12);
  const hairLength = clamp(n(d.hairLength, 1), 0.45, 1.9);
  const hairVolume = clamp(n(d.hairVolume, 1), 0.65, 1.5);
  const fringe = clamp(n(d.hairFringe, 0.85), 0, 1);
  const torsoLength = clamp(n(d.torsoLength, 1), 0.85, 1.16);
  const armLength = clamp(n(d.armLength, 1), 0.85, 1.15);
  const legLength = clamp(n(d.legLength, 1), 0.85, 1.15);
  const handScale = clamp(n(d.handScale, 1), 0.75, 1.3);
  const footScale = clamp(n(d.footScale, 1), 0.8, 1.25);
  const buildType = String(d.buildType || 'neutral');
  const buildMap: Record<string, { shoulder: number; waist: number; hip: number }> = {
    neutral: { shoulder: 1, waist: 1, hip: 1 },
    lean: { shoulder: 0.94, waist: 0.9, hip: 0.96 },
    athletic: { shoulder: 1.08, waist: 0.94, hip: 1.02 },
    feminine: { shoulder: 0.92, waist: 0.82, hip: 1.1 },
    curvy: { shoulder: 0.95, waist: 0.8, hip: 1.22 },
    heavy: { shoulder: 1.1, waist: 1.12, hip: 1.14 },
  };
  const build = buildMap[buildType] || buildMap.neutral;
  const muscle = clamp(n(d.muscle, 0), 0, 1);
  const shoulderW = 0.118 * H * breadth * build.shoulder * (1 + muscle * 0.08);
  const waistW = 0.078 * H * breadth * build.waist * (1 + muscle * 0.02);
  const hipW = 0.092 * H * hipWidth * build.hip;
  const headR = 0.0635 * H * headScale;
  const legLen = H * 0.49 * legLength;
  const torsoLen = H * 0.31 * torsoLength;
  const hipY = legLen;
  const shoulderY = hipY + torsoLen;
  const neckY = shoulderY + H * 0.035;
  const headCenter = neckY + headR * 0.92;
  const skinColor = hex(d.skinTone, '#f0cfb4');
  const hairColor = hex(d.hairColor, '#b9bec9');
  const tipColorHex = d.hairHighlight ? hex(d.hairHighlight, hairColor) : hairColor;
  const topColor = hex(d.outfitColor, '#f2f1ec');
  const bottomColor = hex(d.bottomColor, shade(topColor, -62));
  const sleeveColor = hex(d.sleeveColor, d.outfitTop === 'shirt' ? '#17181d' : topColor);
  const collarColor = hex(d.collarColor, sleeveColor);
  const accentColor = hex(d.accentColor, '#c9a45c');
  const shoeColor = hex(d.shoeColor, '#17181d');
  const realismPreset = String(d.realismPreset || 'semi-realistic');
  const classic = realismPreset === 'classic-anime';
  const realistic = !classic;
  const realistic3d = realismPreset === 'realistic-3d';
  const cinematic = realismPreset === 'cinematic-anime' || realistic3d;
  const skinDetail = clamp(n(d.skinDetail, 0.7), 0, 1);
  // Each style preset retunes the generated asset itself: face density, eye and
  // hair construction, material response and environment strength. Sliders stay
  // authoritative and the preset is applied as an offset on top of them.
  const presetTune: Record<string, { facial: number; eye: number; hair: number; rough: number; env: number }> = {
    'classic-anime': { facial: -0.25, eye: -0.15, hair: 0, rough: 0.04, env: 1 },
    'semi-realistic': { facial: 0, eye: 0, hair: 0, rough: 0, env: 1 },
    'cinematic-anime': { facial: 0.15, eye: 0.15, hair: 0.15, rough: -0.08, env: 1.18 },
    'realistic-3d': { facial: 0.3, eye: 0.2, hair: 0.25, rough: 0.06, env: 0.9 },
    'stylized-game': { facial: -0.2, eye: -0.1, hair: -0.2, rough: 0.09, env: 0.85 },
  };
  const tune = presetTune[realismPreset] || presetTune['semi-realistic'];
  const eyeRealism = clamp(n(d.eyeRealism, 0.8) + tune.eye, 0, 1);
  const hairRealism = clamp(n(d.hairRealism, 0.72) + tune.hair, 0, 1);
  const facialDetail = clamp(n(d.facialDetail, 0.8) + tune.facial, 0, 1);
  const materialRoughness = clamp(n(d.materialRoughness, 0.58) + tune.rough, 0.2, 0.95);
  const envScale = tune.env;
  const outlineStrength = clamp(n(d.outlineStrength, classic ? 0.9 : realistic3d ? 0 : 0.35), 0, 1);
  const outline = d.styleOutline !== false && outlineStrength > 0.015;
  const outlineScale = 1.003 + outlineStrength * clamp(n(d.outlineWidth, 1), 0.4, 2) * 0.011;

  // Toon ramps remain available for the Classic Anime preset. Semi-realistic
  // modes use PBR materials, procedural skin/fabric maps and hair cards.
  const ramp = makeGradient(THREE, [72, 132, 190, 238]);
  const skinRamp = makeGradient(THREE, [96, 174, 226, 250]);
  const skinMaps = realistic ? createSkinMaps(THREE, skinDetail) : null;
  const fabricMaps = realistic ? createFabricMaps(THREE, 0.55 + facialDetail * 0.3) : null;
  const skin = realistic
    ? new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(skinColor).multiplyScalar(0.93), map: skinMaps!.albedo, normalMap: skinMaps!.normal,
        normalScale: new THREE.Vector2(0.11 * (0.5 + skinDetail * 0.7), 0.11 * (0.5 + skinDetail * 0.7)),
        roughnessMap: skinMaps!.roughness, roughness: Math.min(0.92, materialRoughness + 0.12),
        metalness: 0, clearcoat: 0.02, clearcoatRoughness: 0.7,
        sheen: 0.12, sheenColor: new THREE.Color(shade(skinColor, 12)), sheenRoughness: 0.86,
        envMapIntensity: 0.46 * envScale,
      })
    : new THREE.MeshToonMaterial({ color: skinColor, gradientMap: skinRamp });
  if (realistic) {
    // Wrap-lit subsurface approximation: skin and lips bleed warmth into shadow
    // instead of ending at a hard terminator (see applySubsurfaceScattering).
    applySubsurfaceScattering(skin, THREE, { wrap: 0.34 + skinDetail * 0.22, tint: '#e2654b', tintStrength: 0.42 + skinDetail * 0.18 });
  }
  const cloth = (color: string) => realistic
    ? new THREE.MeshPhysicalMaterial({
        color, normalMap: fabricMaps!.normal, normalScale: new THREE.Vector2(0.065, 0.065),
        roughnessMap: fabricMaps!.roughness, roughness: materialRoughness,
        metalness: 0, sheen: 0.28, sheenColor: new THREE.Color(shade(color, 8)), sheenRoughness: 0.78,
        envMapIntensity: 0.42 * envScale,
      })
    : new THREE.MeshToonMaterial({ color, gradientMap: ramp });
  const toon = (color: string) => realistic
    ? new THREE.MeshStandardMaterial({ color, roughness: Math.min(0.92, materialRoughness + 0.06), metalness: 0 })
    : new THREE.MeshToonMaterial({ color, gradientMap: ramp });
  const hairMaterial = realistic
    ? new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0.58, 0.58, 0.64), vertexColors: true, map: createHairCardTexture(THREE, 0), alphaTest: 0.26,
        side: THREE.DoubleSide, roughness: 0.5 + (1 - hairRealism) * 0.16,
        metalness: 0, clearcoat: 0.06, clearcoatRoughness: 0.55,
        sheen: 0.26, sheenColor: new THREE.Color(shade(hairColor, 14)), sheenRoughness: 0.66,
        envMapIntensity: 0.46 * envScale,
      })
    : new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: ramp });
  const hairShellMaterial = realistic
    ? new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0.56, 0.57, 0.62), vertexColors: true, side: THREE.DoubleSide, roughness: 0.6, metalness: 0, clearcoat: 0.1,
        clearcoatRoughness: 0.6, envMapIntensity: 0.48 * envScale,
        sheen: 0.3, sheenColor: new THREE.Color(shade(hairColor, 10)), sheenRoughness: 0.7,
      })
    : new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: ramp });
  const hairSolid = realistic
    ? new THREE.MeshStandardMaterial({ color: hairColor, roughness: 0.52, metalness: 0 })
    : toon(hairColor);
  const topMat = cloth(topColor);
  const sleeveMat = cloth(sleeveColor);
  const bottomMat = cloth(bottomColor);
  const shoeMat = realistic
    ? new THREE.MeshPhysicalMaterial({ color: shoeColor, roughness: 0.52, metalness: 0.04, clearcoat: 0.28, clearcoatRoughness: 0.42, envMapIntensity: 0.65 })
    : toon(shoeColor);
  const soleMat = cloth(shade(shoeColor, 42));
  const accentMat = realistic
    ? new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.3, metalness: 0.65 })
    : toon(accentColor);
  const outlineMat = new THREE.MeshBasicMaterial({ color: '#17131d', side: THREE.BackSide });

  const figure = new THREE.Group();
  const outlineRoots: any[] = [];
  const add = (parent: any, mesh: any, outlineIt = false) => { parent.add(mesh); if (outlineIt) outlineRoots.push(mesh); return mesh; };
  const mesh = (geometry: any, material: any) => new THREE.Mesh(geometry, material);
  const ball = (radius: number, material: any, scale?: [number, number, number]) => {
    const m = mesh(new THREE.SphereGeometry(radius, 20, 14), material);
    if (scale) m.scale.set(scale[0], scale[1], scale[2]);
    return m;
  };

  // ------------------------------------------------------------------ legs
  const pantsColor = d.outfitBottom === 'jeans' ? (d.bottomColor || '#344b66') : bottomColor;
  const pantsMat = toon(pantsColor);
  const legRadius = 0.042 * H * (d.outfitBottom === 'cargos' || d.outfitBottom === 'cargo' ? 1.24 : d.outfitBottom === 'leggings' ? 0.86 : 1.08);
  const thighLen = legLen * 0.51;
  const calfLen = legLen - thighLen;
  const legGroups: any[] = [];
  const kneeGroups: any[] = [];
  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(side * 0.055 * H * hipWidth, hipY, 0);
    const pants = d.outfitBottom === 'skirt' || d.outfitBottom === 'shorts';
    const thighMat = pants ? skin : pantsMat;
    const calfMat = d.outfitBottom === 'shorts' ? skin : pantsMat;
    const thigh = mesh(loft(THREE, [
      { y: 0, r: legRadius * 1.12 },
      { y: -thighLen * 0.55, r: legRadius * 1.06 },
      { y: -thighLen, r: legRadius * 0.84 },
    ], 18, 0.96), thighMat);
    add(leg, thigh, true);
    const knee = new THREE.Group();
    knee.position.y = -thighLen;
    add(knee, ball(legRadius * 0.75, calfMat), true);
    const calf = mesh(loft(THREE, [
      { y: 0, r: legRadius * 0.78 },
      { y: -calfLen * 0.45, r: legRadius * 0.84 },
      { y: -calfLen, r: legRadius * 0.60 },
    ], 18, 0.94), calfMat);
    add(knee, calf, true);
    if (realistic && !pants) {
      // Loose-trouser breaks: a couple of raised folds where the cloth piles
      // over the knee and above the ankle, so the leg is not a smooth tube.
      const foldMatP = cloth(shade(pantsColor, -10));
      for (let f = 0; f < 2; f++) {
        const fy = -calfLen * (0.42 + f * 0.16);
        const rr = legRadius * (0.82 - f * 0.08);
        add(knee, tube(THREE, [
          new THREE.Vector3(-rr * 0.8, fy, rr * 0.55),
          new THREE.Vector3(0, fy - legRadius * 0.16, rr * 0.9),
          new THREE.Vector3(rr * 0.8, fy, rr * 0.55),
        ], H * 0.0022, foldMatP, 12, 4), false);
      }
    }
    // Shoes ---------------------------------------------------------------
    const shoe = new THREE.Group();
    shoe.position.set(0, -calfLen, 0.022 * H);
    const soleHeight = d.shoeStyle === 'platform' ? 0.030 * H : d.shoeStyle === 'flats' ? 0.012 * H : 0.020 * H;
    const sole = mesh(new THREE.BoxGeometry(0.047 * H * footScale, soleHeight, 0.115 * H * footScale), soleMat);
    sole.position.set(0, -soleHeight / 2, 0.012 * H * footScale);
    add(shoe, sole, true);
    const upper = ball(0.028 * H * footScale, shoeMat, [0.92, 0.72, 1.75]);
    upper.position.set(0, 0.010 * H, 0.012 * H);
    add(shoe, upper, true);
    const toe = ball(0.026 * H * footScale, shoeMat, [0.96, 0.60, 1.25]);
    toe.position.set(0, 0.004 * H, 0.058 * H);
    add(shoe, toe, true);
    const heel = ball(0.023 * H * footScale, shoeMat, [0.9, 0.9, 0.9]);
    heel.position.set(0, 0.010 * H, -0.030 * H);
    add(shoe, heel, true);
    const tongue = ball(0.021 * H * footScale, toon(shade(shoeColor, 16)), [0.9, 0.5, 1.0]);
    tongue.position.set(0, 0.020 * H, 0.016 * H);
    add(shoe, tongue, true);
    if (d.shoeStyle === 'sneakers' && realistic) {
      const laceMat = new THREE.MeshStandardMaterial({ color: shade(shoeColor, 42), roughness: 0.78 });
      for (let lace = 0; lace < 3; lace++) {
        const y = 0.024 * H + lace * 0.0065 * H;
        const z = 0.020 * H + lace * 0.008 * H;
        add(shoe, tube(THREE, [
          new THREE.Vector3(-0.020 * H * footScale, y, z),
          new THREE.Vector3(0, y + 0.002 * H, z + 0.004 * H),
          new THREE.Vector3(0.020 * H * footScale, y, z),
        ], 0.0016 * H, laceMat, 10, 4), false);
      }
      const toeCap = tube(THREE, [
        new THREE.Vector3(-0.022 * H * footScale, 0.012 * H, 0.062 * H),
        new THREE.Vector3(0, 0.016 * H, 0.072 * H),
        new THREE.Vector3(0.022 * H * footScale, 0.012 * H, 0.062 * H),
      ], 0.0014 * H, new THREE.MeshStandardMaterial({ color: shade(shoeColor, 20), roughness: 0.55 }), 12, 4);
      add(shoe, toeCap, true);
    }
    if (d.shoeStyle === 'boots') {
      const shaft = mesh(new THREE.CylinderGeometry(legRadius * 0.8, legRadius * 0.9, 0.10 * H, 14), shoeMat);
      shaft.position.y = calfLen * 0.72;
      add(knee, shaft, true);
    }
    if (d.shoeStyle === 'formal') {
      const heelBlock = mesh(new THREE.BoxGeometry(0.030 * H, 0.026 * H, 0.030 * H), soleMat);
      heelBlock.position.set(0, -0.020 * H, -0.038 * H);
      add(shoe, heelBlock, true);
      const oxford = ball(0.020 * H, toon(shade(shoeColor, 18)), [0.85, 0.55, 1.5]);
      oxford.position.set(0, 0.021 * H, 0.020 * H);
      add(shoe, oxford, false);
    }
    shoe.position.y = -calfLen + soleHeight;
    knee.add(shoe);
    leg.add(knee);
    figure.add(leg);
    legGroups.push(leg);
    kneeGroups.push(knee);
  }
  // Skirt/dress volume sits over the hips, above the legs.
  if (d.outfitBottom === 'skirt' || d.outfitTop === 'dress' || d.outfitTop === 'robe') {
    const skirt = mesh(loft(THREE, [
      { y: 0, r: hipW * 0.98 },
      { y: -H * 0.06, r: hipW * 1.18 },
      { y: -H * 0.18, r: hipW * 1.45 },
    ], 22, 0.90), d.outfitTop === 'robe' ? toon(shade(topColor, -16)) : topMat);
    skirt.position.y = hipY + H * 0.025;
    add(figure, skirt, true);
  }

  // ------------------------------------------------------------------ torso
  const torso = new THREE.Group();
  torso.position.y = hipY;
  // A shirt hangs off the shoulders instead of tracing the waist, so the
  // profile stays close to the body but keeps a little cloth between the
  // waist and the hem.
  const torsoGeo = loft(THREE, [
    { y: 0, r: hipW * 1.06 },
    { y: torsoLen * 0.16, r: waistW * 1.16 },
    { y: torsoLen * 0.42, r: waistW * 1.12 },
    { y: torsoLen * 0.62, r: waistW * 1.26 },
    { y: torsoLen * 0.80, r: shoulderW * 0.94 },
    { y: torsoLen, r: shoulderW * 0.76 },
  ], 36, 1.0);
  const torsoPos = torsoGeo.attributes.position;
  for (let i = 0; i < torsoPos.count; i++) {
    const vy = torsoPos.getY(i) / torsoLen;
    const vz = torsoPos.getZ(i);
    if (vz > 0) {
      // Chest volume and a slightly tucked lower belly.
      torsoPos.setZ(i, vz + Math.exp(-Math.pow((vy - 0.60) / 0.16, 2)) * 0.018 * H - Math.exp(-Math.pow((vy - 0.20) / 0.18, 2)) * 0.008 * H);
    } else {
      // Shoulder blades and the small of the back.
      torsoPos.setZ(i, vz - Math.exp(-Math.pow((vy - 0.62) / 0.20, 2)) * 0.012 * H + Math.exp(-Math.pow((vy - 0.25) / 0.16, 2)) * 0.006 * H);
    }
  }
  torsoGeo.computeVertexNormals();
  const torsoMesh = mesh(torsoGeo, topMat);
  add(torso, torsoMesh, false); // top cap already hides most silhouette; avoids an outline ring at the collar
  // Neck and trapezius: a tapered loft with a slight forward curve and a
  // wider base, so the neck grows out of the shoulder line rather than sitting
  // on a cylindrical post.
  const neck = mesh(loft(THREE, [
    { y: 0, r: headR * 0.34 },
    { y: H * 0.018, r: headR * 0.285 },
    { y: H * 0.042, r: headR * 0.255 },
    { y: H * 0.058, r: headR * 0.25 },
  ], 28, 0.94), skin);
  neck.position.set(0, torsoLen - H * 0.004, -headR * 0.012);
  add(torso, neck, true);
  const trapezius = mesh(new THREE.SphereGeometry(1, 36, 18, 0, Math.PI * 2, 0, Math.PI * 0.56), topMat);
  trapezius.scale.set(shoulderW * 0.84, H * 0.032, waistW * 0.66);
  trapezius.position.y = torsoLen - H * 0.024;
  trapezius.rotation.x = Math.PI * 0.04;
  add(torso, trapezius, true);
  // Collar / neckline.
  const collar = mesh(new THREE.TorusGeometry(headR * 0.52, headR * 0.075, 8, 24), toon(collarColor));
  collar.rotation.x = Math.PI / 2;
  collar.scale.z = 0.86;
  collar.position.y = torsoLen - H * 0.004;
  add(torso, collar, true);
  const collarV = mesh(new THREE.ConeGeometry(headR * 0.18, headR * 0.28, 4), toon(collarColor));
  collarV.rotation.x = Math.PI;
  collarV.position.set(0, torsoLen - H * 0.012, shoulderW * 0.46);
  add(torso, collarV, true);
  // Hoodie / jacket silhouette additions.
  if (d.outfitTop === 'hoodie') {
    const hood = mesh(new THREE.SphereGeometry(headR * 0.9, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.58), topMat);
    hood.position.set(0, torsoLen + headR * 0.08, -headR * 0.32);
    hood.rotation.x = -0.25;
    add(torso, hood, true);
    const pocket = mesh(new THREE.BoxGeometry(waistW * 1.25, H * 0.055, H * 0.012), toon(shade(topColor, -10)));
    pocket.position.set(0, torsoLen * 0.38, waistW * 0.6);
    add(torso, pocket, true);
  }
  if (d.outfitTop === 'jacket') {
    for (const side of [-1, 1]) {
      const lapel = mesh(new THREE.BoxGeometry(waistW * 0.34, torsoLen * 0.42, H * 0.012), toon(shade(topColor, -14)));
      lapel.position.set(side * waistW * 0.42, torsoLen * 0.66, waistW * 0.61);
      lapel.rotation.z = side * 0.16;
      add(torso, lapel, true);
    }
  }
  if (d.outfitTop === 'armor') {
    const plateMat = toon(shade(topColor, 18));
    const chestPlate = mesh(new THREE.SphereGeometry(waistW * 0.95, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), plateMat);
    chestPlate.position.set(0, torsoLen * 0.60, waistW * 0.42);
    chestPlate.rotation.x = Math.PI * 0.52;
    chestPlate.scale.set(1.0, 1.0, 0.55);
    add(torso, chestPlate, true);
    for (const side of [-1, 1]) {
      const pauldron = ball(shoulderW * 0.34, plateMat, [1.1, 0.6, 0.95]);
      pauldron.position.set(side * shoulderW * 1.02, torsoLen - H * 0.018, 0);
      add(torso, pauldron, true);
    }
  }
  if (d.outfitTop === 'tunic') {
    const tunicHem = mesh(new THREE.CylinderGeometry(hipW * 1.02, hipW * 1.22, H * 0.10, 24, 1, true), toon(shade(topColor, -8)));
    tunicHem.position.y = -H * 0.03;
    add(torso, tunicHem, true);
  }
  // Shirt hem: a soft horizontal fold where the tee meets the trousers.
  for (const side of [-1, 1]) {
    const drape = tube(THREE, [
      new THREE.Vector3(side * waistW * 0.7, torsoLen * 0.42, waistW * 0.55),
      new THREE.Vector3(side * waistW * 0.82, torsoLen * 0.25, waistW * 0.5),
      new THREE.Vector3(side * waistW * 0.9, torsoLen * 0.09, waistW * 0.42),
    ], 0.0025 * H, toon(shade(topColor, -10)), 10, 4);
    add(torso, drape, false);
  }
  const hem = mesh(new THREE.TorusGeometry(waistW * 1.12, 0.006 * H, 6, 26), toon(shade(topColor, -12)));
  hem.rotation.x = Math.PI / 2;
  hem.scale.z = 0.62;
  hem.position.y = torsoLen * 0.06;
  add(torso, hem, false);
  // Fabric folds: raised, cloth-coloured ridges at the waist, chest and sides.
  // These are geometry (normal-mapped cloth plus actual ridges), not painted
  // lines, so they catch the key light in profile and close-up.
  if (realistic) {
    // Keep folds at the hem and one side drape; broad raised bands across the
    // chest read as corrugation, not cloth. The normal map carries the rest.
    const foldMat = cloth(shade(topColor, -7));
    add(torso, tube(THREE, [
      new THREE.Vector3(-waistW * 0.78, torsoLen * 0.14, waistW * 0.54),
      new THREE.Vector3(-waistW * 0.2, torsoLen * 0.11, waistW * 0.7),
      new THREE.Vector3(waistW * 0.46, torsoLen * 0.13, waistW * 0.68),
      new THREE.Vector3(waistW * 0.82, torsoLen * 0.17, waistW * 0.5),
    ], H * 0.0016, foldMat, 18, 4), false);
  }
  // Trouser waistband + belt loops.
  const waistband = mesh(new THREE.TorusGeometry(hipW * 0.96, H * 0.006, 6, 28), toon(shade(pantsColor, -20)));
  waistband.rotation.x = Math.PI / 2;
  waistband.position.y = H * 0.01;
  add(torso, waistband, true);
  if (d.outfitBottom === 'formal' || d.outfitBottom === 'fantasy') {
    const trim = mesh(new THREE.TorusGeometry(hipW * 0.99, H * 0.005, 5, 26), accentMat);
    trim.rotation.x = Math.PI / 2;
    trim.scale.z = 0.72;
    trim.position.y = H * 0.008;
    add(torso, trim, false);
  }
  if ((d.accessories || []).includes('belt')) {
    const belt = mesh(new THREE.TorusGeometry(hipW * 1.0, H * 0.009, 7, 28), toon('#26221e'));
    belt.rotation.x = Math.PI / 2;
    belt.position.y = H * 0.012;
    add(torso, belt, true);
    const buckle = mesh(new THREE.BoxGeometry(H * 0.032, H * 0.022, H * 0.008), accentMat);
    buckle.position.set(0, H * 0.012, hipW * 0.64);
    add(torso, buckle, true);
  }
  figure.add(torso);

  // ------------------------------------------------------------------ arms
  const upperLen = H * 0.155 * armLength;
  const foreLen = H * 0.145 * armLength;
  const armRadius = 0.030 * H * (1 + muscle * 0.12);
  const sleeveOn = d.outfitTop !== 'sleeveless' && d.outfitTop !== 'dress' && d.outfitTop !== 'robe';
  const armMat = sleeveOn ? sleeveMat : skin;
  const shoulderGroups: any[] = [];
  const elbowGroups: any[] = [];
  const handGroups: any[] = [];
  for (const side of [-1, 1]) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * shoulderW * 0.84, hipY + torsoLen - H * 0.022, 0);
    shoulder.rotation.z = side * 0.10;
    const upper = mesh(loft(THREE, [
      { y: upperLen * 0.10, r: armRadius * 0.96 },
      { y: upperLen * 0.02, r: armRadius * 1.10 },
      { y: 0, r: armRadius * 1.24 },
      { y: -upperLen * 0.22, r: armRadius * 1.04 },
      { y: -upperLen * 0.55, r: armRadius },
      { y: -upperLen, r: armRadius * 0.82 },
    ], 20, 0.9), armMat);
    add(shoulder, upper, true);
    const elbow = new THREE.Group();
    elbow.position.y = -upperLen;
    add(elbow, ball(armRadius * 0.84, armMat), true);
    const fore = mesh(loft(THREE, [
      { y: 0, r: armRadius * 0.84 },
      { y: -foreLen * 0.6, r: armRadius * 0.72 },
      { y: -foreLen, r: armRadius * 0.5 },
    ], 16, 0.9), armMat);
    add(elbow, fore, true);
    if (sleeveOn) {
      const cuff = mesh(new THREE.TorusGeometry(armRadius * 0.52, H * 0.005, 6, 14), toon(shade(sleeveColor, 22)));
      cuff.rotation.x = Math.PI / 2;
      cuff.position.y = -foreLen;
      add(elbow, cuff, true);
    }
    const hand = new THREE.Group();
    hand.position.y = -foreLen - H * 0.012;
    // Wrist, palm, four three-segment fingers and a thumb. The silhouette is
    // deliberately narrow at the wrist and wider across the knuckles.
    const wrist = mesh(new THREE.CylinderGeometry(armRadius * 0.44 * handScale, armRadius * 0.48 * handScale, armRadius * 0.3 * handScale, 14), skin);
    wrist.position.y = -armRadius * 0.15;
    add(hand, wrist, false);
    const palm = ball(armRadius * 0.58 * handScale, skin, [1.0, 1.26, 0.58]);
    palm.position.y = -armRadius * 0.62 * handScale;
    add(hand, palm, true);
    const fingerLengths = [0.78, 1.0, 0.94, 0.76];
    for (let finger = 0; finger < 4; finger++) {
      const spread = (finger - 1.5) * armRadius * 0.23 * handScale;
      const fLen = armRadius * 0.34 * handScale * fingerLengths[finger];
      const digit = new THREE.Group();
      digit.position.set(spread, -armRadius * 1.02 * handScale, armRadius * 0.015);
      digit.rotation.z = (finger - 1.5) * 0.075;
      digit.rotation.x = 0.08 + finger * 0.018;
      let joint = digit;
      for (let segment = 0; segment < 3; segment++) {
        const segLen = fLen * (segment === 0 ? 0.42 : segment === 1 ? 0.34 : 0.24);
        const segRadius = armRadius * (0.105 - segment * 0.012) * handScale;
        const bone = mesh(new THREE.CapsuleGeometry(segRadius, Math.max(segRadius * 0.8, segLen - segRadius * 2), 4, 10), skin);
        bone.position.y = -segLen / 2;
        add(joint, bone, false);
        if (segment === 2) {
          const nail = ball(segRadius * 0.72, new THREE.MeshPhysicalMaterial({ color: shade(skinColor, 20), roughness: 0.3, clearcoat: 0.4 }), [0.9, 0.8, 0.35]);
          nail.position.set(0, -segLen * 0.82, segRadius * 0.64);
          add(joint, nail, false);
        }
        if (segment < 2) {
          const next = new THREE.Group();
          next.position.y = -segLen;
          next.rotation.x = 0.10;
          joint.add(next);
          joint = next;
        }
      }
      hand.add(digit);
    }
    const thumb = new THREE.Group();
    thumb.position.set(-side * armRadius * 0.48 * handScale, -armRadius * 0.62 * handScale, armRadius * 0.16);
    thumb.rotation.z = -side * 0.55;
    thumb.rotation.x = 0.32;
    const thumbBone = mesh(new THREE.CapsuleGeometry(armRadius * 0.13 * handScale, armRadius * 0.48 * handScale, 4, 10), skin);
    thumbBone.position.y = -armRadius * 0.25 * handScale;
    add(thumb, thumbBone, false);
    const thumbTip = ball(armRadius * 0.12 * handScale, skin, [0.9, 1.1, 0.8]);
    thumbTip.position.y = -armRadius * 0.62 * handScale;
    add(thumb, thumbTip, false);
    hand.add(thumb);
    elbow.add(hand);
    handGroups.push(hand);
    shoulder.add(elbow);
    figure.add(shoulder);
    shoulderGroups.push(shoulder);
    elbowGroups.push(elbow);
  }

  // ------------------------------------------------------------------ head
  const head = new THREE.Group();
  head.position.set(0, headCenter, 0);
  const craniumSegments = Math.round(72 + facialDetail * 56);
  const skullGeo = sculptHeadGeometry(THREE, {
    headR, faceWidth, faceLength, jawWidth, jawSharpness: jawSharp, cheekFullness,
    chinLength, foreheadHeight: forehead, chinShape: String(d.chinShape || 'soft'),
    facialDetail, segments: craniumSegments,
  });
  const skull = mesh(skullGeo, skin);
  add(head, skull, true);
  // Ears: a modelled helix, concha bowl and lobe. The ear plane follows the
  // skull side instead of reading as a disc stuck to the head.
  for (const side of [-1, 1]) {
    const ear = new THREE.Group();
    ear.position.set(side * headR * (1.0 * faceWidth), headR * (-0.02 + earPosition), -headR * 0.005);
    ear.rotation.y = side * -0.12;
    const outer = mesh(new THREE.SphereGeometry(headR * 0.152 * earSize, 28, 18), skin);
    outer.scale.set(0.34, 0.94, 0.52);
    add(ear, outer, true);
    const helix = mesh(new THREE.TorusGeometry(headR * 0.09 * earSize, headR * 0.014 * earSize, 8, 24, Math.PI * 1.35), skin);
    helix.rotation.y = Math.PI / 2;
    helix.rotation.z = side * 0.22;
    helix.position.set(side * headR * 0.018, headR * 0.015, 0);
    add(ear, helix, false);
    const concha = ball(headR * 0.067 * earSize, toon(shade(skinColor, -16)), [0.24, 0.78, 0.42]);
    concha.position.set(side * -headR * 0.022, -headR * 0.01, headR * 0.006);
    add(ear, concha, false);
    const lobe = ball(headR * 0.045 * earSize, skin, [0.44, 0.66, 0.5]);
    lobe.position.set(side * -headR * 0.012, -headR * 0.105 * earSize, headR * 0.005);
    add(ear, lobe, false);
    if (String(d.earShape || 'round') === 'pointed') {
      const tip = mesh(new THREE.ConeGeometry(headR * 0.065 * earSize, headR * 0.3 * earSize, 8), skin);
      tip.position.set(side * headR * 0.015, headR * 0.18, -headR * 0.01);
      tip.rotation.z = side * -0.36;
      add(ear, tip, true);
    }
    head.add(ear);
  }

  const expr = expressionShape(String(d.expression || 'neutral'), n(d.expressionIntensity, 0.85));
  const eyeColor = hex(d.eyeColor, '#e0a42f');
  const lashColor = shade(hairColor, -58);
  const browColor = d.eyebrowColor ? hex(d.eyebrowColor, lashColor) : shade(hairColor, -42);
  const eyeGroups: any[] = [];
  const browGroups: any[] = [];
  const eyelids: any[] = [];
  const eyeShape: Record<string, [number, number]> = { round: [1, 1], almond: [1.22, 0.82], narrow: [1.16, 0.58], anime: [1.16, 1.12] };
  const [shapeX, shapeY] = eyeShape[d.eyeShape || 'anime'] || eyeShape.anime;
  const eyeW = headR * 0.205 * eyeScale * eyeWidth * shapeX;
  const eyeH = headR * 0.252 * eyeScale * shapeY;
  const eyeX = headR * 0.39 * eyeSpacing * faceWidth;
  const eyeY = headR * 0.035;
  const eyeZ = headR * 0.765;
  const eyeDepth = headR * (0.16 + eyeRealism * 0.03);
  const scleraMat = realistic
    ? new THREE.MeshPhysicalMaterial({
        color: '#f7f0e8', map: createScleraTexture(THREE), roughness: 0.34, metalness: 0,
        clearcoat: 0.45, clearcoatRoughness: 0.18, sheen: 0.12, sheenColor: new THREE.Color('#ffd9cf'),
        envMapIntensity: 0.9,
      })
    : new THREE.MeshToonMaterial({ color: '#f7f4ef', gradientMap: skinRamp });
  const irisMat = realistic
    ? new THREE.MeshStandardMaterial({
        map: createIrisTexture(THREE, eyeColor), color: '#ffffff', roughness: 0.26, metalness: 0,
        emissive: new THREE.Color(eyeColor).multiplyScalar(0.055), envMapIntensity: 0.8,
      })
    : new THREE.MeshBasicMaterial({ map: createIrisTexture(THREE, eyeColor), color: eyeColor });
  const pupilMat = new THREE.MeshPhysicalMaterial({ color: '#120d10', roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 1.1 });
  const corneaMat = realistic
    ? new THREE.MeshPhysicalMaterial({
        color: '#ffffff', transparent: true, opacity: 0.12, roughness: 0.025, metalness: 0,
        clearcoat: 1, clearcoatRoughness: 0.02, ior: 1.38, envMapIntensity: 2.1, depthWrite: false,
      })
    : new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.06, depthWrite: false });
  const lashMat = realistic
    ? new THREE.MeshStandardMaterial({ color: lashColor, roughness: 0.64, metalness: 0 })
    : new THREE.MeshBasicMaterial({ color: lashColor });
  const browMat = realistic
    ? new THREE.MeshStandardMaterial({ color: browColor, roughness: 0.72, metalness: 0 })
    : new THREE.MeshBasicMaterial({ color: browColor });
  const lipMat = realistic
    ? applySubsurfaceScattering(
        new THREE.MeshPhysicalMaterial({ color: shade(skinColor, -19), roughness: 0.34, clearcoat: 0.22, clearcoatRoughness: 0.38, sheen: 0.35, sheenColor: new THREE.Color('#ff9a8a') }),
        THREE, { wrap: 0.7, tint: '#d94a3a', tintStrength: 0.7 },
      )
    : new THREE.MeshBasicMaterial({ color: shade(skinColor, -46) });
  const frontDisc = (radius: number, depth: number, squash = 1) => {
    const geometry = new THREE.CircleGeometry(radius, 64);
    const pos = geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i) * squash;
      const z = Math.sqrt(Math.max(0, radius * radius - x * x - (y / squash) * (y / squash))) * (depth / Math.max(0.0001, radius)) * 0.72;
      pos.setXYZ(i, x, y, z);
    }
    geometry.computeVertexNormals();
    return geometry;
  };
  for (const side of [-1, 1]) {
    const group = new THREE.Group();
    group.position.set(side * eyeX, eyeY, eyeZ);
    group.rotation.z = side * eyeAngle;
    group.scale.y = Math.max(0.35, expr.eyeOpen);
    // Sclera is a curved eyeball, not a flat white disc. The lid opening is
    // formed by the skin shell above it, so the eyeball can remain spherical.
    const sclera = mesh(new THREE.SphereGeometry(1, 40, 28), scleraMat);
    sclera.scale.set(eyeW * 1.04, eyeH * 0.78, eyeDepth);
    add(group, sclera, false);
    const irisRadius = Math.min(eyeW * 0.66, eyeH * 0.82) * irisSize;
    const iris = mesh(frontDisc(irisRadius, eyeDepth * 0.95, 1), irisMat);
    iris.position.z = eyeDepth * 0.93;
    add(group, iris, false);
    const pupilRadius = irisRadius * (d.pupilShape === 'slit' ? 0.13 : 0.42);
    const pupil = mesh(frontDisc(pupilRadius, eyeDepth * 0.97, d.pupilShape === 'slit' ? 2.4 : 1), pupilMat);
    pupil.position.z = eyeDepth * 0.952;
    add(group, pupil, false);
    const cornea = mesh(new THREE.SphereGeometry(1.008, 36, 24), corneaMat);
    cornea.scale.set(eyeW * 1.045, eyeH * 0.785, eyeDepth * 1.01);
    cornea.userData.noOutline = true;
    add(group, cornea, false);
    const catchlight = ball(headR * 0.018, new THREE.MeshBasicMaterial({ color: '#fff8ec', transparent: true, opacity: 0.9 }), [1.25, 0.7, 0.35]);
    catchlight.position.set(-side * eyeW * 0.18, eyeH * 0.25, eyeDepth * 1.01);
    add(group, catchlight, false);
    const catchSmall = ball(headR * 0.008, new THREE.MeshBasicMaterial({ color: '#ffe9bc', transparent: true, opacity: 0.75 }), [1, 1, 0.4]);
    catchSmall.position.set(side * eyeW * 0.2, -eyeH * 0.2, eyeDepth * 1.01);
    add(group, catchSmall, false);
    // Almond eye aperture: a skin ring masks the sclera at the corners and
    // gives the eye a real lid opening instead of a protruding white sphere.
    const innerW = eyeW * 0.82, innerH = eyeH * 0.54;
    const outerW = eyeW * 1.02, outerH = eyeH * 1.005;
    const rimSegments = 64;
    const rimPos: number[] = [], rimUvs: number[] = [], rimIdx: number[] = [];
    for (let i = 0; i <= rimSegments; i++) {
      const a = (i / rimSegments) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      // Outer skin rim.
      rimPos.push(ca * outerW, sa * outerH, eyeDepth * 1.02);
      rimUvs.push(0, i / rimSegments);
      // Inner aperture edge.
      rimPos.push(ca * innerW, sa * innerH, eyeDepth * 1.045);
      rimUvs.push(1, i / rimSegments);
    }
    for (let i = 0; i < rimSegments; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      rimIdx.push(a, c, b, b, c, d);
    }
    const rimGeo = new THREE.BufferGeometry();
    rimGeo.setAttribute('position', new THREE.Float32BufferAttribute(rimPos, 3));
    rimGeo.setAttribute('uv', new THREE.Float32BufferAttribute(rimUvs, 2));
    rimGeo.setIndex(rimIdx);
    rimGeo.computeVertexNormals();
    const eyeRim = mesh(rimGeo, skin);
    eyeRim.userData.noOutline = true;
    add(group, eyeRim, false);
    // Blink shutter: a skin-coloured lid panel parked just above the aperture.
    // It slides down over the eye for a blink (the animation code drives it).
    const blinkLid = mesh(new THREE.CircleGeometry(1, 56), skin);
    blinkLid.scale.set(innerW * 1.02, innerH * 1.04, 1);
    blinkLid.position.set(0, innerH * 1.06, eyeDepth * 1.04);
    blinkLid.userData.noOutline = true;
    blinkLid.userData.openY = innerH * 1.06;
    blinkLid.userData.openScale = 1.04;
    add(group, blinkLid, false);
    eyelids.push(blinkLid);
    // Upper lid fold: a raised skin ridge above the aperture. It catches the
    // key light and casts a soft shadow into the eye, which is what separates a
    // modelled lid from a texture stuck on the eyeball.
    const lidShadow = tube(THREE, [
      new THREE.Vector3(-innerW * 0.94, innerH * 0.92, eyeDepth * 1.012),
      new THREE.Vector3(-innerW * 0.42, innerH * 1.24, eyeDepth * 1.0),
      new THREE.Vector3(0, innerH * 1.36, eyeDepth * 0.99),
      new THREE.Vector3(innerW * 0.42, innerH * 1.24, eyeDepth * 1.0),
      new THREE.Vector3(innerW * 0.94, innerH * 0.92, eyeDepth * 1.012),
    ], eyeH * 0.075, new THREE.MeshStandardMaterial({ color: shade(skinColor, -30), roughness: 0.78, transparent: true, opacity: 0.55 }), 12, 4);
    add(group, lidShadow, false);
    // Individual upper lashes following the aperture arc, plus a small wing.
    if (d.eyelashStyle !== 'none') {
      const lashCount = Math.round((realistic ? 8 : 7) * (0.7 + eyeRealism * 0.7) * (d.eyelashStyle === 'dramatic' ? 1.2 : 1));
      for (let i = 0; i < lashCount; i++) {
        const t = i / Math.max(1, lashCount - 1);
        const a = Math.PI * (0.12 + t * 0.76);
        const x = Math.cos(a) * innerW * 0.96;
        const y = Math.sin(a) * innerH * 0.94 + innerH * 0.03;
        const rootZ = eyeDepth * 1.03;
        const outward = (t - 0.5) * 0.55;
        const lash = mesh(taperedStrand(THREE, [
          new THREE.Vector3(x, y, rootZ),
          new THREE.Vector3(x + outward * eyeW * 0.08, y + eyeH * 0.12, rootZ + eyeDepth * 0.03),
          new THREE.Vector3(x + outward * eyeW * 0.18, y + eyeH * 0.22, rootZ + eyeDepth * 0.06),
        ], eyeH * 0.013, eyeH * 0.0028, new THREE.Color(lashColor), new THREE.Color(lashColor), 4, 6, 0.30), lashMat);
        add(group, lash, false);
      }
      const wing = mesh(taperedStrand(THREE, [
        new THREE.Vector3(side * innerW * 0.92, innerH * 0.20, eyeDepth * 1.02),
        new THREE.Vector3(side * innerW * 1.16, innerH * 0.26, eyeDepth * 0.92),
        new THREE.Vector3(side * innerW * 1.28, innerH * 0.12, eyeDepth * 0.84),
      ], eyeH * 0.016, eyeH * 0.0015, new THREE.Color(lashColor), new THREE.Color(lashColor), 5, 7, 0.42), lashMat);
      add(group, wing, false);
    }
    // Wet lower waterline inside the aperture.
    const waterline = tube(THREE, [
      new THREE.Vector3(-innerW * 0.8, -innerH * 0.86, eyeDepth * 0.94),
      new THREE.Vector3(0, -innerH * 1.0, eyeDepth * 1.0),
      new THREE.Vector3(innerW * 0.8, -innerH * 0.86, eyeDepth * 0.94),
    ], eyeH * 0.011, new THREE.MeshStandardMaterial({ color: '#d7aaa0', roughness: 0.3 }), 14, 4);
    add(group, waterline, false);
    // Upper lash line: a solid dark rim along the aperture, thickest at the
    // outer corner. This is what makes the eye read as a lid opening rather
    // than a disc printed on the face.
    const lidPoint = (a: number, scale = 1) => new THREE.Vector3(
      Math.cos(a) * innerW * scale,
      Math.sin(a) * innerH * scale,
      eyeDepth * 1.045,
    );
    const upperLidLine = tube(THREE, [
      lidPoint(Math.PI * 0.97, 0.98),
      lidPoint(Math.PI * 0.78, 0.99),
      lidPoint(Math.PI * 0.50, 1.0),
      lidPoint(Math.PI * 0.22, 0.99),
      lidPoint(Math.PI * 0.03, 0.97),
    ], eyeH * 0.042, lashMat, 10, 4);
    add(group, upperLidLine, false);
    const lidWing = mesh(taperedStrand(THREE, [
      lidPoint(Math.PI * 0.03, 0.97),
      new THREE.Vector3(innerW * 1.14, innerH * 0.16, eyeDepth * 0.99),
      new THREE.Vector3(innerW * 1.24, innerH * 0.04, eyeDepth * 0.93),
    ], eyeH * 0.030, eyeH * 0.002, new THREE.Color(lashColor), new THREE.Color(lashColor), 4, 6, 0.4), lashMat);
    add(group, lidWing, false);
    const lowerLashLine = tube(THREE, [
      new THREE.Vector3(-innerW * 0.72, -innerH * 0.66, eyeDepth * 1.02),
      new THREE.Vector3(0, -innerH * 0.86, eyeDepth * 1.04),
      new THREE.Vector3(innerW * 0.72, -innerH * 0.64, eyeDepth * 1.02),
    ], eyeH * 0.011, new THREE.MeshStandardMaterial({ color: shade(lashColor, 34), roughness: 0.58, transparent: true, opacity: 0.75 }), 10, 4);
    add(group, lowerLashLine, false);
    head.add(group);
    eyeGroups.push(group);

    const brow = new THREE.Group();
    brow.position.set(side * eyeX, headR * (0.50 + expr.browY), eyeZ + headR * 0.045);
    brow.rotation.z = side * (browAngle + expr.browTilt + (side > 0 ? expr.browAsym : -expr.browAsym));
    const browStrand = (offset: number, radius: number) => {
      const curve = tube(THREE, [
        new THREE.Vector3(-eyeW * 0.92, -headR * 0.012 + offset, 0),
        new THREE.Vector3(-eyeW * 0.25, headR * 0.015 + offset, headR * 0.008),
        new THREE.Vector3(eyeW * 0.45, headR * 0.022 + offset, 0),
        new THREE.Vector3(eyeW * 0.92, headR * 0.006 + offset, -headR * 0.004),
      ], headR * radius * browThickness * 1.25, browMat, 16, 4);
      add(brow, curve, false);
    };
    browStrand(0, 0.017);
    if (realistic) browStrand(-headR * 0.012, 0.010);
    head.add(brow);
    browGroups.push(brow);
  }
  // Nose: a soft bridge, a rounded tip, alae and restrained nostril shadows.
  const nose = new THREE.Group();
  nose.position.set(0, headR * (-0.06 + nosePosition), 0);
  const noseKind = String(d.noseShape || 'small');
  const bridgeLen = noseKind === 'straight' ? 0.34 : noseKind === 'button' ? 0.2 : 0.26;
  const bridgeW = noseKind === 'button' ? 0.072 : 0.062;
  const bridgeCurve = [
    new THREE.Vector3(0, headR * (0.23 + nosePosition), headR * 0.89),
    new THREE.Vector3(0, headR * 0.05, headR * 0.96),
    new THREE.Vector3(0, headR * (-0.075 + nosePosition), headR * 1.0),
  ];
  add(nose, tube(THREE, bridgeCurve, headR * bridgeW * noseSize, skin, 16, 7), false);
  const noseTip = mesh(new THREE.SphereGeometry(headR * 0.060 * noseSize, 24, 16), skin);
  noseTip.scale.set(noseKind === 'button' ? 1.18 : 0.9, 0.72, 0.72);
  noseTip.position.set(0, headR * (-0.075 + nosePosition), headR * 1.012);
  add(nose, noseTip, false);
  for (const side of [-1, 1]) {
    const ala = mesh(new THREE.SphereGeometry(headR * 0.038 * noseSize, 18, 12), skin);
    ala.scale.set(0.82, 0.72, 0.68);
    ala.position.set(side * headR * 0.050 * noseSize, headR * (-0.09 + nosePosition), headR * 0.988);
    add(nose, ala, false);
    const nostril = mesh(new THREE.SphereGeometry(headR * 0.016 * noseSize, 12, 8), new THREE.MeshStandardMaterial({ color: shade(skinColor, -62), roughness: 0.72 }));
    nostril.scale.set(1.0, 0.62, 0.35);
    nostril.position.set(side * headR * 0.027 * noseSize, headR * (-0.093 + nosePosition), headR * 1.0);
    add(nose, nostril, false);
  }
  const noseShadow = tube(THREE, [
    new THREE.Vector3(-headR * 0.040, -headR * 0.030, headR * 0.995),
    new THREE.Vector3(0, -headR * 0.048, headR * 1.018),
    new THREE.Vector3(headR * 0.040, -headR * 0.030, headR * 0.995),
  ], headR * 0.009, new THREE.MeshStandardMaterial({ color: shade(skinColor, -34), roughness: 0.8, transparent: true, opacity: 0.6 }), 10, 4);
  add(nose, noseShadow, false);
  head.add(nose);
  // Mouth: a shallow philtrum, upper/lower lip volumes and a clean lip line.
  const mouthGroup = new THREE.Group();
  mouthGroup.position.set(0, headR * (-0.43 + mouthPosition), headR * 1.0);
  const mouthW = headR * 0.30 * mouthWidth;
  const mouthCurve = expr.mouthCurve;
  const mouthPoints = [
    new THREE.Vector3(-mouthW, 0, 0),
    new THREE.Vector3(-mouthW * 0.45, mouthCurve * headR * 0.20, headR * 0.012),
    new THREE.Vector3(0, mouthCurve * headR * 0.30 + mouthPosition * headR * 0.4, headR * 0.018),
    new THREE.Vector3(mouthW * 0.45, mouthCurve * headR * 0.20, headR * 0.012),
    new THREE.Vector3(mouthW, 0, 0),
  ];
  mouthPoints.forEach(point => { point.y += Math.tan(expr.mouthTilt) * point.x * 0.35; });
  const upperLip = tube(THREE, [mouthPoints[0], mouthPoints[1], mouthPoints[2], mouthPoints[3], mouthPoints[4]], headR * 0.016 * lipFullness, lipMat, 18, 5);
  add(mouthGroup, upperLip, false);
  const lowerLip = mesh(new THREE.SphereGeometry(headR * 0.026 * lipFullness, 20, 12), lipMat);
  lowerLip.scale.set(mouthW / (headR * 0.062), 0.36, 0.42);
  lowerLip.position.set(0, -headR * 0.020, headR * 0.004);
  const lipLine = tube(THREE, mouthPoints.map(p => p.clone().setZ(p.z + headR * 0.007)), headR * 0.0055, new THREE.MeshStandardMaterial({ color: shade(skinColor, -52), roughness: 0.55 }), 18, 4);
  add(mouthGroup, lipLine, false);
  add(mouthGroup, lowerLip, false);
  if (expr.mouthOpen > 0.02) {
    const open = ball(headR * 0.035, new THREE.MeshBasicMaterial({ color: '#3a1f25' }), [mouthW / (headR * 0.06), expr.mouthOpen * 1.25, 0.45]);
    open.position.set(0, -headR * 0.012, headR * 0.012);
    add(mouthGroup, open, false);
    const teeth = mesh(new THREE.BoxGeometry(mouthW * 1.15, headR * 0.012, headR * 0.005), new THREE.MeshStandardMaterial({ color: '#f1e7d8', roughness: 0.28 }));
    teeth.position.set(0, headR * 0.006, headR * 0.02);
    add(mouthGroup, teeth, false);
  }
  const lipHighlight = tube(THREE, mouthPoints.map(p => p.clone().setZ(p.z + headR * 0.004)), headR * 0.004, new THREE.MeshBasicMaterial({ color: shade(skinColor, 24), transparent: true, opacity: 0.35 }), 18, 4);
  add(mouthGroup, lipHighlight, false);
  head.add(mouthGroup);
  if (n(d.blush, 0) > 0.01) {
    for (const side of [-1, 1]) {
      const blush = ball(headR * 0.15, new THREE.MeshBasicMaterial({ color: '#e88994', transparent: true, opacity: 0.20 * n(d.blush, 0.5) }), [1, 0.55, 0.35]);
      blush.position.set(side * headR * 0.52 * faceWidth, -headR * 0.18, headR * 0.67);
      add(head, blush, false);
    }
  }

  // ------------------------------------------------------------------ hair
  const hairRoot = new THREE.Color(hairColor);
  const hairTip = new THREE.Color(d.hairGradient === false ? hairColor : tipColorHex);
  const rand = seeded(`${d.hairStyle}|${d.hairColor}|${d.hairLength}|${d.hairVolume}|${d.hairFringe}|${d.bangs}`);
  const hairGroup = new THREE.Group();
  const hairStyle = String(d.hairStyle || 'layered');
  const useHairCards = realistic && hairRealism > 0.25 && !['bald', 'buzz', 'curly', 'mohawk'].includes(hairStyle);
  const bristle = (points: any[], rootR: number, tipR: number, rootColor: any = hairRoot, tipColor: any = hairTip, radial = 6, pathSegments = 12, flatten = 1) => {
    // Small per-clump value shifts stop overlapping layers from merging into
    // one smooth mass under cel lighting.
    const tone = 0.60 + rand() * 0.46;
    const cr = rootColor.clone().multiplyScalar(tone);
    const ct = tipColor.clone().multiplyScalar(0.94 + rand() * 0.12);
    if (useHairCards) {
      const geometry = createHairCardGeometry(
        THREE, points, rootR * 1.02, Math.max(tipR * 1.35, rootR * 0.09), cr, ct,
        Math.max(12, pathSegments), 0.22 + hairRealism * 0.2,
        { twist: (rand() - 0.5) * 2.1, curl: (rand() - 0.35) * 0.8, rootDark: 0.72 + rand() * 0.2 },
      );
      const card = mesh(geometry, hairMaterial);
      card.userData.noOutline = true;
      card.userData.hairCard = true;
      hairGroup.add(card);
      return card;
    }
    const g = mesh(taperedStrand(THREE, points, rootR, tipR, cr, ct, radial, pathSegments, flatten), hairMaterial);
    g.userData.noOutline = true;
    hairGroup.add(g);
    return g;
  };
  if (hairStyle === 'buzz') {
    const cap = mesh(new THREE.SphereGeometry(headR * 1.03, 36, 20, 0, Math.PI * 2, 0, Math.PI * 0.42), hairSolid);
    cap.position.y = headR * 0.06;
    cap.scale.set(faceWidth, faceLength, 0.99);
    add(hairGroup, cap, true);
  } else if (hairStyle !== 'bald') {
    // Medium/long cuts get a deep back and side shell; short cuts end higher.
    const backTheta = hairStyle === 'short' ? 0.55 : hairStyle === 'bob' ? 0.64 : 0.70;
    const shellColor = hairRoot.clone().multiplyScalar(0.26);
    const shell = mesh(hairShellGeometry(THREE, headR, faceWidth, faceLength, shellColor, hairTip, backTheta), hairShellMaterial);
    add(hairGroup, shell, true);
  }
  if (hairStyle !== 'bald' && hairStyle !== 'buzz' && hairStyle !== 'mohawk') {
    // Side-part groove: reads as an actual part rather than a painted line.
    const partX = -headR * 0.24;
    const partLine = mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
      new THREE.Vector3(partX * 1.2, headR * 1.02, -headR * 0.12),
      new THREE.Vector3(partX, headR * 0.82, headR * 0.48),
      new THREE.Vector3(partX * 0.9, headR * 0.67, headR * 0.74),
      new THREE.Vector3(partX * 0.82, headR * 0.58, headR * 0.86),
    ]), 14, headR * 0.012, 4, false), toon(shade(hairColor, -30)));
    add(hairGroup, partLine, false);
  }
  if (hairStyle !== 'bald' && hairStyle !== 'buzz') {
    if (useHairCards && hairStyle !== 'mohawk') {
      // Combed card system: roots on the scalp, cards follow the skull, then
      // fall. Drop length is what makes the cut read as bob / layered / long.
      const drop = hairStyle === 'long' ? 2.1 : hairStyle === 'hime' ? 1.9 : hairStyle === 'bob' ? 0.75 : hairStyle === 'short' ? 0.8 : 1.5;
      const flowCount = Math.round(190 * clamp(hairVolume, 0.7, 1.4) * (0.75 + hairRealism * 0.55));
      const flowCards = buildHairFlowCards(THREE, {
        headR, faceWidth, faceLength,
        count: flowCount,
        drop: drop * hairLength,
        volume: hairVolume,
        partX: -headR * 0.24,
        widthScale: 1.4 + hairRealism * 0.5,
        rootColor: hairRoot,
        tipColor: hairTip,
        seed: `flow|${hairStyle}|${d.hairColor}|${d.hairLength}|${d.hairVolume}|${d.bangs}|${hairRealism}`,
        frontShare: 0.08,
        minTipY: headR * 0.42,
      });
      for (const geometry of flowCards) {
        const card = mesh(geometry, hairMaterial);
        card.userData.noOutline = true;
        card.userData.hairCard = true;
        hairGroup.add(card);
      }
    } else {

    const cardBoost = useHairCards ? 0.7 + hairRealism * 1.15 : 1;
    const backCount = hairStyle === 'mohawk' ? 0 : Math.round((hairStyle === 'curly' ? 18 : 22) * clamp(hairVolume, 0.7, 1.4) * cardBoost);
    const lengthMul = hairStyle === 'long' || hairStyle === 'hime' ? 1.7 : hairStyle === 'bob' ? 0.55 : hairStyle === 'short' ? 0.72 : 1.0;
    for (let i = 0; i < backCount; i++) {
      const phi = Math.PI + (i / Math.max(1, backCount - 1)) * Math.PI;
      const theta = 0.20 + rand() * 0.62;
      const root = new THREE.Vector3(Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)).multiplyScalar(headR);
      const side = Math.sign(root.x) || 1;
      const len = headR * (0.55 + rand() * 0.55) * hairLength * lengthMul;
      const out = headR * (0.18 + rand() * 0.22) * hairVolume;
      const points = [
        new THREE.Vector3(root.x * 0.92, root.y * 1.02 + headR * 0.05, root.z * 0.92),
        new THREE.Vector3(root.x * 1.06 + side * out * 0.35, root.y - len * 0.32, root.z * 1.04 - out * 0.25),
        new THREE.Vector3(root.x * 1.1 + side * out, root.y - len * 0.72, root.z * 1.03 - out * 0.6),
        new THREE.Vector3(root.x * 1.12 + side * out * 1.05, root.y - len, root.z * 0.98 - out * 0.75),
      ];
      bristle(points, headR * (0.135 + rand() * 0.05) * hairVolume, headR * 0.03, hairRoot, hairTip, 9, 14, 0.58);
    }
    // Side layers: shoulder-length locks beside the cheeks (not across the
    // face) give the layered cut its silhouette and stop the cap reading as a
    // helmet. They are separate tapered strands with their own gradient.
    const sideCount = hairStyle === 'mohawk' ? 0 : (useHairCards ? 4 : 3);
    for (const side of [-1, 1]) {
      for (let i = 0; i < sideCount; i++) {
        const z = headR * (0.20 - i * 0.22);
        const root = new THREE.Vector3(side * headR * 1.02, headR * (0.42 - i * 0.04), z);
        const len = headR * (1.45 + rand() * 0.5) * hairLength;
        const out = headR * (0.06 + rand() * 0.06) * hairVolume;
        bristle([
          new THREE.Vector3(root.x * 0.92, root.y + headR * 0.12, root.z * 0.92),
          new THREE.Vector3(side * (headR * 1.0 + out), root.y - len * 0.32, z * 0.95 - headR * 0.04),
          new THREE.Vector3(side * (headR * 1.02 + out), root.y - len * 0.7, z * 0.86 - headR * 0.1),
          new THREE.Vector3(side * (headR * 0.98 + out), root.y - len, z * 0.74 - headR * 0.16),
        ], headR * (0.17 + rand() * 0.035) * hairVolume, headR * 0.034, hairRoot, hairTip, 10, 16, 0.48);
      }
    }
    // Overlapping crown layers hugging the shell. These break up the smooth
    // base cap into readable clumps from every angle.
    const crownCount = Math.round((hairStyle === 'hime' || hairStyle === 'bob' ? 9 : 14) * (useHairCards ? 1.55 : 1));
    for (let i = 0; i < crownCount; i++) {
      const phi = Math.PI * 0.08 + (i / crownCount) * Math.PI * 1.84;
      const theta = Math.PI * (0.28 + rand() * 0.20);
      const root = new THREE.Vector3(Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)).multiplyScalar(headR * 1.02);
      // Crown clumps that start on the front of the skull hang over the eyes;
      // the fringe covers that area, so the front sector is left to it.
      if (root.z > headR * 0.34 && root.y < headR * 0.74) continue;
      const side = Math.sign(root.x) || 1;
      const len = headR * (0.40 + rand() * 0.30) * hairVolume;
      const outward = 1.14 + rand() * 0.10;
      bristle([
        new THREE.Vector3(root.x, root.y + headR * 0.06, root.z),
        new THREE.Vector3(root.x * outward, root.y - len * 0.35, root.z * outward + headR * 0.02),
        new THREE.Vector3(root.x * (outward + 0.03) + side * headR * 0.04, root.y - len * 0.8, root.z * (outward - 0.06)),
        new THREE.Vector3(root.x * (outward + 0.04) + side * headR * 0.06, root.y - len, root.z * (outward - 0.12)),
      ], headR * (0.14 + rand() * 0.04) * hairVolume, headR * 0.03, hairRoot, hairTip, 9, 14, 0.55);
    }
    // Nape locks for medium/long cuts, layered over the shell edge.
    if (['layered', 'long', 'hime', 'bob', 'ponytail', 'twintails'].includes(hairStyle)) {
      const napeLen = hairStyle === 'bob' ? 0.55 : hairStyle === 'long' || hairStyle === 'hime' ? 1.55 : 1.15;
      for (let i = 0; i < (useHairCards ? 14 : 9); i++) {
        const x = (i / ((useHairCards ? 14 : 9) - 1) - 0.5) * headR * 1.7;
        const root = new THREE.Vector3(x, headR * (0.16 - Math.abs(x) * 0.08), -headR * 0.82);
        const len = headR * (napeLen * (0.75 + rand() * 0.4)) * hairLength;
        bristle([
          root,
          new THREE.Vector3(x * 1.04, root.y - len * 0.35, -headR * 0.95),
          new THREE.Vector3(x * 1.08, root.y - len * 0.72, -headR * 1.00),
          new THREE.Vector3(x * 1.02, root.y - len, -headR * 0.90),
        ], headR * 0.13, headR * 0.026, hairRoot, hairTip, 9, 14, 0.55);
      }
    }
    }
  }
  // Layered hairline shelf: overlapping downward clumps around the shell edge,
  // which give the cut visible tiers instead of one smooth cap.
  if (!useHairCards && hairStyle !== 'bald' && hairStyle !== 'buzz' && hairStyle !== 'mohawk') {

    const shelfCount = useHairCards ? 20 : 14;
    for (let i = 0; i < shelfCount; i++) {
      const phi = Math.PI * 0.06 + (i / shelfCount) * Math.PI * 1.88;
      const frontness = (Math.sin(phi) + 1) / 2;
      // The fringe owns the front of the head; shelf clumps there would hang
      // over the eyes, so they are skipped and kept to the sides and nape.
      if (frontness > 0.74) continue;
      const theta = Math.PI * (0.30 + 0.24 * (1 - frontness));
      const root = new THREE.Vector3(Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)).multiplyScalar(headR * 1.02);
      const side = Math.sign(root.x) || 1;
      const len = headR * (0.34 + rand() * 0.26) * hairLength;
      bristle([
        new THREE.Vector3(root.x, root.y + headR * 0.04, root.z),
        new THREE.Vector3(root.x * 1.14 + side * headR * 0.03, root.y - len * 0.45, root.z * 1.10),
        new THREE.Vector3(root.x * 1.18 + side * headR * 0.06, root.y - len, root.z * 1.02),
      ], headR * 0.135, headR * 0.026, hairRoot, hairTip, 9, 14, 0.58);
    }
  }
  // Side-parted fringe: asymmetric locks that break over the brow line and
  // stop above the eyes, so the face stays readable from the front.
  if (hairStyle !== 'bald' && hairStyle !== 'buzz' && hairStyle !== 'mohawk' && (d.bangs === true || hairStyle === 'hime')) {
    const fringeCount = Math.round(5 + fringe * 5);
    const part = -headR * 0.26;
    for (let i = 0; i < fringeCount; i++) {
      const t = fringeCount === 1 ? 0 : i / (fringeCount - 1);
      const rootX = part + t * headR * 1.0;
      const rootY = headR * (0.66 + rand() * 0.05);
      // Tips fan sideways and stop just above the brow ridge; the longest lock
      // sweeps past the temple rather than across the eye.
      const tipX = rootX + (0.55 - t) * headR * 0.26 + headR * 0.05;
      const tipY = headR * (0.60 + rand() * 0.08 - Math.abs(t - 0.35) * 0.04);
      const tipZ = headR * (1.0 + rand() * 0.05);
      bristle([
        new THREE.Vector3(rootX, rootY, headR * 0.62),
        new THREE.Vector3(rootX + (tipX - rootX) * 0.4, headR * 0.70, headR * 0.97),
        new THREE.Vector3(tipX, tipY + headR * 0.05, tipZ),
        new THREE.Vector3(tipX + headR * 0.04, tipY, tipZ + headR * 0.02),
      ], headR * (0.115 + rand() * 0.03), headR * 0.028, hairRoot, hairTip, 9, 16, 0.48);
    }
    // Temple locks frame the face from the parting side without crossing it.
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      const rootX = -headR * (0.62 + t * 0.28);
      bristle([
        new THREE.Vector3(rootX, headR * (0.56 - t * 0.05), headR * (0.72 + t * 0.06)),
        new THREE.Vector3(rootX - headR * 0.10, headR * 0.34, headR * (0.90 + t * 0.02)),
        new THREE.Vector3(rootX - headR * 0.16, headR * (0.02 - t * 0.03), headR * (0.92 + t * 0.01)),
        new THREE.Vector3(rootX - headR * 0.20, headR * (-0.22 - t * 0.06), headR * (0.84 + t * 0.02)),
      ], headR * (0.13 - t * 0.008), headR * 0.026, hairRoot, hairTip, 9, 14, 0.5);
    }
  }
  if (hairStyle === 'bob') {
    for (const side of [-1, 1]) {
      const panel = mesh(loft(THREE, [
        { y: headR * 0.4, r: headR * 0.27 },
        { y: -headR * 0.2, r: headR * 0.34 },
        { y: -headR * 0.95, r: headR * 0.25 },
      ], 14, 0.72), hairSolid);
      panel.position.x = side * headR * 0.86;
      panel.scale.x = 0.55;
      add(hairGroup, panel, true);
    }
  }
  if (hairStyle === 'long' || hairStyle === 'hime' || hairStyle === 'layered') {
    const fallPivot = new THREE.Group();
    fallPivot.position.set(0, headR * 0.54, -headR * 0.48);
    const fallLen = headR * (hairStyle === 'long' ? 2.2 : hairStyle === 'hime' ? 2.0 : 1.35) * hairLength;
    const fall = mesh(loft(THREE, [
      { y: 0, r: headR * 0.52 },
      { y: -fallLen * 0.55, r: headR * 0.46 },
      { y: -fallLen, r: headR * 0.26 },
    ], 18, 0.56), hairSolid);
    fall.scale.x = 1.28;
    fallPivot.add(fall);
    add(hairGroup, fallPivot, false);
    (head as any).userData.hairMotion = [{ obj: fallPivot, phase: 0.3, amp: 0.035, freq: 1.8, baseX: 0, baseZ: 0 }];
  }
  if (hairStyle === 'ponytail' || hairStyle === 'twintails') {
    const pivots: any[] = [];
    const tails = hairStyle === 'twintails' ? [-1, 1] : [0];
    for (const side of tails) {
      const pivot = new THREE.Group();
      pivot.position.set(side * headR * 0.88, headR * 0.45, -headR * 0.36);
      for (let i = 0; i < 8; i++) {
        const spread = (rand() - 0.5) * headR * 0.25;
        const len = headR * (1.0 + rand() * 0.45) * hairLength;
        const strandPoints = [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(side * headR * 0.22 + spread, -len * 0.35, -headR * 0.18),
          new THREE.Vector3(side * headR * (hairStyle === 'twintails' ? 0.46 : 0.18) + spread, -len * 0.72, -headR * 0.28),
          new THREE.Vector3(side * headR * (hairStyle === 'twintails' ? 0.5 : 0.08) + spread, -len, -headR * 0.22),
        ];
        const strand = mesh(taperedStrand(THREE, strandPoints, headR * 0.06, headR * 0.01, hairRoot, hairTip), realistic ? hairSolid : hairMaterial);
        pivot.add(strand);
      }
      const tie = mesh(new THREE.TorusGeometry(headR * 0.13, headR * 0.035, 6, 14), accentMat);
      tie.rotation.x = Math.PI / 2;
      tie.position.y = headR * 0.02;
      pivot.add(tie);
      hairGroup.add(pivot);
      pivots.push({ obj: pivot, phase: rand(), amp: 0.05, freq: 1.7, baseX: 0, baseZ: 0 });
    }
    (head as any).userData.hairMotion = pivots;
  }
  if (hairStyle === 'bun') {
    const bun = ball(headR * 0.34, hairSolid, [1.05, 0.9, 0.9]);
    bun.position.set(0, headR * 1.02, -headR * 0.34);
    add(hairGroup, bun, true);
    const tie = mesh(new THREE.TorusGeometry(headR * 0.16, headR * 0.035, 6, 14), accentMat);
    tie.rotation.x = Math.PI / 2;
    tie.position.set(0, headR * 0.72, -headR * 0.34);
    add(hairGroup, tie, true);
  }
  if (hairStyle === 'braid') {
    for (let i = 0; i < 7; i++) {
      const seg = ball(headR * (0.2 - i * 0.014), hairSolid, [1.1, 0.9, 0.9]);
      seg.position.set((i % 2 ? 1 : -1) * headR * 0.07, headR * (0.28 - i * 0.27) * hairLength, -headR * (0.55 + i * 0.04));
      add(hairGroup, seg, false);
    }
  }
  if (hairStyle === 'mohawk') {
    for (let i = 0; i < 9; i++) {
      const t = i / 8;
      const root = new THREE.Vector3(0, headR * (0.82 - t * 0.22), headR * (0.5 - t * 1.0));
      const tip = new THREE.Vector3(0, root.y + headR * (0.38 - t * 0.16), root.z - headR * 0.12);
      bristle([
        root,
        new THREE.Vector3(0, root.y + headR * 0.18, root.z - headR * 0.12),
        tip,
      ], headR * 0.08, headR * 0.008);
    }
  }
  if (hairStyle === 'curly') {
    for (let i = 0; i < 14; i++) {
      const phi = rand() * Math.PI * 2;
      const theta = 0.35 + rand() * 0.7;
      const root = new THREE.Vector3(Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)).multiplyScalar(headR);
      if (root.z > headR * 0.45 && root.y < headR * 0.45) continue;
      for (let j = 0; j < 3; j++) {
        const puff = ball(headR * (0.13 + rand() * 0.06), hairSolid, [1, 0.9, 1]);
        puff.position.set(root.x * (1.08 + rand() * 0.3), root.y - headR * (0.16 + rand() * 0.3) + j * headR * 0.12, root.z * 1.03 - headR * 0.1);
        add(hairGroup, puff, false);
      }
    }
  }
  if (hairStyle === 'hime') {
    // Blunt fringe: a clean horizontal edge across the forehead.
    for (let i = 0; i < 7; i++) {
      const x = (i / 6 - 0.5) * headR * 1.45;
      bristle([
        new THREE.Vector3(x, headR * 0.78, headR * 0.45),
        new THREE.Vector3(x, headR * 0.55, headR * 0.95),
        new THREE.Vector3(x, headR * 0.34, headR * 1.02),
      ], headR * 0.052, headR * 0.025);
    }
  }
  head.add(hairGroup);
  figure.add(head);

  // ------------------------------------------------------------------ accessories
  const accessories = d.accessories || [];
  if (accessories.includes('glasses')) {
    for (const side of [-1, 1]) {
      const lens = mesh(new THREE.TorusGeometry(eyeW * 1.1, headR * 0.018, 6, 20), new THREE.MeshBasicMaterial({ color: '#24242b' }));
      lens.position.set(side * eyeX, eyeY, headR * 0.99);
      head.add(lens);
    }
    const bridge = mesh(new THREE.BoxGeometry(eyeX * 0.5, headR * 0.016, headR * 0.016), new THREE.MeshBasicMaterial({ color: '#24242b' }));
    bridge.position.set(0, eyeY, headR * 1.02);
    head.add(bridge);
  }
  if (accessories.includes('headphones')) {
    const band = mesh(new THREE.TorusGeometry(headR * 1.05, headR * 0.065, 8, 26, Math.PI), toon('#1b1c22'));
    band.position.y = headR * 0.24;
    band.scale.z = 0.7;
    add(head, band, true);
    for (const side of [-1, 1]) {
      const cup = mesh(new THREE.CylinderGeometry(headR * 0.3, headR * 0.3, headR * 0.16, 20), toon('#1b1c22'));
      cup.rotation.z = Math.PI / 2;
      cup.position.set(side * headR * 1.08, headR * 0.04, 0);
      add(head, cup, true);
      const ring = mesh(new THREE.TorusGeometry(headR * 0.18, headR * 0.025, 6, 18), accentMat);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(side * headR * 1.17, headR * 0.04, 0);
      add(head, ring, true);
    }
  }
  if (accessories.includes('necklace')) {
    const chain = mesh(new THREE.TorusGeometry(headR * 0.42, headR * 0.025, 6, 26), accentMat);
    chain.rotation.x = Math.PI / 2;
    chain.position.y = torsoLen + H * 0.005;
    chain.scale.z = 0.65;
    add(torso, chain, false);
  }
  if (accessories.includes('earrings') || accessories.includes('earring')) {
    for (const side of [-1, 1]) {
      const stud = ball(headR * 0.06, accentMat);
      stud.position.set(side * headR * 0.97 * faceWidth, -headR * 0.10, 0);
      add(head, stud, false);
    }
  }
  if (accessories.includes('hat')) {
    const crown = mesh(new THREE.CylinderGeometry(headR * 0.72, headR * 0.82, headR * 0.7, 20), toon(shade(topColor, -30)));
    crown.position.y = headR * 0.92;
    add(head, crown, true);
    const brim = mesh(new THREE.CylinderGeometry(headR * 1.35, headR * 1.35, headR * 0.07, 24), toon(shade(topColor, -34)));
    brim.position.y = headR * 0.56;
    add(head, brim, true);
  }
  if (accessories.includes('gloves')) {
    for (const hand of [elbowGroups[0], elbowGroups[1]]) {
      const glove = ball(armRadius * 0.75 * handScale, toon(d.gloveColor || '#1c1e24'), [0.95, 1.3, 0.7]);
      glove.position.y = -foreLen - H * 0.012;
      hand.add(glove);
    }
  }
  if (accessories.includes('bracelet')) {
    for (const elbow of elbowGroups) {
      const band = mesh(new THREE.TorusGeometry(armRadius * 0.62 * handScale, armRadius * 0.12, 5, 14), accentMat);
      band.rotation.x = Math.PI / 2;
      band.position.y = -foreLen - H * 0.002;
      add(elbow, band, false);
    }
  }
  if (accessories.includes('cloak')) {
    // A real draped back panel with a few vertical waves, attached to the
    // shoulders so it follows the torso and pose.
    const cols = 8, rows = 10;
    const positions: number[] = [];
    const indices: number[] = [];
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const width = shoulderW * (1.35 + v * 0.75);
        positions.push((u - 0.5) * 2 * width, torsoLen * (0.98 - v * 0.95), -waistW * (0.7 + v * 0.7) - Math.sin(u * Math.PI * 4) * 0.01 * H);
      }
    }
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c, b = a + 1, cc = a + cols + 1, dd = cc + 1;
      indices.push(a, b, cc, b, dd, cc);
    }
    const cloakGeo = new THREE.BufferGeometry();
    cloakGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    cloakGeo.setIndex(indices);
    cloakGeo.computeVertexNormals();
    const cloak = mesh(cloakGeo, new THREE.MeshToonMaterial({ color: shade(topColor, -42), gradientMap: ramp, side: THREE.DoubleSide }));
    add(torso, cloak, false);
    const clasp = ball(headR * 0.09, accentMat);
    clasp.position.set(0, torsoLen * 0.95, waistW * 0.55);
    add(torso, clasp, false);
  }
  if (accessories.includes('sword')) {
    const scabbard = mesh(new THREE.CapsuleGeometry(H * 0.018, H * 0.34, 4, 8), toon('#2b2b31'));
    scabbard.position.set(-hipW * 1.18, torsoLen * 0.12, -hipW * 0.12);
    scabbard.rotation.z = 0.35;
    scabbard.rotation.x = -0.16;
    add(torso, scabbard, true);
    const guard = mesh(new THREE.BoxGeometry(H * 0.07, H * 0.012, H * 0.02), accentMat);
    guard.position.set(-hipW * 0.96, torsoLen * 0.31, -hipW * 0.12);
    guard.rotation.z = 0.35;
    add(torso, guard, true);
    const grip = mesh(new THREE.CylinderGeometry(H * 0.010, H * 0.011, H * 0.11, 8), toon('#3a2a1c'));
    grip.position.set(-hipW * 0.90, torsoLen * 0.38, -hipW * 0.12);
    grip.rotation.z = 0.35;
    add(torso, grip, true);
  }

  // ------------------------------------------------------------------ rig + pose
  const joints: any = {
    head,
    shoulderL: shoulderGroups[0], shoulderR: shoulderGroups[1],
    elbowL: elbowGroups[0], elbowR: elbowGroups[1],
    legL: legGroups[0], legR: legGroups[1],
    kneeL: kneeGroups[0], kneeR: kneeGroups[1],
  };
  const pose = String(d.pose || 'stand');
  if (pose === 'heroic') {
    shoulderGroups[0].rotation.z = -0.55; shoulderGroups[1].rotation.z = 0.35; elbowGroups[1].rotation.x = -0.9;
  } else if (pose === 'relaxed') {
    shoulderGroups[0].rotation.z = -0.14; shoulderGroups[1].rotation.z = 0.14; shoulderGroups[0].rotation.x = 0.08; elbowGroups[0].rotation.x = 0.12; elbowGroups[1].rotation.x = 0.12;
    legGroups[0].rotation.x = 0.04; head.rotation.z = -0.025;
  } else if (pose === 'action') {
    shoulderGroups[1].rotation.x = -2.2; shoulderGroups[0].rotation.x = 0.55; shoulderGroups[0].rotation.z = -0.3;
    figure.rotation.y = -0.22;
  } else if (pose === 'seated') {
    figure.position.y = -H * 0.40;
    legGroups[0].rotation.x = -1.35; legGroups[1].rotation.x = -1.35;
    kneeGroups[0].rotation.x = 1.35; kneeGroups[1].rotation.x = 1.35;
    shoulderGroups[0].rotation.x = -0.35; shoulderGroups[1].rotation.x = -0.35;
  } else if (pose === 'a-pose') {
    shoulderGroups[0].rotation.z = -0.72; shoulderGroups[1].rotation.z = 0.72;
  } else if (pose === 't-pose') {
    shoulderGroups[0].rotation.z = -1.45; shoulderGroups[1].rotation.z = 1.45;
  }
  const pj = d.poseJoints || {};
  const deg = (v: any) => (Number(v) || 0) * Math.PI / 180;
  if (pj.armLz !== undefined) shoulderGroups[0].rotation.z = deg(pj.armLz);
  if (pj.armLx !== undefined) shoulderGroups[0].rotation.x = deg(pj.armLx);
  if (pj.armRz !== undefined) shoulderGroups[1].rotation.z = deg(pj.armRz);
  if (pj.armRx !== undefined) shoulderGroups[1].rotation.x = deg(pj.armRx);
  if (pj.elbowL !== undefined) elbowGroups[0].rotation.x = -deg(pj.elbowL);
  if (pj.elbowR !== undefined) elbowGroups[1].rotation.x = -deg(pj.elbowR);
  if (pj.headYaw !== undefined) head.rotation.y = deg(pj.headYaw);
  if (pj.headPitch !== undefined) head.rotation.x = deg(pj.headPitch);
  if (pj.legLx !== undefined) legGroups[0].rotation.x = deg(pj.legLx);
  if (pj.legRx !== undefined) legGroups[1].rotation.x = deg(pj.legRx);
  // Simple two-bone IK for the right arm, preserving the existing UI contract.
  if (d.ikTarget && typeof d.ikTarget === 'object') {
    const tx = n(d.ikTarget.x, 0); const ty = n(d.ikTarget.y, -0.3);
    const a = Math.max(0.01, upperLen); const b = Math.max(0.01, foreLen);
    const max = a + b - 0.001; const dist = clamp(Math.hypot(tx, ty), Math.abs(a - b) + 0.001, max);
    const targetAngle = Math.atan2(tx, -ty);
    const alpha = Math.acos(clamp((a * a + dist * dist - b * b) / (2 * a * dist), -1, 1));
    const interior = Math.acos(clamp((a * a + b * b - dist * dist) / (2 * a * b), -1, 1));
    shoulderGroups[1].rotation.z = targetAngle - alpha;
    elbowGroups[1].rotation.z = Math.PI - interior;
  }

  joints.handL = handGroups[0];
  joints.handR = handGroups[1];
  joints.chest = torso;
  figure.userData.joints = joints;
  figure.userData.faceParts = {
    eyes: eyeGroups, brows: browGroups, mouth: mouthGroup, eyelids, eyeBaseY: eyeGroups.map(() => Math.max(0.35, expr.eyeOpen)),
    realisticEyes: realistic, eyeDepth,
  };
  figure.userData.hairMotion = (head as any).userData.hairMotion || [];
  figure.userData.armSegments = { upperLen, foreLen, armLen: upperLen + foreLen };
  figure.userData.animeFigure = true;
  figure.userData.figureHeight = H;

  // Outline shells are children of their source mesh so they inherit the rig,
  // but each clone is marked noExport so GLB exports stay clean.
  if (outline) {
    for (const source of outlineRoots) {
      if (!source?.geometry || source.userData?.noOutline) continue;
      const shell = new THREE.Mesh(source.geometry, outlineMat);
      shell.scale.setScalar(outlineScale);
      shell.userData.noExport = true;
      shell.userData.outline = true;
      shell.raycast = () => {};
      source.add(shell);
    }
  }
  return figure;
}
