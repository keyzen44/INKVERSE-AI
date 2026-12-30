import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Camera, Clock3 } from 'lucide-react';
import { api } from './api';
import { useApp } from './context';
import { Badge, Button, PageHeading } from './ui';
import { makeLabel } from './figure3d';
import { detectCapabilities, profileBudget, watchContextLoss, watchVisibility } from './perf3d';
import { createLabelManager, fitCameraToPoints } from './sceneMetrics';

interface TimelineEvent {
  id: string; title: string; chapter: number; date?: string; description?: string;
  entityIds?: string[]; type?: string; branchId?: string;
}
interface Lane { id: string; name: string; }
interface Conflict { eventId: string; branchId: string; message: string; }
interface TimelineData { events: TimelineEvent[]; lanes: Lane[]; conflicts: Conflict[]; maxChapter: number; }

const TYPE_COLORS: Record<string, string> = {
  Historical: '#9aa3b2', Flashback: '#a18cf5', Future: '#e9ad68',
  Plot: '#60dfbd', Character: '#7bb8f5', World: '#4fae7a', Climax: '#e0655f',
};
const TYPE_PALETTE = ['#60dfbd', '#a18cf5', '#e9ad68', '#7bb8f5', '#4fae7a', '#e08bd8'];
const colorForType = (type?: string) => {
  if (type && TYPE_COLORS[type]) return TYPE_COLORS[type];
  let h = 0;
  for (const ch of type || 'Event') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TYPE_PALETTE[h % TYPE_PALETTE.length];
};

/*
 * The ribbon reads best from a shallow three-quarter view: chapters run left to
 * right and the branch lanes recede as parallel rows. Opening the studio from a
 * steep angle (the old fixed camera sat at y=9) foreshortened the whole
 * chronology into a thin band in the middle of the viewport.
 */
const OVERVIEW_DIRECTION: [number, number, number] = [0.16, 0.46, 1];
const FRONT_DIRECTION: [number, number, number] = [0, 0.14, 1];
const SIDE_DIRECTION: [number, number, number] = [1, 0.2, 0.02];
const TOP_DIRECTION: [number, number, number] = [0.02, 1, 0.14];

function frame(refs: any, direction: [number, number, number]) {
  if (!refs?.fitPoints?.length) return false;
  const settled = fitCameraToPoints(refs.THREE, refs.camera, refs.controls, refs.fitPoints, { direction, fill: 0.86 });
  if (settled) refs.needsFit = false;
  return Boolean(settled);
}

/** Apply the pending opening view as soon as the viewport has a measurable size. */
function ensureFit(refs: any) {
  if (!refs?.needsFit) return false;
  if (!refs.width || !refs.height) return false;
  return frame(refs, OVERVIEW_DIRECTION);
}

export default function Timeline3DPage() {
  const { story } = useApp();
  const [data, setData] = useState<TimelineData>({ events: [], lanes: [], conflicts: [], maxChapter: 0 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState('');
  // Phase C: 2D list mode (persisted) + automatic fallback when WebGL is unavailable.
  const [mode, setMode] = useState<'3d' | '2d'>(() => { try { const saved = localStorage.getItem('inkverse.timeline.mode'); if (saved === '2d' || saved === '3d') return saved; } catch {} return '3d'; });
  const webglOk = useMemo(() => { try { const caps = detectCapabilities(); return caps.webgl2 || caps.webgl1; } catch { return false; } }, []);
  const effectiveMode = !webglOk ? '2d' : mode;
  useEffect(() => { try { localStorage.setItem('inkverse.timeline.mode', mode); } catch {} }, [mode]);

  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<any>(null);
  const dataRef = useRef<TimelineData>(data);
  dataRef.current = data;
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedId;

  const load = useCallback(async () => {
    try {
      const result: any = await api(`/novels/${story.id}/timeline-3d?branchId=${story.branchId}`);
      const next: TimelineData = {
        events: result.events || [],
        lanes: result.lanes || [],
        conflicts: result.conflicts || [],
        maxChapter: result.maxChapter || 0,
      };
      setData(next);
      setError('');
      if (!next.events.some(e => e.id === selectedRef.current)) setSelectedId(next.events[0]?.id || null);
    } catch (loadError: any) { setError(loadError?.message || 'Could not load the 3D timeline.'); }
  }, [story.id, story.branchId]);

  useEffect(() => { void load(); }, [load]);

  const conflictIds = useMemo(() => new Set(data.conflicts.map(c => c.eventId)), [data.conflicts]);
  const conflictIdsRef = useRef(conflictIds);
  conflictIdsRef.current = conflictIds;

  const syncScene = useCallback(() => {
    const refs = sceneRef.current;
    if (!refs) return;
    const { THREE, group } = refs;
    group.clear();
    refs.labels?.clear();
    const fitPoints: any[] = [];
    const current = dataRef.current;
    const lanes = current.lanes.length ? current.lanes : [{ id: '', name: story.branchName || 'Main line' }];
    const scaleX = 2.2;
    const laneGap = 3.4;
    const totalWidth = Math.max(4, current.maxChapter) * scaleX;
    const zFor = (branchId?: string) => {
      const idx = Math.max(0, lanes.findIndex(l => l.id === branchId));
      return (idx - (lanes.length - 1) / 2) * laneGap;
    };

    // Lane rails + chapter ticks
    const railMat = new THREE.LineBasicMaterial({ color: 0x5a6b7d, transparent: true, opacity: 0.8 });
    for (const lane of lanes) {
      const z = zFor(lane.id);
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, z), new THREE.Vector3(totalWidth, 0, z)]);
      group.add(new THREE.Line(geo, railMat));
      const label = makeLabel(THREE, lane.name, '#c3d2e4', 0.85, { maxChars: 22 });
      label.position.set(-2.6, 0.55, z);
      group.add(label);
      refs.labels?.register(label, { priority: 4, pixels: 14 });
      // half a label width to keep the pill inside the frame
      fitPoints.push(label.position.clone().add(new THREE.Vector3(-1.4, 0, 0)), label.position);
    }
    const tickMat = new THREE.LineBasicMaterial({ color: 0x3d4a5a });
    for (let ch = 0; ch <= Math.max(0, current.maxChapter); ch++) {
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(ch * scaleX, 0, zFor(lanes[0]?.id) - laneGap * 0.3),
        new THREE.Vector3(ch * scaleX, 0, zFor(lanes[lanes.length - 1]?.id) + laneGap * 0.3),
      ]);
      group.add(new THREE.Line(geo, tickMat));
      const tickLabel = makeLabel(THREE, `Ch ${ch}`, '#9aa8bd', 0.55, { maxChars: 8 });
      tickLabel.position.set(ch * scaleX, -0.7, zFor(lanes[lanes.length - 1]?.id) + laneGap * 0.8);
      group.add(tickLabel);
      refs.labels?.register(tickLabel, { priority: 1, pixels: 12 });
      fitPoints.push(tickLabel.position);
    }

    // Events
    for (const event of current.events) {
      const x = Math.max(0, Number(event.chapter) || 0) * scaleX;
      const z = zFor(event.branchId);
      const isConflict = conflictIdsRef.current.has(event.id);
      const isSel = event.id === selectedRef.current;
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(isSel ? 0.42 : 0.3, 20, 16),
        new THREE.MeshStandardMaterial({
          color: isConflict ? '#e0655f' : colorForType(event.type),
          roughness: 0.35, metalness: 0.15,
          emissive: isSel ? 0x2a6b57 : isConflict ? 0x5a1610 : 0x000000,
        }),
      );
      mesh.position.set(x, 0.35, z);
      mesh.userData.eventId = event.id;
      const label = makeLabel(THREE, event.title, isConflict ? '#ffb3ab' : '#ffffff', isSel ? 1 : 0.86, { maxChars: 24 });
      label.position.set(x, 1.35, z);
      label.userData.eventId = event.id;
      group.add(mesh, label);
      refs.labels?.register(label, { priority: isSel ? 5 : isConflict ? 3 : 2, pixels: isSel ? 16 : 14 });
      fitPoints.push(mesh.position);
    }

    // Remember the extent of the ribbon and re-frame once per content revision
    // (not on every selection). The actual fit waits until the canvas has a real
    // size, otherwise a 0×0 first measure would leave the default wide camera.
    const fitKey = `${story.branchId}|${current.lanes.length}|${current.events.length}|${current.maxChapter}`;
    refs.fitPoints = fitPoints;
    if (refs.fitKey !== fitKey) {
      refs.fitKey = fitKey;
      refs.needsFit = true;
    }
    refs.renderOnce?.();
  }, [story.branchName]);

  useEffect(() => { syncScene(); }, [data, selectedId, syncScene]);

  useEffect(() => {
    if (effectiveMode !== '3d') return;
    let disposed = false;
    let cleanup: (() => void) | undefined;
    (async () => {
      const THREE = await import('three');
      const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
      if (disposed || !mountRef.current) return;
      const mount = mountRef.current;
      const renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, profileBudget().pixelRatioCap));
      renderer.setSize(mount.clientWidth, mount.clientHeight);
      mount.appendChild(renderer.domElement);
      const unwatchContext = watchContextLoss(renderer.domElement, mount, () => renderOnce());
      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#11151f');
      scene.fog = new THREE.Fog('#11151f', 30, 80);
      const camera = new THREE.PerspectiveCamera(50, mount.clientWidth / mount.clientHeight, 0.1, 300);
      camera.position.set(10, 9, 14);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.target.set(6, 0.4, 0);
      scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x232733, 1.0));
      const key = new THREE.DirectionalLight(0xffffff, 1.3);
      key.position.set(8, 14, 8);
      scene.add(key);
      const group = new THREE.Group();
      scene.add(group);
      const labels = createLabelManager(camera);
      const sceneRefs: any = { THREE, scene, camera, renderer, controls, group, labels, width: mount.clientWidth, height: mount.clientHeight, fitKey: '' };
      sceneRef.current = sceneRefs;

      const raycaster = new THREE.Raycaster();
      const pointer = new THREE.Vector2();
      const onClick = (event: MouseEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster.intersectObjects(group.children, true);
        for (const hit of hits) {
          if (hit.object.userData.eventId) { setSelectedId(hit.object.userData.eventId); return; }
        }
      };
      renderer.domElement.addEventListener('click', onClick);
      syncScene();
      let raf = 0;
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      let viewportVisible = true;
      const unwatchVisibility = watchVisibility(mount, v => { viewportVisible = v; });
      const paint = () => {
        ensureFit(sceneRefs);
        controls.update();
        labels.update(renderer.domElement.clientWidth || mount.clientWidth, renderer.domElement.clientHeight || mount.clientHeight);
        renderer.render(scene, camera);
      };
      const renderOnce = () => { paint(); };
      sceneRefs.renderOnce = renderOnce;
      if (reducedMotion) {
        // prefers-reduced-motion: no continuous loop — redraw only on interaction or resize.
        controls.enableDamping = false;
        renderOnce();
        controls.addEventListener('change', renderOnce);
      } else {
        const loop = () => { raf = requestAnimationFrame(loop); if (!viewportVisible) return; paint(); };
        loop();
      }
      const resize = () => {
        if (!mount.clientWidth || !mount.clientHeight) return;
        renderer.setSize(mount.clientWidth, mount.clientHeight);
        camera.aspect = mount.clientWidth / mount.clientHeight;
        camera.updateProjectionMatrix();
        if (sceneRefs) { sceneRefs.width = mount.clientWidth; sceneRefs.height = mount.clientHeight; ensureFit(sceneRefs); }
        if (reducedMotion) renderOnce();
      };
      const observer = new ResizeObserver(resize);
      observer.observe(mount);
      cleanup = () => {
        unwatchVisibility();
        unwatchContext();
        cancelAnimationFrame(raf);
        observer.disconnect();
        renderer.domElement.removeEventListener('click', onClick);
        controls.dispose();
        renderer.dispose();
        mount.removeChild(renderer.domElement);
        sceneRef.current = null;
      };
    })();
    return () => { disposed = true; cleanup?.(); };
  }, [syncScene, effectiveMode]);

  /** Frame the ribbon from a named direction, keeping the fitted distance. */
  const cameraPreset = (name: string) => {
    const refs = sceneRef.current;
    if (!refs?.bounds) return;
    frame(refs, name === 'front' ? FRONT_DIRECTION : name === 'side' ? SIDE_DIRECTION : name === 'top' ? TOP_DIRECTION : OVERVIEW_DIRECTION);
    refs.renderOnce?.();
  };

  const selected = data.events.find(e => e.id === selectedId) || null;
  const typesPresent = [...new Set(data.events.map(e => e.type || 'Event'))];
  const nameOf = (id: string) => story.data.entities.find(e => e.id === id)?.name || 'another branch';
  const laneName = (branchId?: string) => data.lanes.find(l => l.id === branchId)?.name || story.branchName || 'Main line';

  return (
    <>
      <PageHeading eyebrow="PHASE 2 · 3D STORY TIMELINE" title="3D story timeline" description="Your whole chronology as a navigable 3D ribbon: branches run as parallel lanes, chapters form the spine, and chronology problems glow red. The classic 2D timeline stays available under “Timeline”." />
      <div className="studio3d-layout">
        <section className="card studio3d-main">
          <div className="studio3d-toolbar">
            <div className="chip-row" role="group" aria-label="Timeline view mode">
              <button type="button" className={`chip ${effectiveMode === '2d' ? 'chip-active' : ''}`} onClick={() => setMode('2d')} aria-pressed={effectiveMode === '2d'}>2D list</button>
              <button type="button" className={`chip ${effectiveMode === '3d' ? 'chip-active' : ''}`} onClick={() => setMode('3d')} aria-pressed={effectiveMode === '3d'} disabled={!webglOk} title={!webglOk ? 'WebGL is unavailable on this device' : undefined}>3D ribbon</button>
            </div>
            <div className="chip-row" role="group" aria-label="Timeline camera presets">
              {effectiveMode === '3d' && <>
                <Button icon={Camera} onClick={() => cameraPreset('front')}>Front</Button>
                <Button icon={Camera} onClick={() => cameraPreset('side')}>Side</Button>
                <Button icon={Camera} onClick={() => cameraPreset('top')}>Top</Button>
                <Button icon={Camera} onClick={() => cameraPreset('overview')}>Overview</Button>
              </>}
            </div>
            <Badge tone="neutral"><Clock3 size={13} /> {data.events.length} events · {data.lanes.length || 1} lanes · chapters 0–{data.maxChapter}</Badge>
          </div>
          {effectiveMode === '3d'
            ? <div ref={mountRef} className="scene-viewport" role="img" aria-label="3D timeline of story events across branches. Drag to orbit; click an event for details." />
            : <p className="muted small" role="note">2D list mode{!webglOk ? ' — WebGL is unavailable on this device/browser, so events are listed instead of rendered in 3D' : ''}. Every event below is selectable; its details appear on the right.</p>}
          {error && <p className="muted" role="alert">{error}</p>}
          <div className="chip-row" aria-label="Event type legend">
            {typesPresent.map(type => <span key={type} className="chip"><span className="chip-dot" style={{ background: colorForType(type) }} />{type}</span>)}
            <span className="chip"><span className="chip-dot" style={{ background: '#e0655f' }} />chronology flag</span>
          </div>
          <h3 className="studio3d-subtitle">Events (chapter order)</h3>
          <div className="chip-row">
            {data.events.map(event => (
              <button key={`${event.branchId}-${event.id}`} type="button" className={`chip ${event.id === selectedId ? 'chip-active' : ''}`} onClick={() => setSelectedId(event.id)} aria-pressed={event.id === selectedId}>
                <span className="chip-dot" style={{ background: conflictIds.has(event.id) ? '#e0655f' : colorForType(event.type) }} />
                Ch {event.chapter} · {event.title}
              </button>
            ))}
            {data.events.length === 0 && <span className="muted small">No timeline events yet — add events in the Timeline page.</span>}
          </div>
        </section>

        <aside className="studio3d-side">
          <section className="card">
            <h3>{selected ? selected.title : 'Select an event'}</h3>
            {selected ? (
              <>
                <div className="chip-row">
                  <Badge tone="neutral">{selected.type || 'Event'}</Badge>
                  <Badge tone="neutral">Chapter {selected.chapter}</Badge>
                  <Badge tone="neutral">{laneName(selected.branchId)}</Badge>
                  {conflictIds.has(selected.id) && <Badge tone="critical">Chronology flag</Badge>}
                </div>
                {selected.date && <p className="muted small">Date in story: {selected.date}</p>}
                {selected.description && <p>{selected.description}</p>}
                {(selected.entityIds || []).length > 0 && (
                  <p className="muted small">Involves: {selected.entityIds!.map(nameOf).join(', ')}</p>
                )}
                {!selected.description && <p className="muted small">No description recorded. Edit this event in the Timeline page.</p>}
              </>
            ) : <p className="muted small">Click an event in the ribbon, or pick one from the list, to see its details here.</p>}
          </section>

          <section className="card">
            <h3><AlertTriangle size={15} /> Chronology flags</h3>
            <div className="stack-list">
              {data.conflicts.map((conflict, i) => (
                <button key={i} type="button" className="list-row" onClick={() => setSelectedId(conflict.eventId)}>
                  <span>{conflict.message}</span>
                </button>
              ))}
              {data.conflicts.length === 0 && <p className="muted small">Nothing flagged: every dated event sits inside the written chapters and references exist in their branch. Historical and flashback events are exempt from the chapter bound by design.</p>}
            </div>
            <p className="muted small">Flags are questions, never edits — resolve them in the event editor or with the Story Consistency page.</p>
          </section>
        </aside>
      </div>
    </>
  );
}

