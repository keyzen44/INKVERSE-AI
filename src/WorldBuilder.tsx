import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Camera, Copy, Download, Lock, Magnet, Map as MapIcon, Mountain, Plus, Redo2, RotateCcw, Save, Trash2, Undo2, Unlock, Upload } from 'lucide-react';
import { api } from './api';
import { useApp } from './context';
import { Badge, Button, Field, PageHeading } from './ui';
import { buildKindMesh, makeLabel, shade } from './figure3d';
import { profileBudget, watchContextLoss, watchVisibility } from './perf3d';

interface WorldObject {
  id: string; kind: string; name: string; description: string; entityId: string | null;
  chapterId: string | null; x: number; z: number; rotY: number; scale: number;
  color: string | null; connections: string[];
}
interface WorldSettings { sky: string; fog: boolean; grid: boolean; mountainCount: number; forestCount: number; waterLevel: number; }
interface SavedState { id: string; name: string; savedAt?: string; at?: string; }
interface World {
  id: string; name: string; description: string; settings: WorldSettings;
  objects: WorldObject[]; states?: SavedState[]; updatedAt?: string;
}

const SKIES: Record<string, { bg: string; ground: string; label: string }> = {
  day: { bg: '#8fb8d8', ground: '#4e6e4e', label: 'Day' },
  dusk: { bg: '#43355e', ground: '#3c4a42', label: 'Dusk' },
  night: { bg: '#0b1026', ground: '#232b33', label: 'Night' },
  dawn: { bg: '#b98a6d', ground: '#5a5148', label: 'Dawn' },
};
const KINDS = ['location', 'building', 'mountain', 'forest', 'river', 'ocean', 'landmark', 'custom'];
const snapshotOfWorld = (w: any) => (w ? JSON.parse(JSON.stringify({ objects: w.objects || [], settings: w.settings || {} })) : null);

/** Dispose GPU resources before replacing generated scene graphs. Group.clear() only detaches nodes; it does not release geometries, materials or textures. */
function disposeObjectTree(root: any) {
  root.traverse((node: any) => {
    node.geometry?.dispose?.();
    const materials = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if ((value as any)?.isTexture) (value as any).dispose?.();
      }
      material.dispose?.();
    }
  });
  root.clear();
}

function seeded(seedText: string) {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i++) { h ^= seedText.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => { h = Math.imul(h ^ (h >>> 15), h | 1); h ^= h + Math.imul(h ^ (h >>> 7), h | 61); return ((h ^ (h >>> 14)) >>> 0) / 4294967296; };
}

export default function WorldBuilderPage() {
  const { story, toast } = useApp();
  const [worlds, setWorlds] = useState<World[]>([]);
  const [world, setWorld] = useState<World | null>(null);
  const [states, setStates] = useState<SavedState[]>([]);
  const [newWorldName, setNewWorldName] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragEnabled, setDragEnabled] = useState(true);
  const [settingsDraft, setSettingsDraft] = useState<WorldSettings | null>(null);
  const [objectDraft, setObjectDraft] = useState<WorldObject | null>(null);
  const [connectTarget, setConnectTarget] = useState('');
  const [newKind, setNewKind] = useState('location');
  const [newName, setNewName] = useState('');
  const [stateName, setStateName] = useState('');
  const [busy, setBusy] = useState('');
  const [viewMode, setViewMode] = useState<'3d' | 'plan'>('3d');
  const [past, setPast] = useState<any[]>([]);
  const [future, setFuture] = useState<any[]>([]);
  const [planDrag, setPlanDrag] = useState<{ id: string; x: number; z: number } | null>(null);

  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<any>(null);
  const worldRef = useRef<World | null>(null);
  worldRef.current = world;
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedId;
  const dragEnabledRef = useRef(true);
  dragEnabledRef.current = dragEnabled;
  const draggingRef = useRef<{ id: string; moved: boolean; snapshot?: any } | null>(null);
  const [snapEnabled, setSnapEnabled] = useState(false);
  const snapRef = useRef(false);
  snapRef.current = snapEnabled;
  const worldImportRef = useRef<HTMLInputElement | null>(null);
  const cameraTweenRef = useRef(0);
  const pushHistoryRef = useRef<(snap?: any) => void>(() => undefined);
  const loadedWorldIdRef = useRef<string | null>(null);

  const branchQuery = `?branchId=${story.branchId}`;
  const branchBody = { branchId: story.branchId };

  const loadWorlds = useCallback(async () => {
    const result = await api<{ worlds: World[] }>(`/novels/${story.id}/worlds3d${branchQuery}`);
    setWorlds(result.worlds || []);
    return result.worlds || [];
  }, [story.id, story.branchId]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadWorld = useCallback(async (id: string) => {
    const result: any = await api(`/novels/${story.id}/worlds3d/${id}${branchQuery}`);
    const loaded: World = result.world || result;
    setWorld(loaded);
    setStates(result.states || loaded.states || []);
    setSettingsDraft(loaded.settings || { sky: 'dusk', fog: true, grid: true, mountainCount: 10, forestCount: 24, waterLevel: 30 });
    setSelectedId(null);
    setObjectDraft(null);
    if (loadedWorldIdRef.current !== loaded.id) { loadedWorldIdRef.current = loaded.id; setPast([]); setFuture([]); }
  }, [story.id, story.branchId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void loadWorlds().then(list => { if (list[0]) void loadWorld(list[0].id); }).catch(() => undefined); }, [loadWorlds, loadWorld]);

  // ---- Three.js scene lifecycle ----
  const syncScene = useCallback((THREE: any, scene: any, current: World) => {
    const refs = sceneRef.current;
    if (!refs) return;
    const settings = current.settings || { sky: 'dusk', fog: true, grid: true, mountainCount: 10, forestCount: 24, waterLevel: 30 };
    const sky = SKIES[settings.sky] || SKIES.dusk;
    scene.background = new THREE.Color(sky.bg);
    scene.fog = settings.fog ? new THREE.Fog(sky.bg, 26, 78) : null;

    // Environment group
    disposeObjectTree(refs.envGroup);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(36, 48), new THREE.MeshStandardMaterial({ color: sky.ground, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = profileBudget().shadows;
    refs.envGroup.add(ground);
    const grid = new THREE.GridHelper(72, 36, 0x9fb4c8, 0x5a6b7d);
    (grid.material as any).transparent = true; (grid.material as any).opacity = 0.35;
    grid.position.y = 0.02;
    grid.visible = Boolean(settings.grid);
    refs.envGroup.add(grid);
    const water = new THREE.Mesh(
      new THREE.CircleGeometry(35, 48),
      new THREE.MeshStandardMaterial({ color: '#2f6fb8', roughness: 0.15, metalness: 0.25, transparent: true, opacity: 0.55 }),
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = -0.45 + (Number(settings.waterLevel) || 30) / 100 * 1.1;
    refs.envGroup.add(water);

    const rand = seeded(current.id);
    for (let i = 0; i < (settings.mountainCount || 0); i++) {
      const angle = rand() * Math.PI * 2;
      const radius = 40 + rand() * 16;
      const m = buildKindMesh(THREE, 'mountain', null, 1.6 + rand() * 2.4);
      m.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
      m.rotation.y = rand() * Math.PI;
      m.traverse((child: any) => { if (child.isMesh) { child.castShadow = profileBudget().shadows; child.receiveShadow = profileBudget().shadows; } });
      refs.envGroup.add(m);
    }
    for (let i = 0; i < (settings.forestCount || 0); i++) {
      const angle = rand() * Math.PI * 2;
      const radius = 5 + rand() * 27;
      const t = buildKindMesh(THREE, 'forest', null, 0.8 + rand() * 0.9);
      t.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
      t.traverse((child: any) => { if (child.isMesh) { child.castShadow = profileBudget().shadows; child.receiveShadow = profileBudget().shadows; } });
      refs.envGroup.add(t);
    }

    // Objects + connection paths
    disposeObjectTree(refs.objectGroup);
    const byId = new Map((current.objects || []).map(o => [o.id, o]));
    for (const obj of current.objects || []) {
      const mesh = buildKindMesh(THREE, obj.kind, obj.color, obj.scale || 1);
      mesh.position.set(obj.x, 0, obj.z);
      mesh.rotation.y = ((obj.rotY || 0) * Math.PI) / 180;
      mesh.traverse((child: any) => { child.userData.objectId = obj.id; if (child.isMesh) { child.castShadow = profileBudget().shadows; child.receiveShadow = profileBudget().shadows; } });
      const label = makeLabel(THREE, obj.name);
      label.position.y = 2.6 * (obj.scale || 1);
      label.traverse((child: any) => { child.userData.objectId = obj.id; });
      mesh.add(label);
      refs.objectGroup.add(mesh);
    }
    const lineMat = new THREE.LineBasicMaterial({ color: 0x60dfbd, transparent: true, opacity: 0.75 });
    for (const obj of current.objects || []) {
      for (const targetId of obj.connections || []) {
        const target = byId.get(targetId);
        if (!target) continue;
        const curve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(obj.x, 1.1, obj.z),
          new THREE.Vector3((obj.x + target.x) / 2, 2.6, (obj.z + target.z) / 2),
          new THREE.Vector3(target.x, 1.1, target.z),
        );
        const geo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(24));
        refs.objectGroup.add(new THREE.Line(geo, lineMat));
      }
      void obj;
    }
    refs.applySelection?.();
  }, []);

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    (async () => {
      const THREE = await import('three');
      const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
      if (disposed || !mountRef.current) return;
      const mount = mountRef.current;
      const budget = profileBudget();
      const renderer = new THREE.WebGLRenderer({ antialias: budget.pixelRatioCap > 1 });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, budget.pixelRatioCap));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.shadowMap.enabled = budget.shadows;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.setAttribute('role', 'img');
      renderer.domElement.setAttribute('aria-label', 'Interactive 3D world viewport. Drag objects to reposition; use the mouse or touch to orbit and zoom.');
      renderer.domElement.tabIndex = 0;
      renderer.domElement.style.touchAction = 'none';
      renderer.setSize(mount.clientWidth, mount.clientHeight);
      mount.appendChild(renderer.domElement);
      const unwatchContext = watchContextLoss(renderer.domElement, mount, () => sceneRef.current?.renderOnce?.());
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(52, mount.clientWidth / mount.clientHeight, 0.1, 300);
      camera.position.set(16, 13, 20);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.maxPolarAngle = Math.PI * 0.52;
      controls.target.set(0, 1, 0);
      scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a4a3f, 1.05));
      const sun = new THREE.DirectionalLight(0xffffff, 1.6);
      sun.position.set(18, 26, 12);
      sun.castShadow = budget.shadows;
      if (budget.shadows) {
        sun.shadow.mapSize.set(budget.pixelRatioCap > 1.5 ? 2048 : 1024, budget.pixelRatioCap > 1.5 ? 2048 : 1024);
        sun.shadow.camera.left = -48; sun.shadow.camera.right = 48;
        sun.shadow.camera.top = 48; sun.shadow.camera.bottom = -48;
        sun.shadow.camera.near = 1; sun.shadow.camera.far = 100;
        sun.shadow.bias = -0.00015;
        sun.shadow.normalBias = 0.025;
      }
      scene.add(sun);
      const envGroup = new THREE.Group();
      const objectGroup = new THREE.Group();
      scene.add(envGroup, objectGroup);

      const applySelection = () => {
        const sel = selectedRef.current;
        objectGroup.traverse((child: any) => {
          if (child.material && 'emissive' in child.material) {
            const isSel = child.userData.objectId === sel;
            child.material.emissive = new THREE.Color(isSel ? 0x2a6b57 : 0x000000);
          }
        });
      };
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      let viewportVisible = true;
      let raf = 0;
      const renderOnce = () => { controls.update(); renderer.render(scene, camera); };
      const loop = () => {
        if (!viewportVisible) { raf = 0; return; }
        raf = requestAnimationFrame(loop);
        controls.update();
        renderer.render(scene, camera);
      };
      const unwatchVisibility = watchVisibility(mount, visible => {
        viewportVisible = visible;
        if (visible && !reducedMotion && !raf) loop();
        else if (reducedMotion && visible) renderOnce();
      });
      sceneRef.current = { THREE, scene, camera, renderer, controls, envGroup, objectGroup, applySelection, sun, renderOnce };

      const raycaster = new THREE.Raycaster();
      const pointer = new THREE.Vector2();
      const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const hitPoint = new THREE.Vector3();
      const pickObject = (event: PointerEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster.intersectObjects(objectGroup.children, true);
        for (const hit of hits) {
          let cursor: any = hit.object;
          while (cursor && !cursor.userData.objectId) cursor = cursor.parent;
          if (cursor?.userData.objectId) return cursor.userData.objectId as string;
        }
        return null;
      };
      const onPointerDown = (event: PointerEvent) => {
        const id = pickObject(event);
        if (id) {
          setSelectedId(id);
          if (dragEnabledRef.current && event.button === 0) {
            draggingRef.current = { id, moved: false, snapshot: snapshotOfWorld(worldRef.current) };
            controls.enabled = false;
            try { renderer.domElement.setPointerCapture(event.pointerId); } catch { /* capture is optional on older browsers */ }
          }
        }
      };
      const onPointerMove = (event: PointerEvent) => {
        const drag = draggingRef.current;
        if (!drag) return;
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        if (raycaster.ray.intersectPlane(groundPlane, hitPoint)) {
          const clamp = (v: number) => Math.max(-40, Math.min(40, v));
          const mesh = objectGroup.children.find((c: any) => c.userData.objectId === drag.id || c.children?.[0]?.userData.objectId === drag.id);
          const targetMesh = objectGroup.children.find((c: any) => { let found = false; c.traverse((n: any) => { if (n.userData.objectId === drag.id) found = true; }); return found; }) || mesh;
          const snapped = (v: number) => snapRef.current ? Math.round(v / 0.5) * 0.5 : v;
          if (targetMesh) targetMesh.position.set(clamp(snapped(hitPoint.x)), 0, clamp(snapped(hitPoint.z)));
          drag.moved = true;
        }
      };
      const onPointerUp = async (event: PointerEvent) => {
        const drag = draggingRef.current;
        draggingRef.current = null;
        controls.enabled = true;
        if (drag?.moved) {
          pushHistoryRef.current(drag.snapshot);
          const targetMesh = objectGroup.children.find((c: any) => { let found = false; c.traverse((n: any) => { if (n.userData.objectId === drag.id) found = true; }); return found; });
          const current = worldRef.current;
          if (targetMesh && current) {
            const rounded = { x: Math.round(targetMesh.position.x * 10) / 10, z: Math.round(targetMesh.position.z * 10) / 10 };
            try {
              const result: any = await api(`/novels/${story.id}/worlds3d/${current.id}/objects/${drag.id}`, { method: 'PATCH', body: JSON.stringify({ ...branchBody, ...rounded }) });
              const updated = result.world || result.objectWorld || current;
              if (updated?.objects) setWorld(updated); else void loadWorld(current.id);
            } catch { void loadWorld(current.id); }
          }
        } else if (!drag) {
          const id = pickObject(event);
          if (!id) setSelectedId(null);
        }
      };
      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      renderer.domElement.addEventListener('pointermove', onPointerMove);
      const onPointerCancel = () => {
        if (!draggingRef.current) return;
        draggingRef.current = null;
        controls.enabled = true;
        const current = worldRef.current;
        if (current) void loadWorld(current.id);
      };
      renderer.domElement.addEventListener('pointerup', onPointerUp);
      renderer.domElement.addEventListener('pointercancel', onPointerCancel);

      const resize = () => {
        if (!mount.clientWidth || !mount.clientHeight) return;
        renderer.setSize(mount.clientWidth, mount.clientHeight);
        camera.aspect = mount.clientWidth / mount.clientHeight;
        camera.updateProjectionMatrix();
        if (reducedMotion) renderOnce();
      };
      const observer = new ResizeObserver(resize);
      observer.observe(mount);

      if (reducedMotion) {
        // prefers-reduced-motion: no continuous loop — redraw on interaction, resize or layout sync.
        controls.enableDamping = false;
        renderOnce();
        controls.addEventListener('change', renderOnce);
      } else loop();
      if (worldRef.current) syncScene(THREE, scene, worldRef.current);
      cleanup = () => {
        unwatchVisibility();
        unwatchContext();
        cancelAnimationFrame(raf);
        observer.disconnect();
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('pointermove', onPointerMove);
        renderer.domElement.removeEventListener('pointerup', onPointerUp);
        renderer.domElement.removeEventListener('pointercancel', onPointerCancel);
        if (sceneRef.current?.scene) disposeObjectTree(sceneRef.current.scene);
        controls.dispose();
        renderer.dispose();
        mount.removeChild(renderer.domElement);
        sceneRef.current = null;
      };
    })();
    return () => { disposed = true; cleanup?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { applySelectionEffect(); }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps
  function applySelectionEffect() { sceneRef.current?.applySelection?.(); }

  useEffect(() => {
    const refs = sceneRef.current;
    if (refs && world && !draggingRef.current) { syncScene(refs.THREE, refs.scene, world); refs.renderOnce?.(); }
  }, [world, syncScene]);

  useEffect(() => {
    const obj = world?.objects?.find(o => o.id === selectedId) || null;
    setObjectDraft(obj ? { ...obj } : null);
  }, [selectedId, world]);

  const cameraPreset = (name: string) => {
    const refs = sceneRef.current;
    if (!refs) return;
    const { camera, controls } = refs;
    const dest = name === 'top' ? { p: [0.01, 38, 0.01], t: [0, 0, 0] }
      : name === 'ground' ? { p: [0, 1.7, 14], t: [0, 1.4, 0] }
      : { p: [16, 13, 20], t: [0, 1, 0] };
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      cancelAnimationFrame(cameraTweenRef.current);
      camera.position.set(...dest.p); controls.target.set(...dest.t); controls.update();
      return;
    }
    cancelAnimationFrame(cameraTweenRef.current);
    const startPos = camera.position.clone();
    const startTarget = controls.target.clone();
    const endPos = new refs.THREE.Vector3(...dest.p);
    const endTarget = new refs.THREE.Vector3(...dest.t);
    const began = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - began) / 650);
      const e = 1 - Math.pow(1 - t, 3);
      camera.position.lerpVectors(startPos, endPos, e);
      controls.target.lerpVectors(startTarget, endTarget, e);
      controls.update();
      if (t < 1) cameraTweenRef.current = requestAnimationFrame(step);
    };
    cameraTweenRef.current = requestAnimationFrame(step);
  };

  const selected = useMemo(() => world?.objects?.find(o => o.id === selectedId) || null, [world, selectedId]);

  const act = async (parts: () => Promise<void>) => {
    setBusy('…');
    try { await parts(); } catch (error: any) { toast(error?.message || 'Something went wrong.', 'error'); }
    setBusy('');
  };

  const pushHistory = (snap?: any) => {
    const base = snap || snapshotOfWorld(worldRef.current);
    if (!base) return;
    setPast(stack => [...stack.slice(-49), base]);
    setFuture([]);
  };
  pushHistoryRef.current = pushHistory;

  const applyLayout = async (snap: any) => {
    if (!world) return;
    const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}/layout`, {
      method: 'PUT',
      body: JSON.stringify({ ...branchBody, objects: snap.objects || [], ...(snap.settings || {}) }),
    });
    if (result.world) {
      const next: World = result.world;
      setWorld(next);
      setSettingsDraft(next.settings);
      setSelectedId(current => (current && !(next.objects || []).some(o => o.id === current) ? null : current));
    }
  };

  const undo = () => act(async () => {
    if (!world || !past.length) return;
    const target = past[past.length - 1];
    setPast(stack => stack.slice(0, -1));
    setFuture(stack => [...stack.slice(-49), snapshotOfWorld(world)]);
    await applyLayout(target);
    toast('Undone — layout restored to the previous step.');
  });

  const redo = () => act(async () => {
    if (!world || !future.length) return;
    const target = future[future.length - 1];
    setFuture(stack => stack.slice(0, -1));
    setPast(stack => [...stack.slice(-49), snapshotOfWorld(world)]);
    await applyLayout(target);
    toast('Redone.');
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) { event.preventDefault(); void undo(); }
      else if (key === 'y' || (key === 'z' && event.shiftKey)) { event.preventDefault(); void redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const planPos = (obj: WorldObject) => (planDrag && planDrag.id === obj.id ? { x: planDrag.x, z: planDrag.z } : { x: obj.x, z: obj.z });
  const toPlan = (clientX: number, clientY: number, svg: SVGSVGElement) => {
    const rect = svg.getBoundingClientRect();
    const clamp = (v: number) => Math.max(-40, Math.min(40, v));
    const round = (v: number) => Math.round(v * 10) / 10;
    return {
      x: round(clamp(-44 + ((clientX - rect.left) / Math.max(1, rect.width)) * 88)),
      z: round(clamp(-44 + ((clientY - rect.top) / Math.max(1, rect.height)) * 88)),
    };
  };
  const planDown = (obj: WorldObject) => (event: any) => {
    setSelectedId(obj.id);
    if (!dragEnabled) return;
    try { event.currentTarget.ownerSVGElement?.setPointerCapture?.(event.pointerId); } catch { /* svg handlers still track the drag */ }
    draggingRef.current = { id: obj.id, moved: false, snapshot: snapshotOfWorld(worldRef.current) };
    setPlanDrag({ id: obj.id, x: obj.x, z: obj.z });
  };
  const planMove = (event: any) => {
    if (!planDrag || !draggingRef.current) return;
    const pos = toPlan(event.clientX, event.clientY, event.currentTarget as SVGSVGElement);
    if (pos.x !== planDrag.x || pos.z !== planDrag.z) { draggingRef.current.moved = true; setPlanDrag({ ...planDrag, ...pos }); }
  };
  const planUp = () => act(async () => {
    const drag = planDrag;
    const snap = draggingRef.current?.snapshot;
    const moved = Boolean(draggingRef.current?.moved);
    draggingRef.current = null;
    setPlanDrag(null);
    if (!drag || !moved || !world) return;
    if (snap) pushHistory(snap);
    const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}/objects/${drag.id}`, { method: 'PATCH', body: JSON.stringify({ ...branchBody, x: drag.x, z: drag.z }) });
    if (result.world) setWorld(result.world);
    toast('Object moved on the plan.');
  });

  const createWorld = () => act(async () => {
    if (!newWorldName.trim()) return;
    const result: any = await api(`/novels/${story.id}/worlds3d`, { method: 'POST', body: JSON.stringify({ ...branchBody, name: newWorldName.trim() }) });
    setNewWorldName('');
    await loadWorlds();
    if (result.world?.id) await loadWorld(result.world.id);
    toast('World scene created.');
  });

  const saveSettings = () => act(async () => {
    if (!world || !settingsDraft) return;
    pushHistory();
    const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}`, { method: 'PATCH', body: JSON.stringify({ ...branchBody, ...settingsDraft }) });
    if (result.world) setWorld(result.world);
    toast('World settings saved.');
  });

  const addObject = () => act(async () => {
    if (!world || !newName.trim()) return;
    pushHistory();
    const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}/objects`, {
      method: 'POST',
      body: JSON.stringify({ ...branchBody, kind: newKind, name: newName.trim(), x: Math.round((Math.random() * 8 - 4) * 10) / 10, z: Math.round((Math.random() * 8 - 4) * 10) / 10 }),
    });
    setNewName('');
    if (result.world) setWorld(result.world);
    if (result.object?.id) setSelectedId(result.object.id);
    toast('Object placed — drag it into position.');
  });

  const saveObject = () => act(async () => {
    if (!world || !objectDraft) return;
    pushHistory();
    const { id, connections, ...fields } = objectDraft;
    void id; void connections;
    const payload: any = { ...branchBody, ...fields, entityId: fields.entityId || null, chapterId: fields.chapterId || null };
    if (fields.color) payload.color = fields.color; else delete payload.color;
    if (typeof payload.description !== 'string') delete payload.description;
    const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}/objects/${objectDraft.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
    if (result.world) setWorld(result.world);
    toast('Object saved.');
  });

  const duplicateObject = () => act(async () => {
    if (!world || !objectDraft) return;
    pushHistory();
    const { id, connections, ...fields } = objectDraft;
    void id; void connections;
    const payload: any = {
      ...branchBody, kind: fields.kind, name: `${objectDraft.name} copy`, rotY: fields.rotY, scale: fields.scale,
      entityId: fields.entityId || null, chapterId: fields.chapterId || null,
      x: Math.max(-39, Math.min(39, (objectDraft.x || 0) + 1.5)),
      z: Math.max(-39, Math.min(39, (objectDraft.z || 0) + 1.5)),
    };
    if (fields.description) payload.description = fields.description;
    if (fields.color) payload.color = fields.color;
    const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}/objects`, { method: 'POST', body: JSON.stringify(payload) });
    if (result.world) setWorld(result.world);
    if (result.object?.id) setSelectedId(result.object.id);
    toast(`Duplicated “${objectDraft.name}” — drag the copy into place.`);
  });

  const exportWorld = () => {
    if (!world) return;
    const payload = { app: 'inkverse-world-layout', version: 1, name: world.name, settings: world.settings || {}, objects: world.objects || [] };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${world.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'world'}-layout.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('World layout exported as JSON.');
  };

  const importWorld = (file: File) => act(async () => {
    if (!world) return;
    let parsed: any;
    try { parsed = JSON.parse(await file.text()); } catch { toast('That file is not valid JSON.', 'error'); return; }
    const objects = Array.isArray(parsed) ? parsed : parsed?.objects;
    if (!Array.isArray(objects) || objects.some(o => !o || typeof o !== 'object' || typeof o.kind !== 'string' || typeof o.name !== 'string')) {
      toast('Layout JSON needs an objects array where each entry has a kind and a name.', 'error');
      return;
    }
    pushHistory();
    const settings = (parsed?.settings && typeof parsed.settings === 'object') ? parsed.settings : {};
    const allowed: Record<string, any> = {};
    for (const key of ['sky', 'fog', 'grid', 'mountainCount', 'forestCount', 'waterLevel']) if (settings[key] !== undefined) allowed[key] = settings[key];
    const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}/layout`, { method: 'PUT', body: JSON.stringify({ ...branchBody, objects, ...allowed }) });
    if (result.world) setWorld(result.world);
    toast(`Imported ${objects.length} object${objects.length === 1 ? '' : 's'} into “${world.name}”.`);
  });

  const deleteObject = () => act(async () => {
    if (!world || !selected) return;
    if (!confirm(`Delete “${selected.name}” from this world?`)) return;
    pushHistory();
    await api(`/novels/${story.id}/worlds3d/${world.id}/objects/${selected.id}`, { method: 'DELETE', body: JSON.stringify(branchBody) });
    setSelectedId(null);
    await loadWorld(world.id);
    toast('Object deleted.');
  });

  const connect = (targetId: string, disconnect = false) => act(async () => {
    if (!world || !selected || !targetId) return;
    pushHistory();
    const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}/objects/${selected.id}/${disconnect ? 'disconnect' : 'connect'}`, { method: 'POST', body: JSON.stringify({ ...branchBody, targetObjectId: targetId }) });
    if (result.world) setWorld(result.world); else await loadWorld(world.id);
    setConnectTarget('');
    toast(disconnect ? 'Path removed.' : 'Path connected.');
  });

  const saveState = () => act(async () => {
    if (!world) return;
    const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}/states`, { method: 'POST', body: JSON.stringify({ ...branchBody, name: stateName.trim() || 'Layout snapshot' }) });
    setStateName('');
    if (result.state) setStates(current => [result.state, ...current]);
    toast('Layout saved.');
  });

  const restoreState = (state: SavedState) => act(async () => {
    if (!world) return;
    if (!confirm(`Restore “${state.name}”? A safety snapshot of the current layout is saved first.`)) return;
    pushHistory();
    const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}/states/${state.id}/restore`, { method: 'POST', body: JSON.stringify(branchBody) });
    if (result.world) setWorld(result.world);
    if (result.states) setStates(result.states);
    else await loadWorld(world.id);
    toast('Layout restored.');
  });

  const deleteWorld = () => act(async () => {
    if (!world) return;
    if (!confirm(`Delete world scene “${world.name}” and its ${world.objects?.length || 0} objects?`)) return;
    await api(`/novels/${story.id}/worlds3d/${world.id}`, { method: 'DELETE', body: JSON.stringify(branchBody) });
    setWorld(null);
    const list = await loadWorlds();
    if (list[0]) await loadWorld(list[0].id);
    toast('World deleted.');
  });

  return (
    <>
      <PageHeading eyebrow="PHASE 2 · 3D WORLD BUILDING" title="3D world builder" description="Block out geography, place story objects, link them to chapters and characters, and keep named layouts you can restore. Drag objects on the ground plane in 3D or in the top-down 2D plan; undo/redo covers every edit this session, and the object list below stays the precise keyboard path." />
      <div className="studio3d-layout">
        <section className="card studio3d-main">
          <div className="studio3d-toolbar">
            <div className="chip-row" role="group" aria-label="Camera presets">
              {viewMode === '3d' && <>
                <Button icon={Camera} onClick={() => cameraPreset('overview')}>Overview</Button>
                <Button icon={Camera} onClick={() => cameraPreset('top')}>Top-down</Button>
                <Button icon={Camera} onClick={() => cameraPreset('ground')}>Ground level</Button>
              </>}
            </div>
            <div className="chip-row" role="group" aria-label="View mode and history">
              <Button icon={Box} onClick={() => setViewMode('3d')} aria-pressed={viewMode === '3d'}>3D view</Button>
              <Button icon={MapIcon} onClick={() => setViewMode('plan')} aria-pressed={viewMode === 'plan'}>2D plan</Button>
              <Button icon={Undo2} onClick={() => void undo()} disabled={!past.length || Boolean(busy)} aria-label="Undo last edit">Undo</Button>
              <Button icon={Redo2} onClick={() => void redo()} disabled={!future.length || Boolean(busy)} aria-label="Redo last undone edit">Redo</Button>
              <Button
                icon={dragEnabled ? Unlock : Lock}
                onClick={() => setDragEnabled(v => !v)}
                aria-pressed={dragEnabled}
              >{dragEnabled ? 'Movement unlocked' : 'Movement locked'}</Button>
              <Button icon={Magnet} onClick={() => setSnapEnabled(v => !v)} aria-pressed={snapEnabled}>Snap 0.5m</Button>
              <Button icon={Download} onClick={exportWorld} disabled={!world}>Export layout</Button>
              <input ref={worldImportRef} type="file" accept=".json,application/json" className="hidden-file-input" aria-label="Import world layout JSON" onChange={e => { const f = e.target.files?.[0]; if (f) void importWorld(f); e.target.value = ''; }} />
              <Button icon={Upload} onClick={() => worldImportRef.current?.click()} disabled={!world}>Import layout</Button>
            </div>
          </div>
          <div ref={mountRef} className="scene-viewport" style={viewMode === 'plan' ? { display: 'none' } : undefined} role="img" aria-label="Interactive 3D world viewport. Drag to orbit, scroll to zoom, drag objects to move them." />
          {viewMode === 'plan' && world && (
            <div className="world-plan-wrap">
              <svg className="world-plan" viewBox="-44 -44 88 88" role="group" aria-label="Top-down 2D plan of this world. Click an object to select it; drag to move it." onPointerMove={planMove} onPointerUp={planUp}>
                <circle cx="0" cy="0" r="40" className="world-plan-ground" />
                <line x1="-40" y1="0" x2="40" y2="0" className="world-plan-axis" />
                <line x1="0" y1="-40" x2="0" y2="40" className="world-plan-axis" />
                {(world.objects || []).flatMap(obj => (obj.connections || []).map(targetId => {
                  const target = (world.objects || []).find(o => o.id === targetId);
                  if (!target) return null;
                  const a = planPos(obj); const b = planPos(target);
                  return <line key={`${obj.id}-${targetId}`} x1={a.x} y1={a.z} x2={b.x} y2={b.z} className="world-plan-link" />;
                }))}
                {(world.objects || []).map(obj => {
                  const pos = planPos(obj);
                  return (
                    <g key={obj.id} className={`world-plan-object ${obj.id === selectedId ? 'world-plan-object-selected' : ''}`}
                      transform={`translate(${pos.x} ${pos.z})`} tabIndex={0} role="button"
                      aria-label={`${obj.name}, ${obj.kind}${obj.id === selectedId ? ', selected' : ''}`}
                      onPointerDown={planDown(obj)}
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedId(obj.id); } }}>
                      <circle r="2.6" style={{ fill: obj.color || shade('#60dfbd', 0) }} />
                      <text className="world-plan-letter" y="1.1">{(obj.kind[0] || '?').toUpperCase()}</text>
                      <text className="world-plan-label" y="5.6">{obj.name}</text>
                    </g>
                  );
                })}
              </svg>
              <p className="muted small">Top-down 2D plan — north is up, matching the 3D ground plane. {dragEnabled ? 'Drag an object to move it; releasing saves the new position.' : 'Movement is locked — unlock it above to drag objects.'} Dashed lines are connected paths. The same layout drives both views.</p>
            </div>
          )}
          {world ? (
            <>
              <h3 className="studio3d-subtitle"><Mountain size={16} /> Objects in {world.name}</h3>
              <div className="chip-row">
                {(world.objects || []).map(obj => (
                  <button key={obj.id} type="button" className={`chip ${obj.id === selectedId ? 'chip-active' : ''}`} onClick={() => setSelectedId(obj.id)} aria-pressed={obj.id === selectedId}>
                    <span className="chip-dot" style={{ background: obj.color || shade('#60dfbd', 0) }} />{obj.name}
                  </button>
                ))}
                {(world.objects || []).length === 0 && <span className="muted small">No objects yet — add your first harbour, peak or landmark below.</span>}
              </div>
              <div className="inline-form">
                <Field label="Kind"><select value={newKind} onChange={e => setNewKind(e.target.value)}>{KINDS.map(k => <option key={k} value={k}>{k}</option>)}</select></Field>
                <Field label="Name"><input value={newName} onChange={e => setNewName(e.target.value)} placeholder="Silverpine Harbor" /></Field>
                <Button icon={Plus} onClick={addObject} disabled={!newName.trim() || Boolean(busy)}>Place object</Button>
              </div>
            </>
          ) : (
            <p className="muted">Create a world scene to start building. Your stories remain untouched until you save.</p>
          )}
        </section>

        <aside className="studio3d-side">
          <section className="card">
            <h3>World scenes</h3>
            <div className="stack-list">
              {worlds.map(w => (
                <button key={w.id} type="button" className={`list-row ${w.id === world?.id ? 'list-row-active' : ''}`} onClick={() => void loadWorld(w.id)} aria-pressed={w.id === world?.id}>
                  <strong>{w.name}</strong><span className="muted small">{w.objects?.length || 0} objects</span>
                </button>
              ))}
              {worlds.length === 0 && <p className="muted small">No world scenes yet.</p>}
            </div>
            <div className="inline-form">
              <Field label="New world name"><input value={newWorldName} onChange={e => setNewWorldName(e.target.value)} placeholder="The Pine Coast" /></Field>
              <Button icon={Plus} onClick={createWorld} disabled={!newWorldName.trim() || Boolean(busy)}>Create world</Button>
            </div>
            {world && <Button icon={Trash2} variant="danger" onClick={deleteWorld}>Delete this world</Button>}
          </section>

          {world && settingsDraft && (
            <section className="card">
              <h3>Environment</h3>
              <Field label="Name"><input value={world.name} readOnly aria-readonly="true" /></Field>
              <Field label="Sky"><select value={settingsDraft.sky} onChange={e => setSettingsDraft({ ...settingsDraft, sky: e.target.value })}>{Object.entries(SKIES).map(([key, sky]) => <option key={key} value={key}>{sky.label}</option>)}</select></Field>
              <label className="check-row"><input type="checkbox" checked={settingsDraft.fog} onChange={e => setSettingsDraft({ ...settingsDraft, fog: e.target.checked })} /> Fog</label>
              <label className="check-row"><input type="checkbox" checked={settingsDraft.grid} onChange={e => setSettingsDraft({ ...settingsDraft, grid: e.target.checked })} /> Grid</label>
              <Field label={`Surrounding mountains · ${settingsDraft.mountainCount}`}><input type="range" min={0} max={60} value={settingsDraft.mountainCount} onChange={e => setSettingsDraft({ ...settingsDraft, mountainCount: Number(e.target.value) })} /></Field>
              <Field label={`Forest scatter · ${settingsDraft.forestCount}`}><input type="range" min={0} max={80} value={settingsDraft.forestCount} onChange={e => setSettingsDraft({ ...settingsDraft, forestCount: Number(e.target.value) })} /></Field>
              <Field label={`Water level · ${settingsDraft.waterLevel}%`}><input type="range" min={0} max={100} value={settingsDraft.waterLevel} onChange={e => setSettingsDraft({ ...settingsDraft, waterLevel: Number(e.target.value) })} /></Field>
              <Button icon={Save} onClick={saveSettings} disabled={Boolean(busy)}>Save environment</Button>
            </section>
          )}

          {world && objectDraft && (
            <section className="card">
              <h3>Edit object</h3>
              <Field label="Name"><input value={objectDraft.name} onChange={e => setObjectDraft({ ...objectDraft, name: e.target.value })} /></Field>
              <Field label="Kind"><select value={objectDraft.kind} onChange={e => setObjectDraft({ ...objectDraft, kind: e.target.value })}>{KINDS.map(k => <option key={k} value={k}>{k}</option>)}</select></Field>
              <Field label="Description"><textarea rows={2} value={objectDraft.description || ''} onChange={e => setObjectDraft({ ...objectDraft, description: e.target.value })} /></Field>
              <Field label="Linked entity (character / place)"><select value={objectDraft.entityId || ''} onChange={e => setObjectDraft({ ...objectDraft, entityId: e.target.value || null })}><option value="">None</option>{story.data.entities.map(entity => <option key={entity.id} value={entity.id}>{entity.name} · {entity.type}</option>)}</select></Field>
              <Field label="Linked chapter"><select value={objectDraft.chapterId || ''} onChange={e => setObjectDraft({ ...objectDraft, chapterId: e.target.value || null })}><option value="">None</option>{story.data.chapters.map(ch => <option key={ch.id} value={ch.id}>Ch {ch.number} · {ch.title}</option>)}</select></Field>
              <div className="field-grid-2">
                <Field label={`Position X · ${objectDraft.x}`}><input type="number" min={-40} max={40} step={0.5} value={objectDraft.x} onChange={e => setObjectDraft({ ...objectDraft, x: Number(e.target.value) })} /></Field>
                <Field label={`Position Z · ${objectDraft.z}`}><input type="number" min={-40} max={40} step={0.5} value={objectDraft.z} onChange={e => setObjectDraft({ ...objectDraft, z: Number(e.target.value) })} /></Field>
                <Field label={`Rotation · ${objectDraft.rotY}°`}><input type="range" min={-180} max={180} value={objectDraft.rotY} onChange={e => setObjectDraft({ ...objectDraft, rotY: Number(e.target.value) })} /></Field>
                <Field label={`Scale · ${objectDraft.scale}`}><input type="range" min={0.3} max={4} step={0.1} value={objectDraft.scale} onChange={e => setObjectDraft({ ...objectDraft, scale: Number(e.target.value) })} /></Field>
              </div>
              <Field label="Colour"><input type="color" value={objectDraft.color || '#60dfbd'} onChange={e => setObjectDraft({ ...objectDraft, color: e.target.value })} /></Field>
              <div className="button-row">
                <Button icon={Save} variant="primary" onClick={saveObject} disabled={Boolean(busy)}>Save object</Button>
                <Button icon={Copy} onClick={duplicateObject} disabled={Boolean(busy)}>Duplicate</Button>
                <Button icon={Trash2} variant="danger" onClick={deleteObject}>Delete</Button>
              </div>
              <h4>Connected places</h4>
              <div className="chip-row">
                {(objectDraft.connections || []).map(targetId => {
                  const target = world.objects.find(o => o.id === targetId);
                  return target ? <span key={targetId} className="chip">{target.name}<button type="button" aria-label={`Disconnect ${target.name}`} onClick={() => void connect(targetId, true)}>×</button></span> : null;
                })}
                {(objectDraft.connections || []).length === 0 && <span className="muted small">No paths yet.</span>}
              </div>
              <div className="inline-form">
                <Field label="Connect to"><select value={connectTarget} onChange={e => setConnectTarget(e.target.value)}><option value="">Choose…</option>{world.objects.filter(o => o.id !== objectDraft.id && !(objectDraft.connections || []).includes(o.id)).map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>
                <Button icon={Plus} onClick={() => void connect(connectTarget)} disabled={!connectTarget || Boolean(busy)}>Connect path</Button>
              </div>
            </section>
          )}

          {world && (
            <section className="card">
              <h3>Saved layouts</h3>
              <p className="muted small">Snapshot the current arrangement under a name — for example “Act one”. Restoring always keeps a safety snapshot of what you had.</p>
              <div className="inline-form">
                <Field label="Snapshot name"><input value={stateName} onChange={e => setStateName(e.target.value)} placeholder="Act one layout" /></Field>
                <Button icon={Save} onClick={saveState} disabled={Boolean(busy)}>Save layout</Button>
              </div>
              <div className="stack-list">
                {states.map(state => (
                  <div key={state.id} className="list-row">
                    <span><strong>{state.name}</strong><span className="muted small"> {state.savedAt || state.at ? new Date((state.savedAt || state.at) as string).toLocaleString() : ''}</span></span>
                    <Button icon={RotateCcw} onClick={() => void restoreState(state)}>Restore</Button>
                  </div>
                ))}
                {states.length === 0 && <p className="muted small">No saved layouts yet.</p>}
              </div>
              {world.updatedAt && <p className="muted small">Last saved {new Date(world.updatedAt).toLocaleString()}</p>}
              <Badge tone="neutral">Layouts are world-building only — they never rewrite your manuscript.</Badge>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}
