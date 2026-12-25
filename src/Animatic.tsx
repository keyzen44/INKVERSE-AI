import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clapperboard, Download, Music, Pause, Play, RotateCcw, Save, X } from 'lucide-react';
import { api } from './api';
import { useApp } from './context';
import { Badge, Button, Field, PageHeading } from './ui';

interface MotionStop { scale: number; tx: number; ty: number; }
interface DialogueCue { speaker: string; text: string; start: number; end: number; }
interface AnimaticStep {
  panelId: string; order: number; image: string; hasImage: boolean; description: string; camera: string;
  motion: { type: string; from: MotionStop; to: MotionStop };
  duration: number; startAt: number; transitionIn: string; dialogue: DialogueCue[]; characters: string[];
}
interface AnimaticPlan {
  projectId: string; title: string; layout: string; style: string;
  linkedScene: { id: string; name: string; transition: string | null } | null;
  music: { label: string | null; slotOnly: boolean; note: string };
  steps: AnimaticStep[]; totalDuration: number; honesty: string;
}
interface MangaProjectSummary { id: string; title: string; panels: number; }
interface AnimaticSettings { defaultTransition: string; musicLabel: string; speed: number; }

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const VIDEO_W = 1280;
const VIDEO_H = 720;

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const trial = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(trial).width > maxWidth) { lines.push(line); line = word; } else line = trial;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

// Draws one export frame at plan time `t` — mirrors the on-screen preview:
// motion transform (cover-fit still), transition-in (fade/dissolve/wipe),
// dialogue caption bar and a progress strip.
function drawAnimaticFrame(ctx: CanvasRenderingContext2D, plan: AnimaticPlan, t: number, images: Map<string, HTMLImageElement | null>) {
  const W = VIDEO_W; const H = VIDEO_H;
  ctx.fillStyle = '#10141d'; ctx.fillRect(0, 0, W, H);
  const step = [...plan.steps].reverse().find(s2 => t >= s2.startAt) || plan.steps[0];
  if (!step) return;
  const local = Math.max(0, Math.min(step.duration, t - step.startAt));
  const progress = step.duration ? local / step.duration : 0;
  const eased = ease(progress);
  const { from, to } = step.motion;
  const scale = lerp(from.scale, to.scale, eased);
  const tx = lerp(from.tx, to.tx, eased) / 100 * W;
  const ty = lerp(from.ty, to.ty, eased) / 100 * H;

  ctx.save();
  if (step.transitionIn === 'wipe') {
    const p = Math.min(1, progress / 0.25);
    ctx.beginPath(); ctx.rect(0, 0, W * p, H); ctx.clip();
  }
  if (step.transitionIn === 'fade' || step.transitionIn === 'dissolve') ctx.globalAlpha = Math.min(1, progress / 0.22);
  const img = step.hasImage ? images.get(step.panelId) || null : null;
  if (img) {
    ctx.translate(W / 2 + tx, H / 2 + ty);
    ctx.scale(scale, scale);
    const base = Math.max(W / Math.max(1, img.naturalWidth), H / Math.max(1, img.naturalHeight));
    ctx.drawImage(img, -img.naturalWidth * base / 2, -img.naturalHeight * base / 2, img.naturalWidth * base, img.naturalHeight * base);
  } else {
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#1b2233'); grad.addColorStop(1, '#121826');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,0.15)'; ctx.lineWidth = 2; ctx.strokeRect(24, 24, W - 48, H - 48);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#e8edf7'; ctx.font = '700 42px system-ui, sans-serif';
    ctx.fillText(`Panel ${step.order} — ${step.camera || 'no camera set'}`, W / 2, H / 2 - 70);
    ctx.font = '27px system-ui, sans-serif'; ctx.fillStyle = '#aeb9cf';
    const lines = wrapText(ctx, step.description || '', W - 240).slice(0, 4);
    lines.forEach((line, i) => ctx.fillText(line, W / 2, H / 2 + 6 + i * 40));
    ctx.font = '22px system-ui, sans-serif'; ctx.fillStyle = '#7e8aa5';
    ctx.fillText("Generate or upload this panel's image in Visual Studio to see it here.", W / 2, H / 2 + 26 + lines.length * 40);
  }
  ctx.restore();

  const cue = step.dialogue.find(c => local >= c.start && local < c.end);
  if (cue) {
    const barH = 118;
    ctx.fillStyle = 'rgba(8,10,15,0.85)'; ctx.fillRect(0, H - barH, W, barH);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f5c86e'; ctx.font = '700 25px system-ui, sans-serif';
    ctx.fillText(cue.speaker, 36, H - barH + 36);
    ctx.fillStyle = '#eef1f8'; ctx.font = '29px system-ui, sans-serif';
    wrapText(ctx, `“${cue.text}”`, W - 72).slice(0, 2).forEach((line, i) => ctx.fillText(line, 36, H - barH + 76 + i * 36));
  }
  ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(0, H - 6, W, 6);
  ctx.fillStyle = '#60dfbd'; ctx.fillRect(0, H - 6, W * Math.min(1, plan.totalDuration ? t / plan.totalDuration : 0), 6);
}

export default function AnimaticPage() {
  const { story, toast } = useApp();
  const [projects, setProjects] = useState<MangaProjectSummary[]>([]);
  const [projectId, setProjectId] = useState('');
  const [plan, setPlan] = useState<AnimaticPlan | null>(null);
  const [settings, setSettings] = useState<AnimaticSettings>({ defaultTransition: 'fade', musicLabel: '', speed: 1 });
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [busy, setBusy] = useState('');
  const [exporting, setExporting] = useState(-1);
  const [exportUrl, setExportUrl] = useState('');
  const exportAbortRef = useRef(false);
  const lastTick = useRef<number | null>(null);

  const loadProjects = useCallback(async () => {
    const result: any = await api(`/novels/${story.id}/manga?branchId=${story.branchId}`).catch(() => ({ projects: [] }));
    const list: MangaProjectSummary[] = result.projects || [];
    setProjects(list);
    return list;
  }, [story.id, story.branchId]);

  const loadPlan = useCallback(async (id: string) => {
    if (!id) { setPlan(null); return; }
    const result: any = await api(`/novels/${story.id}/animatic/${id}?branchId=${story.branchId}`);
    setPlan(result.plan);
    setElapsed(0);
    setPlaying(false);
  }, [story.id, story.branchId]);

  useEffect(() => {
    void loadProjects().then(list => { if (list[0]) { setProjectId(list[0].id); void loadPlan(list[0].id); } });
    api<any>(`/novels/${story.id}/animatic/settings?branchId=${story.branchId}`).then(r => { if (r.settings) setSettings({ defaultTransition: r.settings.defaultTransition || 'fade', musicLabel: r.settings.musicLabel || '', speed: r.settings.speed || 1 }); }).catch(() => undefined);
  }, [loadProjects, loadPlan, story.id, story.branchId]);

  // Playback clock (plan-seconds; settings.speed multiplies the advance).
  useEffect(() => {
    if (!playing || !plan) return;
    lastTick.current = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const dt = lastTick.current ? (now - lastTick.current) / 1000 : 0;
      lastTick.current = now;
      setElapsed(prev => {
        const next = prev + dt * (settings.speed || 1);
        if (next >= plan.totalDuration) { setPlaying(false); return plan.totalDuration; }
        return next;
      });
    }, 100);
    return () => { window.clearInterval(id); lastTick.current = null; };
  }, [playing, plan, settings.speed]);

  const current = useMemo(() => {
    if (!plan || !plan.steps.length) return null;
    const step = [...plan.steps].reverse().find(s => elapsed >= s.startAt) || plan.steps[0];
    const local = Math.max(0, Math.min(step.duration, elapsed - step.startAt));
    return { step, local, progress: step.duration ? local / step.duration : 0 };
  }, [plan, elapsed]);

  const act = async (fn: () => Promise<void>) => {
    setBusy('…');
    try { await fn(); } catch (error: any) { toast(error?.message || 'Something went wrong.', 'error'); }
    setBusy('');
  };

  const saveSettings = () => act(async () => {
    const result: any = await api(`/novels/${story.id}/animatic/settings`, { method: 'PATCH', body: JSON.stringify({ branchId: story.branchId, ...settings }) });
    setSettings(result.settings);
    if (projectId) await loadPlan(projectId);
    toast('Animatic settings saved.');
  });

  const togglePlay = () => {
    if (!plan) return;
    if (!playing && elapsed >= plan.totalDuration) setElapsed(0);
    setPlaying(v => !v);
  };

  // Renders the plan to a downloadable WebM locally: replays the same frame
  // math as the preview onto a canvas and records it with MediaRecorder.
  // No server render, no audio (music remains a planning slot).
  const renderVideo = async () => {
    if (!plan) return;
    const canvas = document.createElement('canvas');
    canvas.width = VIDEO_W; canvas.height = VIDEO_H;
    const RecorderCtor = (window as any).MediaRecorder;
    if (!RecorderCtor || typeof canvas.captureStream !== 'function') {
      toast('Video export needs a browser with canvas capture (a recent Chrome, Edge or Firefox works).', 'error');
      return;
    }
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(m => { try { return RecorderCtor.isTypeSupported(m); } catch { return false; } }) || '';
    const images = new Map<string, HTMLImageElement | null>();
    await Promise.all(plan.steps.filter(s2 => s2.hasImage).map(step => new Promise<void>(resolve => {
      const img = new Image();
      img.onload = () => { images.set(step.panelId, img); resolve(); };
      img.onerror = () => { images.set(step.panelId, null); resolve(); };
      img.src = step.image;
    })));
    const ctx = canvas.getContext('2d');
    if (!ctx) { toast('Could not create a video framebuffer.', 'error'); return; }
    const recorder = new RecorderCtor(canvas.captureStream(30), mime ? { mimeType: mime, videoBitsPerSecond: 8_000_000 } : undefined);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event: any) => { if (event.data?.size) chunks.push(event.data); };
    const stopped = new Promise<Blob>(resolve => { recorder.onstop = () => resolve(new Blob(chunks, { type: mime || 'video/webm' })); });
    exportAbortRef.current = false;
    setExportUrl('');
    setExporting(0);
    recorder.start(250);
    const beganAt = performance.now();
    let lastPct = -1;
    await new Promise<void>(resolve => {
      const frame = (now: number) => {
        if (exportAbortRef.current) { resolve(); return; }
        const elapsed = (now - beganAt) / 1000;
        drawAnimaticFrame(ctx, plan, elapsed, images);
        const pct = Math.round(Math.min(1, elapsed / plan.totalDuration) * 100);
        if (pct !== lastPct) { lastPct = pct; setExporting(pct / 100); }
        if (elapsed < plan.totalDuration) requestAnimationFrame(frame); else resolve();
      };
      drawAnimaticFrame(ctx, plan, 0, images);
      requestAnimationFrame(frame);
    });
    try { recorder.stop(); } catch { /* already stopped */ }
    setExporting(-1);
    if (exportAbortRef.current) { toast('Video export cancelled.', 'info'); return; }
    const blob = await stopped;
    if (!blob.size) { toast('Video export produced no data in this browser.', 'error'); return; }
    setExportUrl(URL.createObjectURL(blob));
    toast('Animatic video rendered locally — preview and download below the player.');
  };

  const activeCue = current ? current.step.dialogue.find(c => current.local >= c.start && current.local < c.end) : null;
  const transform = current ? (() => {
    const t = ease(current.progress);
    const { from, to } = current.step.motion;
    return `translate(${lerp(from.tx, to.tx, t)}%, ${lerp(from.ty, to.ty, t)}%) scale(${lerp(from.scale, to.scale, t)})`;
  })() : 'none';
  const frameStyle = current ? (() => {
    const step = current.step;
    if (step.transitionIn === 'fade' || step.transitionIn === 'dissolve') {
      const p = Math.min(1, current.progress / 0.22);
      return { opacity: current.progress < 0.22 ? p : 1, clipPath: 'inset(0 0 0 0)' };
    }
    if (step.transitionIn === 'wipe') {
      const p = Math.min(1, current.progress / 0.25);
      return { opacity: 1, clipPath: `inset(0 ${(1 - p) * 100}% 0 0)` };
    }
    return { opacity: 1, clipPath: 'inset(0 0 0 0)' };
  })() : {};

  return (
    <>
      <PageHeading eyebrow="PHASE 3 · MANGA-TO-ANIME ANIMATIC" title="Animatic preview" description="Your manga storyboard, timed and staged: panels play with camera moves, dialogue cues and transitions, and the whole plan exports as a WebM video rendered locally in your browser. This remains an animatic — a timing and staging rehearsal with stills — not full animation." />
      <div className="studio3d-layout">
        <section className="card studio3d-main">
          <div className="studio3d-toolbar">
            <Field label="Manga project"><select value={projectId} onChange={e => { setProjectId(e.target.value); void loadPlan(e.target.value); }}>{projects.map(p => <option key={p.id} value={p.id}>{p.title} ({p.panels} panels)</option>)}</select></Field>
            {plan && <Badge tone="neutral">{plan.totalDuration.toFixed(1)}s · {plan.steps.length} panels</Badge>}
          </div>

          {plan && current ? (
            <>
              <div className="animatic-stage" role="img" aria-label={`Animatic frame: panel ${current.step.order}${activeCue ? ` — ${activeCue.speaker} speaks` : ''}`}>
                <div className="animatic-frame" style={frameStyle}>
                  {current.step.hasImage
                    ? <img src={current.step.image} alt={`Panel ${current.step.order}`} className="animatic-image" style={{ transform }} />
                    : <div className="animatic-placeholder" style={{ transform }}>
                        <Clapperboard size={44} />
                        <strong>Panel {current.step.order} — {current.step.camera || 'no camera set'}</strong>
                        <span>{current.step.description}</span>
                        <span className="muted small">Generate or upload this panel's image in Visual Studio to see it here.</span>
                      </div>}
                </div>
                {activeCue && (
                  <div className="animatic-caption" aria-live="polite">
                    <strong>{activeCue.speaker}:</strong> “{activeCue.text}”
                  </div>
                )}
                <div className="animatic-meta">
                  <span>{current.step.motion.type}</span><span>·</span><span>transition: {current.step.transitionIn}</span>
                  {current.step.characters.length > 0 && <><span>·</span><span>{current.step.characters.join(', ')}</span></>}
                </div>
              </div>

              <div className="animatic-controls">
                <Button icon={playing ? Pause : Play} variant="primary" onClick={togglePlay}>{playing ? 'Pause' : elapsed > 0 ? 'Resume' : 'Play animatic'}</Button>
                <Button icon={RotateCcw} onClick={() => { setElapsed(0); setPlaying(false); }}>Restart</Button>
                {exporting >= 0 ? (
                  <>
                    <Button icon={X} variant="danger" onClick={() => { exportAbortRef.current = true; }}>Cancel export</Button>
                    <span className="muted small" role="status">Rendering video… {Math.round(exporting * 100)}%</span>
                  </>
                ) : (
                  <Button icon={Download} onClick={() => void renderVideo()}>Export video (WebM)</Button>
                )}
                <input
                  type="range" min={0} max={Math.max(0.1, plan.totalDuration)} step={0.1} value={elapsed}
                  onChange={e => setElapsed(Number(e.target.value))}
                  aria-label="Seek through animatic"
                  className="animatic-seek"
                />
                <span className="muted small">{elapsed.toFixed(1)}s / {plan.totalDuration.toFixed(1)}s</span>
              </div>

              {exportUrl && (
                <div className="animatic-export">
                  <video src={exportUrl} controls className="animatic-video" aria-label="Exported animatic video preview" />
                  <p className="muted small">Rendered locally in your browser at 720p from the panel stills — camera moves, transitions and dialogue captions included, no audio track (music stays a planning slot). It is still an animatic, not full animation. <a href={exportUrl} download={`animatic-${plan.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'story'}.webm`}>Download .webm</a></p>
                </div>
              )}

              <h3 className="studio3d-subtitle">Panel timeline</h3>
              <div className="animatic-steps">
                {plan.steps.map(step => (
                  <button key={step.panelId} type="button" className={`animatic-step ${step.panelId === current.step.panelId ? 'animatic-step-active' : ''}`} onClick={() => { setElapsed(step.startAt); }}>
                    <strong>#{step.order}</strong>
                    <span className="muted small">{step.duration.toFixed(1)}s · {step.motion.type}</span>
                    <span className="muted small">{step.dialogue.length ? `${step.dialogue.length} line(s)` : 'no dialogue'}</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="muted">{projects.length ? 'Loading animatic plan…' : 'No manga projects yet. Build a storyboard in Visual Studio first — the animatic times whatever panels you have, images or not.'}</p>
          )}
        </section>

        <aside className="studio3d-side">
          <section className="card">
            <h3>Playback settings</h3>
            <Field label="Default transition"><select value={settings.defaultTransition} onChange={e => setSettings({ ...settings, defaultTransition: e.target.value })}>{['cut', 'fade', 'dissolve', 'wipe'].map(t => <option key={t} value={t}>{t}</option>)}</select></Field>
            <Field label="Planned music slot"><input value={settings.musicLabel} onChange={e => setSettings({ ...settings, musicLabel: e.target.value })} placeholder="e.g. Harbour ambient work tape" /></Field>
            <Field label={`Playback speed · ${settings.speed}×`}><input type="range" min={0.5} max={2} step={0.25} value={settings.speed} onChange={e => setSettings({ ...settings, speed: Number(e.target.value) })} /></Field>
            <Button icon={Save} onClick={saveSettings} disabled={Boolean(busy)}>Save settings</Button>
            {plan?.linkedScene && <p className="muted small">Transitions come from the linked 3D scene “{plan.linkedScene.name}” ({plan.linkedScene.transition || 'cut'}), which overrides the default above.</p>}
          </section>
          <section className="card">
            <h3><Music size={15} /> Soundtrack</h3>
            <p className="muted small">{plan ? plan.music.note : 'Tracks are planning slots only.'}</p>
            {plan?.music.label && <Badge tone="neutral">{plan.music.label}</Badge>}
            <p className="muted small">{plan?.honesty}</p>
          </section>
        </aside>
      </div>
    </>
  );
}
