import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Download, ImagePlus, RefreshCw, Save, Sparkles } from 'lucide-react';
import { api } from './api';
import { useApp } from './context';
import { Button, Field } from './ui';

interface Panel { id: string; prompt: string; bubble: string; image: string; }
interface StoryboardPanel { id: string; description: string; prompt: string; expression: string; pose: string; camera: string; background: string; speech: { speaker: string; text: string }[]; image: string; regenCount: number; }
interface StoryboardProject { id: string; title: string; style: string; layout: string; panels: StoryboardPanel[]; }

const MANGA_STYLES = ['Japanese manga', 'Anime', 'Manhwa', 'Webtoon', 'Western comics', 'Black and white', 'Grayscale', 'Full colour'];
const COVER_STYLES = ['Cinematic fantasy', 'Minimalist', 'Illustrated', 'Photographic', 'Vintage'];
const blankPanel = (): Panel => ({ id: crypto.randomUUID(), prompt: '', bubble: '', image: '' });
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
  const [storyboardBusy, setStoryboardBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [configured, setConfigured] = useState<boolean | null>(null);
  useEffect(() => { api('/health').then(value => setConfigured(Boolean(value.imageProvider) && value.imageProvider !== 'unconfigured')).catch(() => setConfigured(false)); }, []);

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
      setPanels(value.project.panels.map(p => ({ id: p.id, prompt: p.prompt, bubble: p.speech?.[0]?.text || '', image: p.image || '' })));
      setSelected(0);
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
      const value = await api<{ project: StoryboardProject }>(`/novels/${story.id}/manga/${project.id}/panels/${panel.id}`, { method: 'PATCH', body: JSON.stringify({ branchId: story.branchId, prompt: local.prompt, speech: local.bubble.trim() ? [{ speaker: panel.speech?.[0]?.speaker || 'Character', text: local.bubble.trim() }] : [] }) });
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
      setPanels(value.project.panels.map(p => ({ id: p.id, prompt: p.prompt, bubble: p.speech?.[0]?.text || '', image: p.image || '' })));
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

  const exportManga = async () => {
    const source = project ? project.panels.map((p, i) => ({ ...panels[i], image: panels[i]?.image || p.image, bubble: panels[i]?.bubble || p.speech?.[0]?.text || '' })) : panels;
    if (layout === 'webtoon') {
      const count = source.length; const gap = 16; const width = 800; const panelH = 1050;
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = count * panelH + gap * (count + 1);
      const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#f8f5ef'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < count; i++) {
        const panel = source[i]; const y = gap + i * (panelH + gap); const x = gap; const w = width - gap * 2;
        ctx.fillStyle = '#151329'; ctx.fillRect(x, y, w, panelH);
        if (panel.image) { ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, panelH); ctx.clip(); drawCover(ctx, await loadImage(panel.image), w, panelH, x, y); ctx.restore(); }
        if (panel.bubble) { ctx.fillStyle = '#fff'; ctx.strokeStyle = '#151329'; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(x + 15, y + 15, w - 30, 85, 20); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#151329'; ctx.font = '22px Georgia'; ctx.textAlign = 'left'; ctx.fillText(panel.bubble.slice(0, 80), x + 28, y + 60, w - 55); }
      }
      download(canvas, 'webtoon.png'); return;
    }
    const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 1536;
    const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#f8f5ef'; ctx.fillRect(0, 0, 1024, 1536);
    const count = Math.min(Number(layout), source.length); const gap = 16;
    for (let i = 0; i < count; i++) {
      const panel = source[i]; const x = i === 0 ? gap : gap + 512; const y = count === 3 && i === 2 ? gap + 768 : gap;
      const w = count === 1 ? 1024 - gap * 2 : 496; const h = count === 3 && i > 0 ? 752 : 1536 - gap * 2;
      ctx.fillStyle = '#151329'; ctx.fillRect(x, y, w, h);
      if (panel.image) { ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); drawCover(ctx, await loadImage(panel.image), w, h, x, y); ctx.restore(); }
      if (panel.bubble) { ctx.fillStyle = '#fff'; ctx.strokeStyle = '#151329'; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(x + 15, y + 15, w - 30, 85, 20); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#151329'; ctx.font = '22px Georgia'; ctx.textAlign = 'left'; ctx.fillText(panel.bubble.slice(0, 80), x + 28, y + 60, w - 55); }
    }
    download(canvas, 'manga-page.png');
  };

  const visiblePanels = layout === 'webtoon' ? panels : panels.slice(0, Number(layout));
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
          <Field label="Panel layout">
            <select value={layout} onChange={e => setLayout(e.target.value)}>
              <option value="1">Single panel</option><option value="2">Two panels</option><option value="3">Three panels</option><option value="webtoon">Vertical webtoon</option>
            </select>
          </Field>
          <Field label="Chapter to storyboard">
            <select value={chapterId} onChange={e => setChapterId(e.target.value)}>
              <option value="" disabled>No chapter selected</option>
              {story.data.chapters.map(c => <option key={c.id} value={c.id}>{c.number}. {c.title}</option>)}
            </select>
          </Field>
          <Field label="Speech bubble"><input value={panels[selected]?.bubble || ''} onChange={e => setPanels(panels.map((p, i) => i === selected ? { ...p, bubble: e.target.value } : p))} /></Field>
          <div className="account-actions">
            {panels.map((p, i) => <Button key={p.id} variant={selected === i ? 'primary' : 'secondary'} onClick={() => setSelected(i)}>Panel {i + 1}</Button>)}
          </div>
          <div className="account-actions">
            <Button icon={BookOpen} variant="secondary" disabled={storyboardBusy || !chapterId} onClick={buildStoryboard}>{storyboardBusy ? 'Building…' : 'Build storyboard from chapter'}</Button>
            {project && <Button icon={Save} onClick={savePanelText}>Save panel text</Button>}
            {project && <Button icon={RefreshCw} onClick={regeneratePanel}>Regenerate panel</Button>}
            {project && selected > 0 && <Button icon={ArrowLeft} onClick={() => movePanel(-1)}>Earlier</Button>}
            {project && selected < panels.length - 1 && <Button icon={ArrowRight} onClick={() => movePanel(1)}>Later</Button>}
          </div>
          {selectedServerPanel && <p className="muted small">Camera: {selectedServerPanel.camera} · Expression: {selectedServerPanel.expression} · Pose: {selectedServerPanel.pose}<br />{selectedServerPanel.description}</p>}
        </>}
        <div className="account-actions">
          <Button icon={busy ? RefreshCw : ImagePlus} variant="primary" disabled={busy || !(kind === 'manga' ? panels[selected]?.prompt : prompt).trim()} onClick={generate}>{busy ? 'Generating…' : kind === 'manga' ? 'Generate panel' : 'Generate cover'}</Button>
          {kind === 'cover' && image && <><Button icon={Save} onClick={save}>Save cover</Button><Button icon={Download} onClick={() => exportCover().catch(e => toast(e.message, 'error'))}>Download cover</Button></>}
          {kind === 'manga' && <Button icon={Download} disabled={!panels.some(p => p.image)} onClick={() => exportManga().catch(e => toast(e.message, 'error'))}>Export manga</Button>}
        </div>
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
