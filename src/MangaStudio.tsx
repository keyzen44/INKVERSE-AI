import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, BookOpenText, Check, Download, GripVertical, Image as ImageIcon, LoaderCircle, Plus, RefreshCw,
  Sparkles, Trash2, Users, Wand2,
} from 'lucide-react';
import { zipSync } from 'fflate';
import { api } from './api';
import { useApp } from './context';
import { Badge, Button, EmptyState, Field, PageHeading, SectionHeading } from './ui';
import './mangastudio.css';

/*
 * Phase 6 — Manga studio.
 *
 * Prose → analysis → editable storyboard → illustrated panels → export.
 * Every step is an explicit author action: analysis is previewed before a
 * project is created, text edits are saved per panel, illustrations are queued
 * individually, and export never mutates the project. Character descriptions
 * and Phase 5 image locks travel into every panel prompt so the cast stays
 * visually consistent, while speech, captions and SFX are composed on the
 * page canvas and never baked into generated artwork.
 */

type Bubble = { speaker: string; text: string; kind: 'speech' | 'thought' | 'narration' | 'sfx' };
type CharacterRef = { id: string; name: string; appearance: string; locked: string[]; referenceAssetIds: string[]; placement: string };
type Panel = {
  id: string; order: number; sceneDescription: string; description: string; action: string; camera: string;
  expression: string; pose: string; background: string; characters: CharacterRef[]; position: string;
  dialogue: Bubble[]; narration?: Bubble[]; sfx?: Bubble[]; width: number; height: number; size: string;
  bubbleSlot: string; prompt: string; image: string; imageId?: string; seed?: number | null; provider?: string;
  model?: string; consistency?: any; monochrome?: boolean; illustratedAt?: string | null; regenCount?: number;
  imageWidth?: number; imageHeight?: number; source?: string;
};
type Project = {
  id: string; title: string; style: string; layout: 'page' | 'webtoon'; pageLayout: string;
  readingDirection: string; pageBackground: string; phase?: number; chapterId?: string | null; sceneId?: string | null;
  chapterNumber?: number; panels: Panel[]; analysis: any; consistencyRefs: CharacterRef[];
  publication?: { published: boolean; publishedAt?: string | null; synopsis?: string };
  panelCount?: number; illustrated?: number; created: string; updated: string;
};
type Paragraph = { index: number; preview: string };
type SceneSource = { id: string; title: string; paragraphCount: number; paragraphs: Paragraph[] };
type ChapterSource = { id: string; number: number; title: string; paragraphs: Paragraph[]; scenes: SceneSource[] };
type Sources = { chapters: ChapterSource[]; styles: string[]; layouts: string[]; pageLayouts: string[]; directions: string[] };
type Analysis = { sceneSummary: string; mood: string; setting: string; characters: string[]; actionBeats: string[]; engine: string; notes: string[]; words: number; panels: number; dialogueLines: number; paragraphRange?: { start: number; end: number } | null };
const engineLabel = (engine?: string) => engine === 'ai' ? 'AI provider' : engine === 'local-fallback' ? 'Local storyboard engine (fallback)' : 'Local storyboard engine';
type Preview = { analysis: Analysis; panels: Panel[]; style: string; layout: string };
type Scope = 'chapter' | 'scene' | 'selection';
type ExportFormat = 'pdf' | 'png' | 'jpeg' | 'webtoon';
type Quality = 'standard' | 'high' | 'print';

const STYLE_SWATCHES: Record<string, string> = {
  'Black-and-white manga': '#171717', 'Full-colour manga': '#b23a48', Anime: '#7ea8d8', Webtoon: '#8e7cc3', 'Graphic novel': '#7f3b2d', Chibi: '#ffb3c7',
};
const CAMERAS = ['Wide establishing shot', 'Medium shot', 'Close-up', 'Over-the-shoulder shot', 'Low angle shot', 'Overhead shot', 'Extreme close-up', 'Two-shot'];
const BUBBLES: { kind: Bubble['kind']; label: string }[] = [
  { kind: 'speech', label: 'Speech' }, { kind: 'thought', label: 'Thought' }, { kind: 'narration', label: 'Narration' }, { kind: 'sfx', label: 'Sound effect' },
];
const QUALITY_SCALE: Record<Quality, number> = { standard: 1, high: 1.5, print: 2 };
const PAGE = { width: 1024, height: 1536, gap: 14 };
const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'manga';
const loadImage = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = url; });
const drawCover = (ctx: CanvasRenderingContext2D, image: HTMLImageElement, width: number, height: number, x = 0, y = 0) => { const scale = Math.max(width / image.width, height / image.height); const w = image.width * scale; const h = image.height * scale; ctx.drawImage(image, x + (width - w) / 2, y + (height - h) / 2, w, h); };
const wrapLines = (ctx: CanvasRenderingContext2D, value: string, maxWidth: number, maxLines = 5) => {
  const lines: string[] = []; let line = '';
  for (const word of String(value || '').split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines.slice(0, maxLines);
};
const downloadBlob = (blob: Blob, name: string) => { const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 5000); };
const canvasBytes = async (canvas: HTMLCanvasElement, type: string): Promise<Uint8Array> => {
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, 0.94));
  if (!blob) throw new Error('This browser could not encode the manga page.');
  return new Uint8Array(await blob.arrayBuffer());
};

/** Draw every speech/thought/narration/SFX element over one panel cell. */
function drawBubbles(ctx: CanvasRenderingContext2D, panel: Panel, box: { x: number; y: number; w: number; h: number }) {
  const bubbles = (panel.dialogue || []).filter(item => item.text);
  if (!bubbles.length) return;
  let stackY = box.y + 14;
  bubbles.forEach((bubble, index) => {
    const kind = bubble.kind || 'speech';
    const font = kind === 'sfx' ? '800 34px Manrope, sans-serif' : kind === 'narration' ? 'italic 19px Georgia, serif' : '500 20px Georgia, serif';
    ctx.font = font; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    const padding = kind === 'sfx' ? 0 : 13;
    const maxWidth = Math.min(box.w - 26, 400) - padding * 2;
    const lines = wrapLines(ctx, bubble.text, Math.max(90, maxWidth), kind === 'sfx' ? 2 : 5);
    const lineHeight = kind === 'sfx' ? 38 : 25;
    const width = Math.min(box.w - 26, Math.max(...lines.map(line => ctx.measureText(line).width), 80) + padding * 2 + 8);
    const height = lines.length * lineHeight + padding * 2 + (bubble.speaker && kind !== 'narration' ? 16 : 0);
    const slot = panel.bubbleSlot || 'auto';
    let x = box.x + 14;
    let y = stackY;
    if (slot === 'right') x = Math.max(box.x + 14, box.x + box.w - width - 14);
    if (slot === 'top' || slot === 'bottom' || slot === 'auto') x = Math.max(box.x + 14, box.x + (box.w - width) / 2);
    if (slot === 'bottom') y = box.y + box.h - height - 14 - index * 8;
    if (y + height > box.y + box.h - 8) y = box.y + 14 + index * 6;
    if (kind === 'narration') {
      ctx.fillStyle = 'rgba(19,18,38,0.92)'; ctx.fillRect(x, y, width, height);
      ctx.fillStyle = '#f3efe6';
    } else if (kind === 'sfx') {
      ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#151329'; ctx.lineWidth = 6;
      lines.forEach((line, lineIndex) => { ctx.strokeText(line, x, y + lineIndex * lineHeight); ctx.fillText(line, x, y + lineIndex * lineHeight); });
      stackY = y + height + 8;
      return;
    } else {
      ctx.fillStyle = kind === 'thought' ? '#f3f0ff' : '#fffdf7';
      ctx.strokeStyle = '#151329'; ctx.lineWidth = 3; ctx.setLineDash(kind === 'thought' ? [8, 6] : []);
      ctx.beginPath(); ctx.roundRect(x, y, width, height, kind === 'thought' ? 24 : 14); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#151329';
    }
    let textY = y + padding;
    if (bubble.speaker && kind !== 'narration') { ctx.font = '700 12px Manrope, sans-serif'; ctx.fillText(bubble.speaker.toUpperCase(), x + padding, textY); textY += 16; ctx.font = font; }
    lines.forEach((line, lineIndex) => ctx.fillText(line, x + padding, textY + lineIndex * lineHeight));
    stackY = y + height + 8;
  });
  ctx.textBaseline = 'alphabetic';
}

const pageCells = (count: number) => {
  const { width, height, gap } = PAGE;
  if (count <= 1) return [{ x: gap, y: gap, w: width - gap * 2, h: height - gap * 2 }];
  if (count === 2) { const h = (height - gap * 3) / 2; return [{ x: gap, y: gap, w: width - gap * 2, h }, { x: gap, y: gap * 2 + h, w: width - gap * 2, h }]; }
  if (count === 3) { const top = (height - gap * 3) * 0.56; const bottom = height - gap * 3 - top; const w = (width - gap * 3) / 2; return [{ x: gap, y: gap, w: width - gap * 2, h: top }, { x: gap, y: gap * 2 + top, w, h: bottom }, { x: gap * 2 + w, y: gap * 2 + top, w, h: bottom }]; }
  const cols = count <= 4 ? 2 : count <= 6 ? 2 : 3;
  const rows = Math.ceil(count / cols);
  const cw = (width - gap * (cols + 1)) / cols; const ch = (height - gap * (rows + 1)) / rows;
  return Array.from({ length: count }, (_, index) => ({ x: gap + (index % cols) * (cw + gap), y: gap + Math.floor(index / cols) * (ch + gap), w: cw, h: ch }));
};

function newPage(number: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas'); canvas.width = PAGE.width; canvas.height = PAGE.height;
  const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#f8f5ef'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#8b8578'; ctx.font = '600 13px Manrope, sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
  ctx.fillText(String(number).padStart(2, '0'), PAGE.width - 16, PAGE.height - 10);
  return canvas;
}

/** Auto layout: flow panels by their own width (20–100%) and height. */
function composeAutoPages(panels: Panel[], images: (HTMLImageElement | null)[], background: string) {
  const { width, height, gap } = PAGE;
  const contentW = width - gap * 2; const contentH = height - gap * 2 - 10;
  const pages: HTMLCanvasElement[] = [];
  let rows: { panels: Panel[]; images: (HTMLImageElement | null)[]; height: number }[] = [];
  let row: { panels: Panel[]; images: (HTMLImageElement | null)[]; width: number } | null = null;
  const flushRow = () => {
    if (!row) return;
    const rowHeight = Math.max(...row.panels.map(panel => Math.max(140, Math.min(760, Number(panel.height) || 300))));
    rows.push({ panels: row.panels, images: row.images, height: rowHeight });
    row = null;
  };
  panels.forEach((panel, index) => {
    const w = Math.max(20, Math.min(100, Number(panel.width) || 60));
    if (!row) row = { panels: [], images: [], width: 0 };
    if (row.width + w > 100.01 && row.panels.length) flushRow();
    if (!row) row = { panels: [], images: [], width: 0 };
    const current = row as { panels: Panel[]; images: (HTMLImageElement | null)[]; width: number };
    current.panels.push(panel); current.images.push(images[index]); current.width += w;
  });
  flushRow();
  let pageRows: typeof rows = []; let used = 0;
  const flushPage = () => {
    if (!pageRows.length) return;
    const canvas = newPage(pages.length + 1); const ctx = canvas.getContext('2d')!; ctx.fillStyle = background; ctx.fillRect(0, 0, width, height);
    let y = gap;
    pageRows.forEach(item => {
      let x = gap;
      item.panels.forEach((panel, index) => {
        const pct = Math.max(20, Math.min(100, Number(panel.width) || 60));
        const cellW = Math.min(contentW, (pct / 100) * contentW);
        const cellH = Math.max(120, Math.min(contentH, item.height));
        ctx.fillStyle = '#151329'; ctx.fillRect(x, y, cellW, cellH);
        const image = item.images[index];
        if (image) { ctx.save(); ctx.beginPath(); ctx.rect(x, y, cellW, cellH); ctx.clip(); drawCover(ctx, image, cellW, cellH, x, y); ctx.restore(); }
        drawBubbles(ctx, panel, { x, y, w: cellW, h: cellH });
        ctx.strokeStyle = '#151329'; ctx.lineWidth = 5; ctx.strokeRect(x, y, cellW, cellH);
        x += cellW + gap;
      });
      y += item.height + gap;
    });
    pages.push(canvas); pageRows = []; used = 0;
  };
  rows.forEach(item => {
    if (used + item.height + gap > contentH && pageRows.length) flushPage();
    pageRows.push(item); used += item.height + gap;
  });
  flushPage();
  return pages.length ? pages : [newPage(1)];
}

function composePresetPages(panels: Panel[], images: (HTMLImageElement | null)[], perPage: number, background: string) {
  const pages: HTMLCanvasElement[] = [];
  for (let start = 0; start < panels.length; start += perPage) {
    const items = panels.slice(start, start + perPage); const itemImages = images.slice(start, start + perPage);
    const canvas = newPage(pages.length + 1); const ctx = canvas.getContext('2d')!; ctx.fillStyle = background; ctx.fillRect(0, 0, PAGE.width, PAGE.height);
    const cells = pageCells(items.length);
    items.forEach((panel, index) => {
      const cell = cells[index]; ctx.fillStyle = '#151329'; ctx.fillRect(cell.x, cell.y, cell.w, cell.h);
      const image = itemImages[index];
      if (image) { ctx.save(); ctx.beginPath(); ctx.rect(cell.x, cell.y, cell.w, cell.h); ctx.clip(); drawCover(ctx, image, cell.w, cell.h, cell.x, cell.y); ctx.restore(); }
      drawBubbles(ctx, panel, cell);
      ctx.strokeStyle = '#151329'; ctx.lineWidth = 5; ctx.strokeRect(cell.x, cell.y, cell.w, cell.h);
    });
    pages.push(canvas);
  }
  return pages;
}

function composeWebtoon(panels: Panel[], images: (HTMLImageElement | null)[], background: string) {
  const width = 900; const gap = 18;
  const heights = panels.map((panel, index) => {
    const image = images[index];
    const base = Math.max(220, Math.min(1100, Number(panel.height) || 300));
    if (!image) return base;
    return Math.round(base * 0.6 + width * (image.height / image.width) * 0.55);
  });
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = heights.reduce((sum, value) => sum + value, 0) + gap * (panels.length + 1);
  const ctx = canvas.getContext('2d')!; ctx.fillStyle = background; ctx.fillRect(0, 0, canvas.width, canvas.height);
  let y = gap;
  panels.forEach((panel, index) => {
    const box = { x: gap, y, w: width - gap * 2, h: heights[index] };
    ctx.fillStyle = '#151329'; ctx.fillRect(box.x, box.y, box.w, box.h);
    const image = images[index];
    if (image) { ctx.save(); ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip(); drawCover(ctx, image, box.w, box.h, box.x, box.y); ctx.restore(); }
    drawBubbles(ctx, panel, box);
    ctx.strokeStyle = '#151329'; ctx.lineWidth = 5; ctx.strokeRect(box.x, box.y, box.w, box.h);
    y += box.h + gap;
  });
  return canvas;
}

function scaledCanvas(source: HTMLCanvasElement, scale: number) {
  if (scale === 1) return source;
  const canvas = document.createElement('canvas'); canvas.width = Math.round(source.width * scale); canvas.height = Math.round(source.height * scale);
  const ctx = canvas.getContext('2d')!; ctx.scale(scale, scale); ctx.drawImage(source, 0, 0);
  return canvas;
}

export default function MangaStudioPage() {
  const { story, toast, refresh } = useApp();
  const novelId = story.id;
  const branchId = story.branchId;
  const characters = useMemo(() => (story.data.entities || []).filter((entity: any) => entity.type === 'Character'), [story.data.entities]);
  const [sources, setSources] = useState<Sources | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [builderOpen, setBuilderOpen] = useState(false);

  const loadProjects = useCallback(async () => {
    const result = await api<{ projects: Project[] }>(`/novels/${novelId}/manga-studio/projects?branchId=${encodeURIComponent(branchId)}`);
    setProjects(result.projects);
    return result.projects;
  }, [novelId, branchId]);

  const openProject = useCallback(async (id: string) => {
    if (!id) { setProject(null); return; }
    const result = await api<{ project: Project }>(`/novels/${novelId}/manga-studio/projects/${id}?branchId=${encodeURIComponent(branchId)}`);
    setProject(result.project); setBuilderOpen(false);
  }, [novelId, branchId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [sourceList, projectList] = await Promise.all([
          api<Sources>(`/novels/${novelId}/manga-studio/sources?branchId=${encodeURIComponent(branchId)}`),
          loadProjects(),
        ]);
        if (cancelled) return;
        setSources(sourceList);
        if (projectList[0]) await openProject(projectList[0].id);
        else setBuilderOpen(true);
      } catch (error: any) { if (!cancelled) toast(error.message, 'error'); }
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [novelId, branchId, loadProjects, openProject, toast]);

  const afterProjectChange = async (next: Project) => { setProject(next); await loadProjects().catch(() => {}); };

  if (loading) return <div className="mangastudio"><div className="ms-loading" role="status"><LoaderCircle className="spin" size={22}/> Loading your manga studio…</div></div>;

  return <div className="mangastudio">
    <PageHeading
      eyebrow="Phase 6 · Manga studio"
      title="Turn prose into a manga"
      description="Select prose, preview the panel-by-panel analysis, illustrate with consistent character references, rearrange the storyboard and export print or webtoon editions."
      action={<Button icon={RefreshCw} onClick={async () => {
        try { await loadProjects(); await refresh(); await refreshSources(novelId, branchId, setSources); } catch (error: any) { toast(error.message, 'error'); }
      }}>Refresh</Button>}
    />

    <div className="ms-project-bar card">
      <div className="ms-project-picker">
        <label htmlFor="ms-project-select"><span>Storyboard</span>
          <select id="ms-project-select" value={project?.id || ''} onChange={event => { const id = event.target.value; if (!id) { setProject(null); setBuilderOpen(true); } else openProject(id).catch(error => toast(error.message, 'error')); }}>
            <option value="">New storyboard…</option>
            {projects.map(item => <option key={item.id} value={item.id}>{item.title} · {item.panels?.length ?? item.panelCount ?? 0} panels</option>)}
          </select>
        </label>
        <Button icon={Plus} onClick={() => { setProject(null); setBuilderOpen(true); }}>New storyboard</Button>
      </div>
      {project && <div className="ms-project-stats" aria-label="Storyboard summary">
        <Badge tone="teal">{project.panels.length} panels</Badge>
        <Badge tone="neutral">{project.panels.filter(panel => panel.image).length} illustrated</Badge>
        <Badge tone="neutral">{project.style}</Badge>
        <Badge tone={project.publication?.published ? 'teal' : 'neutral'}>{project.publication?.published ? 'Published' : 'Draft'}</Badge>
      </div>}
    </div>

    {(builderOpen || !project) && <SourceBuilder
      novelId={novelId} branchId={branchId} sources={sources} busy={busy} setBusy={setBusy} toast={toast}
      onCreated={async next => { await afterProjectChange(next); setBuilderOpen(false); await refresh(); }}
    />}

    {project && !builderOpen && <ProjectEditor
      key={project.id}
      project={project}
      characters={characters}
      busy={busy} setBusy={setBusy} toast={toast}
      onProject={afterProjectChange}
      onRefreshStory={() => refresh().catch(() => {})}
    />}
  </div>;
}

async function refreshSources(novelId: string, branchId: string, setSources: (sources: Sources) => void) {
  const result = await api<Sources>(`/novels/${novelId}/manga-studio/sources?branchId=${encodeURIComponent(branchId)}`);
  setSources(result);
}

/* ------------------------------------------------------------- source builder */

function SourceBuilder({ novelId, branchId, sources, busy, setBusy, toast, onCreated }: {
  novelId: string; branchId: string; sources: Sources | null; busy: string; setBusy: (value: string) => void;
  toast: (message: string, type?: 'success' | 'error' | 'info') => void; onCreated: (project: Project) => Promise<void>;
}) {
  const chapters = sources?.chapters || [];
  const [scope, setScope] = useState<Scope>('chapter');
  const [chapterId, setChapterId] = useState(chapters[0]?.id || '');
  const activeChapter = chapters.find(chapter => chapter.id === chapterId) || chapters[0];
  const [sceneId, setSceneId] = useState(activeChapter?.scenes?.[0]?.id || '');
  const [selected, setSelected] = useState<number[]>([]);
  const [start, setStart] = useState(1);
  const [end, setEnd] = useState(Math.min(4, activeChapter?.paragraphs?.length || 1));
  const [style, setStyle] = useState('Black-and-white manga');
  const [layout, setLayout] = useState<'page' | 'webtoon'>('page');
  const [maxPanels, setMaxPanels] = useState(6);
  const [mode, setMode] = useState<'auto' | 'local' | 'ai'>('auto');
  const [title, setTitle] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [tab, setTab] = useState<'build' | 'preview'>('build');

  useEffect(() => {
    if (!activeChapter) return;
    setSceneId(activeChapter.scenes?.[0]?.id || '');
    setSelected([]);
    setStart(1); setEnd(Math.min(4, activeChapter.paragraphs.length || 1));
  }, [activeChapter?.id]);

  const scene = activeChapter?.scenes?.find(item => item.id === sceneId);
  const paragraphs = scope === 'scene' ? (scene?.paragraphs || []) : (activeChapter?.paragraphs || []);
  const body = () => ({
    branchId, source: scope, chapterId: activeChapter?.id || null, sceneId: scope === 'scene' ? sceneId : null,
    ...(scope === 'selection' && selected.length ? { selectedParagraphs: selected } : {}),
    ...(scope === 'selection' && !selected.length ? { paragraphStart: start, paragraphEnd: end } : {}),
    style, layout, maxPanels, mode,
  });

  const analyze = async () => {
    setBusy('analyze');
    try {
      const result = await api<Preview & { analysis: Analysis }>(`/novels/${novelId}/manga-studio/analyze`, { method: 'POST', body: JSON.stringify(body()) });
      setPreview(result); setTab('preview');
      toast(`Analyzed ${result.panels.length} panels with ${result.analysis.engine === 'ai' ? 'the configured AI provider' : 'the local storyboard engine'}.`, 'success');
    } catch (error: any) { toast(error.message, 'error'); }
    finally { setBusy(''); }
  };

  const create = async () => {
    setBusy('create');
    try {
      const result = await api<{ project: Project }>(`/novels/${novelId}/manga-studio/projects`, { method: 'POST', body: JSON.stringify({ ...body(), title: title.trim() || undefined }) });
      await onCreated(result.project);
      toast(`Storyboard created with ${result.project.panels.length} editable panels.`, 'success');
    } catch (error: any) { toast(error.message, 'error'); }
    finally { setBusy(''); }
  };

  if (!chapters.length) return <section className="card ms-empty"><EmptyState icon={BookOpenText} title="Write prose first" description="Manga panels are generated from chapters, scenes and selected paragraphs. Add a chapter, then return here." /></section>;

  return <section className="card ms-builder" aria-labelledby="ms-builder-title">
    <div className="ms-builder-head">
      <div><div className="eyebrow">Story-to-manga conversion</div><h2 id="ms-builder-title">Build a storyboard</h2><p>Choose exactly what to adapt. The analysis preview creates nothing until you press <strong>Create storyboard</strong>.</p></div>
      <div className="ms-builder-tabs" role="tablist" aria-label="Storyboard builder steps">
        <button role="tab" aria-selected={tab === 'build'} className={tab === 'build' ? 'active' : ''} onClick={() => setTab('build')}>1 · Source &amp; style</button>
        <button role="tab" aria-selected={tab === 'preview'} className={tab === 'preview' ? 'active' : ''} onClick={() => setTab('preview')} disabled={!preview}>2 · Analysis preview</button>
      </div>
    </div>

    {tab === 'build' && <div className="ms-builder-grid">
      <div className="ms-builder-main">
        <fieldset className="ms-fieldset">
          <legend>1. What should become manga?</legend>
          <div className="ms-segmented" role="group" aria-label="Source scope">
            {(['chapter', 'scene', 'selection'] as Scope[]).map(item => <button key={item} type="button" className={scope === item ? 'active' : ''} aria-pressed={scope === item} onClick={() => { setScope(item); setSelected([]); }}>{item === 'chapter' ? 'Entire chapter' : item === 'scene' ? 'Individual scene' : 'Selected paragraphs'}</button>)}
          </div>
          <div className="ms-form-row">
            <label className="ms-field"><span>Chapter</span>
              <select value={activeChapter?.id || ''} onChange={event => setChapterId(event.target.value)}>
                {chapters.map(item => <option key={item.id} value={item.id}>Chapter {item.number}: {item.title}</option>)}
              </select>
            </label>
            {scope === 'scene' && <label className="ms-field"><span>Scene</span>
              <select value={sceneId} onChange={event => setSceneId(event.target.value)}>
                {(activeChapter?.scenes || []).map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select>
            </label>}
            {scope === 'scene' && !activeChapter?.scenes?.length && <p className="ms-hint">This chapter has no scenes yet, so choose a chapter or paragraph selection instead.</p>}
          </div>
          {scope === 'selection' && <div className="ms-selection">
            <div className="ms-form-row">
              <label className="ms-field"><span>From paragraph</span><input type="number" min={1} max={paragraphs.length} value={start} onChange={event => setStart(Number(event.target.value) || 1)} /></label>
              <label className="ms-field"><span>To paragraph</span><input type="number" min={1} max={paragraphs.length} value={end} onChange={event => setEnd(Number(event.target.value) || 1)} /></label>
              <div className="ms-selection-actions">
                <Button onClick={() => setSelected(paragraphs.map(item => item.index))}>Select all</Button>
                <Button onClick={() => setSelected([])}>Clear selection</Button>
              </div>
            </div>
            <div className="ms-paragraphs" role="group" aria-label="Paragraphs to adapt">
              {paragraphs.map(item => <label key={item.index} className={`ms-paragraph ${selected.includes(item.index) ? 'selected' : ''}`}>
                <input type="checkbox" checked={selected.includes(item.index)} onChange={event => setSelected(current => event.target.checked ? [...current, item.index].sort((a, b) => a - b) : current.filter(index => index !== item.index))} />
                <span><b>¶ {item.index}</b>{item.preview}</span>
              </label>)}
            </div>
            <p className="ms-hint">{selected.length ? `${selected.length} paragraphs selected.` : `No checkboxes selected — paragraphs ${start}–${end} will be adapted.`}</p>
          </div>}
        </fieldset>

        <fieldset className="ms-fieldset">
          <legend>2. Art direction</legend>
          <div className="ms-styles" role="group" aria-label="Art style">
            {(sources?.styles || []).map(item => <button key={item} type="button" className={`ms-style ${style === item ? 'active' : ''}`} aria-pressed={style === item} onClick={() => { setStyle(item); if (item === 'Webtoon') setLayout('webtoon'); }}>
              <span className="ms-style-swatch" style={{ background: STYLE_SWATCHES[item] || '#888' }} aria-hidden="true"/><span>{item}</span>{style === item && <Check size={14}/>}
            </button>)}
          </div>
          <div className="ms-form-row">
            <label className="ms-field"><span>Reading format</span>
              <select value={layout} onChange={event => setLayout(event.target.value as 'page' | 'webtoon')}><option value="page">Paged manga</option><option value="webtoon">Vertical webtoon</option></select>
            </label>
            <label className="ms-field"><span>Maximum panels</span>
              <input type="number" min={1} max={24} value={maxPanels} onChange={event => setMaxPanels(Math.max(1, Math.min(24, Number(event.target.value) || 1)))} />
            </label>
            <label className="ms-field"><span>Analysis engine</span>
              <select value={mode} onChange={event => setMode(event.target.value as 'auto' | 'local' | 'ai')}><option value="auto">Auto — AI when configured</option><option value="local">Local storyboard engine</option><option value="ai">AI provider</option></select>
            </label>
          </div>
          <p className="ms-hint">Text never goes into the artwork. Speech, narration and SFX are composed by the editor and exported with the page.</p>
        </fieldset>

        <div className="ms-builder-actions">
          <Button icon={Wand2} variant="primary" loading={busy === 'analyze'} disabled={Boolean(busy)} onClick={analyze}>{busy === 'analyze' ? 'Analyzing…' : 'Analyze & preview'}</Button>
          <Button icon={Sparkles} loading={busy === 'create'} disabled={Boolean(busy)} onClick={create}>{busy === 'create' ? 'Creating…' : 'Create storyboard'}</Button>
        </div>
      </div>

      <aside className="ms-builder-aside" aria-label="Project details">
        <label className="ms-field"><span>Storyboard title</span><input value={title} placeholder="Optional — derived from the source" onChange={event => setTitle(event.target.value)} /></label>
        <dl className="ms-facts">
          <div><dt>Source</dt><dd>{scope === 'chapter' ? `Chapter ${activeChapter?.number}` : scope === 'scene' ? scene?.title || 'Scene' : selected.length ? `${selected.length} paragraphs` : `¶ ${start}–${end}`}</dd></div>
          <div><dt>Style</dt><dd>{style}</dd></div>
          <div><dt>Layout</dt><dd>{layout === 'page' ? 'Paged manga' : 'Vertical webtoon'}</dd></div>
          <div><dt>Paragraphs available</dt><dd>{paragraphs.length}</dd></div>
        </dl>
        <p className="ms-hint">The analysis covers scene description, panel visuals, character positions, expressions, camera angles, backgrounds, action beats, dialogue, narration and SFX.</p>
      </aside>
    </div>}

    {tab === 'preview' && preview && <div className="ms-preview">
      <div className="ms-analysis">
        <SectionHeading title="Storyboard analysis" subtitle={preview.analysis.sceneSummary} />
        <div className="ms-analysis-grid">
          <div><span>Mood</span><strong>{preview.analysis.mood}</strong></div>
          <div><span>Setting</span><strong>{preview.analysis.setting}</strong></div>
          <div><span>Cast</span><strong>{preview.analysis.characters.join(', ') || 'No named characters'}</strong></div>
          <div><span>Panels / dialogue</span><strong>{preview.analysis.panels} / {preview.analysis.dialogueLines}</strong></div>
          <div><span>Engine</span><strong>{engineLabel(preview.analysis.engine)}</strong></div>
          <div><span>Words adapted</span><strong>{preview.analysis.words}</strong></div>
        </div>
        {preview.analysis.notes.length > 0 && <ul className="ms-notes">{preview.analysis.notes.map(note => <li key={note}>{note}</li>)}</ul>}
      </div>
      <div className="ms-preview-panels">
        {preview.panels.map(panel => <article className="ms-preview-panel card" key={panel.id}>
          <header><b>Panel {panel.order}</b><Badge tone="neutral">{panel.camera}</Badge></header>
          <p>{panel.description}</p>
          <dl>
            <div><dt>Expression</dt><dd>{panel.expression}</dd></div>
            <div><dt>Pose</dt><dd>{panel.pose}</dd></div>
            <div><dt>Background</dt><dd>{panel.background}</dd></div>
            <div><dt>Characters</dt><dd>{panel.characters.map(item => item.name).join(', ') || '—'}</dd></div>
            <div><dt>Dialogue</dt><dd>{panel.dialogue.map(item => `${item.kind === 'speech' ? `${item.speaker}: ` : ''}${item.text}`).join(' · ') || '—'}</dd></div>
          </dl>
        </article>)}
      </div>
      <div className="ms-builder-actions">
        <Button onClick={() => setTab('build')}>Back to source &amp; style</Button>
        <Button icon={Sparkles} variant="primary" loading={busy === 'create'} disabled={Boolean(busy)} onClick={create}>{busy === 'create' ? 'Creating…' : 'Create storyboard'}</Button>
      </div>
    </div>}
  </section>;
}

/* ---------------------------------------------------------------- project editor */

function ProjectEditor({ project, characters, busy, setBusy, toast, onProject, onRefreshStory }: {
  project: Project; characters: any[]; busy: string; setBusy: (value: string) => void;
  toast: (message: string, type?: 'success' | 'error' | 'info') => void;
  onProject: (project: Project) => Promise<void>; onRefreshStory: () => void;
}) {
  const { story } = useApp();
  const [title, setTitle] = useState(project.title);
  const [style, setStyle] = useState(project.style);
  const [layout, setLayout] = useState<'page' | 'webtoon'>(project.layout);
  const [pageLayout, setPageLayout] = useState(project.pageLayout || 'auto');
  const [direction, setDirection] = useState(project.readingDirection || 'rtl');
  const [synopsis, setSynopsis] = useState(project.publication?.synopsis || '');
  const [published, setPublished] = useState(Boolean(project.publication?.published));
  const [dragId, setDragId] = useState('');
  const [format, setFormat] = useState<ExportFormat>('pdf');
  const [quality, setQuality] = useState<Quality>('high');

  useEffect(() => {
    setTitle(project.title); setStyle(project.style); setLayout(project.layout); setPageLayout(project.pageLayout || 'auto');
    setDirection(project.readingDirection || 'rtl'); setSynopsis(project.publication?.synopsis || ''); setPublished(Boolean(project.publication?.published));
  }, [project.id, project.title, project.style, project.layout, project.pageLayout, project.readingDirection, project.publication?.synopsis, project.publication?.published]);

  const path = `/novels/${story.id}/manga-studio/projects/${project.id}`;
  const call = async (label: string, url: string, body: Record<string, any>, method = 'POST') => {
    setBusy(label);
    try {
      const result = await api<{ project: Project }>(url, { method, body: JSON.stringify({ ...body, branchId: story.branchId }) });
      await onProject(result.project);
      return result;
    } catch (error: any) { toast(error.message, 'error'); throw error; }
    finally { setBusy(''); }
  };

  const saveSettings = async () => {
    const result = await call('settings', path, { title, style, layout, pageLayout, readingDirection: direction }, 'PATCH').catch(() => null) as { project: Project } | null;
    if (result) toast('Storyboard settings saved. Panel prompts were refreshed for the new style.', 'success');
  };

  const move = async (from: number, to: number) => {
    if (to < 0 || to >= project.panels.length || from === to) return;
    const ids = project.panels.map(panel => panel.id);
    const [moved] = ids.splice(from, 1); ids.splice(to, 0, moved);
    await call('reorder', `${path}/reorder`, { panelIds: ids }).catch(() => null);
  };

  const reorderTo = async (sourceId: string, targetId: string) => {
    if (!sourceId || sourceId === targetId) return;
    const ids = project.panels.map(panel => panel.id);
    const from = ids.indexOf(sourceId); const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ids.splice(from, 1); ids.splice(to, 0, sourceId);
    await call('reorder', `${path}/reorder`, { panelIds: ids }).catch(() => null);
  };

  const addPanel = async (afterPanelId?: string) => {
    const result = await call('add', `${path}/panels`, afterPanelId ? { afterPanelId } : {}).catch(() => null) as { project: Project; panel: Panel } | null;
    if (result) toast(`Panel ${result.panel.order} added.`, 'success');
  };

  const illustrate = async (panel: Panel, regenerate = false) => {
    const result = await call(regenerate ? `regen-${panel.id}` : `paint-${panel.id}`, regenerate ? `${path}/panels/${panel.id}/regenerate` : `${path}/panels/${panel.id}/illustrate`, regenerate ? { illustrate: true } : {}) as { project: Project } | null;
    if (result) {
      toast(regenerate ? `Panel ${panel.order} regenerated and re-illustrated.` : `Panel ${panel.order} illustrated with consistent character references.`, 'success');
      onRefreshStory();
    }
  };

  const publish = async (next: boolean) => {
    const result = await call('publish', `${path}/publish`, { published: next, synopsis, readingDirection: direction }).catch(() => null) as { project: Project } | null;
    if (result) { setPublished(next); toast(next ? 'Manga chapter published to your story readers.' : 'Manga chapter unpublished. It stays in your studio.', 'success'); onRefreshStory(); }
  };

  const exportProject = async () => {
    const items = project.panels.filter(panel => panel.image);
    if (!items.length) { toast('Illustrate at least one panel before exporting.', 'error'); return; }
    setBusy('export');
    try {
      const images = await Promise.all(items.map(panel => loadImage(panel.image).catch(() => null)));
      const name = slug(project.title);
      const background = project.pageBackground || '#f8f5ef';
      const scale = QUALITY_SCALE[quality];
      if (format === 'webtoon') {
        downloadBlob(new Blob([await canvasBytes(scaledCanvas(composeWebtoon(items, images, background), scale), 'image/png') as unknown as BlobPart], { type: 'image/png' }), `${name}-webtoon.png`);
        toast(`Webtoon strip exported — ${items.length} panels, ${scale}× quality.`, 'success');
        return;
      }
      const perPage = pageLayout === 'auto' ? 0 : Math.max(1, Number(pageLayout) || 3);
      const pages = perPage ? composePresetPages(items, images, perPage, background) : composeAutoPages(items, images, background);
      const scaled = pages.map(page => scaledCanvas(page, scale));
      if (format === 'pdf') {
        const { PDFDocument } = await import('pdf-lib');
        const document_ = await PDFDocument.create();
        for (const page of scaled) {
          const embedded = await document_.embedPng(await canvasBytes(page, 'image/png'));
          const sheet = document_.addPage([page.width, page.height]);
          sheet.drawImage(embedded, { x: 0, y: 0, width: page.width, height: page.height });
        }
        const bytes = await document_.save();
        downloadBlob(new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' }), `${name}.pdf`);
        toast(`PDF exported — ${pages.length} page${pages.length === 1 ? '' : 's'} at ${scale}× quality.`, 'success');
        return;
      }
      const type = format === 'jpeg' ? 'image/jpeg' : 'image/png';
      const extension = format === 'jpeg' ? 'jpg' : 'png';
      const files = await Promise.all(scaled.map(async (page, index) => [`${name}-page-${String(index + 1).padStart(2, '0')}.${extension}`, await canvasBytes(page, type)] as const));
      if (files.length === 1) downloadBlob(new Blob([files[0][1] as unknown as BlobPart], { type }), files[0][0]);
      else downloadBlob(new Blob([zipSync(Object.fromEntries(files)) as unknown as BlobPart], { type: 'application/zip' }), `${name}-pages.zip`);
      toast(`${pages.length} ${extension.toUpperCase()} page${pages.length === 1 ? '' : 's'} exported at ${scale}× quality.`, 'success');
    } catch (error: any) { toast(error.message, 'error'); }
    finally { setBusy(''); }
  };

  return <>
    <section className="card ms-settings" aria-labelledby="ms-settings-title">
      <SectionHeading title="Storyboard settings" subtitle="Art style, page layout and reading direction." action={<Button icon={Check} loading={busy === 'settings'} onClick={saveSettings}>Save settings</Button>} />
      <div className="ms-form-row" id="ms-settings-title">
        <label className="ms-field"><span>Title</span><input value={title} onChange={event => setTitle(event.target.value)} /></label>
        <label className="ms-field"><span>Art style</span><select value={style} onChange={event => setStyle(event.target.value)}>{(Object.keys(STYLE_SWATCHES)).map(item => <option key={item} value={item}>{item}</option>)}</select></label>
        <label className="ms-field"><span>Format</span><select value={layout} onChange={event => setLayout(event.target.value as 'page' | 'webtoon')}><option value="page">Paged manga</option><option value="webtoon">Vertical webtoon</option></select></label>
        <label className="ms-field"><span>Page layout</span><select value={pageLayout} onChange={event => setPageLayout(event.target.value)}><option value="auto">Auto — follow panel sizes</option><option value="1">1 panel per page</option><option value="2">2 per page</option><option value="3">3 per page</option><option value="4">4 per page</option><option value="6">6 per page</option><option value="9">9 per page</option></select></label>
        <label className="ms-field"><span>Reading direction</span><select value={direction} onChange={event => setDirection(event.target.value)}><option value="rtl">Right to left (manga)</option><option value="ltr">Left to right</option><option value="vertical">Vertical scroll</option></select></label>
      </div>
    </section>

    <div className="ms-workspace">
      <section className="ms-board" aria-labelledby="ms-board-title">
        <div className="ms-board-head">
          <div><div className="eyebrow">Storyboard generator</div><h2 id="ms-board-title">{project.panels.length} editable panels</h2><p>Drag panels to reorder, resize with the sliders, and save each panel’s text or illustration independently.</p></div>
          <Button icon={Plus} loading={busy === 'add'} onClick={() => addPanel()}>Add panel</Button>
        </div>
        <div className="ms-page-preview" style={{ background: project.pageBackground || '#f8f5ef' }} aria-label="Page composition preview">
          {project.panels.map(panel => <div key={panel.id} className="ms-page-panel" style={{ width: `${Math.max(24, Math.min(100, panel.width))}%`, minHeight: `${Math.max(64, Math.round(panel.height * 0.24))}px` }}>
            {panel.image ? <img src={panel.image} alt="" /> : <span className="ms-page-placeholder"><ImageIcon size={18}/>Panel {panel.order}</span>}
            <b>{panel.order}</b>
          </div>)}
        </div>
        <div className="ms-panels">
          {project.panels.map((panel, index) => <PanelEditor
            key={panel.id} project={project} panel={panel} index={index} characters={characters} busy={busy}
            onIllustrate={() => illustrate(panel, false)} onRegenerate={() => illustrate(panel, true)}
            onMove={offset => move(index, index + offset)} onAdd={() => addPanel(panel.id)}
            onSaved={onProject} toast={toast}
            dragging={dragId === panel.id}
            onDragStart={() => setDragId(panel.id)}
            onDragEnd={() => setDragId('')}
            onDrop={() => { const source = dragId; setDragId(''); reorderTo(source, panel.id).catch(() => {}); }}
          />)}
        </div>
        <div className="ms-board-foot"><Button icon={Plus} onClick={() => addPanel()}>Add panel at the end</Button></div>
      </section>

      <aside className="ms-side">
        <section className="card ms-export" aria-labelledby="ms-export-title">
          <SectionHeading title="Export" subtitle="Text and artwork are composed together at export time." />
          <h2 id="ms-export-title" className="sr-only">Export manga</h2>
          <div className="ms-form-row">
            <label className="ms-field"><span>Format</span><select value={format} onChange={event => setFormat(event.target.value as ExportFormat)}><option value="pdf">PDF</option><option value="png">PNG pages</option><option value="jpeg">JPEG pages</option><option value="webtoon">Vertical webtoon</option></select></label>
            <label className="ms-field"><span>Quality</span><select value={quality} onChange={event => setQuality(event.target.value as Quality)}><option value="standard">Standard · 1×</option><option value="high">High · 1.5×</option><option value="print">Print · 2×</option></select></label>
          </div>
          <p className="ms-hint">{project.panels.filter(panel => panel.image).length} illustrated panel{project.panels.filter(panel => panel.image).length === 1 ? '' : 's'} · {pageLayout === 'auto' ? 'auto pagination' : `${pageLayout} per page`}.</p>
          <Button icon={Download} variant="primary" loading={busy === 'export'} disabled={Boolean(busy)} onClick={exportProject}>{busy === 'export' ? 'Preparing…' : `Export ${format.toUpperCase()}`}</Button>
        </section>

        <section className="card ms-publish" aria-labelledby="ms-publish-title">
          <SectionHeading title="Publish to readers" subtitle="Published manga appears in the reader and discovery surfaces." />
          <h2 id="ms-publish-title" className="sr-only">Publishing</h2>
          <label className="ms-field"><span>Synopsis</span><textarea rows={3} value={synopsis} onChange={event => setSynopsis(event.target.value)} /></label>
          <div className="ms-publish-actions">
            <Button icon={Check} loading={busy === 'publish'} onClick={() => publish(!published)}>{published ? 'Unpublish' : 'Publish manga'}</Button>
            {published && <Badge tone="teal">Published</Badge>}
          </div>
          <p className="ms-hint">Illustrate at least one panel and publish the story itself before publishing its manga.</p>
        </section>

        <section className="card ms-analysis-card" aria-labelledby="ms-analysis-title">
          <h2 id="ms-analysis-title">Analysis notes</h2>
          <p>{project.analysis?.sceneSummary}</p>
          <dl className="ms-facts">
            <div><dt>Scope</dt><dd>{project.analysis?.scope || 'chapter'}</dd></div>
            <div><dt>Characters</dt><dd>{(project.analysis?.characters || []).join(', ') || '—'}</dd></div>
            <div><dt>Consistency locks</dt><dd>{project.consistencyRefs?.reduce((sum, item) => sum + (item.locked?.length || 0), 0) || 0}</dd></div>
            <div><dt>Engine</dt><dd>{engineLabel(project.analysis?.engine)}</dd></div>
          </dl>
        </section>
      </aside>
    </div>
  </>;
}

function PanelEditor({ project, panel, index, characters, busy, onIllustrate, onRegenerate, onMove, onAdd, onSaved, toast, dragging, onDragStart, onDragEnd, onDrop }: {
  project: Project; panel: Panel; index: number; characters: any[]; busy: string;
  onIllustrate: () => void; onRegenerate: () => void; onMove: (offset: number) => void; onAdd: () => void;
  onSaved: (project: Project) => Promise<void>; toast: (message: string, type?: 'success' | 'error' | 'info') => void;
  dragging: boolean; onDragStart: () => void; onDragEnd: () => void; onDrop: () => void;
}) {
  const { story } = useApp();
  const [draft, setDraft] = useState(() => ({
    description: panel.description, action: panel.action, camera: panel.camera, expression: panel.expression, pose: panel.pose,
    background: panel.background, width: panel.width, height: panel.height, size: panel.size, bubbleSlot: panel.bubbleSlot,
    dialogue: panel.dialogue || [], characterIds: (panel.characters || []).map(item => item.id),
  }));
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify({
    description: panel.description, action: panel.action, camera: panel.camera, expression: panel.expression, pose: panel.pose,
    background: panel.background, width: panel.width, height: panel.height, size: panel.size, bubbleSlot: panel.bubbleSlot,
    dialogue: panel.dialogue || [], characterIds: (panel.characters || []).map(item => item.id),
  });

  useEffect(() => {
    setDraft({
      description: panel.description, action: panel.action, camera: panel.camera, expression: panel.expression, pose: panel.pose,
      background: panel.background, width: panel.width, height: panel.height, size: panel.size, bubbleSlot: panel.bubbleSlot,
      dialogue: panel.dialogue || [], characterIds: (panel.characters || []).map(item => item.id),
    });
  }, [panel.id, panel.prompt, panel.image, panel.regenCount]);

  const save = async () => {
    setSaving(true);
    try {
      const result = await api<{ project: Project }>(`/novels/${story.id}/manga-studio/projects/${project.id}/panels/${panel.id}`, { method: 'PATCH', body: JSON.stringify({ ...draft, branchId: story.branchId }) });
      await onSaved(result.project); toast(`Panel ${panel.order} saved.`, 'success');
    } catch (error: any) { toast(error.message, 'error'); }
    finally { setSaving(false); }
  };

  const deletePanel = async () => {
    if (!confirmDelete) { setConfirmDelete(true); return; }
    try {
      const result = await api<{ project: Project }>(`/novels/${story.id}/manga-studio/projects/${project.id}/panels/${panel.id}?branchId=${encodeURIComponent(story.branchId)}`, { method: 'DELETE' });
      await onSaved(result.project); toast(`Panel removed.`, 'success');
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const updateBubble = (index_: number, patch: Partial<Bubble>) => setDraft(current => ({ ...current, dialogue: current.dialogue.map((item, itemIndex) => itemIndex === index_ ? { ...item, ...patch } : item) }));
  const addBubble = (kind: Bubble['kind']) => setDraft(current => ({ ...current, dialogue: [...current.dialogue, { speaker: kind === 'speech' || kind === 'thought' ? characters[0]?.name || 'Character' : '', text: kind === 'sfx' ? 'CRASH' : '', kind }] }));

  return <article className={`ms-panel card ${dragging ? 'dragging' : ''}`} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); onDrop(); }}>
    <header className="ms-panel-head">
      <button type="button" className="ms-drag" draggable onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', panel.id); onDragStart(); }} onDragEnd={onDragEnd} aria-label={`Drag panel ${panel.order} to reorder`}><GripVertical size={18}/></button>
      <span className="ms-panel-number">{panel.order}</span>
      <div className="ms-panel-title"><strong>{panel.camera}</strong><small>{panel.characters.map(item => item.name).join(' · ') || 'No character references'}</small></div>
      <div className="ms-panel-order">
        <IconButtonMini icon={ArrowUp} label={`Move panel ${panel.order} up`} disabled={index === 0} onClick={() => onMove(-1)} />
        <IconButtonMini icon={ArrowDown} label={`Move panel ${panel.order} down`} disabled={index === project.panels.length - 1} onClick={() => onMove(1)} />
      </div>
    </header>

    <div className="ms-panel-body">
      <div className="ms-panel-art">
        {panel.image ? <img src={panel.image} alt={`Panel ${panel.order} illustration`} /> : <div className="ms-panel-placeholder"><ImageIcon size={30}/><span>No illustration yet</span><small>Describe the panel, then generate artwork with your story’s consistency locks.</small></div>}
        <div className="ms-panel-art-actions">
          <Button icon={Sparkles} loading={busy === `paint-${panel.id}`} disabled={Boolean(busy)} onClick={onIllustrate}>{panel.image ? 'Re-illustrate' : 'Illustrate panel'}</Button>
          <Button icon={RefreshCw} loading={busy === `regen-${panel.id}`} disabled={Boolean(busy)} onClick={onRegenerate}>Regenerate</Button>
        </div>
        {panel.image && <p className="ms-meta">Seed {panel.seed ?? '—'} · {panel.provider || 'local'} · {panel.imageWidth || 1024}×{panel.imageHeight || 1024}{panel.monochrome ? ' · monochrome' : ''}</p>}
        {panel.consistency?.references?.length > 0 && <p className="ms-meta"><Users size={13}/> References: {panel.consistency.references.map((item: any) => item.name).join(', ')}</p>}
      </div>

      <div className="ms-panel-fields">
        <div className="ms-form-row">
          <label className="ms-field"><span>Camera angle</span><select value={draft.camera} onChange={event => setDraft({ ...draft, camera: event.target.value })}>{CAMERAS.map(item => <option key={item}>{item}</option>)}</select></label>
          <label className="ms-field"><span>Expression</span><input value={draft.expression} onChange={event => setDraft({ ...draft, expression: event.target.value })} /></label>
          <label className="ms-field"><span>Pose</span><input value={draft.pose} onChange={event => setDraft({ ...draft, pose: event.target.value })} /></label>
        </div>
        <label className="ms-field"><span>Visual description</span><textarea rows={3} value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
        <div className="ms-form-row">
          <label className="ms-field"><span>Action sequence</span><input value={draft.action} onChange={event => setDraft({ ...draft, action: event.target.value })} /></label>
          <label className="ms-field"><span>Background</span><input value={draft.background} onChange={event => setDraft({ ...draft, background: event.target.value })} /></label>
        </div>
        <div className="ms-form-row">
          <label className="ms-field ms-range"><span>Panel width · {draft.width}%</span><input type="range" min={20} max={100} step={2} value={draft.width} onChange={event => setDraft({ ...draft, width: Number(event.target.value) })} /></label>
          <label className="ms-field ms-range"><span>Panel height · {draft.height}px</span><input type="range" min={120} max={1200} step={20} value={draft.height} onChange={event => setDraft({ ...draft, height: Number(event.target.value) })} /></label>
          <label className="ms-field"><span>Bubble position</span><select value={draft.bubbleSlot} onChange={event => setDraft({ ...draft, bubbleSlot: event.target.value })}><option value="auto">Auto</option><option value="left">Left</option><option value="right">Right</option><option value="top">Top</option><option value="bottom">Bottom</option></select></label>
        </div>

        <fieldset className="ms-fieldset ms-cast"><legend>Character references</legend>
          <div className="ms-cast-list">
            {characters.length === 0 && <p className="ms-hint">Add characters to the story to lock faces, hair, outfits and palettes into panels.</p>}
            {characters.map(character => <label key={character.id} className="ms-check"><input type="checkbox" checked={draft.characterIds.includes(character.id)} onChange={event => setDraft({ ...draft, characterIds: event.target.checked ? [...draft.characterIds, character.id] : draft.characterIds.filter(id => id !== character.id) })} /><span>{character.name}</span>{character.imageLock?.attributes?.length > 0 && <Badge tone="teal">{character.imageLock.attributes.length} locks</Badge>}</label>)}
          </div>
        </fieldset>

        <fieldset className="ms-fieldset"><legend>Dialogue, narration &amp; sound effects</legend>
          <div className="ms-bubbles">
            {draft.dialogue.length === 0 && <p className="ms-hint">No text yet. Add a speech bubble, thought, narration caption or sound effect — text is composed onto the page, never generated into the artwork.</p>}
            {draft.dialogue.map((bubble, bubbleIndex) => <div className="ms-bubble-row" key={bubbleIndex}>
              <label className="ms-field"><span>Type</span><select value={bubble.kind} onChange={event => updateBubble(bubbleIndex, { kind: event.target.value as Bubble['kind'] })}>{BUBBLES.map(item => <option key={item.kind} value={item.kind}>{item.label}</option>)}</select></label>
              <label className="ms-field"><span>Speaker</span><input value={bubble.speaker} disabled={bubble.kind === 'narration' || bubble.kind === 'sfx'} onChange={event => updateBubble(bubbleIndex, { speaker: event.target.value })} /></label>
              <label className="ms-field ms-grow"><span>Text</span><input value={bubble.text} onChange={event => updateBubble(bubbleIndex, { text: event.target.value })} /></label>
              <IconButtonMini icon={Trash2} label={`Remove bubble ${bubbleIndex + 1}`} onClick={() => setDraft(current => ({ ...current, dialogue: current.dialogue.filter((_, itemIndex) => itemIndex !== bubbleIndex) }))} />
            </div>)}
          </div>
          <div className="ms-bubble-actions">{BUBBLES.map(item => <Button key={item.kind} onClick={() => addBubble(item.kind)}>+ {item.label}</Button>)}</div>
        </fieldset>

        <div className="ms-panel-actions">
          <Button icon={Check} variant="primary" loading={saving} disabled={saving || !dirty} onClick={save}>{dirty ? 'Save panel' : 'Saved'}</Button>
          <Button icon={Plus} onClick={onAdd}>Add panel after</Button>
          <Button icon={Trash2} className={confirmDelete ? 'danger' : ''} onClick={deletePanel}>{confirmDelete ? 'Confirm delete' : 'Delete'}</Button>
        </div>
      </div>
    </div>
  </article>;
}

function IconButtonMini({ icon: Icon, label, disabled, onClick }: { icon: any; label: string; disabled?: boolean; onClick: () => void }) {
  return <button type="button" className="ms-icon-button" aria-label={label} title={label} disabled={disabled} onClick={onClick}><Icon size={16}/></button>;
}
