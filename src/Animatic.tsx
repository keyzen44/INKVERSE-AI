import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clapperboard, Music, Pause, Play, RotateCcw, Save } from 'lucide-react';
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

export default function AnimaticPage() {
  const { story, toast } = useApp();
  const [projects, setProjects] = useState<MangaProjectSummary[]>([]);
  const [projectId, setProjectId] = useState('');
  const [plan, setPlan] = useState<AnimaticPlan | null>(null);
  const [settings, setSettings] = useState<AnimaticSettings>({ defaultTransition: 'fade', musicLabel: '', speed: 1 });
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [busy, setBusy] = useState('');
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
      <PageHeading eyebrow="PHASE 3 · MANGA-TO-ANIME ANIMATIC" title="Animatic preview" description="Your manga storyboard, timed and staged: panels play with camera moves, dialogue cues and transitions. This is an animatic — a timing and staging rehearsal with stills — not full animation, and no video file is rendered." />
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
                <input
                  type="range" min={0} max={Math.max(0.1, plan.totalDuration)} step={0.1} value={elapsed}
                  onChange={e => setElapsed(Number(e.target.value))}
                  aria-label="Seek through animatic"
                  className="animatic-seek"
                />
                <span className="muted small">{elapsed.toFixed(1)}s / {plan.totalDuration.toFixed(1)}s</span>
              </div>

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
