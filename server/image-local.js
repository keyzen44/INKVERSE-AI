/**
 * Phase 5 — built-in deterministic image renderer.
 *
 * The image studio must work with no GPU, no ComfyUI server and no API key.
 * This renderer produces real PNG artwork from the requested recipe: layered
 * gradients, atmospheric depth, silhouettes and reference-derived palettes.
 * It never renders text — titles and author names are typography metadata the
 * UI lays over the finished artwork.
 *
 * Output is deterministic for a given recipe + seed, so regeneration is
 * reproducible and tests can assert real pixel dimensions.
 */
import { encodePng, parseHexColour } from './image-codec.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const hex = (r, g, b) => `#${[r, g, b].map(value => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0')).join('')}`;

const MOODS = {
  hopeful: ['#f6d7a7', '#e88f5a', '#5b4b8a', '#1b2a4a'],
  melancholic: ['#9fb3c8', '#5c6f85', '#33405c', '#141c2b'],
  tense: ['#e0b04a', '#a3422f', '#3a2740', '#120e19'],
  romantic: ['#f2c4c9', '#c26a86', '#5d3a63', '#221428'],
  eerie: ['#a8d5c2', '#4f8f7c', '#2b3f47', '#0d1519'],
  epic: ['#f0c987', '#b5652f', '#3f4f7a', '#101726'],
  noir: ['#c9c9c9', '#6c6c6c', '#2b2b2b', '#0a0a0a'],
  whimsical: ['#ffd9a0', '#8fd0c5', '#6a7cc8', '#241f3d'],
};

const GENRES = {
  fantasy: ['#f3d9a4', '#b8742d', '#3c4d7b', '#111a2c'],
  'dark fantasy': ['#d9b26a', '#7a3f2b', '#2f3350', '#090d16'],
  'science fiction': ['#9fe4ff', '#3aa0c8', '#2b2b6b', '#080a18'],
  romance: ['#ffd3dd', '#c86b86', '#6d3d63', '#1d1424'],
  thriller: ['#e6c34a', '#8a3b2f', '#2d2b33', '#0b0b0d'],
  horror: ['#b9e0c8', '#4b6b4a', '#2a2430', '#08070b'],
  historical: ['#ecd6b0', '#a9784a', '#4a5a63', '#1a1a1f'],
  literary: ['#dfe6df', '#8ba39a', '#4a5d6b', '#181d22'],
  mystery: ['#cbd7e6', '#607b99', '#333a4d', '#0f1219'],
};

function rng(seed) {
  let state = (Number(seed) || 1) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function paletteFrom({ palette, mood, genre, referenceColours }) {
  const requested = (Array.isArray(palette) ? palette : String(palette || '').split(/[,;]/)).map(item => String(item).trim()).filter(Boolean);
  const parsed = requested.map(item => parseHexColour(item, null)).filter(Boolean);
  if (parsed.length >= 2) {
    const sorted = parsed.map(([r, g, b]) => hex(r, g, b));
    return [sorted[0], sorted[1], sorted[2] || '#1c2333', sorted[3] || '#0d1018'];
  }
  const byMood = MOODS[String(mood || '').toLowerCase()];
  if (byMood) return byMood;
  const byGenre = GENRES[String(genre || '').toLowerCase()];
  if (byGenre) return byGenre;
  if (Array.isArray(referenceColours) && referenceColours.length) {
    const list = referenceColours.slice(0, 4);
    while (list.length < 4) list.push('#101623');
    return list;
  }
  return ['#c9b48a', '#7a5a3a', '#3a4763', '#101522'];
}

const ACCENT_WORDS = {
  black: '#141419', raven: '#15151c', brown: '#5b3a24', auburn: '#7b3320', red: '#8f2f22', ginger: '#a34e22',
  blond: '#d9b36a', blonde: '#d9b36a', golden: '#dcae54', grey: '#8b93a1', gray: '#8b93a1', silver: '#c6ccd6', white: '#e8ecf2',
  green: '#3f7d4e', blue: '#33506b', hazel: '#7a5c2e', amber: '#c08a2e', violet: '#6a4a9a', gold: '#c9a13a',
};

function accentFor(text) {
  const words = String(text || '').toLowerCase().match(/[a-z]+/g) || [];
  for (const word of words) if (ACCENT_WORDS[word]) return parseHexColour(ACCENT_WORDS[word]);
  return null;
}

class Canvas {
  constructor(width, height, fill = [10, 12, 20, 255]) {
    this.width = width; this.height = height;
    this.data = Buffer.alloc(width * height * 4);
    for (let index = 0; index < width * height; index += 1) {
      this.data[index * 4] = fill[0]; this.data[index * 4 + 1] = fill[1]; this.data[index * 4 + 2] = fill[2]; this.data[index * 4 + 3] = fill[3];
    }
  }

  blend(x, y, [r, g, b], alpha = 1) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const index = (y * this.width + x) * 4;
    const data = this.data;
    data[index] = Math.round(data[index] * (1 - alpha) + r * alpha);
    data[index + 1] = Math.round(data[index + 1] * (1 - alpha) + g * alpha);
    data[index + 2] = Math.round(data[index + 2] * (1 - alpha) + b * alpha);
    data[index + 3] = 255;
  }

  verticalGradient(top, bottom) {
    for (let y = 0; y < this.height; y += 1) {
      const t = y / Math.max(1, this.height - 1);
      const colour = [top[0] + (bottom[0] - top[0]) * t, top[1] + (bottom[1] - top[1]) * t, top[2] + (bottom[2] - top[2]) * t];
      for (let x = 0; x < this.width; x += 1) this.blend(x, y, colour, 1);
    }
  }

  glow(cx, cy, radius, colour, strength = 0.55) {
    for (let y = Math.max(0, Math.floor(cy - radius)); y < Math.min(this.height, cy + radius); y += 1) {
      for (let x = Math.max(0, Math.floor(cx - radius)); x < Math.min(this.width, cx + radius); x += 1) {
        const distance = Math.hypot(x - cx, y - cy) / radius;
        if (distance >= 1) continue;
        this.blend(x, y, colour, strength * (1 - distance) ** 2);
      }
    }
  }

  ridge(baseY, amplitude, colour, seedRng, roughness = 1) {
    const phase = seedRng() * Math.PI * 2;
    const frequency = 0.004 + seedRng() * 0.006;
    for (let x = 0; x < this.width; x += 1) {
      const y = baseY + Math.sin(x * frequency + phase) * amplitude + Math.sin(x * frequency * 2.7 + phase * 1.7) * amplitude * 0.35 * roughness;
      for (let row = Math.max(0, Math.floor(y)); row < this.height; row += 1) this.blend(x, row, colour, 0.92);
    }
  }

  ellipse(cx, cy, rx, ry, colour, alpha = 1) {
    for (let y = Math.floor(cy - ry); y <= cy + ry; y += 1) {
      for (let x = Math.floor(cx - rx); x <= cx + rx; x += 1) {
        const dx = (x - cx) / rx, dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.blend(x, y, colour, alpha);
      }
    }
  }

  roundRect(x, y, width, height, radius, colour, alpha = 1) {
    for (let row = Math.floor(y); row < y + height; row += 1) {
      for (let column = Math.floor(x); column < x + width; column += 1) {
        const nearX = Math.min(column - x, x + width - column);
        const nearY = Math.min(row - y, y + height - row);
        if (nearX < radius && nearY < radius && Math.hypot(radius - nearX, radius - nearY) > radius) continue;
        this.blend(column, row, colour, alpha);
      }
    }
  }

  vignette(strength = 0.35) {
    const cx = this.width / 2, cy = this.height / 2;
    const maxDistance = Math.hypot(cx, cy);
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        const distance = Math.hypot(x - cx, y - cy) / maxDistance;
        if (distance > 0.55) this.blend(x, y, [6, 7, 12], strength * (distance - 0.55));
      }
    }
  }

  toPng() { return encodePng(this.data, this.width, this.height); }
}

function figure(canvas, cx, baseY, height, colour, accent, pose = 0, alpha = 1) {
  const headRadius = height * 0.075;
  const headY = baseY - height + headRadius;
  canvas.ellipse(cx, headY, headRadius * 0.92, headRadius, colour, alpha);
  // shoulders / torso
  const shoulderY = headY + headRadius * 1.15;
  const torsoWidth = height * (pose % 2 ? 0.16 : 0.19);
  canvas.ellipse(cx, shoulderY + height * 0.10, torsoWidth, height * 0.17, colour, alpha);
  canvas.roundRect(cx - torsoWidth * 0.72, shoulderY + height * 0.12, torsoWidth * 1.44, height * 0.42, height * 0.03, colour, alpha);
  const legWidth = torsoWidth * 0.32;
  canvas.roundRect(cx - torsoWidth * 0.5, shoulderY + height * 0.5, legWidth, height * 0.26, height * 0.02, colour, alpha);
  canvas.roundRect(cx + torsoWidth * 0.18, shoulderY + height * 0.5, legWidth, height * 0.26, height * 0.02, colour, alpha);
  // hair accent over the crown so locked colours are visible in the artwork
  if (accent) canvas.ellipse(cx, headY - headRadius * 0.35, headRadius * 0.98, headRadius * 0.62, accent, alpha * 0.95);
}

function faceCard(canvas, cx, cy, size, colour, accent, variant) {
  canvas.roundRect(cx - size / 2, cy - size / 2, size, size, size * 0.12, [18, 21, 30, 255], 0.55);
  canvas.ellipse(cx + (variant % 3 - 1) * size * 0.06, cy, size * 0.24, size * 0.3, colour, 1);
  if (accent) canvas.ellipse(cx + (variant % 3 - 1) * size * 0.06, cy - size * 0.17, size * 0.25, size * 0.16, accent, 0.95);
}

function garmentRow(canvas, y, width, height, colours) {
  colours.forEach((colour, index) => {
    const itemWidth = width / colours.length;
    canvas.roundRect(index * itemWidth + itemWidth * 0.12, y, itemWidth * 0.76, height, height * 0.16, colour, 0.96);
  });
}

/**
 * Render a recipe to a PNG buffer.
 * recipe: { kind, view, width, height, seed, palette, mood, genre, accentText, referenceColours, figures }
 */
export function renderLocalImage(recipe = {}) {
  const width = clamp(Math.floor(Number(recipe.width) || 512), 64, 4096);
  const height = clamp(Math.floor(Number(recipe.height) || 768), 64, 4096);
  const random = rng(Number(recipe.seed) || 1);
  const [c1, c2, c3, c4] = paletteFrom(recipe).map(colour => parseHexColour(colour, [20, 24, 34]));
  const accent = accentFor(recipe.accentText) || (random() > 0.5 ? c3 : parseHexColour('#d8b46a'));
  const canvas = new Canvas(width, height);
  const mood = String(recipe.mood || '').toLowerCase();
  const night = mood === 'noir' || mood === 'eerie' || mood === 'tense';

  canvas.verticalGradient(night ? [c4[0], c4[1], c4[2]] : [c1[0], c1[1], c1[2]], [c3[0], c3[1], c3[2]]);
  canvas.glow(width * (0.3 + random() * 0.4), height * 0.28, height * 0.32, accent, 0.5);
  canvas.glow(width * 0.5, height * 0.62, height * 0.5, c2, 0.28);

  // stars / embers
  for (let index = 0; index < Math.round(width * height / 9000); index += 1) {
    const x = Math.floor(random() * width), y = Math.floor(random() * height * 0.7);
    canvas.blend(x, y, [235, 225, 200], 0.25 + random() * 0.55);
  }

  const horizon = height * (0.62 + random() * 0.08);
  canvas.ridge(horizon, height * 0.09, [c3[0] * 0.75, c3[1] * 0.75, c3[2] * 0.9, 255], random, 1.2);
  canvas.ridge(horizon + height * 0.07, height * 0.05, [c4[0] * 0.85, c4[1] * 0.85, c4[2] * 0.95, 255], random, 0.8);

  const kind = recipe.kind || 'scene';
  const view = recipe.view || 'portrait';
  const silhouette = [12, 12, 18, 255];
  const figures = clamp(Math.floor(Number(recipe.figures) || 1), 0, 4);

  if (kind === 'cover') {
    for (let index = 0; index < figures; index += 1) {
      const cx = width * (figures === 1 ? 0.52 : 0.32 + index * 0.3);
      figure(canvas, cx, horizon + height * 0.16, height * (0.42 - index * 0.03), silhouette, index === 0 ? accent : null, index);
    }
    // typography-safe band: a soft dark gradient at the top third, no text.
    for (let y = 0; y < height * 0.34; y += 1) {
      const alpha = 0.5 * (1 - y / (height * 0.34));
      for (let x = 0; x < width; x += 1) canvas.blend(x, y, [8, 9, 15], alpha);
    }
  } else if (kind === 'character') {
    if (view === 'sheet') {
      const size = Math.min(width / 2.2, height / 2.2);
      for (let index = 0; index < 4; index += 1) {
        const cx = width * (index % 2 === 0 ? 0.3 : 0.7);
        const cy = height * (index < 2 ? 0.3 : 0.72);
        faceCard(canvas, cx, cy, size * 0.8, silhouette, index === 0 ? accent : null, index);
      }
    } else if (view === 'expressions') {
      const size = Math.min(width / 3.4, height / 3.4);
      for (let index = 0; index < 6; index += 1) {
        faceCard(canvas, width * (0.2 + (index % 3) * 0.3), height * (0.28 + Math.floor(index / 3) * 0.38), size, silhouette, index === 0 ? accent : null, index);
      }
    } else if (view === 'clothing') {
      garmentRow(canvas, height * 0.2, width, height * 0.26, [c2, accent, c3]);
      garmentRow(canvas, height * 0.56, width, height * 0.24, [c3, c2, c4]);
    } else if (view === 'full-body') {
      figure(canvas, width * 0.5, height * 0.94, height * 0.72, silhouette, accent, 1);
    } else if (view === 'pose') {
      figure(canvas, width * (0.42 + random() * 0.16), height * 0.92, height * 0.6, silhouette, accent, Math.floor(random() * 3));
    } else {
      canvas.glow(width * 0.5, height * 0.42, height * 0.36, c2, 0.4);
      canvas.ellipse(width * 0.5, height * 0.46, width * 0.16, height * 0.2, silhouette, 1);
      canvas.ellipse(width * 0.5, height * 0.35, width * 0.17, height * 0.08, accent, 0.95);
      canvas.roundRect(width * 0.28, height * 0.66, width * 0.44, height * 0.3, width * 0.04, silhouette, 1);
    }
  } else {
    for (let index = 0; index < figures; index += 1) {
      figure(canvas, width * (0.28 + index * 0.22 + random() * 0.05), height * 0.92, height * (0.34 + random() * 0.1), silhouette, index === 0 ? accent : null, index);
    }
  }

  canvas.vignette(0.4);
  return { buffer: canvas.toPng(), width, height, mime: 'image/png' };
}

export { hex, paletteFrom };
