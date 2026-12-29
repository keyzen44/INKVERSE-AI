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
  const w = 256, h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is unavailable.');
  ctx.clearRect(0, 0, w, h);
  // Hair cards need a mostly opaque *clump* with strand structure on top of it.
  // A texture made only of thin strokes renders as wire at card scale; the body
  // below is what makes each card read as a lock of hair.
  const body = ctx.createLinearGradient(0, 0, w, 0);
  body.addColorStop(0, 'rgba(196,196,200,0.0)');
  body.addColorStop(0.08, 'rgba(201,201,206,0.92)');
  body.addColorStop(0.32, 'rgba(214,214,220,0.99)');
  body.addColorStop(0.50, 'rgba(226,226,232,1)');
  body.addColorStop(0.68, 'rgba(214,214,220,0.99)');
  body.addColorStop(0.92, 'rgba(201,201,206,0.92)');
  body.addColorStop(1, 'rgba(196,196,200,0.0)');
  ctx.fillStyle = body;
  ctx.fillRect(0, 0, w, h);
  // Tips thin out instead of ending in a blunt cut: fade the body alpha over
  // the last fifth of the card and break the edge with a few short strands.
  const tipFade = ctx.createLinearGradient(0, h * 0.78, 0, h);
  tipFade.addColorStop(0, 'rgba(0,0,0,0)');
  tipFade.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = tipFade;
  ctx.fillRect(0, h * 0.78, w, h * 0.22);
  ctx.globalCompositeOperation = 'source-over';
  // Ragged silhouette: strands that start and stop at different heights along
  // the card edges, so the alpha-tested outline is not a rectangle.
  const edgeCount = 26 + (variant % 4) * 3;
  for (let i = 0; i < edgeCount; i++) {
    const fromLeft = i % 2 === 0;
    const x = fromLeft ? 2 + hash(i, 21, 61 + variant) * 46 : w - 2 - hash(i, 22, 63 + variant) * 46;
    const top = hash(i, 23, 67 + variant) * h * 0.35;
    const bottom = h * (0.55 + hash(i, 24, 69 + variant) * 0.45);
    const width = 2 + hash(i, 25, 71 + variant) * 5;
    const tone = 186 + Math.round(hash(i, 26, 73 + variant) * 46);
    ctx.strokeStyle = `rgba(${tone},${tone},${tone + 4},0.95)`;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.bezierCurveTo(x + (fromLeft ? 6 : -6), (top + bottom) * 0.4, x + (fromLeft ? 4 : -4), (top + bottom) * 0.75, x, bottom);
    ctx.stroke();
  }
  // Internal strands: fine tone variations that catch the light along each lock.
  const strandCount = 78 + (variant % 4) * 6;
  for (let i = 0; i < strandCount; i++) {
    const root = w * (0.03 + hash(i, 1, 71 + variant) * 0.94);
    const drift = (hash(i, 2, 73 + variant) - 0.5) * w * 0.22;
    const width = 1 + hash(i, 3, 79 + variant) * 3.4;
    const alpha = 0.18 + hash(i, 4, 83 + variant) * 0.32;
    const tone = 168 + Math.round(hash(i, 5, 89 + variant) * 84);
    ctx.strokeStyle = `rgba(${tone},${tone},${tone + 6},${alpha})`;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(root, 0);
    ctx.bezierCurveTo(root + drift * 0.3, h * 0.3, root + drift, h * 0.72, root + drift * 0.8, h);
    ctx.stroke();
  }
  // A couple of specularly bright bands give the clump a highlight to read.
  for (let i = 0; i < 5; i++) {
    const x = w * (0.2 + hash(i, 31, 91 + variant) * 0.6);
    ctx.strokeStyle = `rgba(255,255,255,${0.10 + hash(i, 32, 93 + variant) * 0.12})`;
    ctx.lineWidth = 6 + hash(i, 33, 95 + variant) * 10;
    ctx.beginPath();
    ctx.moveTo(x, h * 0.12);
    ctx.quadraticCurveTo(x + 8, h * 0.5, x + 4, h * 0.9);
    ctx.stroke();
  }
  // Dark separations keep neighbouring clumps from merging into one sheet.
  for (let i = 0; i < 14; i++) {
    const root = w * hash(i, 7, 97 + variant);
    ctx.strokeStyle = `rgba(26,26,32,${0.14 + hash(i, 8, 101 + variant) * 0.2})`;
    ctx.lineWidth = 0.8 + hash(i, 9, 103 + variant) * 1.6;
    ctx.beginPath();
    ctx.moveTo(root, 0);
    ctx.quadraticCurveTo(root + 8, h * 0.5, root + (hash(i, 10, 107 + variant) - 0.5) * 24, h);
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
  options: { twist?: number; curl?: number; rootDark?: number } = {},
) {
  const twist = num(options.twist, 0);
  const curl = num(options.curl, 0);
  const rootDark = clamp(num(options.rootDark, 0.84), 0, 1);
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
    // Per-card twist: each clump rolls slightly around its own tangent so
    // neighbouring locks catch the light differently instead of lying flush.
    if (twist) {
      const cos = Math.cos(twist), sin = Math.sin(twist);
      const side = new THREE.Vector3().crossVectors(tangent, widthDir).normalize();
      widthDir.multiplyScalar(cos).addScaledVector(side, sin).normalize();
    }
    const bowDir = new THREE.Vector3().crossVectors(widthDir, tangent).normalize();
    const color = rootColor.clone().lerp(tipColor, Math.pow(t, 0.7));
    // Lengthwise curl: the card bows away from the scalp mid-length, which
    // reads as volume and lets the ends lift off the layer below.
    const curlOffset = curl ? Math.sin(t * Math.PI) * curl * width : 0;
    for (let j = 0; j < 3; j++) {
      const across = (j - 1) * width;
      const bow = (1 - Math.abs(j - 1)) * width * thickness + curlOffset;
      positions.push(
        p.x + widthDir.x * across + bowDir.x * bow,
        p.y + widthDir.y * across + bowDir.y * bow,
        p.z + widthDir.z * across + bowDir.z * bow,
      );
      // Edge strands are slightly darker; this is the card's own ambient occlusion.
      const edge = j === 1 ? 1.0 : rootDark;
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

/**
 * Wrap-lit diffuse approximation of subsurface scattering (the "pre-integrated"
 * trick used by Filament/UE for skin): the diffuse terminator is pushed past the
 * geometric terminator and tinted toward the haemoglobin red, so skin and lips
 * fade into shadow instead of ending in a hard plastic edge.
 *
 * Implemented by patching the physical lighting chunk, so it keeps every other
 * MeshPhysicalMaterial feature (normal map, sheen, clearcoat, shadows, IBL).
 */
export function applySubsurfaceScattering(
  material: any,
  THREE: any,
  options: { wrap?: number; tint?: string; tintStrength?: number } = {},
) {
  const wrap = clamp(num(options.wrap, 0.45), 0, 1.5);
  const tintStrength = clamp(num(options.tintStrength, 0.55), 0, 1);
  const tint = new THREE.Color(options.tint || '#e05a44');
  material.userData = { ...(material.userData || {}), subsurface: { wrap, tintStrength } };
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader: any, renderer: any) => {
    if (typeof previous === 'function') previous(shader, renderer);
    shader.uniforms.uSssWrap = { value: wrap };
    shader.uniforms.uSssTint = { value: tint };
    shader.uniforms.uSssTintStrength = { value: tintStrength };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSssWrap;\nuniform vec3 uSssTint;\nuniform float uSssTintStrength;')
      .replace('#include <lights_physical_pars_fragment>', injectSubsurfaceChunk(THREE));
  };
  material.customProgramCacheKey = () => `sss-${wrap.toFixed(2)}-${tintStrength.toFixed(2)}`;
  material.needsUpdate = true;
  return material;
}

function injectSubsurfaceChunk(THREE: any) {
  let chunk: string = THREE.ShaderChunk?.lights_physical_pars_fragment || '';
  const dotNL = /float dotNL = saturate\( dot\( geometryNormal, directLight\.direction \) \);/;
  const irradiance = /vec3 irradiance = dotNL \* directLight\.color;/;
  // Guard: if a future three.js release reshapes this chunk we leave it intact
  // rather than shipping a broken shader.
  if (!dotNL.test(chunk) || !irradiance.test(chunk)) return chunk;
  chunk = chunk.replace(dotNL, `float sssRawNL = dot( geometryNormal, directLight.direction );
	float dotNL = saturate( ( sssRawNL + uSssWrap ) / ( 1.0 + uSssWrap ) );`);
  chunk = chunk.replace(irradiance, `vec3 sssWrapTint = mix( vec3( 1.0 ), uSssTint, saturate( 0.35 - sssRawNL * 0.6 ) * uSssTintStrength );
	vec3 irradiance = dotNL * directLight.color * sssWrapTint;`);
  return chunk;
}

/**
 * Combed hair cards.
 *
 * Instead of firing clumps radially out of the scalp, each card starts at a
 * point on the scalp, follows the skull surface along the flow direction
 * (down and away from the part) and only then falls free. That is how card-based
 * hair is authored by hand, and it is what stops a card system from reading as
 * spikes: neighbouring cards stay parallel, overlap like shingles, and keep
 * their faces turned outward from the head.
 */
export type HairFlowOptions = {
  headR: number;
  faceWidth: number;
  faceLength: number;
  count: number;
  /** Free-fall length in head radii once the card leaves the skull. */
  drop: number;
  volume: number;
  partX: number;
  widthScale: number;
  rootColor: any;
  tipColor: any;
  seed: string;
  /** Fraction of cards kept in the front hemisphere (0 = back only). */
  frontShare?: number;
  /** Tips stop this far above the head centre (fringe safety). */
  minTipY?: number;
};

export function buildHairFlowCards(THREE: any, o: HairFlowOptions) {
  const R = o.headR;
  const rand = seededNum(o.seed);
  const cards: any[] = [];
  const frontShare = clamp(num(o.frontShare, 0.42), 0, 1);
  const minTipY = num(o.minTipY, -999);
  for (let i = 0; i < o.count; i++) {
    const front = rand() < frontShare;
    // Quasi-random root distribution (golden-ratio sequence) so the scalp is
    // covered evenly instead of clumping where the PRNG happened to land.
    const golden = (i * 0.6180339887498949) % 1;
    const band = rand();
    const crownPass = i % 6 === 0;
    const theta0 = front
      ? 0.42 + band * 0.34
      : crownPass
        ? 0.06 + band * 0.24
        : 0.14 + band * 0.58;
    let phi: number;
    if (front) {
      // Front cap: from just left of the part, sweeping right.
      phi = Math.PI * (0.30 + golden * 0.44);
    } else {
      // Back and sides, spread over the full 300 degrees.
      phi = Math.PI * (0.58 + golden * 1.84);
    }
    const side = Math.cos(phi) >= 0 ? 1 : -1;
    const radial = (theta: number, phiAngle: number, scale: number) => new THREE.Vector3(
      Math.sin(theta) * Math.cos(phiAngle) * scale * R * o.faceWidth,
      Math.cos(theta) * scale * R * 1.01,
      Math.sin(theta) * Math.sin(phiAngle) * scale * R * 0.99,
    );
    // Flow: away from the part line, then down the skull.
    const awayFromPart = Math.sign(Math.cos(phi) * R - o.partX) || 1;
    const dPhi = awayFromPart * (0.05 + rand() * 0.10) * (front ? 0.6 : 1);
    const p0 = radial(theta0, phi, 1.035);
    const p1 = radial(theta0 + 0.34, phi + dPhi * 0.5, 1.075 + 0.02 * o.volume);
    const p2 = radial(theta0 + 0.72, phi + dPhi, 1.105 + 0.05 * o.volume);
    // Free fall from the last scalp point. Front cards are a fringe: they stop
    // at the brow. Everything else falls to its cut length.
    const dropBase = front ? Math.min(o.drop, 0.62) : crownPass ? Math.min(o.drop, 0.5) : o.drop;
    const drop = R * dropBase * (0.72 + rand() * 0.5);
    const lean = new THREE.Vector3(
      side * R * (0.02 + rand() * 0.05) * o.volume,
      -drop,
      -R * (0.01 + rand() * 0.04) * o.volume,
    );
    const p3 = p2.clone().add(lean.multiplyScalar(0.55));
    const p4 = p2.clone().add(lean.multiplyScalar(1.0));
    // Never let a card hang through the face window (in front of the eyes and
    // nose). The fringe block owns that area, with tips deliberately kept above
    // the brow; everything else is pushed out to the sides or back.
    const inFaceWindow = (v: any) => v.z > R * 0.52 && Math.abs(v.x) < R * 0.86 && v.y < R * 0.56 && v.y > -R * 0.62;
    if (inFaceWindow(p2) || inFaceWindow(p3) || inFaceWindow(p4)) continue;
    if (front && p4.y < minTipY) p4.y = minTipY;
    if (front && p3.y < minTipY + drop * 0.35) p3.y = minTipY + drop * 0.35;
    const tone = 0.62 + rand() * 0.42;
    const geometry = createHairCardGeometry(
      THREE,
      [p0, p1, p2, p3, p4],
      R * 0.115 * o.widthScale * (0.8 + rand() * 0.5),
      R * 0.05 * o.widthScale * (0.8 + rand() * 0.5),
      o.rootColor.clone().multiplyScalar(tone),
      o.tipColor.clone().multiplyScalar(0.92 + rand() * 0.16),
      18,
      0.26,
      { twist: (rand() - 0.5) * 0.9, curl: (rand() - 0.4) * 0.6, rootDark: 0.7 + rand() * 0.22 },
    );
    cards.push(geometry);
  }
  return cards;
}

/** Deterministic PRNG shared with the figure builder (mulberry32). */
export function seededNum(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
