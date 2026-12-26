/*
 * Character reference sheet composer.
 *
 * Templates are pure layout data (region grids in base pixels); the composer
 * draws live 3D captures (hero, faces, eye crop, turnaround views, outfit
 * crops), a spec panel and palette swatches onto a 2D canvas. Export scale
 * multiplies the base canvas (captures are re-rendered at matching pixel
 * density by the caller). PDF export embeds the composed JPEG via pdf-lib
 * (already a project dependency) on an A4 page.
 */
import type { PaletteEntry } from './characterSpec';

export interface SheetRegion {
  id: string;
  x: number; y: number; w: number; h: number;
  label?: string;
  kind?: 'image' | 'spec' | 'palette';
}

export interface SheetTemplate {
  id: string;
  label: string;
  width: number;
  height: number;
  regions: SheetRegion[];
}

const img = (id: string, x: number, y: number, w: number, h: number, label: string): SheetRegion => ({ id, x, y, w, h, label, kind: 'image' });

export const SHEET_TEMPLATES: SheetTemplate[] = [
  {
    id: 'portrait-tall', label: 'Portrait-tall', width: 1500, height: 2250,
    regions: [
      img('hero', 36, 116, 600, 1290, 'Hero'),
      img('faceFront', 660, 116, 386, 386, 'Face — front'),
      img('faceThreeQuarter', 1062, 116, 386, 386, 'Face — ¾'),
      img('faceUp', 660, 518, 386, 386, 'Face — looking up'),
      img('faceAlt', 1062, 518, 386, 386, 'Alternate expression'),
      img('eyeCrop', 660, 920, 788, 220, 'Eye detail'),
      img('calloutCollar', 660, 1156, 386, 150, 'Collar'),
      img('calloutSleeve', 1062, 1156, 386, 150, 'Sleeve'),
      img('calloutPants', 660, 1322, 386, 150, 'Pants / skirt'),
      img('calloutFootwear', 1062, 1322, 386, 150, 'Footwear'),
      img('turnFront', 36, 1496, 470, 400, 'Turnaround — front'),
      img('turnSide', 522, 1496, 470, 400, 'Turnaround — side'),
      img('turnBack', 1008, 1496, 470, 400, 'Turnaround — back'),
      { id: 'spec', x: 36, y: 1920, w: 720, h: 294, kind: 'spec' },
      { id: 'palette', x: 772, y: 1920, w: 692, h: 294, kind: 'palette' },
    ],
  },
  {
    id: 'landscape', label: 'Landscape', width: 2121, height: 1500,
    regions: [
      img('hero', 36, 116, 560, 1020, 'Hero'),
      img('faceFront', 628, 116, 462, 400, 'Face — front'),
      img('faceThreeQuarter', 1106, 116, 462, 400, 'Face — ¾'),
      img('faceUp', 1584, 116, 462, 400, 'Face — looking up'),
      img('faceAlt', 628, 532, 462, 300, 'Alternate expression'),
      img('eyeCrop', 1106, 532, 940, 300, 'Eye detail'),
      img('calloutCollar', 628, 848, 350, 180, 'Collar'),
      img('calloutSleeve', 992, 848, 350, 180, 'Sleeve'),
      img('calloutPants', 1356, 848, 350, 180, 'Pants / skirt'),
      img('calloutFootwear', 1720, 848, 350, 180, 'Footwear'),
      img('turnFront', 628, 1044, 462, 250, 'Turnaround — front'),
      img('turnSide', 1106, 1044, 462, 250, 'Turnaround — side'),
      img('turnBack', 1584, 1044, 462, 250, 'Turnaround — back'),
      { id: 'spec', x: 36, y: 1152, w: 560, h: 312, kind: 'spec' },
      { id: 'palette', x: 628, y: 1310, w: 1457, h: 154, kind: 'palette' },
    ],
  },
];

export interface SheetSpecData {
  name: string;
  age: number;
  heightCm: number;
  feetInches: string;
  build: string;
  notes: string;
  palette: PaletteEntry[];
}

type ImageSource = HTMLCanvasElement | HTMLImageElement;

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number) {
  ctx.save();
  ctx.font = '600 21px Inter, system-ui, sans-serif';
  const w = ctx.measureText(text.toUpperCase()).width + 24;
  ctx.fillStyle = 'rgba(23,24,29,0.82)';
  rr(ctx, x, y, w, 34, 8);
  ctx.fill();
  ctx.fillStyle = '#f3f1ec';
  ctx.textBaseline = 'middle';
  ctx.fillText(text.toUpperCase(), x + 12, y + 18);
  ctx.restore();
}

function fitContain(imgEl: ImageSource, rx: number, ry: number, rw: number, rh: number) {
  const iw = (imgEl as any).width, ih = (imgEl as any).height;
  if (!iw || !ih) return;
  const s = Math.min(rw / iw, rh / ih);
  const dw = iw * s, dh = ih * s;
  return { dx: rx + (rw - dw) / 2, dy: ry + (rh - dh) / 2, dw, dh };
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) break;
    } else line = test;
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && words.length > 0) {
    // Ellipsise the last kept line if the text ran over.
    const consumed = lines.join(' ').split(/\s+/).length;
    if (consumed < words.length) lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, '…');
  }
  return lines;
}

function drawSpec(ctx: CanvasRenderingContext2D, r: SheetRegion, spec: SheetSpecData) {
  ctx.save();
  ctx.fillStyle = '#ffffff';
  rr(ctx, r.x, r.y, r.w, r.h, 12); ctx.fill();
  ctx.strokeStyle = '#ddd6c9'; ctx.lineWidth = 2; ctx.stroke();
  let y = r.y + 30;
  ctx.fillStyle = '#8a8474';
  ctx.font = '700 20px Inter, system-ui, sans-serif';
  ctx.fillText('SPECIFICATION', r.x + 26, y);
  y += 30;
  const rows: Array<[string, string]> = [
    ['Name', spec.name || '—'],
    ['Age', spec.age > 0 ? String(spec.age) : '—'],
    ['Height', `${spec.heightCm} cm · ${spec.feetInches}`],
    ['Build', spec.build ? spec.build.charAt(0).toUpperCase() + spec.build.slice(1) : '—'],
  ];
  for (const [label, value] of rows) {
    ctx.font = '600 21px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#8a8474';
    ctx.fillText(label.toUpperCase(), r.x + 26, y);
    ctx.font = '600 26px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#23252c';
    ctx.fillText(value, r.x + 170, y + 2);
    y += 40;
  }
  if (spec.notes) {
    ctx.font = '400 21px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#55534c';
    for (const line of wrapLines(ctx, spec.notes, r.w - 52, 3)) {
      ctx.fillText(line, r.x + 26, y);
      y += 30;
    }
  }
  ctx.restore();
}

function drawPalette(ctx: CanvasRenderingContext2D, r: SheetRegion, palette: PaletteEntry[]) {
  ctx.save();
  ctx.fillStyle = '#ffffff';
  rr(ctx, r.x, r.y, r.w, r.h, 12); ctx.fill();
  ctx.strokeStyle = '#ddd6c9'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = '#8a8474';
  ctx.font = '700 20px Inter, system-ui, sans-serif';
  ctx.fillText('COLOUR PALETTE', r.x + 26, r.y + 30);
  const cols = Math.max(2, Math.floor((r.w - 52) / 150));
  const rows = Math.ceil(palette.length / cols);
  const sw = Math.min(84, ((r.h - 96) / Math.max(1, rows)) - 44);
  palette.forEach((entry, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const cx = r.x + 26 + col * 150;
    const cy = r.y + 52 + row * (sw + 48);
    ctx.fillStyle = entry.hex || '#888';
    rr(ctx, cx, cy, Math.max(34, sw), Math.max(34, sw), 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(23,24,29,0.25)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.font = '600 18px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#33353d';
    ctx.fillText(entry.label, cx, cy + sw + 22);
    ctx.font = '500 17px ui-monospace, monospace';
    ctx.fillStyle = '#8a8474';
    ctx.fillText(entry.hex.toUpperCase(), cx, cy + sw + 42);
  });
  ctx.restore();
}

/** Compose the reference sheet. `images` maps region ids to captured canvases. */
export function composeReferenceSheet(
  template: SheetTemplate,
  images: Record<string, ImageSource | undefined>,
  spec: SheetSpecData,
  scale = 1,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(template.width * scale);
  canvas.height = Math.round(template.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);

  ctx.fillStyle = '#f3f1ec';
  ctx.fillRect(0, 0, template.width, template.height);

  // Header band
  ctx.fillStyle = '#17181d';
  ctx.fillRect(0, 0, template.width, 92);
  ctx.fillStyle = '#f3f1ec';
  ctx.font = '700 40px Inter, system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(spec.name || 'Unnamed character', 36, 48);
  ctx.font = '600 20px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#a89f8d';
  const sub = 'CHARACTER REFERENCE SHEET';
  ctx.fillText(sub, template.width - 36 - ctx.measureText(sub).width, 48);

  for (const region of template.regions) {
    if (region.kind === 'spec') { drawSpec(ctx, region, spec); continue; }
    if (region.kind === 'palette') { drawPalette(ctx, region, spec.palette); continue; }
    ctx.save();
    ctx.fillStyle = '#ffffff';
    rr(ctx, region.x, region.y, region.w, region.h, 12); ctx.fill();
    ctx.strokeStyle = '#ddd6c9'; ctx.lineWidth = 2; ctx.stroke();
    const source = images[region.id];
    if (source) {
      ctx.save();
      rr(ctx, region.x + 2, region.y + 2, region.w - 4, region.h - 4, 10);
      ctx.clip();
      const fit = fitContain(source, region.x, region.y, region.w, region.h);
      if (fit) ctx.drawImage(source, fit.dx, fit.dy, fit.dw, fit.dh);
      ctx.restore();
    } else {
      ctx.fillStyle = '#b6b0a2';
      ctx.font = '600 22px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('NO CAPTURE', region.x + region.w / 2, region.y + region.h / 2);
      ctx.textAlign = 'left';
    }
    if (region.label) drawLabel(ctx, region.label, region.x + 12, region.y + 12);
    ctx.restore();
  }
  return canvas;
}

/** Wrap the composed sheet (JPEG) in a single-page A4 PDF via pdf-lib. */
export async function sheetToPdfBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  const { PDFDocument } = await import('pdf-lib');
  const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  const base64 = dataUrl.split(',')[1] || '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const doc = await PDFDocument.create();
  const image = await doc.embedJpg(bytes);
  const landscape = canvas.width > canvas.height;
  const page = doc.addPage(landscape ? [841.89, 595.28] : [595.28, 841.89]);
  const { width, height } = page.getSize();
  page.drawImage(image, { x: 0, y: 0, width, height });
  const pdf = await doc.save();
  return new Blob([pdf.slice().buffer as ArrayBuffer], { type: 'application/pdf' });
}
