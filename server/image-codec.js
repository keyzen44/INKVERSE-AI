/**
 * Phase 5 — small PNG codec used by the image studio.
 *
 * The studio needs real pixel operations (crop, resize, palette sampling)
 * without pulling a native image dependency into a Node-only server. This
 * module encodes and decodes 8-bit non-interlaced PNGs (greyscale, RGB,
 * greyscale+alpha, RGBA) with zlib, which covers everything the local renderer
 * and browser canvas uploads produce, and refuses anything else explicitly.
 */
import zlib from 'node:zlib';

export const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (let index = 0; index < buffer.length; index += 1) crc = CRC_TABLE[(crc ^ buffer[index]) & 0xff] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

/** Encode RGBA pixels (length width*height*4) as a PNG buffer. */
export function encodePng(rgba, width, height) {
  if (!Buffer.isBuffer(rgba) || rgba.length !== width * height * 4) throw new Error('RGBA buffer does not match the image size.');
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Decode an 8-bit non-interlaced PNG into { width, height, rgba }. */
export function decodePng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('Not a PNG image.');
  let offset = 8;
  let header = null;
  const idat = [];
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (data.length !== length) throw new Error('Truncated PNG chunk.');
    if (type === 'IHDR') {
      header = {
        width: data.readUInt32BE(0), height: data.readUInt32BE(4), bitDepth: data[8],
        colorType: data[9], compression: data[10], filter: data[11], interlace: data[12],
      };
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  if (!header) throw new Error('PNG has no header.');
  const { width, height, bitDepth, colorType, compression, filter, interlace } = header;
  if (bitDepth !== 8) throw new Error('Only 8-bit PNGs are supported.');
  if (compression !== 0 || filter !== 0) throw new Error('Unsupported PNG compression.');
  if (interlace !== 0) throw new Error('Interlaced PNGs are not supported.');
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error('Unsupported PNG colour type.');
  if (!width || !height || width > 6000 || height > 6000) throw new Error('PNG dimensions are out of range.');
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat)); } catch { throw new Error('PNG data is corrupt.'); }
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) throw new Error('PNG data is truncated.');
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const source = y * (stride + 1);
    const mode = raw[source];
    const row = raw.subarray(source + 1, source + 1 + stride);
    const target = pixels.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? target[x - channels] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const upLeft = y > 0 && x >= channels ? pixels[(y - 1) * stride + x - channels] : 0;
      const value = row[x];
      target[x] = mode === 0 ? value
        : mode === 1 ? (value + left) & 0xff
          : mode === 2 ? (value + up) & 0xff
            : mode === 3 ? (value + ((left + up) >> 1)) & 0xff
              : mode === 4 ? (value + paeth(left, up, upLeft)) & 0xff
                : (() => { throw new Error('Unsupported PNG filter.'); })();
    }
  }
  const rgba = Buffer.alloc(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    const source = index * channels;
    const target = index * 4;
    if (colorType === 6) { rgba[target] = pixels[source]; rgba[target + 1] = pixels[source + 1]; rgba[target + 2] = pixels[source + 2]; rgba[target + 3] = pixels[source + 3]; }
    else if (colorType === 2) { rgba[target] = pixels[source]; rgba[target + 1] = pixels[source + 1]; rgba[target + 2] = pixels[source + 2]; rgba[target + 3] = 255; }
    else if (colorType === 0) { rgba[target] = rgba[target + 1] = rgba[target + 2] = pixels[source]; rgba[target + 3] = 255; }
    else { rgba[target] = rgba[target + 1] = rgba[target + 2] = pixels[source]; rgba[target + 3] = pixels[source + 1]; }
  }
  return { width, height, rgba };
}

export function isPng(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE);
}

export function pngDimensions(buffer) {
  if (!isPng(buffer) || buffer.length < 24) return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

/** Crop a decoded image. Bounds are validated and clamped to the image. */
export function cropRgba(image, { x = 0, y = 0, width, height } = {}) {
  const left = Math.max(0, Math.min(image.width - 1, Math.floor(Number(x) || 0)));
  const top = Math.max(0, Math.min(image.height - 1, Math.floor(Number(y) || 0)));
  const w = Math.max(1, Math.min(image.width - left, Math.floor(Number(width) || image.width - left)));
  const h = Math.max(1, Math.min(image.height - top, Math.floor(Number(height) || image.height - top)));
  const out = Buffer.alloc(w * h * 4);
  for (let row = 0; row < h; row += 1) {
    image.rgba.copy(out, row * w * 4, ((top + row) * image.width + left) * 4, ((top + row) * image.width + left + w) * 4);
  }
  return { width: w, height: h, rgba: out };
}

const sample = (value, max) => Math.max(0, Math.min(max - 1, value));

/** Bilinear resize with `cover` (crop to fill) or `contain` (letterbox). */
export function resizeRgba(image, width, height, { fit = 'cover', background = [16, 20, 30, 255] } = {}) {
  const targetW = Math.max(1, Math.min(4096, Math.floor(Number(width) || image.width)));
  const targetH = Math.max(1, Math.min(4096, Math.floor(Number(height) || image.height)));
  const out = Buffer.alloc(targetW * targetH * 4);
  const scale = fit === 'contain'
    ? Math.min(targetW / image.width, targetH / image.height)
    : Math.max(targetW / image.width, targetH / image.height);
  const drawW = image.width * scale, drawH = image.height * scale;
  const offsetX = (targetW - drawW) / 2, offsetY = (targetH - drawH) / 2;
  for (let y = 0; y < targetH; y += 1) {
    for (let x = 0; x < targetW; x += 1) {
      const sourceX = (x + 0.5 - offsetX) / scale - 0.5;
      const sourceY = (y + 0.5 - offsetY) / scale - 0.5;
      const target = (y * targetW + x) * 4;
      if (sourceX < -0.5 || sourceY < -0.5 || sourceX > image.width - 0.5 || sourceY > image.height - 0.5) {
        out[target] = background[0]; out[target + 1] = background[1]; out[target + 2] = background[2]; out[target + 3] = background[3];
        continue;
      }
      const x0 = sample(Math.floor(sourceX), image.width), x1 = sample(x0 + 1, image.width);
      const y0 = sample(Math.floor(sourceY), image.height), y1 = sample(y0 + 1, image.height);
      const fx = sourceX - Math.floor(sourceX), fy = sourceY - Math.floor(sourceY);
      for (let channel = 0; channel < 4; channel += 1) {
        const top = image.rgba[(y0 * image.width + x0) * 4 + channel] * (1 - fx) + image.rgba[(y0 * image.width + x1) * 4 + channel] * fx;
        const bottom = image.rgba[(y1 * image.width + x0) * 4 + channel] * (1 - fx) + image.rgba[(y1 * image.width + x1) * 4 + channel] * fx;
        out[target + channel] = Math.round(top * (1 - fy) + bottom * fy);
      }
    }
  }
  return { width: targetW, height: targetH, rgba: out };
}

/** Average colour and a small palette sampled from the decoded pixels. */
export function paletteOf(image, { size = 6 } = {}) {
  const buckets = new Map();
  const step = Math.max(1, Math.floor(Math.sqrt((image.width * image.height) / 4096)));
  let r = 0, g = 0, b = 0, count = 0;
  for (let y = 0; y < image.height; y += step) {
    for (let x = 0; x < image.width; x += step) {
      const index = (y * image.width + x) * 4;
      if (image.rgba[index + 3] < 16) continue;
      const pr = image.rgba[index], pg = image.rgba[index + 1], pb = image.rgba[index + 2];
      r += pr; g += pg; b += pb; count += 1;
      const key = `${pr >> 5}-${pg >> 5}-${pb >> 5}`;
      const bucket = buckets.get(key) || { r: 0, g: 0, b: 0, n: 0 };
      bucket.r += pr; bucket.g += pg; bucket.b += pb; bucket.n += 1;
      buckets.set(key, bucket);
    }
  }
  if (!count) return { average: '#10141e', palette: ['#10141e'] };
  const hex = (rr, gg, bb) => `#${[rr, gg, bb].map(value => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')).join('')}`;
  const palette = [...buckets.values()]
    .sort((left, right) => right.n - left.n)
    .slice(0, size)
    .map(bucket => hex(bucket.r / bucket.n, bucket.g / bucket.n, bucket.b / bucket.n));
  return { average: hex(r / count, g / count, b / count), palette };
}

export function parseHexColour(value, fallback = null) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(value || '').trim());
  if (!match) return fallback;
  const number = parseInt(match[1], 16);
  return [(number >> 16) & 0xff, (number >> 8) & 0xff, number & 0xff, 255];
}
