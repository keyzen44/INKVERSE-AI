/*
 * Procedural realism support for the character studio.
 *
 * No external texture or HDRI assets are shipped. These helpers create small
 * tileable skin/fabric maps, iris and hair-card textures at runtime, plus a
 * higher-detail head mesh and an alpha-tested hair-card ribbon. Everything is
 * deterministic so the same design always produces the same character.
 */

// Textures are expensive (canvas raster + GPU upload) and identical across
// rebuilds, so they are cached per detail level and shared between figures.
// Cached textures are flagged `shared` so a figure teardown does not dispose
// a texture another figure still uses.
const sharedCache = new Map<string, any>();
const markShared = (texture: any) => { if (texture) texture.userData = { ...(texture.userData || {}), shared: true }; return texture; };
const cacheKey = (kind: string, detail: number) => `${kind}-${Math.round(clamp(detail, 0, 1) * 20) / 20}`;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const num = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

function hash(x: number, y: number, seed = 1) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothNoise(x: number, y: number, seed = 1) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, seed), b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed), d = hash(xi + 1, yi + 1, seed);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fbm(x: number, y: number, seed = 1, octaves = 4) {
  let value = 0, amp = 0.5, freq = 1, total = 0;
  for (let i = 0; i < octaves; i++) {
    value += smoothNoise(x * freq, y * freq, seed + i * 17) * amp;
    total += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return value / Math.max(0.0001, total);
}

function makeCanvas(size: number) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is unavailable.');
  return { canvas, ctx };
}

function canvasTexture(THREE: any, canvas: HTMLCanvasElement, srgb = false) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export type SkinMaps = { albedo: any; normal: any; roughness: any };

/**
 * Skin albedo, normal and roughness. The albedo deliberately stays close to
 * white because MeshPhysicalMaterial multiplies it by the chosen skin tone;
 * variation is low-frequency warmth plus fine pore noise, not a painted face.
 */
export function createSkinMaps(THREE: any, detail = 0.7): SkinMaps {
  const key = cacheKey('skin', detail);
  const cached = sharedCache.get(key);
  if (cached) return cached;
  const size = 256;
  const d = clamp(num(detail, 0.7), 0, 1);
  const albedo = makeCanvas(size);
  const rough = makeCanvas(size);
  const aData = albedo.ctx.createImageData(size, size);
  const rData = rough.ctx.createImageData(size, size);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const u = x / size, v = y / size;
      const broad = fbm(u * 7.2, v * 7.2, 3, 4);
      const pore = smoothNoise(x * 0.55, y * 0.55, 11) - 0.5;
      const freckle = smoothNoise(u * 38, v * 38, 23) > 0.84 ? 0.035 : 0;
      const warm = (broad - 0.5) * 0.06 * (0.4 + d * 0.6);
      const base = 244 + (broad - 0.5) * 9 * d;
      aData.data[i * 4] = clamp(base + warm * 255 + freckle * 255, 210, 255);
      aData.data[i * 4 + 1] = clamp(base - 4 + warm * 80 + freckle * 160, 198, 252);
      aData.data[i * 4 + 2] = clamp(base - 8 + warm * 40 + freckle * 120, 190, 250);
      aData.data[i * 4 + 3] = 255;
      const roughness = 0.62 + (broad - 0.5) * 0.12 + pore * 0.08 * d;
      rData.data[i * 4] = rData.data[i * 4 + 1] = rData.data[i * 4 + 2] = clamp(roughness * 255, 95, 225);
      rData.data[i * 4 + 3] = 255;
      height[i] = (pore * 0.55 + (broad - 0.5) * 0.45) * d;
    }
  }
  albedo.ctx.putImageData(aData, 0, 0);
  rough.ctx.putImageData(rData, 0, 0);
  const normal = makeCanvas(size);
  const nData = normal.ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const l = height[y * size + ((x - 1 + size) % size)];
      const r = height[y * size + ((x + 1) % size)];
      const t = height[((y - 1 + size) % size) * size + x];
      const b = height[((y + 1) % size) * size + x];
      const nx = (l - r) * (1.4 + d * 1.8);
      const ny = (t - b) * (1.4 + d * 1.8);
      const len = Math.hypot(nx, ny, 1);
      nData.data[i * 4] = ((nx / len) * 0.5 + 0.5) * 255;
      nData.data[i * 4 + 1] = ((ny / len) * 0.5 + 0.5) * 255;
      nData.data[i * 4 + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      nData.data[i * 4 + 3] = 255;
    }
  }
  normal.ctx.putImageData(nData, 0, 0);
  const a = canvasTexture(THREE, albedo.canvas, true), n = canvasTexture(THREE, normal.canvas), r = canvasTexture(THREE, rough.canvas);
  for (const t of [a, n, r]) { t.repeat.set(3, 3); t.anisotropy = 8; markShared(t); }
  const maps = { albedo: a, normal: n, roughness: r };
  sharedCache.set(key, maps);
  return maps;
}

export type FabricMaps = { normal: any; roughness: any };

/** Woven fabric normal + roughness. The tint comes from the material colour. */
export function createFabricMaps(THREE: any, detail = 0.65): FabricMaps {
  const key = cacheKey('fabric', detail);
  const cached = sharedCache.get(key);
  if (cached) return cached;
  const size = 192;
  const d = clamp(num(detail, 0.65), 0, 1);
  const normal = makeCanvas(size);
  const rough = makeCanvas(size);
  const nData = normal.ctx.createImageData(size, size);
  const rData = rough.ctx.createImageData(size, size);
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const weave = (Math.sin(x * 0.85) * 0.5 + Math.sin(y * 0.85) * 0.5) * 0.22;
      const slub = (fbm(x / 22, y / 7, 31, 3) - 0.5) * 0.7;
      const wrinkle = (fbm(x / 48, y / 18, 41, 3) - 0.5) * 0.55;
      h[i] = (weave + slub + wrinkle) * d;
      const r = 0.68 + (fbm(x / 30, y / 30, 51, 3) - 0.5) * 0.18 + (slub * 0.06);
      rData.data[i * 4] = rData.data[i * 4 + 1] = rData.data[i * 4 + 2] = clamp(r * 255, 110, 230);
      rData.data[i * 4 + 3] = 255;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const l = h[y * size + ((x - 1 + size) % size)];
      const r = h[y * size + ((x + 1) % size)];
      const t = h[((y - 1 + size) % size) * size + x];
      const b = h[((y + 1) % size) * size + x];
      const nx = (l - r) * (2.2 + d * 2.2);
      const ny = (t - b) * (2.2 + d * 2.2);
      const len = Math.hypot(nx, ny, 1);
      nData.data[i * 4] = ((nx / len) * 0.5 + 0.5) * 255;
      nData.data[i * 4 + 1] = ((ny / len) * 0.5 + 0.5) * 255;
      nData.data[i * 4 + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      nData.data[i * 4 + 3] = 255;
    }
  }
  normal.ctx.putImageData(nData, 0, 0);
  rough.ctx.putImageData(rData, 0, 0);
  const n = canvasTexture(THREE, normal.canvas), r = canvasTexture(THREE, rough.canvas);
  for (const t of [n, r]) { t.repeat.set(6, 9); t.anisotropy = 8; markShared(t); }
  const maps = { normal: n, roughness: r };
  sharedCache.set(key, maps);
  return maps;
}

const irisCache = new Map<string, any>();
/** Radial iris fibres, collarette and limbal ring on a transparent square. */
export function createIrisTexture(THREE: any, colorHex: string) {
  const key = String(colorHex || '#d99a2b');
  const cached = irisCache.get(key);
  if (cached) return cached;
  const size = 512;
  const { canvas, ctx } = makeCanvas(size);
  const cx = size / 2, cy = size / 2, radius = size * 0.485;
  const color = key;
  const dark = shade(color, -44), light = shade(color, 34), pale = shade(color, 60);
  const gradient = ctx.createRadialGradient(cx, cy, radius * 0.08, cx, cy, radius);
  gradient.addColorStop(0, pale);
  gradient.addColorStop(0.24, light);
  gradient.addColorStop(0.7, color);
  gradient.addColorStop(0.9, dark);
  gradient.addColorStop(1, '#161016');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  // Radial fibres and a brighter collarette ring.
  for (let i = 0; i < 900; i++) {
    const angle = hash(i, 3, 19) * Math.PI * 2;
    const inner = radius * (0.2 + hash(i, 4, 23) * 0.18);
    const outer = radius * (0.72 + hash(i, 5, 29) * 0.27);
    const bend = (hash(i, 6, 31) - 0.5) * 0.14;
    ctx.strokeStyle = `rgba(${hash(i, 7, 37) > 0.5 ? '255,244,218' : '38,24,20'},${0.05 + hash(i, 8, 41) * 0.18})`;
    ctx.lineWidth = 0.6 + hash(i, 9, 43) * 1.7;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
    ctx.quadraticCurveTo(cx + Math.cos(angle + bend) * radius * 0.55, cy + Math.sin(angle + bend) * radius * 0.55, cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255,235,190,0.25)';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.36, 0, Math.PI * 2);
  ctx.stroke();
  const texture = canvasTexture(THREE, canvas, true);
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  markShared(texture);
  irisCache.set(key, texture);
  return texture;
}

const scleraCache = new Map<string, any>();
/** Very subtle warm sclera with fine veins; mostly white, never pure paper. */
export function createScleraTexture(THREE: any) {
  if (scleraCache.has('sclera')) return scleraCache.get('sclera');
  const size = 256;
  const { canvas, ctx } = makeCanvas(size);
  ctx.fillStyle = '#f2e9e2';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 22; i++) {
    const y = size * (0.2 + hash(i, 11, 53) * 0.6);
    ctx.strokeStyle = `rgba(168,82,82,${0.03 + hash(i, 12, 59) * 0.08})`;
    ctx.lineWidth = 0.6 + hash(i, 13, 61) * 1.1;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(size * 0.3, y + 16, size * 0.7, y - 19, size, y + 4);
    ctx.stroke();
  }
  const texture = canvasTexture(THREE, canvas, true);
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  markShared(texture);
  scleraCache.set('sclera', texture);
  return texture;
}

const hairCache = new Map<string, any>();
/** Alpha-tested card texture: fine, slightly separated strands, no painted shine. */
export function createHairCardTexture(THREE: any, variant = 0) {
  const key = `hair-${variant % 4}`;
  if (hairCache.has(key)) return hairCache.get(key);
  const w = 192, h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is unavailable.');
  ctx.clearRect(0, 0, w, h);
  const count = 64 + (variant % 4) * 5;
  for (let i = 0; i < count; i++) {
    const root = w * (0.04 + hash(i, 1, 71 + variant) * 0.92);
    const drift = (hash(i, 2, 73 + variant) - 0.5) * w * 0.16;
    const width = 1.1 + hash(i, 3, 79 + variant) * 3.2;
    const alpha = 0.52 + hash(i, 4, 83 + variant) * 0.44;
    const tone = 195 + Math.round(hash(i, 5, 89 + variant) * 54);
    ctx.strokeStyle = `rgba(${tone},${tone},${tone},${alpha})`;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(root, 0);
    ctx.bezierCurveTo(root + drift * 0.3, h * 0.28, root + drift, h * 0.7, root + drift * 0.7, h);
    ctx.stroke();
  }
  // A few darker separations make clumps read as layers rather than a flat sheet.
  for (let i = 0; i < 16; i++) {
    const root = w * hash(i, 7, 97 + variant);
    ctx.strokeStyle = `rgba(34,34,40,${0.16 + hash(i, 8, 101 + variant) * 0.22})`;
    ctx.lineWidth = 0.8 + hash(i, 9, 103 + variant) * 1.2;
    ctx.beginPath();
    ctx.moveTo(root, 0);
    ctx.quadraticCurveTo(root + 8, h * 0.5, root + (hash(i, 10, 107 + variant) - 0.5) * 20, h);
    ctx.stroke();
  }
  const texture = canvasTexture(THREE, canvas, true);
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  markShared(texture);
  hairCache.set(key, texture);
  return texture;
}

/**
 * A curved ribbon with root-to-tip vertex colours and continuous UVs. Three
 * vertices across the width give the card a soft highlight down its centre
 * instead of a flat paper strip.
 */
export function createHairCardGeometry(
  THREE: any,
  points: any[],
  rootWidth: number,
  tipWidth: number,
  rootColor: any,
  tipColor: any,
  pathSegments = 14,
  thickness = 0.35,
) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5);
  const frames = curve.computeFrenetFrames(pathSegments, false);
  const positions: number[] = [], colors: number[] = [], uvs: number[] = [], indices: number[] = [];
  for (let i = 0; i <= pathSegments; i++) {
    const t = i / pathSegments;
    const p = curve.getPointAt(t);
    const width = rootWidth + (tipWidth - rootWidth) * Math.pow(t, 0.85);
    // Face the ribbon outward from the head. Frenet binormals can turn the
    // card edge-on to camera; a tangent-to-scalp width axis keeps it readable.
    const axis = p.lengthSq() > 1e-8 ? p.clone().normalize() : new THREE.Vector3(0, 0, 1);
    const tangent = curve.getTangentAt(t);
    let widthDir = new THREE.Vector3().crossVectors(tangent, axis);
    if (widthDir.lengthSq() < 1e-6) widthDir = frames.binormals[i].clone();
    widthDir.normalize();
    const bowDir = new THREE.Vector3().crossVectors(widthDir, tangent).normalize();
    const color = rootColor.clone().lerp(tipColor, Math.pow(t, 0.7));
    for (let j = 0; j < 3; j++) {
      const across = (j - 1) * width;
      const bow = (1 - Math.abs(j - 1)) * width * thickness;
      positions.push(
        p.x + widthDir.x * across + bowDir.x * bow,
        p.y + widthDir.y * across + bowDir.y * bow,
        p.z + widthDir.z * across + bowDir.z * bow,
      );
      // Edge strands are slightly darker; this is the card's own ambient occlusion.
      const edge = j === 1 ? 1.0 : 0.84;
      colors.push(color.r * edge, color.g * edge, color.b * edge);
      uvs.push(j / 2, t);
    }
  }
  for (let i = 0; i < pathSegments; i++) {
    for (let j = 0; j < 2; j++) {
      const a = i * 3 + j, b = a + 1, c = a + 3, d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export type HeadSculptOptions = {
  headR: number; faceWidth: number; faceLength: number; jawWidth: number; jawSharpness: number;
  cheekFullness: number; chinLength: number; foreheadHeight: number; chinShape: string;
  facialDetail: number; segments?: number;
};

/**
 * Higher-density head with a real facial plane: orbital sockets, brow ridge,
 * zygomatic cheekbones, tapered mandible, projected chin, nose bridge root and
 * a rounded cranium. The sphere UVs are retained so procedural skin maps wrap.
 */
export function sculptHeadGeometry(THREE: any, o: HeadSculptOptions) {
  const R = o.headR;
  const detail = clamp(num(o.facialDetail, 0.8), 0, 1);
  const geo = new THREE.SphereGeometry(R, o.segments || 96, Math.round((o.segments || 96) * 0.75));
  const p = geo.attributes.position;
  const pointed = String(o.chinShape || 'soft') === 'pointed';
  const square = String(o.chinShape || 'soft') === 'square';
  for (let i = 0; i < p.count; i++) {
    const nx = p.getX(i) / R, ny = p.getY(i) / R, nz = p.getZ(i) / R;
    let x = nx * R, y = ny * R, z = nz * R;
    const lower = Math.max(0, -ny);
    const upper = Math.max(0, ny);
    const front = Math.max(0, nz);
    // Basic skull proportions.
    x *= o.faceWidth * 0.93;
    y *= o.faceLength * 1.03;
    z *= 0.96;
    // Mandible: narrow lower face, with a slightly wider ramus at the top.
    const taper = (0.22 + o.jawSharpness * 0.24) * Math.pow(lower, 1.55);
    x *= 1 - taper * (o.jawWidth > 1 ? 1 / o.jawWidth : o.jawWidth);
    x *= 1 + (o.jawWidth - 1) * 0.22 * Math.pow(lower, 1.2);
    // Chin projection/height.
    y -= R * 0.035 * o.chinLength * Math.pow(lower, 2.3) * (pointed ? 1.25 : 1);
    z += R * (0.060 + 0.034 * detail) * Math.pow(lower, 2.5) * o.chinLength;
    if (square) x *= 1 + 0.08 * Math.pow(lower, 3);
    // Forehead and cranium.
    y += R * 0.025 * (o.foreheadHeight - 1) * Math.pow(upper, 2.5);
    z += R * 0.03 * detail * Math.exp(-Math.pow((ny - 0.42) / 0.22, 2)) * Math.pow(front, 2);
    // Zygomatic cheekbones: outward + slightly forward, strongest at the sides.
    const cheek = Math.exp(-Math.pow((ny + 0.06) / 0.19, 2)) * Math.exp(-Math.pow((Math.abs(nx) - 0.62) / 0.24, 2));
    const cheekScale = 0.55 + 0.45 * o.cheekFullness;
    x += R * 0.032 * cheek * cheekScale * (nx >= 0 ? 1 : -1) * detail;
    z += R * 0.022 * cheek * cheekScale * front * detail;
    // Brow ridge above the sockets.
    const brow = Math.exp(-Math.pow((ny - 0.25) / 0.095, 2)) * Math.exp(-Math.pow(nx / 0.5, 2));
    z += R * 0.027 * brow * detail;
    // Orbital socket, only on the face.
    const socket = Math.exp(-Math.pow((Math.abs(nx) - 0.35) / 0.18, 2)) * Math.exp(-Math.pow((ny - 0.035) / 0.14, 2));
    z -= R * 0.075 * socket * detail * Math.max(0, front);
    // Nose bridge/root down the centre, with a softer tip mass.
    const noseRoot = Math.exp(-Math.pow(nx / 0.09, 2)) * Math.exp(-Math.pow((ny + 0.02) / 0.24, 2));
    z += R * 0.065 * noseRoot * detail * Math.max(0, front);
    // Slight temple hollow and a rounded occiput.
    x *= 1 - 0.035 * detail * Math.exp(-Math.pow((Math.abs(nx) - 0.82) / 0.16, 2)) * Math.max(0, ny);
    if (nz < 0) z *= 1 + 0.055 * detail;
    // A tiny philtrum/lip plane keeps the mouth from floating on a ball.
    const mouthPlane = Math.exp(-Math.pow((ny + 0.43) / 0.14, 2)) * Math.exp(-Math.pow(nx / 0.3, 2));
    z += R * 0.012 * mouthPlane * detail;
    p.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function shade(hexColor: string, amount: number) {
  const match = /^#?([0-9a-f]{6})$/i.exec(hexColor || '');
  if (!match) return hexColor;
  const value = parseInt(match[1], 16);
  const c = (shift: number) => clamp(((value >> shift) & 0xff) + Math.round(2.55 * amount), 0, 255);
  return `#${((c(16) << 16) | (c(8) << 8) | c(0)).toString(16).padStart(6, '0')}`;
}
