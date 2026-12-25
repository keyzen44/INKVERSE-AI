import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Clapperboard, MessageSquarePlus, Plus, Save, Trash2 , Copy } from 'lucide-react';
import { api } from './api';
import { useApp } from './context';
import { Badge, Button, Field, PageHeading } from './ui';
import { FALLBACK_DESIGN, buildFigure, buildKindMesh, makeLabel, type DesignParams } from './figure3d';
import { profileBudget, watchContextLoss, watchVisibility } from './perf3d';

interface SceneCharacter { entityId: string; x: number; z: number; rotY: number; pose: string; expression: string;  hidden?: boolean;}
interface SceneObject { kind: string; label: string; x: number; z: number; rotY: number; scale: number;  hidden?: boolean;}
interface DialogueLine { characterId: string | null; text: string; seconds: number; }
interface SceneCamera { preset: string; azimuth: number; elevation: number; distance: number; focusIndex: number; }
interface Scene {
  id: string; name: string; templateId?: string; chapterId?: string | null;
  mangaProjectId?: string | null; panelId?: string | null;
  lighting: string; transition?: string; camera: SceneCamera;
  characters: SceneCharacter[]; objects: SceneObject[]; dialogue: DialogueLine[];
  updatedAt?: string;
}
interface TemplateInfo { id: string; name: string; description: string; lighting: string; camera: SceneCamera; }

/** Release Three.js allocations when scene previews rebuild or unmount. */
function disposeObjectTree(root: any) {
  root.traverse((node: any) => {
    node.geometry?.dispose?.();
    const materials = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
    for (const material of materials) {
      for (const value of Object.values(material)) if ((value as any)?.isTexture) (value as any).dispose?.();
      material.dispose?.();
    }
  });
  root.clear();
}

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
    refs.scene.background = new THREE.Color(setup.bg);
    key.intensity = setup.key; fill.intensity = setup.fill; hemi.intensity = setup.hemi;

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
        const mesh = buildKindMesh(THREE, obj.kind, null, obj.scale || 1);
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
  }, [nameOf]);

  const applyCamera = useCallback(() => {
    const refs = sceneRef.current;
    const current = draftRef.current;
    if (!refs || !current) return;
    const cam = current.camera || { preset: 'wide', azimuth: 35, elevation: 18, distance: 11, focusIndex: 0 };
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
    refs.controls.target.copy(target);
    refs.controls.update();
  }, []);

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
      const renderer = new THREE.WebGLRenderer({ antialias: budget.pixelRatioCap > 1 });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, budget.pixelRatioCap));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.shadowMap.enabled = budget.shadows;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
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
      scene.add(key, fill, hemi);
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
      sceneRef.current = { THREE, scene, camera, renderer, controls, key, fill, hemi, group, propGroup, figures: new Map(), objSig: '', renderOnce: () => { controls.update(); renderer.render(scene, camera); } };
      syncViewport();
      applyCamera();
      let raf = 0;
      let viewportVisible = true;
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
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
      if (reducedMotion) { controls.enableDamping = false; renderOnce(); controls.addEventListener('change', renderOnce); }
      else loop();
      const resize = () => {
        if (!mount.clientWidth || !mount.clientHeight) return;
        renderer.setSize(mount.clientWidth, mount.clientHeight);
        camera.aspect = mount.clientWidth / mount.clientHeight;
        camera.updateProjectionMatrix();
        if (reducedMotion) renderOnce();
      };
      const observer = new ResizeObserver(resize);
      observer.observe(mount);
      cleanup = () => {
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
                {draft.objects.map((obj, i) => (
                  <div key={i} className="scene-cast-row">
                    <strong>{obj.label}</strong> <span className="muted small">({obj.kind})</span>
                    <label className="check-row"><input type="checkbox" checked={Boolean(obj.hidden)} onChange={e => updateObject(i, { hidden: e.target.checked })} aria-label={`Hide ${obj.label} in scene`} /> Hidden</label>
                    <div className="field-grid-2">
                      <Field label="X"><input type="number" step={0.5} value={obj.x} onChange={e => updateObject(i, { x: Number(e.target.value) })} /></Field>
                      <Field label="Z"><input type="number" step={0.5} value={obj.z} onChange={e => updateObject(i, { z: Number(e.target.value) })} /></Field>
                      <Field label={`Rotation · ${obj.rotY || 0}°`}><input type="range" min={-180} max={180} value={obj.rotY || 0} onChange={e => updateObject(i, { rotY: Number(e.target.value) })} /></Field>
                    </div>
                  </div>
                ))}
                {draft.objects.length === 0 && <p className="muted small">No props in this scene.</p>}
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
