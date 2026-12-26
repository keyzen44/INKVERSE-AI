import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Download, FileText, Globe2, ImagePlus, Loader, RefreshCw, Save, Sparkles, Upload } from 'lucide-react';
import { zipSync } from 'fflate';
import { api } from './api';
import { useApp } from './context';
import { Button, Field } from './ui';

interface Panel { id: string; prompt: string; bubble: string; image: string; kind: string; size: string; bubbleSlot: string; speaker?: string; }
interface StoryboardPanel { id: string; description: string; prompt: string; expression: string; pose: string; camera: string; background: string; speech: { speaker: string; text: string; kind?: string }[]; image: string; regenCount: number; size?: string; bubbleSlot?: string; }
interface StoryboardProject { id: string; title: string; style: string; layout: string; readingDirection?: string; publication?: { published: boolean; publishedAt: string | null; synopsis: string }; panels: StoryboardPanel[]; }
interface ProjectSummary { id: string; title: string; style: string; layout: string; panels: number; updated?: string; publication?: { published: boolean }; }

const MANGA_STYLES = ['Japanese manga', 'Anime', 'Manhwa', 'Webtoon', 'Western comics', 'Black and white', 'Grayscale', 'Full colour'];
const COVER_STYLES = ['Cinematic fantasy', 'Minimalist', 'Illustrated', 'Photographic', 'Vintage'];
const BUBBLE_KINDS = [['speech', 'Speech'], ['thought', 'Thought'], ['narration', 'Narration'], ['sfx', 'Sound effect']] as const;
const PANEL_SIZES = [['auto', 'Auto'], ['wide', 'Wide'], ['tall', 'Tall'], ['full', 'Full bleed']] as const;
const BUBBLE_SLOTS = [['auto', 'Auto'], ['left', 'Top left'], ['right', 'Top right'], ['top', 'Top centre'], ['bottom', 'Bottom centre']] as const;
const DIRECTIONS = [['rtl', 'Right to left (manga)'], ['ltr', 'Left to right (western)'], ['vertical', 'Vertical scroll (webtoon)']] as const;
const PANELS_PER_PAGE: Record<string, number> = { '1': 1, '2': 2, '3': 3, '4': 4, '6': 6, '9': 9 };
const blankPanel = (): Panel => ({ id: crypto.randomUUID(), prompt: '', bubble: '', image: '', kind: 'speech', size: 'auto', bubbleSlot: 'auto' });
const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'manga';
const loadImage = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = url; });
const download = (canvas: HTMLCanvasElement, name: string) => { const link = document.createElement('a'); link.href = canvas.toDataURL('image/png'); link.download = name; link.click(); };
const drawCover = (ctx: CanvasRenderingContext2D, image: HTMLImageElement, width: number, height: number, x = 0, y = 0) => { const scale = Math.max(width / image.width, height / image.height); const w = image.width * scale, h = image.height * scale; ctx.drawImage(image, x + (width - w) / 2, y + (height - h) / 2, w, h); };
const paletteFor = (value: string): [string, string] => {
  const g = value.toLowerCase();
  if (g.includes('romance')) return ['#2b1020', '#5b2140'];
  if (g.includes('horror')) return ['#050505', '#202020'];
  if (g.includes('sci-fi') || g.includes('science fiction') || g.includes('cyberpunk')) return ['#06121f', '#0e2a4a'];
  if (g.includes('mystery') || g.includes('thriller')) return ['#101018', '#23233a'];
  if (g.includes('history') || g.includes('historical')) return ['#171106', '#3a2a12'];
  return ['#080812', '#1a1033'];
};
const wrapText = (ctx: CanvasRenderingContext2D, text: string, cx: number, startY: number, maxWidth: number, lineHeight: number) => {
  let y = startY;
  for (const paragraph of text.split(/\n+/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width > maxWidth && line) { ctx.fillText(line, cx, y); line = word; y += lineHeight; } else line = next;
    }
    if (line) { ctx.fillText(line, cx, y); y += lineHeight; }
    y += lineHeight / 2;
  }
  return y;
};

const wrapLines = (ctx: CanvasRenderingContext2D, value: string, maxWidth: number) => {
  const lines: string[] = []; let line = '';
  for (const word of String(value).split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines.slice(0, 6);
};

/** Draws bubbles/captions/SFX over a panel cell — text is composed here, never by the image model. */
const drawPanelText = (ctx: CanvasRenderingContext2D, panel: Panel, box: { x: number; y: number; w: number; h: number }) => {
  if (!panel.bubble) return;
  const kind = panel.kind || 'speech';
  const font = kind === 'sfx' ? '800 34px Manrope, sans-serif' : kind === 'narration' ? 'italic 19px Georgia, serif' : '500 20px Georgia, serif';
  ctx.font = font; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  const padding = kind === 'sfx' ? 0 : 14;
  const maxWidth = Math.min(box.w - 28, 380) - padding * 2;
  const lines = wrapLines(ctx, panel.bubble, Math.max(80, maxWidth));
  const lineHeight = kind === 'sfx' ? 38 : 26;
  const width = Math.min(box.w - 28, Math.max(...lines.map(line => ctx.measureText(line).width), 90) + padding * 2 + 6);
  const height = lines.length * lineHeight + padding * 2;
  const slot = panel.bubbleSlot || 'auto';
  let x = box.x + 16; let y = box.y + 16;
  if (slot === 'right') x = Math.max(box.x + 16, box.x + box.w - width - 16);
  if (slot === 'top' || slot === 'bottom') x = box.x + (box.w - width) / 2;
  if (slot === 'bottom') y = box.y + box.h - height - 16;
  if (kind !== 'sfx' && (kind === 'narration' || kind === 'speech' || kind === 'thought')) {
    ctx.save();
    if (kind === 'narration') { ctx.fillStyle = 'rgba(19,18,38,0.9)'; ctx.fillRect(x, y, width, height); ctx.fillStyle = '#efe9ff'; }
    else {
      ctx.fillStyle = kind === 'thought' ? '#f3f0ff' : '#fffdf7';
      ctx.strokeStyle = '#151329'; ctx.lineWidth = 3; ctx.setLineDash(kind === 'thought' ? [8, 6] : []);
      ctx.beginPath(); ctx.roundRect(x, y, width, height, kind === 'thought' ? 26 : 16); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#151329';
    }
    let textY = y + padding;
    if (panel.speaker && kind !== 'narration') { ctx.font = '700 12px Manrope, sans-serif'; ctx.fillText(panel.speaker.toUpperCase(), x + padding, textY); textY += 16; ctx.font = font; }
    lines.forEach((line, index) => ctx.fillText(line, x + padding, textY + index * lineHeight));
    ctx.restore();
  } else {
    ctx.save(); ctx.lineWidth = 6; ctx.strokeStyle = '#151329'; ctx.fillStyle = '#ffffff'; ctx.font = font;
    lines.forEach((line, index) => { ctx.strokeText(line, x, y + index * lineHeight); ctx.fillText(line, x, y + index * lineHeight); });
    ctx.restore();
  }
  ctx.textBaseline = 'alphabetic';
};

const canvasBytes = async (canvas: HTMLCanvasElement, type: string): Promise<Uint8Array> => {
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, 0.92));
  if (!blob) throw new Error('This browser could not encode the manga page.');
  return new Uint8Array(await blob.arrayBuffer());
};
const downloadBlob = (blob: Blob, name: string) => { const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 5000); };

export default function VisualStudio({ kind }: { kind: 'manga' | 'cover' }) {
  const { story, mutate, refresh, toast } = useApp();
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState(kind === 'manga' ? 'Japanese manga' : 'Cinematic fantasy');
  const [genre, setGenre] = useState(story.genre);
  const [title, setTitle] = useState(story.title);
  const [author, setAuthor] = useState('');
  const [image, setImage] = useState('');
  const [panels, setPanels] = useState<Panel[]>([blankPanel(), blankPanel(), blankPanel()]);
  const [selected, setSelected] = useState(0);
  const [layout, setLayout] = useState('3');
  const [coverLayout, setCoverLayout] = useState<'front' | 'wrap'>('front');
  const [chapterId, setChapterId] = useState(story.data.chapters[0]?.id || '');
  const [project, setProject] = useState<StoryboardProject | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [synopsis, setSynopsis] = useState('');
  const [direction, setDirection] = useState('rtl');
  const [exportFormat, setExportFormat] = useState<'png' | 'jpeg' | 'pdf' | 'webtoon'>('png');
  const [storyboardBusy, setStoryboardBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [configured, setConfigured] = useState<boolean | null>(null);
  useEffect(() => { api('/health').then(value => setConfigured(Boolean(value.imageProvider) && value.imageProvider !== 'unconfigured')).catch(() => setConfigured(false)); }, []);
  useEffect(() => { if (kind !== 'manga') return; void loadProjects(); }, [kind, story.id, story.branchId]); // eslint-disable-line react-hooks/exhaustive-deps

  const generate = async () => {
    setBusy(true); setMessage('');
    try {
      const value = await api<{ url: string }>(`/novels/${story.id}/visuals/generate`, { method: 'POST', body: JSON.stringify({ branchId: story.branchId, kind, prompt: kind === 'manga' ? panels[selected].prompt : prompt, style, genre, size: kind === 'cover' ? '1024x1536' : '1024x1024' }) });
      if (kind === 'manga') setPanels(panels.map((p, i) => i === selected ? { ...p, image: value.url } : p)); else setImage(value.url);
      toast('Visual generated. Review it before saving.');
    } catch (e: any) { setMessage(e.message); } finally { setBusy(false); }
  };

  const buildStoryboard = async () => {
    if (!chapterId) { setMessage('Add a chapter with prose first, then build its storyboard.'); return; }
    setStoryboardBusy(true); setMessage('');
    try {
      const value = await api<{ project: StoryboardProject }>(`/novels/${story.id}/manga/storyboard`, { method: 'POST', body: JSON.stringify({ branchId: story.branchId, chapterId, style, layout: layout === 'webtoon' ? 'webtoon' : 'page' }) });
      setProject(value.project);
      setPanels(value.project.panels.map(p => ({ id: p.id, prompt: p.prompt, bubble: p.speech?.[0]?.text || '', image: p.image || '', kind: p.speech?.[0]?.kind || 'speech', size: p.size || 'auto', bubbleSlot: p.bubbleSlot || 'auto' })));
      setSelected(0);
      setTitle(value.project.title);
      setSynopsis(value.project.publication?.synopsis || '');
      setDirection(value.project.readingDirection || (value.project.layout === 'webtoon' ? 'vertical' : 'rtl'));
      setProjects(await api<{ projects: ProjectSummary[] }>(`/novels/${story.id}/manga?branchId=${encodeURIComponent(story.branchId)}`).then(value_ => value_.projects).catch(() => []));
      if (value.project.layout === 'webtoon') setLayout('webtoon');
      toast(`Storyboard created with ${value.project.panels.length} panels. Speech text stays editable — it is never baked into images.`);
      await refresh();
    } catch (e: any) { setMessage(e.message); } finally { setStoryboardBusy(false); }
  };

  const savePanelText = async () => {
    if (!project) return;
    const panel = project.panels[selected];
    const local = panels[selected];
    if (!panel || !local) return;
    try {
      const value = await api<{ project: StoryboardProject }>(`/novels/${story.id}/manga/${project.id}/panels/${panel.id}`, { method: 'PATCH', body: JSON.stringify({ branchId: story.branchId, prompt: local.prompt, size: local.size, bubbleSlot: local.bubbleSlot, speech: local.bubble.trim() ? [{ speaker: panel.speech?.[0]?.speaker || (local.kind === 'sfx' ? '' : 'Character'), text: local.bubble.trim(), kind: local.kind }] : [] }) });
      setProject(value.project);
      toast('Panel text saved.');
    } catch (e: any) { toast(e.message, 'error'); }
  };

  const regeneratePanel = async () => {
    if (!project) return;
    const panel = project.panels[selected];
    if (!panel) return;
    try {
      const value = await api<{ project: StoryboardProject }>(`/novels/${story.id}/manga/${project.id}/panels/${panel.id}/regenerate`, { method: 'POST', body: JSON.stringify({ branchId: story.branchId }) });
      setProject(value.project);
      setPanels(value.project.panels.map(p => ({ id: p.id, prompt: p.prompt, bubble: p.speech?.[0]?.text || '', image: p.image || '', kind: p.speech?.[0]?.kind || 'speech', size: p.size || 'auto', bubbleSlot: p.bubbleSlot || 'auto' })));
      toast('Panel regenerated with a new angle, expression, and pose. Generate its image when ready.');
    } catch (e: any) { toast(e.message, 'error'); }
  };

  const movePanel = async (offset: number) => {
    const target = selected + offset;
    if (!project || target < 0 || target >= panels.length) return;
    const reordered = [...panels];
    [reordered[selected], reordered[target]] = [reordered[target], reordered[selected]];
    setPanels(reordered);
    setSelected(target);
    try {
      const value = await api<{ project: StoryboardProject }>(`/novels/${story.id}/manga/${project.id}/reorder`, { method: 'POST', body: JSON.stringify({ branchId: story.branchId, panelIds: reordered.map(p => p.id) }) });
      setProject(value.project);
    } catch (e: any) { toast(e.message, 'error'); }
  };

  const save = async () => {
    if (!image) return;
    try {
      let url = image;
      if (image.length > 2700000) { const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 1536; const ctx = canvas.getContext('2d')!; drawCover(ctx, await loadImage(image), 1024, 1536); url = canvas.toDataURL('image/jpeg', .85); }
      const saved = await api<any>(`/novels/${story.id}/assets`, { method: 'POST', body: JSON.stringify({ branchId: story.branchId, name: title || 'Generated cover', type: 'Cover', url }) });
      const assetId = saved?.createdAsset?.id;
      if (assetId) await api(`/novels/${story.id}`, { method: 'PATCH', body: JSON.stringify({ coverAssetId: assetId }) });
      try { await api('/files', { method: 'POST', body: JSON.stringify({ name: `${title || 'cover'}.png`, dataUrl: url }) }); } catch { /* asset copy already saved; file storage is the durable mirror when configured */ }
      await refresh();
      toast(assetId ? 'Cover saved to Assets and set as your story cover.' : 'Cover saved to Assets.');
    } catch (e: any) { toast(e.message, 'error'); }
  };

  const exportCover = async () => {
    if (!image) return;
    const [top, bottom] = paletteFor(genre);
    const img = await loadImage(image);
    if (coverLayout === 'wrap') {
      const canvas = document.createElement('canvas'); canvas.width = 2048; canvas.height = 1536;
      const ctx = canvas.getContext('2d')!;
      const gradient = ctx.createLinearGradient(0, 0, 0, 1536); gradient.addColorStop(0, top); gradient.addColorStop(1, bottom);
      ctx.fillStyle = gradient; ctx.fillRect(0, 0, 2048, 1536);
      // Front cover (right)
      ctx.save(); ctx.beginPath(); ctx.rect(1068, 0, 980, 1536); ctx.clip(); drawCover(ctx, img, 980, 1536, 1068, 0); ctx.restore();
      const frontShade = ctx.createLinearGradient(0, 0, 0, 1536); frontShade.addColorStop(0, '#08081290'); frontShade.addColorStop(.5, 'transparent'); frontShade.addColorStop(1, '#080812b0'); ctx.fillStyle = frontShade; ctx.fillRect(1068, 0, 980, 1536);
      ctx.textAlign = 'center'; ctx.fillStyle = '#f8f5ef'; ctx.font = 'bold 68px Georgia';
      wrapText(ctx, title, 1558, 150, 850, 78);
      ctx.font = '32px Georgia'; ctx.fillText(author, 1558, 1430);
      // Spine
      ctx.save(); ctx.translate(1024, 768); ctx.rotate(-Math.PI / 2); ctx.font = 'bold 34px Georgia'; ctx.fillStyle = '#f8f5ef'; ctx.fillText(`${title}${author ? `  ·  ${author}` : ''}`, 0, 0); ctx.restore();
      ctx.fillStyle = '#00000055'; ctx.fillRect(980, 0, 88, 1536);
      // Back cover (left): blurb + barcode block
      ctx.textAlign = 'center'; ctx.fillStyle = '#f8f5ef'; ctx.font = '30px Georgia';
      wrapText(ctx, story.description || '', 490, 220, 800, 44);
      ctx.fillStyle = '#ffffff'; ctx.fillRect(390, 1250, 200, 130);
      ctx.fillStyle = '#111'; for (let i = 0; i < 22; i++) ctx.fillRect(402 + i * 9, 1262, i % 3 === 0 ? 4 : 2, 84);
      download(canvas, `${title || 'cover'}-wrap.png`);
      return;
    }
    const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 1536;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = top; ctx.fillRect(0, 0, 1024, 1536);
    drawCover(ctx, img, 1024, 1536);
    const gradient = ctx.createLinearGradient(0, 0, 0, 1536); gradient.addColorStop(0, '#08081290'); gradient.addColorStop(.5, 'transparent'); gradient.addColorStop(1, '#080812b0'); ctx.fillStyle = gradient; ctx.fillRect(0, 0, 1024, 1536);
    ctx.textAlign = 'center'; ctx.fillStyle = '#f8f5ef'; ctx.font = 'bold 68px Georgia';
    wrapText(ctx, title, 512, 150, 850, 78);
    ctx.font = '32px Georgia'; ctx.fillText(author, 512, 1430);
    download(canvas, `${title || 'cover'}.png`);
  };

  /** Unified view of the panels the exporter and publisher work with. */
  const sourcePanels = (): Panel[] => project
    ? project.panels.map((panel, index) => ({
      id: panel.id,
      prompt: panel.prompt,
      image: panel.image || panels[index]?.image || '',
      bubble: panels[index]?.bubble ?? panel.speech?.[0]?.text ?? '',
      kind: panels[index]?.kind || panel.speech?.[0]?.kind || 'speech',
      size: panel.size || panels[index]?.size || 'auto',
      bubbleSlot: panel.bubbleSlot || panels[index]?.bubbleSlot || 'auto',
    }))
    : panels;

  const composePage = (items: Panel[], images: (HTMLImageElement | null)[]) => {
    const width = 1024; const height = 1536; const gap = 14;
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#f8f5ef'; ctx.fillRect(0, 0, width, height);
    const count = items.length;
    const cells = (() => {
      if (count <= 1) return [{ x: gap, y: gap, w: width - gap * 2, h: height - gap * 2 }];
      if (count === 2) { const h = (height - gap * 3) / 2; return [{ x: gap, y: gap, w: width - gap * 2, h }, { x: gap, y: gap * 2 + h, w: width - gap * 2, h }]; }
      if (count === 3) { const top = (height - gap * 3) * 0.56; const bottom = height - gap * 3 - top; const w = (width - gap * 3) / 2; return [{ x: gap, y: gap, w: width - gap * 2, h: top }, { x: gap, y: gap * 2 + top, w, h: bottom }, { x: gap * 2 + w, y: gap * 2 + top, w, h: bottom }]; }
      const cols = count <= 4 ? 2 : count <= 6 ? 2 : 3;
      const rows = Math.ceil(count / cols);
      const cw = (width - gap * (cols + 1)) / cols; const ch = (height - gap * (rows + 1)) / rows;
      return Array.from({ length: count }, (_, index) => ({ x: gap + (index % cols) * (cw + gap), y: gap + Math.floor(index / cols) * (ch + gap), w: cw, h: ch }));
    })();
    cells.forEach((cell, index) => {
      const panel = items[index]; const image = images[index];
      ctx.fillStyle = '#151329'; ctx.fillRect(cell.x, cell.y, cell.w, cell.h);
      if (image) { ctx.save(); ctx.beginPath(); ctx.rect(cell.x, cell.y, cell.w, cell.h); ctx.clip(); drawCover(ctx, image, cell.w, cell.h, cell.x, cell.y); ctx.restore(); }
      drawPanelText(ctx, panel, cell);
      ctx.strokeStyle = '#151329'; ctx.lineWidth = 5; ctx.strokeRect(cell.x, cell.y, cell.w, cell.h);
    });
    return canvas;
  };

  const composeWebtoon = (items: Panel[], images: (HTMLImageElement | null)[]) => {
    const width = 900; const gap = 16; const panelHeight = 1180;
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = items.length * panelHeight + gap * (items.length + 1);
    const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#f8f5ef'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    items.forEach((panel, index) => {
      const box = { x: gap, y: gap + index * (panelHeight + gap), w: width - gap * 2, h: panelHeight };
      ctx.fillStyle = '#151329'; ctx.fillRect(box.x, box.y, box.w, box.h);
      const image = images[index];
      if (image) { ctx.save(); ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip(); drawCover(ctx, image, box.w, box.h, box.x, box.y); ctx.restore(); }
      drawPanelText(ctx, panel, box);
    });
    return canvas;
  };

  const exportManga = async (format: 'png' | 'jpeg' | 'pdf' | 'webtoon') => {
    const items = sourcePanels().filter(panel => panel.image);
    if (!items.length) throw new Error('Generate at least one panel image before exporting.');
    setBusy(true);
    try {
      const images = await Promise.all(items.map(panel => loadImage(panel.image).catch(() => null)));
      const name = slug(title || project?.title || 'manga');
      if (format === 'webtoon') {
        download(composeWebtoon(items, images), `${name}-webtoon.png`);
        toast(`Webtoon strip exported (${items.length} panels, ${layout === 'webtoon' ? 'continuous' : layout + '-panel'} layout).`);
        return;
      }
      const perPage = PANELS_PER_PAGE[layout] || 3;
      const pages: HTMLCanvasElement[] = [];
      for (let index = 0; index < items.length; index += perPage) pages.push(composePage(items.slice(index, index + perPage), images.slice(index, index + perPage)));
      if (format === 'pdf') {
        const { PDFDocument } = await import('pdf-lib');
        const document_ = await PDFDocument.create();
        for (const page of pages) {
          const embedded = await document_.embedPng(await canvasBytes(page, 'image/png'));
          const sheet = document_.addPage([page.width, page.height]);
          sheet.drawImage(embedded, { x: 0, y: 0, width: page.width, height: page.height });
        }
        const bytes = await document_.save();
        downloadBlob(new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' }), `${name}.pdf`);
        toast(`Chapter PDF exported — ${pages.length} page${pages.length === 1 ? '' : 's'}, ${items.length} panels.`);
        return;
      }
      const type = format === 'jpeg' ? 'image/jpeg' : 'image/png';
      const extension = format === 'jpeg' ? 'jpg' : 'png';
      const files = await Promise.all(pages.map(async (page, index) => [`${name}-page-${String(index + 1).padStart(2, '0')}.${extension}`, await canvasBytes(page, type)] as const));
      if (files.length === 1) { downloadBlob(new Blob([files[0][1] as unknown as BlobPart], { type }), files[0][0]); }
      else downloadBlob(new Blob([zipSync(Object.fromEntries(files)) as unknown as BlobPart], { type: 'application/zip' }), `${name}-pages.zip`);
      toast(`Exported ${pages.length} ${extension.toUpperCase()} page${pages.length === 1 ? '' : 's'} from ${items.length} panels.`);
    } finally { setBusy(false); }
  };

  const savePublication = async (published: boolean) => {
    if (!project) { setMessage('Build or open a storyboard first, then publish it to readers.'); return; }
    setBusy(true); setMessage('');
    try {
      const value = await api<{ project: StoryboardProject }>(`/novels/${story.id}/manga/${project.id}/publication`, { method: 'PATCH', body: JSON.stringify({ branchId: story.branchId, published, synopsis, readingDirection: direction }) });
      setProject(value.project);
      toast(published ? 'Manga chapter published — readers can now open it from your story page.' : 'Manga chapter unpublished. It stays in your studio.');
    } catch (e: any) { setMessage(e.message); } finally { setBusy(false); }
  };

  const saveProjectLayout = async () => {
    if (!project) return;
    try {
      const value = await api<{ project: StoryboardProject }>(`/novels/${story.id}/manga/${project.id}`, { method: 'PATCH', body: JSON.stringify({ branchId: story.branchId, readingDirection: direction, synopsis }) });
      setProject(value.project); toast('Manga chapter settings saved.');
    } catch (e: any) { toast(e.message, 'error'); }
  };

  const loadProject = async (id: string) => {
    if (!id) { setProject(null); return; }
    setStoryboardBusy(true);
    try {
      const value = await api<{ project: StoryboardProject }>(`/novels/${story.id}/manga/${id}?branchId=${encodeURIComponent(story.branchId)}`);
      setProject(value.project);
      setPanels(value.project.panels.map(panel => ({ id: panel.id, prompt: panel.prompt, bubble: panel.speech?.[0]?.text || '', image: panel.image || '', kind: panel.speech?.[0]?.kind || 'speech', size: panel.size || 'auto', bubbleSlot: panel.bubbleSlot || 'auto' })));
      setSelected(0);
      setTitle(value.project.title);
      setSynopsis(value.project.publication?.synopsis || '');
      setDirection(value.project.readingDirection || (value.project.layout === 'webtoon' ? 'vertical' : 'rtl'));
      setLayout(value.project.layout === 'webtoon' ? 'webtoon' : String(PANELS_PER_PAGE['3']));
    } catch (e: any) { setMessage(e.message); } finally { setStoryboardBusy(false); }
  };

  const loadProjects = async () => { try { const value = await api<{ projects: ProjectSummary[] }>(`/novels/${story.id}/manga?branchId=${encodeURIComponent(story.branchId)}`); setProjects(value.projects || []); } catch { setProjects([]); } };

  // The editor always lists every panel; the page layout only affects composition/export.
  const visiblePanels = panels;
  const selectedServerPanel = project?.panels[selected];

  return <section className="card visual-studio">
    <div className="card-heading"><div className="heading-title"><Sparkles size={18} /><h2>{kind === 'manga' ? 'Manga studio' : 'Cover designer'}</h2></div><span className="muted small">Provider generation · explicit action only</span></div>
    {configured === false && <p className="info-banner">Image generation is unavailable. Configure OPENAI_API_KEY and optionally OPENAI_IMAGE_MODEL, or COMFYUI_BASE_URL for a local ComfyUI server. Uploads, storyboards, and layout editing still work.</p>}
    <div className="visual-studio-grid">
      <div>
        <Field label={kind === 'manga' ? 'Panel prompt' : 'Cover prompt'}>
          <textarea rows={4} value={kind === 'manga' ? panels[selected]?.prompt || '' : prompt} onChange={e => kind === 'manga' ? setPanels(panels.map((p, i) => i === selected ? { ...p, prompt: e.target.value } : p)) : setPrompt(e.target.value)} placeholder={kind === 'manga' ? 'Describe the panel, expression, and action…' : 'Describe the mood, setting, and visual symbolism…'} />
        </Field>
        <Field label="Style">
          <select value={style} onChange={e => setStyle(e.target.value)}>{(kind === 'manga' ? MANGA_STYLES : COVER_STYLES).map(s => <option key={s}>{s}</option>)}</select>
        </Field>
        {kind === 'cover' ? <>
          <Field label="Genre"><input value={genre} onChange={e => setGenre(e.target.value)} /></Field>
          <Field label="Cover title"><input value={title} onChange={e => setTitle(e.target.value)} /></Field>
          <Field label="Author name"><input value={author} onChange={e => setAuthor(e.target.value)} /></Field>
          <Field label="Cover layout"><select value={coverLayout} onChange={e => setCoverLayout(e.target.value as 'front' | 'wrap')}><option value="front">Front cover</option><option value="wrap">Front + spine + back (full wrap)</option></select></Field>
        </> : <>
          <Field label="Open a storyboard" hint="Every storyboard you build is saved with the story — reopen it to publish, edit or export.">
            <select value={project?.id || ''} onChange={e => void loadProject(e.target.value)} disabled={storyboardBusy}>
              <option value="">{projects.length ? 'Choose a saved storyboard…' : 'No saved storyboards yet'}</option>
              {projects.map(item => <option key={item.id} value={item.id}>{item.title}{item.publication?.published ? ' · published' : ''} · {item.panels} panels</option>)}
            </select>
          </Field>
          <Field label="Page layout">
            <select value={layout} onChange={e => setLayout(e.target.value)}>
              <option value="1">Single panel page</option><option value="2">Two panels per page</option><option value="3">Three panels per page</option><option value="4">Four panels (2×2)</option><option value="6">Six panels (2×3)</option><option value="9">Nine panels (3×3)</option><option value="webtoon">Vertical webtoon strip</option>
            </select>
          </Field>
          <Field label="Chapter to storyboard">
            <select value={chapterId} onChange={e => setChapterId(e.target.value)}>
              <option value="" disabled>No chapter selected</option>
              {story.data.chapters.map(c => <option key={c.id} value={c.id}>{c.number}. {c.title}</option>)}
            </select>
          </Field>
          <Field label="Bubble text"><input value={panels[selected]?.bubble || ''} onChange={e => setPanels(panels.map((p, i) => i === selected ? { ...p, bubble: e.target.value } : p))} placeholder="Dialogue, caption, or sound effect — composed over the art, never by the image model" /></Field>
          <div className="field-row">
            <Field label="Bubble type"><select value={panels[selected]?.kind || 'speech'} onChange={e => setPanels(panels.map((p, i) => i === selected ? { ...p, kind: e.target.value } : p))}>{BUBBLE_KINDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
            <Field label="Bubble position"><select value={panels[selected]?.bubbleSlot || 'auto'} onChange={e => setPanels(panels.map((p, i) => i === selected ? { ...p, bubbleSlot: e.target.value } : p))}>{BUBBLE_SLOTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
            <Field label="Panel emphasis"><select value={panels[selected]?.size || 'auto'} onChange={e => setPanels(panels.map((p, i) => i === selected ? { ...p, size: e.target.value } : p))}>{PANEL_SIZES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
          </div>
          <div className="account-actions">
            {panels.map((p, i) => <Button key={p.id} variant={selected === i ? 'primary' : 'secondary'} onClick={() => setSelected(i)}>Panel {i + 1}</Button>)}
          </div>
          <div className="account-actions">
            <Button icon={BookOpen} variant="secondary" disabled={storyboardBusy || !chapterId} onClick={buildStoryboard}>{storyboardBusy ? 'Building…' : 'Build storyboard from chapter'}</Button>
            {project && <Button icon={Save} onClick={savePanelText}>Save panel edits</Button>}
            {project && <Button icon={RefreshCw} onClick={regeneratePanel}>Regenerate panel</Button>}
            {project && selected > 0 && <Button icon={ArrowLeft} onClick={() => movePanel(-1)}>Earlier</Button>}
            {project && selected < panels.length - 1 && <Button icon={ArrowRight} onClick={() => movePanel(1)}>Later</Button>}
          </div>
          {selectedServerPanel && <p className="muted small">Camera: {selectedServerPanel.camera} · Expression: {selectedServerPanel.expression} · Pose: {selectedServerPanel.pose}<br />{selectedServerPanel.description}</p>}
        </>}
        <div className="account-actions">
          <Button icon={busy ? RefreshCw : ImagePlus} variant="primary" disabled={busy || !(kind === 'manga' ? panels[selected]?.prompt : prompt).trim()} onClick={generate}>{busy ? 'Generating…' : kind === 'manga' ? 'Generate panel' : 'Generate cover'}</Button>
          {kind === 'cover' && image && <><Button icon={Save} onClick={save}>Save cover</Button><Button icon={Download} onClick={() => exportCover().catch(e => toast(e.message, 'error'))}>Download cover</Button></>}
          {kind === 'manga' && <Button icon={Download} disabled={busy || !panels.some(p => p.image)} onClick={() => exportManga(exportFormat).catch(e => toast(e.message, 'error'))}>{busy ? 'Preparing…' : 'Export manga'}</Button>}
        </div>
        {kind === 'manga' && <>
          <Field label="Export format" hint="Pages are composed here, so exported text never carries AI spelling errors.">
            <select value={exportFormat} onChange={e => setExportFormat(e.target.value as typeof exportFormat)}>
              <option value="png">PNG pages (multi-page → ZIP)</option>
              <option value="jpeg">JPEG pages (multi-page → ZIP)</option>
              <option value="pdf">Chapter PDF</option>
              <option value="webtoon">Webtoon strip</option>
            </select>
          </Field>
          <div className="manga-publish">
            <h3><Globe2 size={16} /> Publish to readers</h3>
            <p className="muted small">Published manga appears on your public story page with its own reader — page-by-page or continuous scroll, zoom, and progress saved per reader. Unpublishing hides it without deleting panels.</p>
            <Field label="Reader synopsis"><textarea rows={2} value={synopsis} onChange={e => setSynopsis(e.target.value)} placeholder="One or two lines readers see before opening the chapter." /></Field>
            <Field label="Reading direction"><select value={direction} onChange={e => setDirection(e.target.value)}>{DIRECTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
            <div className="account-actions">
              {project && <Button icon={Loader} disabled={busy} onClick={() => void saveProjectLayout()} loading={false}>Save reader settings</Button>}
              {project && !project.publication?.published && <Button icon={Upload} variant="primary" disabled={busy || !panels.some(p => p.image)} onClick={() => void savePublication(true)}>Publish manga chapter</Button>}
              {project?.publication?.published && <Button icon={FileText} disabled={busy} onClick={() => void savePublication(false)}>Unpublish</Button>}
              {!project && <span className="muted small">Build or open a storyboard to publish it.</span>}
            </div>
            {project?.publication?.published && <p className="manga-published-note" role="status"><Globe2 size={14} /> Published{project.publication.publishedAt ? ` ${new Date(project.publication.publishedAt).toLocaleDateString('en-US', { dateStyle: 'medium' })}` : ''} — readers can open it from the story page and Discover → Manga.</p>}
          </div>
        </>}
        {message && <p className="info-banner" role="status">{message}</p>}
        <p className="muted small">Only the prompt you enter is sent. Do not include private secrets. No image is generated automatically. Panel prompts exclude undisclosed secret text, and speech bubbles are rendered by Inkverse — never by the image model.</p>
      </div>
      <div className="visual-preview">
        {kind === 'cover' ? (image ? <div className="cover-preview"><img src={image} alt="Generated cover preview" /><strong>{title}</strong><small>{author}</small></div> : <div className="visual-empty"><ImagePlus size={32} /><p>Your cover preview appears here.</p></div>)
          : <div className={`manga-editor layout-${layout}`}>{visiblePanels.map((p, i) => <button key={p.id} className={selected === i ? 'active' : ''} onClick={() => setSelected(i)}>{p.image ? <img src={p.image} alt={`Manga panel ${i + 1}`} /> : <span>Panel {i + 1}</span>}{p.bubble && <small>{p.bubble}</small>}</button>)}</div>}
      </div>
    </div>
  </section>;
}
