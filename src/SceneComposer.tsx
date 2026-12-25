import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Clapperboard, MessageSquarePlus, Plus, Save, Trash2 , Copy } from 'lucide-react';
import { api } from './api';
import { useApp } from './context';
import { Badge, Button, Field, PageHeading } from './ui';
import { FALLBACK_DESIGN, buildFigure, buildKindMesh, makeLabel, type DesignParams } from './figure3d';
import { profileBudget, watchContextLoss, watchVisibility } from './perf3d';
import { createStudioRenderer, disposeObjectTree } from './sceneKit';

interface SceneCharacter { entityId: string; x: number; z: number; rotY: number; pose: string; expression: string;  hidden?: boolean;}
interface SceneObject { kind: string; label: string; x: number; z: number; rotY: number; scale: number;  hidden?: boolean; material?: string;}
interface DialogueLine { characterId: string | null; text: string; seconds: number; }
interface SceneCamera { preset: string; azimuth: number; elevation: number; distance: number; focusIndex: number; mode?: string; fov?: number; }
interface SceneShot { id: string; name: string; duration: number; transition: string; camera: SceneCamera; }
interface LightingRig { key: number; fill: number; rim: number; spot: number; exposure: number; grade: string; }
interface Scene {
  id: string; name: string; templateId?: string; chapterId?: string | null;
  mangaProjectId?: string | null; panelId?: string | null;
  lighting: string; transition?: string; camera: SceneCamera;
  characters: SceneCharacter[]; objects: SceneObject[]; dialogue: DialogueLine[];
  shots?: SceneShot[]; lightingRig?: LightingRig;
  updatedAt?: string;
}
interface TemplateInfo { id: string; name: string; description: string; lighting: string; camera: SceneCamera; }

/** Release Three.js allocations when scene previews rebuild or unmount. */

const CAMERA_PRESETS = ['wide', 'medium', 'close-up', 'extreme-close-up', 'over-the-shoulder', 'high-angle', 'low-angle', 'custom'];
const PRESET_DEFAULTS: Record<string, Partial<SceneCamera>> = {
  wide: { distance: 11, elevation: 18, azimuth: 35 },
  medium: { distance: 6, elevation: 12, azimuth: 20 },
  'close-up': { distance: 2.3, elevation: 8, azimuth: 15 },
  'extreme-close-up': { distance: 1.3, elevation: 5, azimuth: 10 },
  'over-the-shoulder': { distance: 3.2, elevation: 14, azimuth: -28 },
  'high-angle': { distance: 8, elevation: 55, azimuth: 30 },
  'low-angle': { distance: 4.5, elevation: 4, azimuth: 10 },
  custom: {},
};
const LIGHTINGS = ['stage', 'warm', 'noir', 'daylight', 'moonlit', 'dusk'];
const LIGHT_SETUPS: Record<string, { bg: string; key: number; fill: number; hemi: number }> = {
  stage: { bg: '#1c1f2b', key: 1.9, fill: 0.5, hemi: 0.5 },
  warm: { bg: '#33241d', key: 1.6, fill: 0.5, hemi: 0.55 },
  noir: { bg: '#0a0c12', key: 2.2, fill: 0.1, hemi: 0.25 },
  daylight: { bg: '#7fa8c9', key: 1.9, fill: 1.0, hemi: 0.9 },
  moonlit: { bg: '#101a33', key: 1.1, fill: 0.3, hemi: 0.4 },
  dusk: { bg: '#43355e', key: 1.4, fill: 0.4, hemi: 0.5 },
};
const TRANSITIONS = ['cut', 'fade', 'dissolve', 'wipe'];
const CAMERA_MODES = [
  { id: 'orbit', label: 'Orbit' }, { id: 'orthographic', label: 'Orthographic' },
  { id: 'first-person', label: 'First-person' }, { id: 'third-person', label: 'Third-person' },
  { id: 'cinematic', label: 'Cinematic' },
];
const DEFAULT_RIG: LightingRig = { key: 1.9, fill: 0.5, rim: 1.1, spot: 0, exposure: 1.05, grade: 'none' };
const rigFromLighting = (lighting: string): LightingRig => {
  const setup = LIGHT_SETUPS[lighting] || LIGHT_SETUPS.stage;
  return { key: setup.key, fill: setup.fill, rim: Math.round(setup.key * 0.55 * 100) / 100, spot: 0, exposure: 1.05, grade: 'none' };
};
const GRADES: Record<string, { bg: string | null; label: string }> = {
  none: { bg: null, label: 'None' }, warm: { bg: '#3a2a20', label: 'Warm' }, noir: { bg: '#07080d', label: 'Noir' },
  daylight: { bg: '#7fa8c9', label: 'Daylight' }, moonlit: { bg: '#0d1730', label: 'Moonlit' }, dusk: { bg: '#43355e', label: 'Dusk' },
};
/** Interpolated camera params at a point on the shot timeline (pure, reusable). */
function shotParamsAt(shots: SceneShot[], elapsed: number) {
  const fallback: SceneCamera = { preset: 'medium', azimuth: 0, elevation: 10, distance: 7, focusIndex: 0, mode: 'orbit', fov: 50 };
  if (!shots?.length) return fallback;
  const total = shots.reduce((sum, s) => sum + (Number(s.duration) || 0), 0);
  let t = Math.max(0, Math.min(total, elapsed));
  let idx = shots.length - 1;
  let acc = 0;
  for (let i = 0; i < shots.length; i++) {
    const dur = Number(shots[i].duration) || 0;
    if (t < acc + dur || i === shots.length - 1) { idx = i; break; }
    acc += dur;
  }
  const local = Math.max(0, Math.min(1, (t - acc) / Math.max(0.01, Number(shots[idx].duration) || 4)));
  const from = { ...fallback, ...(shots[idx].camera || {}) };
  const to = { ...fallback, ...(shots[Math.min(idx + 1, shots.length - 1)].camera || {}) };
  const lerp = (a: any, b: any) => (Number(a) || 0) + ((Number(b) || 0) - (Number(a) || 0)) * local;
  const azDiff = (((Number(to.azimuth) || 0) - (Number(from.azimuth) || 0) + 540) % 360) - 180;
  return {
    preset: 'custom',
    azimuth: (Number(from.azimuth) || 0) + azDiff * local,
    elevation: lerp(from.elevation, to.elevation),
    distance: lerp(from.distance ?? 7, to.distance ?? 7),
    fov: lerp(from.fov || 50, to.fov || 50),
    focusIndex: Math.round(lerp(from.focusIndex || 0, to.focusIndex || 0)),
    mode: from.mode || 'orbit',
  } as SceneCamera;
}
const POSES = ['stand', 'heroic', 'relaxed', 'action', 'seated'];
const EXPRESSIONS = ['neutral', 'smile', 'serious', 'fierce', 'sad', 'surprised'];

export default function SceneComposerPage() {
  const { story, toast } = useApp();
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [scene, setScene] = useState<Scene | null>(null);
  const [draft, setDraft] = useState<Scene | null>(null);
  const [designs, setDesigns] = useState<Record<string, DesignParams>>({});
  const [busy, setBusy] = useState('');
  const [aspect, setAspect] = useState<'none' | '16:9' | '2.39:1'>('none');
  const [selectedPropIndex, setSelectedPropIndex] = useState<number | null>(null);
  const selectedPropRef = useRef<number | null>(null);
  selectedPropRef.current = selectedPropIndex;
  const [shotPlaying, setShotPlaying] = useState(false);
  const [shotTime, setShotTime] = useState(0);
  const shotPlaybackRef = useRef<{ playing: boolean; elapsed: number }>({ playing: false, elapsed: 0 });
  // create-form state
  const [tplId, setTplId] = useState('');
  const [tplName, setTplName] = useState('');
  const [tplChapter, setTplChapter] = useState('');
  const [tplCharacters, setTplCharacters] = useState<string[]>([]);

  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<any>(null);
  const draftRef = useRef<Scene | null>(null);
  draftRef.current = draft;
  const designsRef = useRef<Record<string, DesignParams>>({});
  designsRef.current = designs;
  const figureSigs = useRef<Map<string, string>>(new Map());

  const characters = useMemo(() => story.data.entities.filter(e => e.type === 'Character'), [story.data.entities]);
  const nameOf = useCallback((id: string) => story.data.entities.find(e => e.id === id)?.name || 'Unknown', [story.data.entities]);

  const loadScenes = useCallback(async () => {
    const result: any = await api(`/novels/${story.id}/scenes3d?branchId=${story.branchId}`);
    const list: Scene[] = result.scenes || [];
    setScenes(list);
    return list;
  }, [story.id, story.branchId]);

  const loadTemplates = useCallback(async () => {
    const result: any = await api(`/novels/${story.id}/scenes3d/templates?branchId=${story.branchId}`);
    setTemplates(result.templates || []);
  }, [story.id, story.branchId]);

  useEffect(() => { void loadScenes().then(list => { if (list[0]) { setScene(list[0]); setDraft(structuredClone(list[0])); } }).catch(() => undefined); void loadTemplates().catch(() => undefined); }, [loadScenes, loadTemplates]);

  // Fetch designs for whoever is in the current scene.
  useEffect(() => {
    const needed = [...new Set((draft?.characters || []).map(c => c.entityId).filter(id => id && !designs[id]))];
    if (!needed.length) return;
    let cancelled = false;
    (async () => {
      const found: Record<string, DesignParams> = {};
      for (const id of needed) {
        try {
          const result: any = await api(`/novels/${story.id}/characters/${id}/design?branchId=${story.branchId}`);
          found[id] = { ...FALLBACK_DESIGN, ...(result.design?.current || result.defaults || {}) };
        } catch { found[id] = { ...FALLBACK_DESIGN }; }
      }
      if (!cancelled && Object.keys(found).length) setDesigns(current => ({ ...current, ...found }));
    })();
    return () => { cancelled = true; };
  }, [draft, designs, story.id, story.branchId]);

  const syncViewport = useCallback(() => {
    const refs = sceneRef.current;
    const current = draftRef.current;
    if (!refs || !current) return;
    const { THREE, group, key, fill, hemi } = refs;
    const setup = LIGHT_SETUPS[current.lighting] || LIGHT_SETUPS.stage;
    const rig: LightingRig = current.lightingRig ? { ...DEFAULT_RIG, ...current.lightingRig } : rigFromLighting(current.lighting);
    const gradeBg = GRADES[rig.grade || 'none']?.bg || null;
    refs.scene.background = new THREE.Color(gradeBg || setup.bg);
    refs.scene.fog = gradeBg ? new THREE.Fog(gradeBg, 20, 64) : null;
    key.intensity = rig.key; fill.intensity = rig.fill; hemi.intensity = setup.hemi;
    if (refs.rim) refs.rim.intensity = rig.rim;
    if (refs.spot) { refs.spot.intensity = rig.spot; refs.spot.castShadow = profileBudget().shadows && rig.spot > 0; }
    if (refs.renderer) refs.renderer.toneMappingExposure = rig.exposure;

    // Characters: rebuild only when identity/design/pose signature changes.
    const seen = new Set<string>();
    for (const entry of current.characters) {
      seen.add(entry.entityId);
      const design = designsRef.current[entry.entityId] || FALLBACK_DESIGN;
      const sig = JSON.stringify({ entry, design });
      let holder = refs.figures.get(entry.entityId);
      if (!holder) {
        holder = new THREE.Group();
        refs.figures.set(entry.entityId, holder);
        group.add(holder);
      }
      if (figureSigs.current.get(entry.entityId) !== sig) {
        disposeObjectTree(holder);
        const figure = buildFigure(THREE, { ...design, pose: entry.pose, expression: entry.expression });
        holder.add(figure);
        figure.traverse((node: any) => { if (node.isMesh) { node.castShadow = profileBudget().shadows; node.receiveShadow = profileBudget().shadows; } });
        holder.userData.entityId = entry.entityId;
        const label = makeLabel(THREE, nameOf(entry.entityId), '#ffffff', 0.85);
        label.position.y = Number(design.height || 1.75) + 0.45;
        holder.add(label);
        figureSigs.current.set(entry.entityId, sig);
      }
      holder.position.set(entry.x, 0, entry.z);
      holder.rotation.y = ((entry.rotY || 0) * Math.PI) / 180;
      holder.visible = !entry.hidden;
    }
    for (const [entityId, holder] of refs.figures) {
      if (!seen.has(entityId)) { group.remove(holder); refs.figures.delete(entityId); figureSigs.current.delete(entityId); }
    }

    // Objects: rebuild the (small) prop group when they change.
    const objSig = JSON.stringify(current.objects);
    if (refs.objSig !== objSig) {
      refs.objSig = objSig;
      disposeObjectTree(refs.propGroup);
      (current.objects || []).forEach((obj, index) => {
        if (obj.hidden) return;
        const mesh = buildKindMesh(THREE, obj.kind, null, obj.scale || 1, obj.material);
        mesh.position.set(obj.x, 0, obj.z);
        mesh.rotation.y = ((obj.rotY || 0) * Math.PI) / 180;
        mesh.traverse((node: any) => { if (node.isMesh) { node.castShadow = profileBudget().shadows; node.receiveShadow = profileBudget().shadows; } });
        const label = makeLabel(THREE, `${obj.label}`, '#d8e2f0', 0.7);
        label.position.y = 2.2 * (obj.scale || 1);
        mesh.add(label);
        mesh.userData.index = index;
        refs.propGroup.add(mesh);
      });
    }
    refs.attachPropGizmo?.(selectedPropRef.current);
  }, [nameOf]);

  const applyCameraParams = useCallback((cam: SceneCamera) => {
    const refs = sceneRef.current;
    const current = draftRef.current;
    if (!refs || !current) return;
    const focus = current.characters[Math.max(0, Math.min(cam.focusIndex || 0, Math.max(0, current.characters.length - 1)))];
    const target = focus ? new refs.THREE.Vector3(focus.x, 1.2, focus.z) : new refs.THREE.Vector3(0, 1, 0);
    const az = ((cam.azimuth || 0) * Math.PI) / 180;
    const el = ((cam.elevation || 0) * Math.PI) / 180;
    const dist = Math.max(0.8, cam.distance || 8);
    refs.camera.position.set(
      target.x + dist * Math.cos(el) * Math.sin(az),
      target.y + dist * Math.sin(el),
      target.z + dist * Math.cos(el) * Math.cos(az),
    );
    const fov = Math.max(20, Math.min(100, Number(cam.fov) || 50));
    if (refs.camera.fov !== fov) { refs.camera.fov = fov; refs.camera.updateProjectionMatrix(); }
    if (refs.ortho) {
      const aspect = refs.camera.aspect || 1;
      const vh = Math.max(1, dist * 0.85);
      refs.ortho.left = -vh * aspect / 2; refs.ortho.right = vh * aspect / 2;
      refs.ortho.top = vh / 2; refs.ortho.bottom = -vh / 2;
      refs.ortho.position.copy(refs.camera.position);
      refs.ortho.lookAt(target);
      refs.ortho.updateProjectionMatrix();
    }
    const mode = cam.mode || 'orbit';
    refs.controls.target.copy(target);
    refs.controls.enabled = mode === 'orbit' || mode === 'orthographic';
    if (mode === 'first-person') {
      refs.camera.position.set(focus ? focus.x : target.x, 1.6, (focus ? focus.z : target.z) + Math.max(1.5, dist * 0.35));
      refs.camera.lookAt(target);
    }
    refs.controls.update();
  }, []);

  const applyCamera = useCallback(() => {
    const refs = sceneRef.current;
    const current = draftRef.current;
    if (!refs || !current) return;
    const base = { ...(current.camera || {}) } as SceneCamera;
    if (base.preset === undefined) base.preset = 'wide';
    if (base.azimuth === undefined) base.azimuth = 35;
    if (base.elevation === undefined) base.elevation = 18;
    if (base.distance === undefined) base.distance = 11;
    if (base.focusIndex === undefined) base.focusIndex = 0;
    if (base.mode === undefined) base.mode = 'orbit';
    if (base.fov === undefined) base.fov = 50;
    applyCameraParams({ ...base, ...(refs.shotOverride || {}) });
  }, [applyCameraParams]);

  const advanceShots = (dt: number) => {
    const playback = shotPlaybackRef.current;
    if (!playback.playing) return;
    const shots = draftRef.current?.shots || [];
    const total = shots.reduce((sum, s) => sum + (Number(s.duration) || 0), 0);
    if (!total) return;
    playback.elapsed += dt;
    if (playback.elapsed >= total) {
      playback.elapsed = total;
      playback.playing = false;
      setShotPlaying(false);
    }
    const refs = sceneRef.current;
    if (refs) refs.shotOverride = shotParamsAt(shots, playback.elapsed);
    applyCamera();
    const t = Math.round(playback.elapsed * 10) / 10;
    setShotTime(prev => (Math.abs(prev - t) > 0.09 ? t : prev));
  };
  const advanceShotsRef = useRef(advanceShots);
  advanceShotsRef.current = advanceShots;

  const propCommitRef = useRef<(index: number, x: number, z: number) => void>(() => undefined);
  propCommitRef.current = (index, x, z) => {
    setDraft(current => (current ? { ...current, objects: current.objects.map((o, i) => (i === index ? { ...o, x, z } : o)) } : current));
  };
  const focusCharRef = useRef<(index: number) => void>(() => undefined);
  focusCharRef.current = (index) => {
    setDraft(current => (current ? { ...current, camera: { ...(current.camera as SceneCamera), focusIndex: index } } : current));
  };

  useEffect(() => { syncViewport(); }, [draft, designs, syncViewport]);
  useEffect(() => { applyCamera(); }, [draft?.camera, draft?.characters, applyCamera]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    (async () => {
      const THREE = await import('three');
      const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
      if (disposed || !mountRef.current) return;
      const mount = mountRef.current;
      const budget = profileBudget();
      const renderer = createStudioRenderer(THREE);
      renderer.domElement.setAttribute('aria-label', 'Interactive 3D cinematic scene preview. Drag to orbit and scroll to zoom.');
      renderer.domElement.style.touchAction = 'pan-y';
      renderer.setSize(mount.clientWidth, mount.clientHeight);
      mount.appendChild(renderer.domElement);
      const unwatchContext = watchContextLoss(renderer.domElement, mount);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#1c1f2b');
      const camera = new THREE.PerspectiveCamera(50, mount.clientWidth / mount.clientHeight, 0.1, 200);
      camera.position.set(8, 5, 10);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.target.set(0, 1.1, 0);
      const key = new THREE.DirectionalLight(0xffffff, 1.9);
      key.position.set(7, 10, 6);
      key.castShadow = budget.shadows;
      if (budget.shadows) { key.shadow.mapSize.set(budget.pixelRatioCap > 1.5 ? 1024 : 512, budget.pixelRatioCap > 1.5 ? 1024 : 512); key.shadow.camera.near = 0.1; key.shadow.camera.far = 45; key.shadow.bias = -0.0002; }
      const fill = new THREE.DirectionalLight(0xcfe0ff, 0.5);
      fill.position.set(-6, 3, -4);
      const hemi = new THREE.HemisphereLight(0xdfe8ff, 0x2c2620, 0.5);
      const rim = new THREE.DirectionalLight(0xbfd4ff, 1.1);
      rim.position.set(-7, 6, -6);
      const spot = new THREE.SpotLight(0xffffff, 0, 45, 0.55, 0.6, 1.2);
      spot.position.set(6, 11, 8);
      spot.target.position.set(0, 1, 0);
      spot.castShadow = false;
      const ortho = new THREE.OrthographicCamera(-8, 8, 4.5, -4.5, 0.1, 200);
      ortho.position.set(8, 5, 10);
      scene.add(key, fill, hemi, rim, spot, spot.target);
      const ground = new THREE.Mesh(new THREE.CircleGeometry(16, 48), new THREE.MeshStandardMaterial({ color: '#37414f', roughness: 1 }));
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = budget.shadows;
      scene.add(ground);
      const grid = new THREE.GridHelper(32, 32, 0x9fb4c8, 0x55636f);
      (grid.material as any).transparent = true; (grid.material as any).opacity = 0.22;
      grid.position.y = 0.02;
      scene.add(grid);
      const group = new THREE.Group();
      const propGroup = new THREE.Group();
      scene.add(group, propGroup);
      const { PointerLockControls } = await import('three/addons/controls/PointerLockControls.js');
      const plc = new PointerLockControls(camera, renderer.domElement);
      const { TransformControls } = await import('three/addons/controls/TransformControls.js');
      const propGizmo = new TransformControls(camera, renderer.domElement);
      propGizmo.setMode('translate');
      propGizmo.enabled = false;
      scene.add(propGizmo.getHelper());
      const fpKeys = new Set<string>();
      const onKeyDown = (e: KeyboardEvent) => { fpKeys.add(e.code); };
      const onKeyUp = (e: KeyboardEvent) => { fpKeys.delete(e.code); };
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      let gizmoDragIndex: number | null = null;
      const findPropTop = (index: number) => propGroup.children.find((c: any) => c.userData.index === index);
      const attachPropGizmo = (index: number | null) => {
        if (index === null || index === undefined) { propGizmo.detach(); propGizmo.enabled = false; return; }
        const top = findPropTop(index);
        if (top) { propGizmo.attach(top); propGizmo.enabled = true; } else propGizmo.detach();
      };
      propGizmo.addEventListener('mouseDown', () => {
        const obj: any = propGizmo.object;
        gizmoDragIndex = obj ? (() => { let found: number | null = null; obj.traverse?.((n: any) => { if (found === null && n.userData.index !== undefined) found = n.userData.index; }); return found; })() : null;
      });
      propGizmo.addEventListener('dragging-changed', (event: any) => {
        controls.enabled = !event.value;
        if (!event.value && gizmoDragIndex !== null && propGizmo.object) {
          const round1 = (v: number) => Math.round(v * 10) / 10;
          propCommitRef.current(gizmoDragIndex, round1(propGizmo.object.position.x), round1(propGizmo.object.position.z));
          gizmoDragIndex = null;
        }
      });
      const currentCamera = () => (draftRef.current?.camera?.mode === 'orthographic' ? ortho : camera);
      sceneRef.current = { THREE, scene, camera, ortho, renderer, controls, key, fill, hemi, rim, spot, plc, propGizmo, attachPropGizmo, applyCamera, group, propGroup, figures: new Map(), objSig: '', renderOnce: () => { controls.update(); renderer.render(scene, currentCamera()); } };
      syncViewport();
      applyCamera();
      let raf = 0;
      let viewportVisible = true;
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const renderOnce = () => { controls.update(); renderer.render(scene, currentCamera()); };
      let lastNow = performance.now();
      const loop = () => {
        if (!viewportVisible) { raf = 0; return; }
        raf = requestAnimationFrame(loop);
        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0, (now - lastNow) / 1000));
        lastNow = now;
        advanceShotsRef.current?.(dt);
        const mode = draftRef.current?.camera?.mode || 'orbit';
        const refs: any = sceneRef.current;
        if (mode === 'cinematic' && refs && !refs.shotOverride) {
          refs.cinematicDrift = (refs.cinematicDrift || 0) + dt * 4;
          refs.shotOverride = { azimuth: (draftRef.current?.camera?.azimuth || 0) + refs.cinematicDrift };
          applyCamera();
          refs.shotOverride = null;
        }
        if (mode === 'first-person' && plc.isLocked) {
          const speed = 4 * dt;
          if (fpKeys.has('KeyW')) plc.moveForward(speed);
          if (fpKeys.has('KeyS')) plc.moveForward(-speed);
          if (fpKeys.has('KeyD')) plc.moveRight(speed);
          if (fpKeys.has('KeyA')) plc.moveRight(-speed);
        }
        if (mode === 'orbit' || mode === 'orthographic') controls.update();
        renderer.render(scene, currentCamera());
      };
      const unwatchVisibility = watchVisibility(mount, visible => {
        viewportVisible = visible;
        if (visible && !reducedMotion && !raf) loop();
        else if (reducedMotion && visible) renderOnce();
      });
      if (reducedMotion) { controls.enableDamping = false; renderOnce(); controls.addEventListener('change', renderOnce); }
      else loop();
      // Prop/figure picking: drag props on the ground plane; click a figure to focus it.
      const raycaster = new THREE.Raycaster();
      const pointerV = new THREE.Vector2();
      const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const hitPoint = new THREE.Vector3();
      let propDragIndex: number | null = null;
      const castFromEvent = (event: PointerEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        pointerV.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        pointerV.y = ((event.clientY - rect.top) / rect.height) * -2 + 1;
        raycaster.setFromCamera(pointerV, currentCamera());
      };
      const pickPropIndex = (event: PointerEvent) => {
        castFromEvent(event);
        for (const hit of raycaster.intersectObjects(propGroup.children, true)) {
          let cursor: any = hit.object;
          while (cursor && cursor.userData.index === undefined) cursor = cursor.parent;
          if (cursor) return cursor.userData.index as number;
        }
        return null;
      };
      const pickFigureId = (event: PointerEvent) => {
        castFromEvent(event);
        for (const hit of raycaster.intersectObjects(group.children, true)) {
          let cursor: any = hit.object;
          while (cursor && !cursor.userData.entityId) cursor = cursor.parent;
          if (cursor?.userData.entityId) return cursor.userData.entityId as string;
        }
        return null;
      };
      const round1 = (v: number) => Math.round(v * 10) / 10;
      const onPointerDown = (event: PointerEvent) => {
        if ((propGizmo as any).axis) return;
        const pi = pickPropIndex(event);
        if (pi !== null && pi !== undefined) {
          setSelectedPropIndex(pi);
          propDragIndex = pi;
          attachPropGizmo(pi);
          controls.enabled = false;
          try { renderer.domElement.setPointerCapture(event.pointerId); } catch { /* optional */ }
          return;
        }
        const fid = pickFigureId(event);
        if (fid) {
          const idx = (draftRef.current?.characters || []).findIndex(c => c.entityId === fid);
          if (idx >= 0) focusCharRef.current(idx);
        }
      };
      const onPointerMove = (event: PointerEvent) => {
        if (propDragIndex === null || (propGizmo as any).dragging) return;
        castFromEvent(event);
        if (raycaster.ray.intersectPlane(groundPlane, hitPoint)) {
          const top = findPropTop(propDragIndex);
          if (top) top.position.set(Math.max(-14, Math.min(14, hitPoint.x)), 0, Math.max(-14, Math.min(14, hitPoint.z)));
        }
      };
      const onPointerUp = () => {
        if (propDragIndex === null) return;
        const top = findPropTop(propDragIndex);
        if (top) propCommitRef.current(propDragIndex, round1(top.position.x), round1(top.position.z));
        propDragIndex = null;
        controls.enabled = true;
      };
      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      renderer.domElement.addEventListener('pointermove', onPointerMove);
      renderer.domElement.addEventListener('pointerup', onPointerUp);

      const resize = () => {
        if (!mount.clientWidth || !mount.clientHeight) return;
        renderer.setSize(mount.clientWidth, mount.clientHeight);
        camera.aspect = mount.clientWidth / mount.clientHeight;
        camera.updateProjectionMatrix();
        sceneRef.current?.applyCamera?.();
        if (reducedMotion) renderOnce();
      };
      const observer = new ResizeObserver(resize);
      observer.observe(mount);
      cleanup = () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('pointermove', onPointerMove);
        renderer.domElement.removeEventListener('pointerup', onPointerUp);
        try { plc.dispose?.(); } catch { /* already gone */ }
        try { propGizmo.detach(); propGizmo.dispose?.(); } catch { /* already gone */ }
        unwatchVisibility();
        if (reducedMotion) controls.removeEventListener('change', renderOnce);
        unwatchContext();
        cancelAnimationFrame(raf);
        if (sceneRef.current?.scene) disposeObjectTree(sceneRef.current.scene);
        observer.disconnect();
        controls.dispose();
        renderer.dispose();
        mount.removeChild(renderer.domElement);
        sceneRef.current = null;
      };
    })();
    return () => { disposed = true; cleanup?.(); };
  }, [syncViewport, applyCamera]);

  const act = async (fn: () => Promise<void>) => {
    setBusy('…');
    try { await fn(); } catch (error: any) { toast(error?.message || 'Something went wrong.', 'error'); }
    setBusy('');
  };

  const chooseScene = (id: string) => {
    const found = scenes.find(s => s.id === id);
    if (!found) return;
    setScene(found);
    setDraft(structuredClone(found));
    figureSigs.current.clear();
    shotPlaybackRef.current = { playing: false, elapsed: 0 }; setShotPlaying(false); setShotTime(0); if (sceneRef.current) sceneRef.current.shotOverride = null;
  };

  const createFromTemplate = () => act(async () => {
    if (!tplId) return;
    const result: any = await api(`/novels/${story.id}/scenes3d/from-template`, {
      method: 'POST',
      body: JSON.stringify({ branchId: story.branchId, templateId: tplId, name: tplName.trim() || undefined, characterIds: tplCharacters, chapterId: tplChapter || null }),
    });
    const created: Scene = result.scene;
    setScenes(current => [created, ...current]);
    setScene(created);
    setDraft(structuredClone(created));
    figureSigs.current.clear();
    shotPlaybackRef.current = { playing: false, elapsed: 0 }; setShotPlaying(false); setShotTime(0); if (sceneRef.current) sceneRef.current.shotOverride = null;
    toast('Scene composed from template.');
  });

  const patchDraft = (patch: Partial<Scene>) => setDraft(current => (current ? { ...current, ...patch } : current));

  const setCameraPreset = (preset: string) => {
    if (!draft) return;
    patchDraft({ camera: { ...(draft.camera || { preset: 'wide', azimuth: 35, elevation: 18, distance: 11, focusIndex: 0 }), preset, ...(PRESET_DEFAULTS[preset] || {}) } });
  };

  const saveScene = () => act(async () => {
    if (!draft) return;
    const result: any = await api(`/novels/${story.id}/scenes3d/${draft.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        branchId: story.branchId,
        name: draft.name,
        chapterId: draft.chapterId || null,
        lighting: draft.lighting,
        transition: draft.transition || 'cut',
        camera: draft.camera,
        characters: draft.characters,
        objects: draft.objects,
        dialogue: draft.dialogue,
        shots: draft.shots || [],
        lightingRig: draft.lightingRig || rigFromLighting(draft.lighting),
      }),
    });
    setScene(result.scene);
    setDraft(structuredClone(result.scene));
    setScenes(current => current.map(s => (s.id === result.scene.id ? result.scene : s)));
    toast('Scene saved.');
  });

  const duplicateScene = () => act(async () => {
    if (!draft) return;
    const result: any = await api(`/novels/${story.id}/scenes3d`, {
      method: 'POST',
      body: JSON.stringify({
        branchId: story.branchId,
        name: `${draft.name} copy`,
        chapterId: draft.chapterId || null,
        mangaProjectId: draft.mangaProjectId || null,
        lighting: draft.lighting,
        transition: draft.transition || 'cut',
        camera: draft.camera,
        characters: draft.characters,
        objects: draft.objects,
        dialogue: draft.dialogue,
        shots: draft.shots || [],
        lightingRig: draft.lightingRig || rigFromLighting(draft.lighting),
      }),
    });
    if (result.scene) { setScene(result.scene); setDraft(structuredClone(result.scene)); }
    else { const list = await loadScenes(); if (list[0]) { setScene(list[0]); setDraft(structuredClone(list[0])); } }
    toast('Scene duplicated.');
  });

  const deleteScene = () => act(async () => {
    if (!draft) return;
    if (!confirm(`Delete scene “${draft.name}”?`)) return;
    await api(`/novels/${story.id}/scenes3d/${draft.id}`, { method: 'DELETE', body: JSON.stringify({ branchId: story.branchId }) });
    const list = await loadScenes();
    if (list[0]) { setScene(list[0]); setDraft(structuredClone(list[0])); } else { setScene(null); setDraft(null); }
    toast('Scene deleted.');
  });

  const updateCharacter = (index: number, patch: Partial<SceneCharacter>) => {
    if (!draft) return;
    patchDraft({ characters: draft.characters.map((c, i) => (i === index ? { ...c, ...patch } : c)) });
  };

  const updateObject = (index: number, patch: Partial<SceneObject>) => {
    if (!draft) return;
    patchDraft({ objects: draft.objects.map((o, i) => (i === index ? { ...o, ...patch } : o)) });
  };

  const updateLine = (index: number, patch: Partial<DialogueLine>) => {
    if (!draft) return;
    patchDraft({ dialogue: draft.dialogue.map((l, i) => (i === index ? { ...l, ...patch } : l)) });
  };

  const totalSeconds = (draft?.dialogue || []).reduce((sum, l) => sum + (Number(l.seconds) || 0), 0);
  const shotsOf = (d: Scene | null) => d?.shots || [];
  const totalShotSeconds = shotsOf(draft).reduce((sum, s) => sum + (Number(s.duration) || 0), 0);

  const updateRig = (patch: Partial<LightingRig>) => {
    if (!draft) return;
    const rig = { ...DEFAULT_RIG, ...(draft.lightingRig || rigFromLighting(draft.lighting)), ...patch };
    patchDraft({ lightingRig: rig });
  };
  const currentRig = (): LightingRig => (draft?.lightingRig ? { ...DEFAULT_RIG, ...draft.lightingRig } : rigFromLighting(draft?.lighting || 'stage'));

  const updateShot = (index: number, patch: Partial<SceneShot>) => {
    if (!draft) return;
    patchDraft({ shots: shotsOf(draft).map((s, i) => (i === index ? { ...s, ...patch } : s)) });
  };
  const addShot = () => {
    if (!draft) return;
    const shots = shotsOf(draft);
    const shot: SceneShot = {
      id: `shot-${Date.now()}-${shots.length}`,
      name: `Shot ${shots.length + 1}`,
      duration: 4,
      transition: 'cut',
      camera: { ...(draft.camera as SceneCamera), preset: 'custom' },
    };
    patchDraft({ shots: [...shots, shot] });
    toast(`“${shot.name}” added from the current camera.`);
  };
  const removeShot = (index: number) => {
    if (!draft) return;
    patchDraft({ shots: shotsOf(draft).filter((_, i) => i !== index) });
  };
  const moveShot = (index: number, dir: number) => {
    if (!draft) return;
    const shots = [...shotsOf(draft)];
    const target = index + dir;
    if (target < 0 || target >= shots.length) return;
    const [moved] = shots.splice(index, 1);
    shots.splice(target, 0, moved);
    patchDraft({ shots });
  };
  const duplicateShot = (index: number) => {
    if (!draft) return;
    const shots = [...shotsOf(draft)];
    const src = shots[index];
    if (!src) return;
    shots.splice(index + 1, 0, { ...structuredClone(src), id: `shot-${Date.now()}-copy`, name: `${src.name} copy` });
    patchDraft({ shots });
  };
  const applyShot = (index: number) => {
    const shot = shotsOf(draft)[index];
    if (!shot) return;
    shotPlaybackRef.current.playing = false;
    setShotPlaying(false);
    if (sceneRef.current) sceneRef.current.shotOverride = null;
    patchDraft({ camera: { ...shot.camera } });
    toast(`“${shot.name}” camera applied.`);
  };
  const toggleShotPlayback = () => {
    const shots = shotsOf(draftRef.current);
    const total = shots.reduce((sum, s) => sum + (Number(s.duration) || 0), 0);
    if (!total) return;
    const playback = shotPlaybackRef.current;
    if (playback.playing) {
      playback.playing = false;
      setShotPlaying(false);
    } else {
      if (playback.elapsed >= total) playback.elapsed = 0;
      playback.playing = true;
      setShotPlaying(true);
    }
  };
  const scrubShot = (value: number) => {
    const shots = shotsOf(draftRef.current);
    shotPlaybackRef.current = { playing: false, elapsed: value };
    setShotPlaying(false);
    setShotTime(value);
    if (sceneRef.current) sceneRef.current.shotOverride = shotParamsAt(shots, value);
    applyCamera();
  };
  const stopShots = () => {
    shotPlaybackRef.current = { playing: false, elapsed: 0 };
    setShotPlaying(false);
    setShotTime(0);
    if (sceneRef.current) sceneRef.current.shotOverride = null;
    applyCamera();
  };

  return (
    <>
      <PageHeading eyebrow="PHASE 2 · CINEMATIC SCENE COMPOSER" title="Cinematic scene composer" description="Stage a scene in 3D before you write or draw it: place characters (wearing their saved 3D designs), set the camera and lighting, and lay down dialogue with timings for manga or animatic panels." />
      <div className="studio3d-layout">
        <section className="card studio3d-main">
          <div className="studio3d-toolbar">
            <Field label="Scene"><select value={draft?.id || ''} onChange={e => chooseScene(e.target.value)} aria-label="Choose scene">{scenes.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            <div className="chip-row" role="group" aria-label="Camera presets">
              {CAMERA_PRESETS.slice(0, 7).map(p => (
                <button key={p} type="button" className={`chip ${draft?.camera?.preset === p ? 'chip-active' : ''}`} onClick={() => setCameraPreset(p)} aria-pressed={draft?.camera?.preset === p}>{p}</button>
              ))}
            </div>
          </div>
          <div className="scene-frame">
            <div ref={mountRef} className="scene-viewport" role="img" aria-label="3D cinematic scene preview with placed characters and props. Drag to orbit freely." />
            {aspect !== 'none' && <>
              <div className={`aspect-bar aspect-bar-top aspect-${aspect === '16:9' ? '169' : '239'}`} aria-hidden="true" />
              <div className={`aspect-bar aspect-bar-bottom aspect-${aspect === '16:9' ? '169' : '239'}`} aria-hidden="true" />
            </>}
          </div>
          <div className="studio3d-toolbar">
            <div className="chip-row" role="group" aria-label="Aspect guide overlay">
              {(['none', '16:9', '2.39:1'] as const).map(a => (
                <button key={a} type="button" className={`chip ${aspect === a ? 'chip-active' : ''}`} onClick={() => setAspect(a)} aria-pressed={aspect === a}>{a === 'none' ? 'No guide' : a}</button>
              ))}
            </div>
            {draft && <Badge tone="neutral">Dialogue ≈ {totalSeconds.toFixed(1)}s</Badge>}
            {draft?.chapterId && <Badge tone="neutral">Linked to chapter</Badge>}
            {draft?.panelId && <Badge tone="purple">Linked to a manga panel</Badge>}
          </div>
          {scenes.length === 0 && <p className="muted">No scenes yet — compose one from a template on the right.</p>}
        </section>

        <aside className="studio3d-side">
          <section className="card">
            <h3><Clapperboard size={15} /> New scene from template</h3>
            <Field label="Template"><select value={tplId} onChange={e => setTplId(e.target.value)}><option value="">Choose a template…</option>{templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
            {tplId && <p className="muted small">{templates.find(t => t.id === tplId)?.description}</p>}
            <Field label="Scene name"><input value={tplName} onChange={e => setTplName(e.target.value)} placeholder="Reunion at the tavern" /></Field>
            <Field label="Link to chapter"><select value={tplChapter} onChange={e => setTplChapter(e.target.value)}><option value="">None</option>{story.data.chapters.map(ch => <option key={ch.id} value={ch.id}>Ch {ch.number} · {ch.title}</option>)}</select></Field>
            <Field label="Characters in scene"><span className="check-grid">{characters.map(c => (
              <label key={c.id} className="check-row"><input type="checkbox" checked={tplCharacters.includes(c.id)} onChange={e => setTplCharacters(e.target.checked ? [...tplCharacters, c.id] : tplCharacters.filter(x => x !== c.id))} />{c.name}</label>
            ))}</span></Field>
            <Button icon={Plus} variant="primary" onClick={createFromTemplate} disabled={!tplId || Boolean(busy)}>Compose scene</Button>
          </section>

          {draft && (
            <>
              <section className="card">
                <h3>Scene settings</h3>
                <Field label="Name"><input value={draft.name} onChange={e => patchDraft({ name: e.target.value })} /></Field>
                <div className="field-grid-2">
                  <Field label="Lighting"><select value={draft.lighting} onChange={e => patchDraft({ lighting: e.target.value })}>{LIGHTINGS.map(l => <option key={l} value={l}>{l}</option>)}</select></Field>
                  <Field label="Transition"><select value={draft.transition || 'cut'} onChange={e => patchDraft({ transition: e.target.value })}>{TRANSITIONS.map(t => <option key={t} value={t}>{t}</option>)}</select></Field>
                </div>
                <Field label="Linked chapter"><select value={draft.chapterId || ''} onChange={e => patchDraft({ chapterId: e.target.value || null })}><option value="">None</option>{story.data.chapters.map(ch => <option key={ch.id} value={ch.id}>Ch {ch.number} · {ch.title}</option>)}</select></Field>
                <Field label="Camera focus character"><select value={draft.camera?.focusIndex ?? 0} onChange={e => patchDraft({ camera: { ...draft.camera, focusIndex: Number(e.target.value) } })}>{draft.characters.map((c, i) => <option key={c.entityId} value={i}>{nameOf(c.entityId)}</option>)}</select></Field>
                <div className="field-grid-2">
                  <Field label="Camera mode"><select value={draft.camera?.mode || 'orbit'} onChange={e => patchDraft({ camera: { ...draft.camera, mode: e.target.value } })}>{CAMERA_MODES.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select></Field>
                  <Field label={`Field of view · ${Math.round(draft.camera?.fov || 50)}°`}><input type="range" min={20} max={90} step={1} value={draft.camera?.fov || 50} onChange={e => patchDraft({ camera: { ...draft.camera, fov: Number(e.target.value), preset: 'custom' } })} /></Field>
                </div>
                {(draft.camera?.mode || 'orbit') === 'first-person' && (
                  <div className="button-row">
                    <Button icon={Camera} onClick={() => sceneRef.current?.plc?.lock()}>Enter first-person view</Button>
                    <span className="muted small">WASD to move, mouse to look, Esc to exit.</span>
                  </div>
                )}
                {(draft.camera?.mode || 'orbit') === 'cinematic' && <p className="muted small">Cinematic mode slowly drifts the azimuth around the focus character.</p>}
                <h4>Lighting rig</h4>
                <div className="field-grid-2">
                  <Field label={`Key light · ${Number(currentRig().key).toFixed(1)}`}><input type="range" min={0} max={4} step={0.1} value={currentRig().key} onChange={e => updateRig({ key: Number(e.target.value) })} /></Field>
                  <Field label={`Fill light · ${Number(currentRig().fill).toFixed(1)}`}><input type="range" min={0} max={3} step={0.1} value={currentRig().fill} onChange={e => updateRig({ fill: Number(e.target.value) })} /></Field>
                  <Field label={`Rim light · ${Number(currentRig().rim).toFixed(1)}`}><input type="range" min={0} max={4} step={0.1} value={currentRig().rim} onChange={e => updateRig({ rim: Number(e.target.value) })} /></Field>
                  <Field label={`Spotlight · ${Number(currentRig().spot).toFixed(1)}`}><input type="range" min={0} max={5} step={0.1} value={currentRig().spot} aria-label="Spotlight intensity" onChange={e => updateRig({ spot: Number(e.target.value) })} /></Field>
                  <Field label={`Exposure · ${Number(currentRig().exposure).toFixed(2)}`}><input type="range" min={0.4} max={2} step={0.05} value={currentRig().exposure} onChange={e => updateRig({ exposure: Number(e.target.value) })} /></Field>
                  <Field label="Colour grade"><select value={currentRig().grade} onChange={e => updateRig({ grade: e.target.value })}>{Object.entries(GRADES).map(([id, g]) => <option key={id} value={id}>{g.label}</option>)}</select></Field>
                </div>
                <div className="field-grid-2">
                  <Field label={`Azimuth · ${draft.camera?.azimuth ?? 0}°`}><input type="range" min={-180} max={180} value={draft.camera?.azimuth ?? 0} onChange={e => patchDraft({ camera: { ...draft.camera, azimuth: Number(e.target.value), preset: 'custom' } })} /></Field>
                  <Field label={`Elevation · ${draft.camera?.elevation ?? 0}°`}><input type="range" min={2} max={80} value={draft.camera?.elevation ?? 0} onChange={e => patchDraft({ camera: { ...draft.camera, elevation: Number(e.target.value), preset: 'custom' } })} /></Field>
                  <Field label={`Distance · ${draft.camera?.distance ?? 8}m`}><input type="range" min={1} max={25} step={0.5} value={draft.camera?.distance ?? 8} onChange={e => patchDraft({ camera: { ...draft.camera, distance: Number(e.target.value), preset: 'custom' } })} /></Field>
                </div>
                <div className="button-row">
                  <Button icon={Save} variant="primary" onClick={saveScene} disabled={Boolean(busy)}>Save scene</Button>
                  <Button icon={Copy} onClick={duplicateScene} disabled={Boolean(busy)}>Duplicate</Button>
                  <Button icon={Trash2} variant="danger" onClick={deleteScene}>Delete</Button>
                </div>
                {draft.mangaProjectId && <p className="muted small">Linked to a manga project — saving keeps that link; panel links are managed in Visual Studio.</p>}
              </section>

              <section className="card">
                <h3>Cast blocking</h3>
                {draft.characters.map((entry, i) => (
                  <div key={entry.entityId} className="scene-cast-row">
                    <strong>{nameOf(entry.entityId)}</strong>
                    <label className="check-row"><input type="checkbox" checked={Boolean(entry.hidden)} onChange={e => updateCharacter(i, { hidden: e.target.checked })} aria-label={`Hide ${nameOf(entry.entityId)} in scene`} /> Hidden</label>
                    <div className="field-grid-2">
                      <Field label="X"><input type="number" step={0.5} value={entry.x} onChange={e => updateCharacter(i, { x: Number(e.target.value) })} /></Field>
                      <Field label="Z"><input type="number" step={0.5} value={entry.z} onChange={e => updateCharacter(i, { z: Number(e.target.value) })} /></Field>
                      <Field label={`Facing · ${entry.rotY}°`}><input type="range" min={-180} max={180} value={entry.rotY} onChange={e => updateCharacter(i, { rotY: Number(e.target.value) })} /></Field>
                      <Field label="Pose"><select value={entry.pose} onChange={e => updateCharacter(i, { pose: e.target.value })}>{POSES.map(p => <option key={p} value={p}>{p}</option>)}</select></Field>
                      <Field label="Expression"><select value={entry.expression} onChange={e => updateCharacter(i, { expression: e.target.value })}>{EXPRESSIONS.map(p => <option key={p} value={p}>{p}</option>)}</select></Field>
                    </div>
                  </div>
                ))}
                <h3>Props</h3>
                {selectedPropIndex !== null && draft.objects[selectedPropIndex] && (
                  <p className="muted small">Selected prop “{draft.objects[selectedPropIndex].label}” — drag it in the viewport or use its move gizmo; changes save with the scene.</p>
                )}
                {draft.objects.map((obj, i) => (
                  <div key={i} className="scene-cast-row">
                    <strong>{obj.label}</strong> <span className="muted small">({obj.kind})</span>
                    <label className="check-row"><input type="checkbox" checked={Boolean(obj.hidden)} onChange={e => updateObject(i, { hidden: e.target.checked })} aria-label={`Hide ${obj.label} in scene`} /> Hidden</label>
                    <div className="field-grid-2">
                      <Field label="X"><input type="number" step={0.5} value={obj.x} onChange={e => updateObject(i, { x: Number(e.target.value) })} /></Field>
                      <Field label="Z"><input type="number" step={0.5} value={obj.z} onChange={e => updateObject(i, { z: Number(e.target.value) })} /></Field>
                      <Field label={`Rotation · ${obj.rotY || 0}°`}><input type="range" min={-180} max={180} value={obj.rotY || 0} onChange={e => updateObject(i, { rotY: Number(e.target.value) })} /></Field>
                      <Field label="Material"><select value={obj.material || 'matte'} onChange={e => updateObject(i, { material: e.target.value })}><option value="matte">Matte</option><option value="satin">Satin</option><option value="glossy">Glossy</option><option value="metallic">Metallic</option></select></Field>
                    </div>
                  </div>
                ))}
                {draft.objects.length === 0 && <p className="muted small">No props in this scene.</p>}
              </section>

              <section className="card">
                <h3><Clapperboard size={15} /> Camera shots</h3>
                <p className="muted small">Keyframe the current camera into shots, then play or scrub the sequence — azimuth, elevation, distance, FOV and focus interpolate between shots.</p>
                {shotsOf(draft).map((shot, i) => (
                  <div key={shot.id} className="scene-cast-row">
                    <div className="field-grid-2">
                      <Field label={`Shot ${i + 1} name`}><input value={shot.name} aria-label={`Shot ${i + 1} name`} onChange={e => updateShot(i, { name: e.target.value })} /></Field>
                      <Field label={`Duration · ${shot.duration}s`}><input type="number" min={0.5} max={30} step={0.5} value={shot.duration} aria-label={`Shot ${i + 1} duration`} onChange={e => updateShot(i, { duration: Number(e.target.value) })} /></Field>
                    </div>
                    <div className="field-grid-2">
                      <Field label="Transition"><select value={shot.transition || 'cut'} aria-label={`Shot ${i + 1} transition`} onChange={e => updateShot(i, { transition: e.target.value })}>{TRANSITIONS.map(t => <option key={t} value={t}>{t}</option>)}</select></Field>
                      <Field label="Camera"><span className="muted small">{shot.camera?.preset || 'custom'} · az {Math.round(shot.camera?.azimuth || 0)}° · el {Math.round(shot.camera?.elevation || 0)}° · {Number(shot.camera?.distance || 0).toFixed(1)}m · fov {Math.round(shot.camera?.fov || 50)}°</span></Field>
                    </div>
                    <div className="button-row tight">
                      <Button onClick={() => applyShot(i)} aria-label={`Apply shot ${i + 1}`}>Apply</Button>
                      <Button onClick={() => moveShot(i, -1)} disabled={i === 0} aria-label={`Move shot ${i + 1} earlier`}>↑</Button>
                      <Button onClick={() => moveShot(i, 1)} disabled={i === shotsOf(draft).length - 1} aria-label={`Move shot ${i + 1} later`}>↓</Button>
                      <Button onClick={() => duplicateShot(i)} aria-label={`Duplicate shot ${i + 1}`}>Copy</Button>
                      <Button icon={Trash2} variant="danger" onClick={() => removeShot(i)} aria-label={`Delete shot ${i + 1}`}>Delete</Button>
                    </div>
                  </div>
                ))}
                {shotsOf(draft).length === 0 && <p className="muted small">No shots yet — frame the camera, then add one.</p>}
                <div className="button-row">
                  <Button icon={Plus} onClick={addShot}>Add shot from current camera</Button>
                  <Button onClick={toggleShotPlayback} disabled={!shotsOf(draft).length}>{shotPlaying ? 'Pause shots' : 'Play shots'}</Button>
                  <Button onClick={stopShots} disabled={!shotsOf(draft).length}>Stop shots</Button>
                </div>
                {shotsOf(draft).length > 0 && (
                  <Field label={`Shot timeline · ${shotTime.toFixed(1)}s / ${totalShotSeconds.toFixed(1)}s`}>
                    <input type="range" min={0} max={totalShotSeconds} step={0.1} value={Math.min(shotTime, totalShotSeconds)} aria-label="Shot timeline scrubber" onChange={e => scrubShot(Number(e.target.value))} />
                  </Field>
                )}
                <p className="muted small">Shot transitions are stored for animatic planning; preview playback always interpolates smoothly between consecutive shots.</p>
              </section>

              <section className="card">
                <h3><MessageSquarePlus size={15} /> Dialogue</h3>
                {draft.dialogue.map((line, i) => (
                  <div key={i} className="dialogue-row">
                    <select value={line.characterId || ''} onChange={e => updateLine(i, { characterId: e.target.value || null })} aria-label={`Line ${i + 1} speaker`}>
                      <option value="">Narration</option>
                      {draft.characters.map(c => <option key={c.entityId} value={c.entityId}>{nameOf(c.entityId)}</option>)}
                    </select>
                    <input value={line.text} onChange={e => updateLine(i, { text: e.target.value })} placeholder="Dialogue line…" aria-label={`Line ${i + 1} text`} />
                    <input type="number" min={0.5} max={60} step={0.5} value={line.seconds} onChange={e => updateLine(i, { seconds: Number(e.target.value) })} aria-label={`Line ${i + 1} seconds`} />
                    <Button icon={Trash2} variant="danger" onClick={() => patchDraft({ dialogue: draft.dialogue.filter((_, x) => x !== i) })}>Remove line {i + 1}</Button>
                  </div>
                ))}
                <Button icon={Plus} onClick={() => patchDraft({ dialogue: [...draft.dialogue, { characterId: draft.characters[0]?.entityId || null, text: '', seconds: 2.5 }] })}>Add line</Button>
                <p className="muted small">Timings are planning aids for panels and animatics — this composer stages scenes; it does not render video.</p>
              </section>
            </>
          )}
        </aside>
      </div>
    </>
  );
}
