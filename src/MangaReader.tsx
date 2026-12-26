import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Bookmark, ChevronLeft, Maximize2, Minimize2, Rows3, Square, ZoomIn, ZoomOut } from 'lucide-react';
import { api } from './api';
import { Badge, Button } from './ui';
import './reader.css';

interface Bubble { speaker: string; text: string; kind: string; }
interface Panel { id: string; order: number; image: string; speech: Bubble[]; size: string; bubbleSlot: string; }
interface Project { id: string; title: string; synopsis: string; style: string; layout: string; readingDirection: string; chapterNumber: number | null; panels: number; panelList: Panel[]; }
interface Progress { panelIndex: number; progress: number; bookmarked: boolean; }

type Mode = 'page' | 'vertical';
const ZOOMS = [80, 100, 125, 150, 200];
const saved = (key: string, fallback: string) => { try { return localStorage.getItem(key) || fallback; } catch { return fallback; } };

/** Bubble styling is separate from the artwork: text is never baked into generated images. */
const bubbleClass = (kind: string) => `manga-bubble ${['speech', 'thought', 'narration', 'sfx'].includes(kind) ? kind : 'speech'}`;

export default function MangaReader({ storyId, storyTitle, projectId, token, notify, onExit }: {
  storyId: string;
  storyTitle: string;
  projectId: string;
  token?: string | null;
  notify: (message: string, type?: string) => void;
  onExit: () => void;
}) {
  const [project, setProject] = useState<Project | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [index, setIndex] = useState(0);
  const [mode, setMode] = useState<Mode>(() => saved('inkverse.manga.mode', 'page') as Mode);
  const [zoom, setZoom] = useState(() => Number(saved('inkverse.manga.zoom', '100')) || 100);
  const [direction, setDirection] = useState('rtl');
  const [fullscreen, setFullscreen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const viewer = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const query = token ? `?token=${encodeURIComponent(token)}` : '';

  useEffect(() => {
    let active = true;
    setError(''); setBusy(true);
    api<{ project: Project; progress: Progress | null }>(`/reader/${storyId}/manga/${projectId}${query}`)
      .then(value => {
        if (!active) return;
        setProject(value.project);
        // Readers without a saved record still need a baseline so the first
        // page turn persists (the effect below only saves on change).
        setProgress(value.progress || { panelIndex: 0, progress: 0, bookmarked: false });
        setIndex(value.progress?.panelIndex && value.progress.panelIndex < value.project.panelList.length ? value.progress.panelIndex : 0);
        setDirection(value.project.readingDirection || 'rtl');
        setMode(value.project.layout === 'webtoon' ? 'vertical' : (saved('inkverse.manga.mode', 'page') as Mode));
      })
      .catch((e: Error) => { if (active) setError(e.message); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [storyId, projectId, query]);

  useEffect(() => { try { localStorage.setItem('inkverse.manga.mode', mode); } catch { /* storage can be unavailable in private mode */ } }, [mode]);
  useEffect(() => { try { localStorage.setItem('inkverse.manga.zoom', String(zoom)); } catch { /* ignore */ } }, [zoom]);

  const panels = project?.panelList || [];
  const total = panels.length;

  const save = useCallback(async (payload: { panelIndex?: number; bookmarked?: boolean }) => {
    try {
      const value = await api<{ progress: Progress }>(`/reader/${storyId}/manga/${projectId}/progress`, { method: 'POST', body: JSON.stringify({ ...payload, token }) });
      setProgress(value.progress);
    } catch (e: any) {
      if (e.status === 401) notify('Sign in to keep your manga reading position.', 'info');
      else notify(e.message, 'error');
    }
  }, [storyId, projectId, token, notify]);

  // Persist the furthest panel reached; the server clamps and computes the percentage.
  const position = useRef({ index: 0, saved: 0 });
  position.current.index = index;
  useEffect(() => { if (progress) position.current.saved = progress.panelIndex; }, [progress]);
  useEffect(() => { if (!project || !progress) return; if (index === progress.panelIndex) return; const timer = setTimeout(() => { void save({ panelIndex: index }); }, 400); return () => clearTimeout(timer); }, [index, project, progress, save]);
  // Leaving the reader saves immediately, so closing the tab or going back never loses the page.
  useEffect(() => () => { if (position.current.index !== position.current.saved) void save({ panelIndex: position.current.index }); }, [save]);

  const step = useCallback((delta: number) => {
    setIndex(current => Math.max(0, Math.min((project?.panelList.length || 1) - 1, current + delta)));
  }, [project]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.matches('input, select, textarea')) return;
      if (mode !== 'page') return;
      if (event.key === 'ArrowRight') { event.preventDefault(); step(direction === 'rtl' ? -1 : 1); }
      if (event.key === 'ArrowLeft') { event.preventDefault(); step(direction === 'rtl' ? 1 : -1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, direction, step]);

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await viewer.current?.requestFullscreen();
    } catch { notify('Fullscreen is not available in this browser.', 'info'); }
  };

  // In continuous mode, scrolling is reading: derive the furthest visible panel.
  const onScroll = () => {
    if (mode !== 'vertical' || !strip.current) return;
    const nodes = [...strip.current.querySelectorAll<HTMLElement>('[data-panel-index]')];
    if (!nodes.length) return;
    const middle = window.scrollY + window.innerHeight * 0.6;
    let visible = 0;
    for (const node of nodes) { if (node.offsetTop <= middle) visible = Number(node.dataset.panelIndex); }
    if (visible > index) setIndex(visible);
  };

  const bookmarked = progress?.bookmarked === true;
  const current = panels[index];
  const percent = total ? Math.round(((index + 1) / total) * 100) : 0;
  const orderedForReading = useMemo(() => panels, [panels]);

  if (error) return <section className="card manga-reader" role="alert"><h2>Manga unavailable</h2><p>{error}</p><Button icon={ChevronLeft} onClick={onExit}>Back to {storyTitle}</Button></section>;
  if (busy || !project) return <p className="muted" role="status">Opening manga chapter…</p>;
  if (!total) return <section className="card manga-reader"><h2>No readable panels yet</h2><p className="muted">The author has not attached generated artwork to this chapter.</p><Button icon={ChevronLeft} onClick={onExit}>Back to {storyTitle}</Button></section>;

  return (
    <div className={`manga-reader-shell ${fullscreen ? 'is-fullscreen' : ''}`} ref={viewer}>
      <header className="manga-reader-bar">
        <Button icon={ChevronLeft} onClick={onExit}>Back to story</Button>
        <div className="manga-reader-title">
          <strong>{project.title}</strong>
          <small className="muted">{storyTitle}{project.chapterNumber ? ` · chapter ${project.chapterNumber}` : ''} · panel {index + 1} of {total} · {percent}%</small>
        </div>
        <div className="manga-reader-actions">
          <Button icon={Bookmark} onClick={() => void save({ bookmarked: !bookmarked })}>{bookmarked ? 'Bookmarked' : 'Bookmark'}</Button>
          <Button icon={fullscreen ? Minimize2 : Maximize2} onClick={() => void toggleFullscreen()}>{fullscreen ? 'Exit fullscreen' : 'Fullscreen'}</Button>
        </div>
      </header>
      <div className="manga-reader-controls">
        <div className="manga-control-group" role="group" aria-label="Reading layout">
          <button type="button" className={mode === 'page' ? 'active' : ''} onClick={() => setMode('page')} aria-pressed={mode === 'page'}><Square size={14} /> Page by page</button>
          <button type="button" className={mode === 'vertical' ? 'active' : ''} onClick={() => setMode('vertical')} aria-pressed={mode === 'vertical'}><Rows3 size={14} /> Continuous</button>
        </div>
        <div className="manga-control-group" role="group" aria-label="Zoom">
          <button type="button" onClick={() => setZoom(ZOOMS[Math.max(0, ZOOMS.indexOf(zoom) - 1)])} aria-label="Zoom out"><ZoomOut size={14} /></button>
          <span aria-live="polite">{zoom}%</span>
          <button type="button" onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + 1)])} aria-label="Zoom in"><ZoomIn size={14} /></button>
        </div>
        <label className="manga-control-select">Direction
          <select value={direction} onChange={event => setDirection(event.target.value)}>
            <option value="rtl">Right to left</option>
            <option value="ltr">Left to right</option>
            <option value="vertical">Top to bottom</option>
          </select>
        </label>
        <div className="manga-reader-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="Manga reading progress"><span style={{ width: `${percent}%` }} /></div>
      </div>
      <p className="muted small manga-reader-meta"><Badge tone="purple">{project.style}</Badge>{project.synopsis && <span>{project.synopsis}</span>}</p>
      {mode === 'vertical' ? (
        <div className="manga-strip" ref={strip} onScroll={onScroll} style={{ maxWidth: `${Math.round(760 * zoom / 100)}px` }}>
          {orderedForReading.map((panel, position) => (
            <figure className="manga-panel" key={panel.id} data-panel-index={position} onClick={() => setIndex(position)}>
              <img src={panel.image} alt={`${project.title} panel ${position + 1}`} loading={position > 2 ? 'lazy' : 'eager'} />
              {panel.speech.map((bubble, bubbleIndex) => (
                <figcaption key={bubbleIndex} className={`${bubbleClass(bubble.kind)} slot-${panel.bubbleSlot || 'auto'}`}>
                  {bubble.speaker && bubble.kind !== 'sfx' && <b>{bubble.speaker}</b>}
                  <span>{bubble.text}</span>
                </figcaption>
              ))}
            </figure>
          ))}
        </div>
      ) : (
        <div className="manga-page-view">
          <figure className="manga-panel manga-panel-page" style={{ maxWidth: `${Math.round(820 * zoom / 100)}px` }}>
            <img src={current.image} alt={`${project.title} panel ${index + 1}`} />
            {current.speech.map((bubble, bubbleIndex) => (
              <figcaption key={bubbleIndex} className={`${bubbleClass(bubble.kind)} slot-${current.bubbleSlot || 'auto'}`}>
                {bubble.speaker && bubble.kind !== 'sfx' && <b>{bubble.speaker}</b>}
                <span>{bubble.text}</span>
              </figcaption>
            ))}
          </figure>
          <nav className="manga-page-nav" aria-label="Manga panel navigation">
            <Button icon={ArrowLeft} disabled={direction === 'rtl' ? index >= total - 1 : index <= 0} onClick={() => step(direction === 'rtl' ? 1 : -1)}>{direction === 'rtl' ? 'Next panel' : 'Previous panel'}</Button>
            <span className="muted small">{index + 1} / {total}</span>
            <Button disabled={direction === 'rtl' ? index <= 0 : index >= total - 1} onClick={() => step(direction === 'rtl' ? -1 : 1)}>{direction === 'rtl' ? 'Previous panel' : 'Next panel'} <ArrowRight size={16} /></Button>
          </nav>
        </div>
      )}
      <p className="muted small manga-reader-foot">Bubbles, captions and sound effects are rendered as text on top of the artwork, so they never inherit image-generation spelling errors.</p>
    </div>
  );
}
