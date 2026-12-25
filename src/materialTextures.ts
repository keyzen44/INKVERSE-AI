/*
 * Procedural surface textures + PBR material factories for the realistic
 * figure builder. All textures are generated on canvases at runtime
 * (deterministic seeded noise) — no binary assets are committed, so there
 * are no licensing or hosting concerns. Factories return world-ready
 * materials: skin uses a sheen-based subsurface approximation, fabrics a
 * woven bump, leather a grain bump, hair an anisotropic-look sheen.
 */

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Lighten (+%) or darken (-%) a #rrggbb colour. Local copy to avoid a figure3d cycle. */
function tint(hex: string, percent: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return hex;
  const num = parseInt(m[1], 16);
  const amt = Math.round(2.55 * percent);
  const clamp = (v: number) => Math.max(0, Math.min(255, v));
  const r = clamp((num >> 16) + amt), g = clamp(((num >> 8) & 0xff) + amt), b = clamp((num & 0xff) + amt);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

const cache = new Map<string, any>();

function bumpTexture(THREE: any, kind: 'weave' | 'skin' | 'leather', size: number, repeat: number) {
  const key = `${kind}:${size}:${repeat}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rnd = mulberry(kind === 'weave' ? 1234567 : kind === 'skin' ? 7654321 : 24681357);
  if (kind === 'weave') {
    ctx.fillStyle = '#7f7f7f';
    ctx.fillRect(0, 0, size, size);
    const cell = Math.max(4, Math.round(size / 16));
    for (let y = 0; y < size / cell; y++) {
      for (let x = 0; x < size / cell; x++) {
        const over = (x + y) % 2 === 0;
        const grad = ctx.createLinearGradient(x * cell, y * cell, over ? x * cell : x * cell + cell, over ? y * cell + cell : y * cell);
        grad.addColorStop(0, over ? '#8c8c8c' : '#6f6f6f');
        grad.addColorStop(0.5, over ? '#a8a8a8' : '#8a8a8a');
        grad.addColorStop(1, over ? '#8c8c8c' : '#6f6f6f');
        ctx.fillStyle = grad;
        ctx.fillRect(x * cell, y * cell, cell, cell);
      }
    }
  } else if (kind === 'skin') {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < size * 4; i++) {
      const x = rnd() * size, y = rnd() * size, r = 1 + rnd() * 3;
      const v = 118 + Math.floor(rnd() * 24);
      ctx.fillStyle = `rgba(${v},${v},${v},0.5)`;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    // faint pore speckle
    for (let i = 0; i < size * 2; i++) {
      ctx.fillStyle = 'rgba(96,96,96,0.55)';
      ctx.fillRect(rnd() * size, rnd() * size, 1.4, 1.4);
    }
  } else {
    ctx.fillStyle = '#787878';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < size * 3; i++) {
      const x = rnd() * size, y = rnd() * size, r = 2 + rnd() * 7;
      const v = 100 + Math.floor(rnd() * 44);
      ctx.strokeStyle = `rgba(${v},${v},${v},0.6)`;
      ctx.lineWidth = 1 + rnd() * 1.6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rnd() - 0.5) * r * 2.4, y + (rnd() - 0.5) * r * 2.4);
      ctx.stroke();
    }
    for (let i = 0; i < size * 2; i++) {
      const v = 92 + Math.floor(rnd() * 60);
      ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
      ctx.beginPath(); ctx.arc(rnd() * size, rnd() * size, 1 + rnd() * 2.5, 0, Math.PI * 2); ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  cache.set(key, tex);
  return tex;
}

/** Skin: sheen-based subsurface approximation — soft warm rim, micro pore bump. */
export function skinMaterial(THREE: any, color: string) {
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.58,
    sheen: 0.55,
    sheenRoughness: 0.55,
    sheenColor: tint(color, 26),
    bumpMap: bumpTexture(THREE, 'skin', 256, 2),
    bumpScale: 0.35,
  });
}

/** Fabric: woven bump over a rough matte base (cotton/knit/denim read). */
export function fabricMaterial(THREE: any, color: string, roughness = 0.88) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness: 0,
    bumpMap: bumpTexture(THREE, 'weave', 128, 7),
    bumpScale: 0.5,
  });
}

/** Leather: grain bump, mid sheen roughness. */
export function leatherMaterial(THREE: any, color: string) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.62,
    metalness: 0,
    bumpMap: bumpTexture(THREE, 'leather', 256, 3),
    bumpScale: 0.55,
  });
}

/** Hair: sheen-driven anisotropic look (bright rim along strands). */
export function hairMaterial(THREE: any, color: string) {
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.44,
    sheen: 1,
    sheenRoughness: 0.42,
    sheenColor: tint(color, 38),
  });
}

/** Glossy plastic (headphones): clearcoat over a smooth base. */
export function plasticMaterial(THREE: any, color: string) {
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.3,
    clearcoat: 0.7,
    clearcoatRoughness: 0.32,
  });
}

/** Metal (buckle hardware): true metalness, env-driven reflections. */
export function metalMaterial(THREE: any, color: string, roughness = 0.34) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness: 1 });
}

/** Rubber (soles): near-matte with fine weave grip bump. */
export function rubberMaterial(THREE: any, color: string) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.94,
    metalness: 0,
    bumpMap: bumpTexture(THREE, 'weave', 128, 10),
    bumpScale: 0.35,
  });
}
