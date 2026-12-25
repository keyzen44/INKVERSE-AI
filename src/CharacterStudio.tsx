import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Check, History, Plus, RotateCcw, Save, Shirt, Trash2, Upload, X } from 'lucide-react';
import { api, getApiToken } from './api';
import { useApp } from './context';
import { Badge, Button, Field, PageHeading } from './ui';
import { FALLBACK_DESIGN, buildFigure, type DesignParams } from './figure3d';
import { profileBudget, watchContextLoss, watchVisibility } from './perf3d';
import { createStudioRenderer, disposeObjectTree } from './sceneKit';
import PerfHud, { usePerfHudSetting } from './PerfHud';

interface Version extends DesignParams { label?: string; at?: string; }
interface Outfit { id: string; name: string; params: Partial<DesignParams>; createdAt?: string; }
interface DesignEntry { entityId: string; current: DesignParams; versions: Version[]; outfits: Outfit[]; updatedAt?: string; model?: { name: string; format: string; size: number; uploadedAt: string } | null; }
interface CharacterPreset { id: string; name: string; params: Partial<DesignParams>; createdAt?: string; }
const JOINT_SLIDERS: { key: string; label: string }[] = [
  { key: 'armLz', label: 'Left arm raise' }, { key: 'armRz', label: 'Right arm raise' },
  { key: 'elbowL', label: 'Left elbow bend' }, { key: 'elbowR', label: 'Right elbow bend' },
  { key: 'headYaw', label: 'Head yaw' }, { key: 'headPitch', label: 'Head pitch' },
  { key: 'legLx', label: 'Left leg swing' }, { key: 'legRx', label: 'Right leg swing' },
];
const PROCEDURAL_MOTIONS = [
  { id: 'none', label: 'None (static pose)' }, { id: 'idle', label: 'Idle breathing' },
  { id: 'wave', label: 'Wave' }, { id: 'walk', label: 'Walk in place' },
];

const HAIR_STYLES = ['bald', 'buzz', 'short', 'long', 'ponytail', 'bun', 'mohawk'];
const POSES = ['stand', 'heroic', 'relaxed', 'action', 'seated'];
const EXPRESSIONS = ['neutral', 'smile', 'serious', 'fierce', 'sad', 'surprised'];
const LIGHTINGS = ['studio', 'warm', 'noir', 'daylight', 'moonlit'];
const ACCESSORIES = ['glasses', 'hat', 'earring', 'necklace', 'cloak', 'sword'];
const TOPS = ['tunic', 'shirt', 'jacket', 'dress', 'armor', 'robe', 'hoodie'];
const BOTTOMS = ['trousers', 'skirt', 'shorts', 'leggings', 'jeans'];
const SKIN_TONES = ['#f3d5b8', '#ecc39f', '#ddab7e', '#c98d64', '#a9713f', '#7d4f2a', '#53331b'];
const EYE_COLORS = ['#4a3521', '#2e4a3a', '#33506b', '#6b4a2f', '#555b66', '#7a4a8c'];

/** Release Three.js GPU allocations before replacing generated or imported models. */

const LIGHT_SETUPS: Record<string, { bg: string; key: number; fill: number; rim: number }> = {
  studio: { bg: '#232733', key: 1.7, fill: 0.7, rim: 0.9 },
  warm: { bg: '#33241d', key: 1.5, fill: 0.55, rim: 0.7 },
  noir: { bg: '#0c0e14', key: 2.1, fill: 0.12, rim: 1.1 },
  daylight: { bg: '#7fa8c9', key: 1.9, fill: 1.0, rim: 0.5 },
  moonlit: { bg: '#101a33', key: 1.1, fill: 0.3, rim: 1.2 },
};

export default function CharacterStudioPage() {
  const { story, toast } = useApp();
  const characters = story.data.entities.filter(e => e.type === 'Character');
  const [characterId, setCharacterId] = useState(characters[0]?.id || '');
  const [design, setDesign] = useState<DesignEntry | null>(null);
  const [params, setParams] = useState<DesignParams>({ ...FALLBACK_DESIGN });
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState('');
  const [outfitName, setOutfitName] = useState('');
  const [turntable, setTurntable] = useState(true);

  const mountRef = useRef<HTMLDivElement>(null);
  const figureRef = useRef<any>(null);
  const sceneRef = useRef<any>(null);
  const paramsRef = useRef<DesignParams>(params);
  paramsRef.current = params;
  const turntableRef = useRef(true);
  turntableRef.current = turntable;
  const modelImportedRef = useRef(false);
  const modelMixerRef = useRef<any>(null);
  const modelFileRef = useRef<HTMLInputElement | null>(null);
  const [importedModel, setImportedModel] = useState<string | null>(null);
  const modelActionsRef = useRef<any[]>([]);
  const [savedModel, setSavedModel] = useState<DesignEntry['model']>(null);
  const [modelClips, setModelClips] = useState<string[]>([]);
  const [clipIndex, setClipIndex] = useState(0);
  const clipIndexRef = useRef(0);
  clipIndexRef.current = clipIndex;
  const [rigInfo, setRigInfo] = useState('');
  const [boneList, setBoneList] = useState<string[]>([]);
  const [selectedBone, setSelectedBone] = useState('');
  const boneByNameRef = useRef<Map<string, any>>(new Map());
  const perfFramesRef = useRef(0);
const [charAiPrompt, setCharAiPrompt] = useState('');
  const [charAiSuggestion, setCharAiSuggestion] = useState<{ patch: any; summary: string } | null>(null);
  const suggestCharacter = () => {
    const text = charAiPrompt.toLowerCase();
    const patch: any = {};
    const notes: string[] = [];
    if (/\btall\b|towering/.test(text)) { patch.height = 1.95; notes.push('tall (1.95m)'); }
    if (/\bshort\b|petite/.test(text)) { patch.height = 1.55; notes.push('short (1.55m)'); }
    if (/muscular|buff|huge/.test(text)) { patch.muscle = 0.85; patch.build = 5; notes.push('muscular build'); }
    if (/slim|lean|slender/.test(text)) { patch.build = 1; patch.muscle = 0.1; notes.push('slim build'); }
    if (/long hair/.test(text)) { patch.hairStyle = 'long'; notes.push('long hair'); }
    if (/mohawk/.test(text)) { patch.hairStyle = 'mohawk'; notes.push('mohawk'); }
    if (/bald|shaved/.test(text)) { patch.hairStyle = 'bald'; notes.push('bald'); }
    if (/bun|ponytail/.test(text)) { patch.hairStyle = /ponytail/.test(text) ? 'ponytail' : 'bun'; notes.push('tied-up hair'); }
    if (/blonde|blond/.test(text)) { patch.hairColor = '#d9b96a'; notes.push('blonde hair'); }
    if (/red hair|ginger/.test(text)) { patch.hairColor = '#a34a24'; notes.push('red hair'); }
    if (/dark hair|black hair/.test(text)) { patch.hairColor = '#1c1712'; notes.push('dark hair'); }
    if (/dark (clothes|outfit|uniform)|tactical|black clothes/.test(text)) { patch.outfitColor = '#23272e'; notes.push('dark outfit'); }
    if (/red (clothes|outfit|cloak|dress|armor)/.test(text)) { patch.outfitColor = '#8e2f26'; notes.push('red outfit'); }
    if (/blue (clothes|outfit|robes|armor)/.test(text)) { patch.outfitColor = '#2f4d8e'; notes.push('blue outfit'); }
    if (/green (clothes|outfit|cloak)/.test(text)) { patch.outfitColor = '#2f5d3a'; notes.push('green outfit'); }
    if (/white (clothes|outfit|robes)/.test(text)) { patch.outfitColor = '#d8d4c8'; notes.push('white outfit'); }
    if (/metal|futuristic|robot|cyber|mech/.test(text)) { patch.materialFinish = 'metallic'; notes.push('metallic finish'); }
    if (/helmet|hooded|hood/.test(text)) { patch.accessories = ['hat']; notes.push('headwear (hat)'); }
    if (/glasses|spectacles/.test(text)) { patch.accessories = ['glasses']; notes.push('glasses'); }
    if (/elf|pointed ears/.test(text)) { patch.earSize = 1.3; notes.push('larger ears'); }
    if (/smile|cheerful|happy|joyful/.test(text)) { patch.expression = 'smile'; notes.push('smiling expression'); }
    if (/fierce|angry|stern/.test(text)) { patch.expression = 'fierce'; notes.push('fierce expression'); }
    if (/sad|somber|grim|serious/.test(text)) { patch.expression = /serious/.test(text) ? 'serious' : 'sad'; notes.push('somber expression'); }
    if (!Object.keys(patch).length) {
      setCharAiSuggestion(null);
      toast('The assistant could not map that description to supported parameters — try build, hair, outfit colours, or expression.', 'error');
      return;
    }
    setCharAiSuggestion({ patch, summary: notes.join(' · ') });
  };
  const applyCharacterSuggestion = () => {
    if (!charAiSuggestion) return;
    set(charAiSuggestion.patch);
    toast(`Applied: ${charAiSuggestion.summary}.`);
    setCharAiSuggestion(null);
    setCharAiPrompt('');
  };
  const [perfHud, togglePerfHud] = usePerfHudSetting();
  const [animPlaying, setAnimPlaying] = useState(false);
  const [animSpeed, setAnimSpeed] = useState(1);
  const animSpeedRef = useRef(1);
  animSpeedRef.current = animSpeed;
  const [animLoop, setAnimLoop] = useState(true);
  const animLoopRef = useRef(true);
  animLoopRef.current = animLoop;
  const [clipTime, setClipTime] = useState(0);
  const [clipDuration, setClipDuration] = useState(0);
  const [proceduralAnim, setProceduralAnim] = useState('none');
  const proceduralAnimRef = useRef('none');
  proceduralAnimRef.current = proceduralAnim;
  const baseJointRotRef = useRef<Map<string, { x: number; y: number; z: number }>>(new Map());
  const [presets, setPresets] = useState<CharacterPreset[]>([]);
  const [presetName, setPresetName] = useState('');
  const [sceneReady, setSceneReady] = useState(false);
  const savedLoadKeyRef = useRef('');

  const character = characters.find(c => c.id === characterId) || characters[0];

  const rebuildFigure = useCallback(() => {
    const refs = sceneRef.current;
    if (!refs) return;
    const setup = LIGHT_SETUPS[paramsRef.current.lighting] || LIGHT_SETUPS.studio;
    refs.scene.background = new refs.THREE.Color(setup.bg);
    refs.key.intensity = setup.key;
    refs.fill.intensity = setup.fill;
    refs.rim.intensity = setup.rim;
    if (modelImportedRef.current) return; // an imported GLB stays until explicitly cleared
    disposeObjectTree(refs.figureGroup);
    const figure = buildFigure(refs.THREE, paramsRef.current);
    refs.figureGroup.add(figure);
    figureRef.current = figure;
    const joints = figure.userData?.joints || {};
    const base = new Map<string, { x: number; y: number; z: number }>();
    for (const [name, joint] of Object.entries<any>(joints)) {
      base.set(name, { x: joint.rotation.x, y: joint.rotation.y, z: joint.rotation.z });
    }
    baseJointRotRef.current = base;
    setRigInfo(`Procedural rig · ${Object.keys(joints).length} joints (shoulders, elbows, hips, head)`);
    refs.renderOnce?.();
  }, []);

  useEffect(() => { rebuildFigure(); }, [params, rebuildFigure]);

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
      renderer.domElement.setAttribute('aria-label', 'Interactive 3D character preview. Drag to orbit and scroll to zoom.');
      renderer.domElement.style.touchAction = 'pan-y';
      renderer.setSize(mount.clientWidth, mount.clientHeight);
      mount.appendChild(renderer.domElement);
      const unwatchContext = watchContextLoss(renderer.domElement, mount);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#232733');
      const camera = new THREE.PerspectiveCamera(42, mount.clientWidth / mount.clientHeight, 0.1, 100);
      camera.position.set(1.55, 1.12, 2.3);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.target.set(0, 0.95, 0);
      controls.minDistance = 1.2; controls.maxDistance = 9;
      const key = new THREE.DirectionalLight(0xffffff, 1.7);
      key.position.set(3, 5, 4);
      key.castShadow = budget.shadows;
      if (budget.shadows) { key.shadow.mapSize.set(budget.pixelRatioCap > 1.5 ? 1024 : 512, budget.pixelRatioCap > 1.5 ? 1024 : 512); key.shadow.camera.near = 0.1; key.shadow.camera.far = 12; key.shadow.bias = -0.0002; }
      const fill = new THREE.DirectionalLight(0xcfe0ff, 0.7);
      fill.position.set(-4, 2, 3);
      const rim = new THREE.DirectionalLight(0xffe2b8, 0.9);
      rim.position.set(-2, 3, -4);
      scene.add(key, fill, rim, new THREE.HemisphereLight(0xdfe8ff, 0x2c2620, 0.55));
      const ground = new THREE.Mesh(new THREE.CircleGeometry(2.4, 40), new THREE.MeshStandardMaterial({ color: '#2e3442', roughness: 1 }));
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = -0.01;
      ground.receiveShadow = budget.shadows;
      scene.add(ground);
      const figureGroup = new THREE.Group();
      scene.add(figureGroup);
      sceneRef.current = { THREE, scene, camera, renderer, controls, key, fill, rim, figureGroup, renderOnce: () => { controls.update(); renderer.render(scene, camera); } };
      setSceneReady(true);
      rebuildFigure();
      let raf = 0;
      const clock = new THREE.Clock();
      let viewportVisible = true;
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const renderOnce = () => { controls.update(); renderer.render(scene, camera); };
      let elapsed = 0;
      const loop = () => {
        if (!viewportVisible) { raf = 0; return; }
        raf = requestAnimationFrame(loop);
        perfFramesRef.current++;
        const delta = Math.min(clock.getDelta(), 0.05);
        elapsed += delta;
        modelMixerRef.current?.update(delta);
        const activeAction = modelActionsRef.current[clipIndexRef.current];
        if (activeAction?.isRunning && activeAction.isRunning()) {
          const t = Math.round((activeAction.time || 0) * 10) / 10;
          setClipTime(prev => (Math.abs(prev - t) > 0.09 ? t : prev));
        }
        // Procedural motion drives the named joint pivots around their saved base pose.
        const motion = proceduralAnimRef.current;
        const joints = (!modelImportedRef.current && figureRef.current?.userData?.joints) || null;
        if (!reducedMotion && joints && motion !== 'none') {
          const base = baseJointRotRef.current;
          for (const [name, joint] of Object.entries<any>(joints)) {
            const b = base.get(name);
            if (b) { joint.rotation.x = b.x; joint.rotation.y = b.y; joint.rotation.z = b.z; }
          }
          const t = elapsed;
          if (motion === 'idle') {
            if (joints.shoulderL) joints.shoulderL.rotation.z += Math.sin(t * 1.4) * 0.04;
            if (joints.shoulderR) joints.shoulderR.rotation.z -= Math.sin(t * 1.4) * 0.04;
            if (joints.head) joints.head.rotation.y += Math.sin(t * 0.6) * 0.09;
          } else if (motion === 'wave') {
            if (joints.shoulderR) joints.shoulderR.rotation.z += 2.05 + Math.sin(t * 5) * 0.16;
            if (joints.elbowR) joints.elbowR.rotation.x = -0.25 + Math.sin(t * 5) * 0.4;
          } else if (motion === 'walk') {
            const swing = Math.sin(t * 5.2);
            if (joints.legL) joints.legL.rotation.x += swing * 0.55;
            if (joints.legR) joints.legR.rotation.x -= swing * 0.55;
            if (joints.shoulderL) joints.shoulderL.rotation.x -= swing * 0.4;
            if (joints.shoulderR) joints.shoulderR.rotation.x += swing * 0.4;
          }
        } else if (!reducedMotion && joints) {
          const base = baseJointRotRef.current;
          for (const [name, joint] of Object.entries<any>(joints)) {
            const b = base.get(name);
            if (b) { joint.rotation.x = b.x; joint.rotation.y = b.y; joint.rotation.z = b.z; }
          }
        }
        if (!reducedMotion && turntableRef.current && figureRef.current) figureRef.current.rotation.y += delta * 0.48;
        controls.update();
        renderer.render(scene, camera);
      };
      if (reducedMotion) {
        controls.enableDamping = false;
        renderOnce();
        controls.addEventListener('change', renderOnce);
      } else loop();
      const unwatchReducedMotion = () => controls.removeEventListener('change', renderOnce);
      const unwatchVisibility = watchVisibility(mount, visible => {
        viewportVisible = visible;
        if (visible && !reducedMotion && !raf) { clock.start(); loop(); }
        else if (reducedMotion && visible) renderOnce();
      });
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
        unwatchReducedMotion();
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
  }, [rebuildFigure]);

  const resetCamera = () => {
    const refs = sceneRef.current;
    if (!refs) return;
    refs.camera.position.set(1.55, 1.12, 2.3);
    refs.controls.target.set(0, 0.95, 0);
    refs.controls.update();
  };

  const setCameraView = (name: string) => {
    const refs = sceneRef.current;
    if (!refs) return;
    const views: Record<string, [number, number, number]> = {
      front: [0, 1.15, 4.3], profile: [4.3, 1.15, 0], threequarter: [2.4, 1.5, 3.4], top: [0.01, 5.2, 0.01],
    };
    const p = views[name] || views.threequarter;
    refs.camera.position.set(p[0], p[1], p[2]);
    refs.controls.target.set(0, 0.95, 0);
    refs.controls.update();
  };

  // Real GLB/glTF models (Phase B): preview + persist to the character
  // library. Uploads are raw bytes validated server-side (magic bytes,
  // 25 MB cap, no external references) and stored in object storage;
  // downloads stream back through the same novel-scoped route. Meshopt and
  // Draco decoders are wired (Draco decoder files served from /draco/).
  const createModelLoader = async () => {
    const [{ GLTFLoader }, meshopt]: any[] = await Promise.all([
      import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/libs/meshopt_decoder.module.js').catch(() => null),
    ]);
    const loader = new GLTFLoader();
    const decoder = meshopt?.MeshoptDecoder || meshopt?.default;
    if (decoder) loader.setMeshoptDecoder(decoder);
    try {
      const { DRACOLoader } = await import('three/addons/loaders/DRACOLoader.js');
      const draco = new DRACOLoader();
      draco.setDecoderPath('/draco/');
      draco.setDecoderConfig({ type: 'wasm' });
      loader.setDRACOLoader(draco);
    } catch { /* Draco optional — Meshopt/uncompressed models still load */ }
    return loader;
  };

  const showModel = (gltf: any) => {
    const refs = sceneRef.current;
    if (!refs) return false;
    const model = gltf.scene || new refs.THREE.Group(); // parseable files without scenes still show an empty stage
    const box = new refs.THREE.Box3().setFromObject(model);
    const size = new refs.THREE.Vector3(); box.getSize(size);
    const center = new refs.THREE.Vector3(); box.getCenter(center);
    const fit = size.y > 0 ? 1.7 / size.y : 1;
    model.scale.setScalar(fit);
    model.position.set(-center.x * fit, -box.min.y * fit, -center.z * fit);
    disposeObjectTree(refs.figureGroup);
    refs.figureGroup.add(model);
    model.traverse((node: any) => { if (node.isMesh) { node.castShadow = profileBudget().shadows; node.receiveShadow = profileBudget().shadows; } });
    figureRef.current = model;
    modelImportedRef.current = true;
    const clips = (gltf.animations || []) as any[];
    let bones = 0; let skinned = 0; let meshes = 0;
    const boneMap = new Map<string, any>();
    model.traverse((node: any) => {
      if (node.isBone) { bones++; if (node.name && !boneMap.has(node.name)) boneMap.set(node.name, node); }
      if (node.isSkinnedMesh) skinned++;
      if (node.isMesh) meshes++;
    });
    boneByNameRef.current = boneMap;
    setBoneList([...boneMap.keys()].slice(0, 200));
    setSelectedBone(prev => (prev && boneMap.has(prev) ? prev : [...boneMap.keys()][0] || ''));
    const savedPose = (params.skeletonPose || {}) as Record<string, { x: number; y: number; z: number }>;
    for (const [boneName, rot] of Object.entries(savedPose)) {
      const bone = boneMap.get(boneName);
      if (bone) bone.rotation.set(refs.THREE.MathUtils.degToRad(rot.x || 0), refs.THREE.MathUtils.degToRad(rot.y || 0), refs.THREE.MathUtils.degToRad(rot.z || 0));
    }
    setRigInfo(`Imported rig · ${bones} bones · ${skinned} skinned meshes · ${meshes} meshes · ${clips.length} clips${bones === 0 ? ' · warning: no skeleton found' : ''}`);
    modelActionsRef.current = [];
    setModelClips(clips.map(c => c.name || ''));
    setClipIndex(0);
    setClipTime(0);
    setClipDuration(clips[0]?.duration || 0);
    const THREE_NS = refs.THREE;
    if (clips.length) {
      const mixer = new THREE_NS.AnimationMixer(model);
      modelMixerRef.current = mixer;
      modelActionsRef.current = clips.map((clip: any) => {
        const action = mixer.clipAction(clip);
        action.setLoop(animLoopRef.current ? THREE_NS.LoopRepeat : THREE_NS.LoopOnce, animLoopRef.current ? Infinity : 1);
        action.timeScale = animSpeedRef.current;
        return action;
      });
      modelActionsRef.current[0].play();
      setAnimPlaying(true);
    } else {
      modelMixerRef.current = null;
      setAnimPlaying(false);
    }
    return true;
  };

  const rotateBone = (axis: 'x' | 'y' | 'z', degrees: number) => {
    const bone = boneByNameRef.current.get(selectedBone);
    const THREE_NS = sceneRef.current?.THREE;
    if (!bone || !THREE_NS) return;
    bone.rotation[axis] = THREE_NS.MathUtils.degToRad(degrees);
    setParams(p => ({
      ...p,
      skeletonPose: { ...(p.skeletonPose || {}), [selectedBone]: { ...((p.skeletonPose || {})[selectedBone] || { x: 0, y: 0, z: 0 }), [axis]: degrees } },
    }));
  };
  const resetSkeletonPose = () => {
    const saved = (params.skeletonPose || {}) as Record<string, unknown>;
    for (const boneName of Object.keys(saved)) boneByNameRef.current.get(boneName)?.rotation.set(0, 0, 0);
    setParams(p => ({ ...p, skeletonPose: {} }));
  };

  const playClip = (index: number) => {
    const previous = modelActionsRef.current[clipIndexRef.current];
    setClipIndex(index);
    const THREE_NS = sceneRef.current?.THREE;
    modelActionsRef.current.forEach((action: any, i: number) => {
      if (i === index) {
        action.reset();
        if (THREE_NS) action.setLoop(animLoopRef.current ? THREE_NS.LoopRepeat : THREE_NS.LoopOnce, animLoopRef.current ? Infinity : 1);
        action.timeScale = animSpeedRef.current;
        action.play();
        if (previous && previous !== action && previous.isRunning?.()) action.crossFadeFrom(previous, 0.35, false);
        setClipDuration(action.getClip?.().duration || 0);
        setClipTime(0);
        setAnimPlaying(true);
      } else if (action !== previous) action.stop();
    });
  };

  const toggleAnimPause = () => {
    const action = modelActionsRef.current[clipIndexRef.current];
    if (!action) return;
    action.paused = !action.paused;
    setAnimPlaying(!action.paused);
  };

  const stopAnim = () => {
    const action = modelActionsRef.current[clipIndexRef.current];
    if (!action) return;
    action.stop();
    setAnimPlaying(false);
    setClipTime(0);
  };

  const setSpeed = (value: number) => {
    setAnimSpeed(value);
    modelActionsRef.current.forEach((action: any) => { action.timeScale = value; });
  };

  const setLooping = (value: boolean) => {
    setAnimLoop(value);
    const THREE_NS = sceneRef.current?.THREE;
    if (THREE_NS) modelActionsRef.current.forEach((action: any) => action.setLoop(value ? THREE_NS.LoopRepeat : THREE_NS.LoopOnce, value ? Infinity : 1));
  };

  const scrubAnim = (value: number) => {
    const action = modelActionsRef.current[clipIndexRef.current];
    setClipTime(value);
    if (!action) return;
    action.time = value;
    action.paused = true;
    setAnimPlaying(false);
    modelMixerRef.current?.update(0);
  };

  const modelEndpoint = (id: string) => `/novels/${story.id}/characters/${id}/design/model?branchId=${story.branchId}`;

  const loadModelFromBlob = async (blob: Blob) => {
    if (!sceneRef.current) return false;
    const head = await blob.slice(0, 4096).text().catch(() => '');
    if (/^v\s+-?[\d.]/m.test(head) && /^f\s+[\d/]/m.test(head)) {
      const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
      const text = await blob.text();
      const sceneObj = new OBJLoader().parse(text);
      return showModel({ scene: sceneObj, animations: [] });
    }
    const loader = await createModelLoader();
    const url = URL.createObjectURL(blob);
    try {
      const gltf = await loader.loadAsync(url);
      return showModel(gltf);
    } finally { URL.revokeObjectURL(url); }
  };

  const importModel = async (file: File) => {
    const refs = sceneRef.current;
    if (!refs || !character) return;
    if (file.size > 25 * 1024 * 1024) { toast('That model is larger than 25 MB — export a lighter GLB (Meshopt compression helps a lot).', 'error'); return; }
    setBusy('…');
    try {
      let gltf: any;
      if (file.name.toLowerCase().endsWith('.obj')) {
        const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
        gltf = { scene: new OBJLoader().parse(await file.text()), animations: [] };
      } else {
        const loader = await createModelLoader();
        const url = URL.createObjectURL(file);
        try { gltf = await loader.loadAsync(url); } finally { URL.revokeObjectURL(url); }
      }
      if (!showModel(gltf)) throw new Error('3D stage is not ready yet');
      setImportedModel(file.name);
      const clipCount = (gltf.animations || []).length;
      try {
        const token = getApiToken();
        const response = await fetch(`/api${modelEndpoint(character.id)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'x-model-name': encodeURIComponent(file.name), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: file,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Upload failed.');
        setSavedModel(data.model);
        savedLoadKeyRef.current = `${character.id}:${data.model.name}:${data.model.uploadedAt}`;
        toast(`Saved “${file.name}” to ${character.name}'s model library${clipCount ? ` — playing “${gltf.animations[0].name || 'clip 1'}”` : ' (static model)'}.`);
      } catch (uploadError: any) {
        toast(`Previewing “${file.name}” here, but saving failed: ${uploadError?.message || 'server rejected the upload'}. Use a self-contained .glb under 25 MB.`, 'error');
      }
    } catch (error: any) {
      toast(`Could not load that model (${error?.message || 'invalid GLB/glTF'}). Meshopt and Draco compressed models are supported.`, 'error');
    } finally { setBusy(''); }
  };

  const removeModel = async () => {
    const hadSaved = Boolean(savedModel);
    modelImportedRef.current = false;
    modelMixerRef.current = null;
    modelActionsRef.current = [];
    setModelClips([]);
    setImportedModel(null);
    boneByNameRef.current = new Map();
    setBoneList([]);
    setSelectedBone('');
    if (hadSaved && character) {
      setSavedModel(null);
      savedLoadKeyRef.current = '';
      try { await api(modelEndpoint(character.id), { method: 'DELETE', body: JSON.stringify({ branchId: story.branchId }) }); }
      catch { /* preview already cleared; the server copy may already be gone */ }
    }
    rebuildFigure();
    toast(hadSaved ? 'Saved model removed — back to the procedural figure.' : 'Back to the procedural figure.');
  };

  // Load the character's saved model once the stage and design are ready.
  useEffect(() => {
    if (!sceneReady || !savedModel || !character) return;
    const key = `${character.id}:${savedModel.name}:${savedModel.uploadedAt}`;
    if (savedLoadKeyRef.current === key) return;
    savedLoadKeyRef.current = key;
    void (async () => {
      try {
        const token = getApiToken();
        const response = await fetch(`/api${modelEndpoint(character.id)}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        if (!response.ok) throw new Error('download failed');
        const blob = await response.blob();
        if (await loadModelFromBlob(blob)) setImportedModel(savedModel.name);
      } catch {
        savedLoadKeyRef.current = '';
        toast('Could not load the saved 3D model for this character.', 'error');
      }
    })();
  }, [sceneReady, savedModel, character?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadDesign = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const result: any = await api(`/novels/${story.id}/characters/${id}/design?branchId=${story.branchId}`);
      setDesign(result.design || null);
      setParams({ ...FALLBACK_DESIGN, ...(result.design?.current || result.defaults || {}) });
      setSavedModel(result.design?.model || null);
      setImportedModel(null);
      modelImportedRef.current = false;
      modelMixerRef.current = null;
      modelActionsRef.current = [];
      setModelClips([]);
      setAnimPlaying(false);
      setClipTime(0);
      setClipDuration(0);
      savedLoadKeyRef.current = '';
      rebuildFigure();
    } catch { setDesign(null); }
  }, [story.id, story.branchId]);

  useEffect(() => { void loadDesign(character?.id || ''); }, [character?.id, loadDesign]);

  const act = async (fn: () => Promise<void>) => {
    setBusy('…');
    try { await fn(); } catch (error: any) { toast(error?.message || 'Something went wrong.', 'error'); }
    setBusy('');
  };

  const set = (patch: Partial<DesignParams>) => setParams(current => ({ ...current, ...patch }));

  const saveDesign = (extra?: Partial<DesignParams>, saveLabel?: string) => act(async () => {
    if (!character) return;
    const payload = { ...paramsRef.current, ...(extra || {}), accessories: paramsRef.current.accessories };
    const result: any = await api(`/novels/${story.id}/characters/${character.id}/design`, {
      method: 'PUT',
      body: JSON.stringify({ branchId: story.branchId, ...payload, label: saveLabel || label || undefined }),
    });
    setDesign(result.design);
    setParams(result.design.current);
    toast('Design saved — the previous version is kept in history.');
  });

  const restoreVersion = (version: Version) => act(async () => {
    const { label: _label, at: _at, ...fields } = version as any;
    void _label; void _at;
    await saveDesign(fields, `Restored version from ${version.at ? new Date(version.at).toLocaleDateString() : 'history'}`);
  });

  const createOutfit = () => act(async () => {
    if (!character || !outfitName.trim()) return;
    const result: any = await api(`/novels/${story.id}/characters/${character.id}/design/outfits`, {
      method: 'POST',
      body: JSON.stringify({ branchId: story.branchId, name: outfitName.trim(), params: { outfitTop: params.outfitTop, outfitBottom: params.outfitBottom, outfitColor: params.outfitColor, accentColor: params.accentColor, accessories: params.accessories } }),
    });
    setDesign(result.design);
    setOutfitName('');
    toast('Outfit saved.');
  });

  const applyOutfit = (outfit: Outfit) => act(async () => {
    if (!character) return;
    const result: any = await api(`/novels/${story.id}/characters/${character.id}/design/outfits/${outfit.id}/apply`, { method: 'POST', body: JSON.stringify({ branchId: story.branchId }) });
    setDesign(result.design);
    setParams(result.design.current);
    toast(`“${outfit.name}” applied.`);
  });

  const deleteOutfit = (outfit: Outfit) => act(async () => {
    if (!character) return;
    if (!confirm(`Delete outfit “${outfit.name}”?`)) return;
    const result: any = await api(`/novels/${story.id}/characters/${character.id}/design/outfits/${outfit.id}`, { method: 'DELETE', body: JSON.stringify({ branchId: story.branchId }) });
    setDesign(result.design);
    toast('Outfit deleted.');
  });

  const loadPresets = useCallback(async () => {
    try {
      const result: any = await api(`/novels/${story.id}/character-presets?branchId=${story.branchId}`);
      setPresets(result.presets || []);
    } catch { setPresets([]); }
  }, [story.id, story.branchId]);

  useEffect(() => { void loadPresets(); }, [loadPresets]);

  const savePreset = () => act(async () => {
    if (!presetName.trim()) return;
    const result: any = await api(`/novels/${story.id}/character-presets`, {
      method: 'POST',
      body: JSON.stringify({ branchId: story.branchId, name: presetName.trim(), params: { ...paramsRef.current } }),
    });
    setPresets(result.presets || []);
    setPresetName('');
    toast(`Preset “${result.preset?.name || presetName.trim()}” saved for every character.`);
  });

  const applyPreset = (preset: CharacterPreset) => {
    setParams({ ...FALLBACK_DESIGN, ...preset.params });
    toast(`Preset “${preset.name}” loaded — press Save design to apply it to ${character.name}.`);
  };

  const deletePreset = (preset: CharacterPreset) => act(async () => {
    if (!confirm(`Delete preset “${preset.name}”?`)) return;
    const result: any = await api(`/novels/${story.id}/character-presets/${preset.id}`, { method: 'DELETE', body: JSON.stringify({ branchId: story.branchId }) });
    setPresets(result.presets || []);
    toast('Preset deleted.');
  });

  if (!character) {
    return <><PageHeading eyebrow="PHASE 2 · 3D CHARACTER CREATOR" title="3D character creator" description="Design each character's appearance once, then reuse it across scenes." /><p className="muted">Add a character to your story first — designs attach to characters.</p></>;
  }

  return (
    <>
      <PageHeading eyebrow="PHASE 2 · 3D CHARACTER CREATOR" title="3D character creator" description="A persistent visual identity for every character: height, build, hair, outfit, pose and accessories — versioned, with reusable outfits. Procedural figures are stylised mannequins; imported GLB models show the real asset." />
      <div className="studio3d-layout">
        <section className="card studio3d-main">
          <div className="studio3d-toolbar">
            <Field label="Character"><select value={character.id} onChange={e => setCharacterId(e.target.value)}>{characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
            <label className="check-row"><input type="checkbox" checked={turntable} onChange={e => setTurntable(e.target.checked)} /> Turntable</label>
            <Button icon={Camera} onClick={resetCamera}>Reset camera</Button>
            <span className="chip-row" role="group" aria-label="Camera views">
              <button type="button" className="chip" onClick={() => setCameraView('front')}>Front</button>
              <button type="button" className="chip" onClick={() => setCameraView('profile')}>Profile</button>
              <button type="button" className="chip" onClick={() => setCameraView('threequarter')}>¾ view</button>
              <button type="button" className="chip" onClick={() => setCameraView('top')}>Top</button>
            </span>
            <input ref={modelFileRef} type="file" accept=".glb,.gltf,.obj,model/gltf-binary,model/gltf+json,model/obj" className="hidden-file-input" aria-label="Import GLB model file" onChange={e => { const f = e.target.files?.[0]; if (f) void importModel(f); e.target.value = ''; }} />
            {importedModel ? (
              <span className="chip">Model: {importedModel}{savedModel ? ' · saved' : ''}<button type="button" aria-label={savedModel ? 'Remove saved model and use procedural figure' : 'Use procedural figure instead'} onClick={() => void removeModel()}><X size={13} /></button></span>
            ) : (
              <Button icon={Upload} onClick={() => modelFileRef.current?.click()} disabled={Boolean(busy)}>Import GLB model</Button>
            )}
            {modelClips.length > 1 && (
              <Field label="Animation clip"><select value={clipIndex} onChange={e => playClip(Number(e.target.value))} aria-label="Model animation clip">{modelClips.map((clip, i) => <option key={`${clip}-${i}`} value={i}>{clip || `Clip ${i + 1}`}</option>)}</select></Field>
            )}
            <span className="muted small">GLB/glTF models (Meshopt + Draco) save to this character's library — up to 25 MB. The procedural designer always remains available.</span>
          </div>
          <div ref={mountRef} className="scene-viewport" role="img" aria-label={`3D preview of ${character.name}. Drag to orbit around the figure.`} />
          <div className="button-row tight">
            <Button onClick={togglePerfHud} aria-pressed={perfHud}>Perf HUD</Button>
          </div>
          {perfHud && <PerfHud label="Character" getStats={() => ({ frames: perfFramesRef.current, calls: sceneRef.current?.renderer?.info?.render?.calls || 0, triangles: sceneRef.current?.renderer?.info?.render?.triangles || 0 })} />}
          <p className="muted small">Design defaults are seeded from {character.name}'s profile (for example a stated height like “182 cm” or 5'9”). {design ? 'A saved design exists — edits are versioned on save.' : 'No saved design yet — saving creates the first version.'}</p>

          <h3 className="studio3d-subtitle"><History size={16} /> Version history</h3>
          <div className="stack-list">
            {(design?.versions || []).slice().reverse().map((version, index) => (
              <div key={index} className="list-row">
                <span><strong>{version.label || 'Earlier design'}</strong><span className="muted small"> · {version.at ? new Date(version.at).toLocaleString() : ''} · {Number(version.height).toFixed(2)} m, {version.hairStyle}</span></span>
                <Button icon={RotateCcw} onClick={() => void restoreVersion(version)}>Restore</Button>
              </div>
            ))}
            {(design?.versions || []).length === 0 && <p className="muted small">No earlier versions — each save after the first keeps a snapshot here.</p>}
          </div>

          <h3 className="studio3d-subtitle"><Shirt size={16} /> Outfits</h3>
          <div className="inline-form">
            <Field label="Outfit name"><input value={outfitName} onChange={e => setOutfitName(e.target.value)} placeholder="Storm gear" /></Field>
            <Button icon={Plus} onClick={createOutfit} disabled={!outfitName.trim() || Boolean(busy)}>Save current outfit</Button>
          </div>
          <div className="stack-list">
            {(design?.outfits || []).map(outfit => (
              <div key={outfit.id} className="list-row">
                <span><strong>{outfit.name}</strong><span className="muted small"> · {outfit.params.outfitTop || ''} in {outfit.params.outfitColor || ''}</span></span>
                <span className="button-row tight">
                  <Button icon={Check} onClick={() => void applyOutfit(outfit)}>Apply</Button>
                  <Button icon={Trash2} variant="danger" onClick={() => void deleteOutfit(outfit)}>Delete</Button>
                </span>
              </div>
            ))}
            {(design?.outfits || []).length === 0 && <p className="muted small">No saved outfits yet. Set the outfit fields, name it, and save.</p>}
          </div>

          <h3 className="studio3d-subtitle">Character assistant</h3>
          <p className="muted small">Describe a character — the assistant suggests supported design parameters for preview. Nothing changes until you apply.</p>
          <Field label="Character description"><textarea value={charAiPrompt} onChange={e => setCharAiPrompt(e.target.value)} rows={2} placeholder="A tall futuristic explorer with a metallic finish, dark tactical clothing and a helmet" aria-label="Character assistant description" /></Field>
          <div className="button-row tight">
            <Button onClick={suggestCharacter}>Suggest design</Button>
            {charAiSuggestion && <Button onClick={applyCharacterSuggestion}>Apply suggestion</Button>}
          </div>
          {charAiSuggestion && <p className="muted small" role="status">Suggested: {charAiSuggestion.summary}</p>}
          <h3 className="studio3d-subtitle"><Shirt size={16} /> Character presets</h3>
          <p className="muted small">Full-design presets shared by every character in this story — apply one, tweak it, then Save design.</p>
          <div className="inline-form">
            <Field label="Preset name"><input value={presetName} onChange={e => setPresetName(e.target.value)} placeholder="Weathered scout" /></Field>
            <Button icon={Plus} onClick={savePreset} disabled={!presetName.trim() || Boolean(busy)}>Save current as preset</Button>
          </div>
          <div className="stack-list">
            {presets.map(preset => (
              <div key={preset.id} className="list-row">
                <span><strong>{preset.name}</strong><span className="muted small"> · {Number(preset.params.height || 0).toFixed(2)} m, {preset.params.hairStyle || ''}</span></span>
                <span className="button-row tight">
                  <Button icon={Check} onClick={() => applyPreset(preset)}>Apply</Button>
                  <Button icon={Trash2} variant="danger" onClick={() => void deletePreset(preset)}>Delete</Button>
                </span>
              </div>
            ))}
            {presets.length === 0 && <p className="muted small">No shared presets yet.</p>}
          </div>
        </section>

        <aside className="studio3d-side">
          <section className="card">
            <h3>Body &amp; face</h3>
            <Field label={`Height · ${Number(params.height).toFixed(2)} m`}><input type="range" min={1.1} max={2.4} step={0.01} value={params.height} onChange={e => set({ height: Number(e.target.value) })} /></Field>
            <Field label={`Build · ${params.build} of 5`}><input type="range" min={1} max={5} step={1} value={params.build} onChange={e => set({ build: Number(e.target.value) })} /></Field>
            <Field label={`Head size · ${Number(params.headScale || 1).toFixed(2)}×`}><input type="range" min={0.8} max={1.3} step={0.01} value={params.headScale || 1} onChange={e => set({ headScale: Number(e.target.value) })} /></Field>
            <Field label={`Nose size · ${Number(params.noseSize || 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.4} step={0.01} value={params.noseSize || 1} aria-label="Nose size" onChange={e => set({ noseSize: Number(e.target.value) })} /></Field>
            <Field label={`Ear size · ${Number(params.earSize || 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.4} step={0.01} value={params.earSize || 1} aria-label="Ear size" onChange={e => set({ earSize: Number(e.target.value) })} /></Field>
            <Field label={`Jaw width · ${Number(params.jawWidth || 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.4} step={0.01} value={params.jawWidth || 1} aria-label="Jaw width" onChange={e => set({ jawWidth: Number(e.target.value) })} /></Field>
            <Field label={`Chin length · ${Number(params.chinLength || 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.4} step={0.01} value={params.chinLength || 1} aria-label="Chin length" onChange={e => set({ chinLength: Number(e.target.value) })} /></Field>
            <Field label={`Eye size · ${Number(params.eyeScale || 1).toFixed(2)}×`}><input type="range" min={0.7} max={1.4} step={0.01} value={params.eyeScale || 1} aria-label="Eye size" onChange={e => set({ eyeScale: Number(e.target.value) })} /></Field>
            <Field label={`Arm length · ${Number(params.armLength || 1).toFixed(2)}×`}><input type="range" min={0.85} max={1.15} step={0.01} value={params.armLength || 1} aria-label="Arm length" onChange={e => set({ armLength: Number(e.target.value) })} /></Field>
            <Field label={`Leg length · ${Number(params.legLength || 1).toFixed(2)}×`}><input type="range" min={0.85} max={1.15} step={0.01} value={params.legLength || 1} aria-label="Leg length" onChange={e => set({ legLength: Number(e.target.value) })} /></Field>
            <Field label={`Muscle · ${Math.round(Number(params.muscle || 0) * 100)}%`}><input type="range" min={0} max={1} step={0.01} value={params.muscle || 0} aria-label="Muscle definition" onChange={e => set({ muscle: Number(e.target.value) })} /></Field>
            <Field label={`Surface roughness · ${Number(params.roughness ?? 0.75).toFixed(2)}`}><input type="range" min={0} max={1} step={0.01} value={params.roughness ?? 0.75} aria-label="Surface roughness" onChange={e => set({ roughness: Number(e.target.value) })} /></Field>
            <Field label={`Surface metalness · ${Number(params.metalness ?? 0).toFixed(2)}`}><input type="range" min={0} max={1} step={0.01} value={params.metalness ?? 0} aria-label="Surface metalness" onChange={e => set({ metalness: Number(e.target.value) })} /></Field>
            <Field label={`Breadth · ${Number(params.breadth || 1).toFixed(2)}×`}><input type="range" min={0.8} max={1.3} step={0.01} value={params.breadth || 1} onChange={e => set({ breadth: Number(e.target.value) })} /></Field>
            <Field label="Material finish"><select value={params.materialFinish || 'matte'} onChange={e => set({ materialFinish: e.target.value })}><option value="matte">Matte</option><option value="satin">Satin</option><option value="glossy">Glossy</option><option value="metallic">Metallic</option></select></Field>
            <Field label="Skin tone"><span className="swatch-row">{SKIN_TONES.map(tone => <button key={tone} type="button" className={`swatch ${params.skinTone === tone ? 'swatch-active' : ''}`} style={{ background: tone }} aria-label={`Skin tone ${tone}`} aria-pressed={params.skinTone === tone} onClick={() => set({ skinTone: tone })} />)}<input type="color" value={params.skinTone} onChange={e => set({ skinTone: e.target.value })} aria-label="Custom skin tone" /></span></Field>
            <Field label="Eye colour"><span className="swatch-row">{EYE_COLORS.map(c => <button key={c} type="button" className={`swatch ${params.eyeColor === c ? 'swatch-active' : ''}`} style={{ background: c }} aria-label={`Eye colour ${c}`} aria-pressed={params.eyeColor === c} onClick={() => set({ eyeColor: c })} />)}<input type="color" value={params.eyeColor} onChange={e => set({ eyeColor: e.target.value })} aria-label="Custom eye colour" /></span></Field>
            <Field label="Hair style"><select value={params.hairStyle} onChange={e => set({ hairStyle: e.target.value })}>{HAIR_STYLES.map(s => <option key={s} value={s}>{s}</option>)}</select></Field>
            <Field label="Hair colour"><input type="color" value={params.hairColor} onChange={e => set({ hairColor: e.target.value })} /></Field>
            <Field label="Expression"><select value={params.expression} onChange={e => set({ expression: e.target.value })}>{EXPRESSIONS.map(s => <option key={s} value={s}>{s}</option>)}</select></Field>
          </section>

          <section className="card">
            <h3>Outfit &amp; pose</h3>
            <Field label="Top"><select value={params.outfitTop} onChange={e => set({ outfitTop: e.target.value })}>{TOPS.map(s => <option key={s} value={s}>{s}</option>)}</select></Field>
            <Field label="Bottom"><select value={params.outfitBottom} onChange={e => set({ outfitBottom: e.target.value })}>{BOTTOMS.map(s => <option key={s} value={s}>{s}</option>)}</select></Field>
            <div className="field-grid-2">
              <Field label="Outfit colour"><input type="color" value={params.outfitColor} onChange={e => set({ outfitColor: e.target.value })} /></Field>
              <Field label="Accent colour"><input type="color" value={params.accentColor} onChange={e => set({ accentColor: e.target.value })} /></Field>
            </div>
            <Field label="Pose"><select value={params.pose} onChange={e => set({ pose: e.target.value })}>{POSES.map(s => <option key={s} value={s}>{s}</option>)}</select></Field>
            <p className="muted small">Joint editor (procedural figure) — overrides the pose preset per joint, in degrees. Saved with the design.</p>
            {JOINT_SLIDERS.map(joint => (
              <Field key={joint.key} label={`${joint.label} · ${Math.round(Number(params.poseJoints?.[joint.key] || 0))}°`}>
                <input type="range" min={-180} max={180} step={1} value={params.poseJoints?.[joint.key] || 0} aria-label={joint.label}
                  onChange={e => set({ poseJoints: { ...(params.poseJoints || {}), [joint.key]: Number(e.target.value) } })} />
              </Field>
            ))}
            <Field label="Accessories">
              <span className="check-grid">{ACCESSORIES.map(a => (
                <label key={a} className="check-row"><input type="checkbox" checked={params.accessories.includes(a)} onChange={e => set({ accessories: e.target.checked ? [...params.accessories, a] : params.accessories.filter(x => x !== a) })} />{a}</label>
              ))}</span>
            </Field>
            <Field label="Preview lighting"><select value={params.lighting} onChange={e => set({ lighting: e.target.value })}>{LIGHTINGS.map(s => <option key={s} value={s}>{s}</option>)}</select></Field>
            <Field label="Version label (optional)"><input value={label} onChange={e => setLabel(e.target.value)} placeholder="e.g. Winter arc" /></Field>
            <Button icon={Save} variant="primary" onClick={() => void saveDesign()} disabled={Boolean(busy)}>Save design</Button>
            <p className="muted small">Saving snapshots the previous design into version history (last 20 kept).</p>
            <Badge tone="neutral">Designs feed the Cinematic Scene Composer automatically.</Badge>
          </section>

          <section className="card">
            <h3>Rig &amp; animation</h3>
            <p className="muted small" role="status">{rigInfo || 'Rig report appears after the preview loads.'}</p>
            {boneList.length > 0 && (
              <>
                <Field label="Skeleton bone"><select value={selectedBone} aria-label="Skeleton bone" onChange={e => setSelectedBone(e.target.value)}>{boneList.map(name => <option key={name} value={name}>{name}</option>)}</select></Field>
                <div className="field-grid-2">
                  <Field label={`Bone X · ${Math.round(Number(params.skeletonPose?.[selectedBone]?.x || 0))}°`}><input type="range" min={-180} max={180} step={1} value={params.skeletonPose?.[selectedBone]?.x || 0} aria-label="Bone rotation X" onChange={e => rotateBone('x', Number(e.target.value))} /></Field>
                  <Field label={`Bone Y · ${Math.round(Number(params.skeletonPose?.[selectedBone]?.y || 0))}°`}><input type="range" min={-180} max={180} step={1} value={params.skeletonPose?.[selectedBone]?.y || 0} aria-label="Bone rotation Y" onChange={e => rotateBone('y', Number(e.target.value))} /></Field>
                  <Field label={`Bone Z · ${Math.round(Number(params.skeletonPose?.[selectedBone]?.z || 0))}°`}><input type="range" min={-180} max={180} step={1} value={params.skeletonPose?.[selectedBone]?.z || 0} aria-label="Bone rotation Z" onChange={e => rotateBone('z', Number(e.target.value))} /></Field>
                </div>
                <div className="button-row tight"><Button onClick={resetSkeletonPose}>Reset skeleton pose</Button></div>
                <p className="muted small">FK bone rotations save with the design and reapply on load. Playing clips still drives the skeleton.</p>
              </>
            )}
            {importedModel ? <>
              <div className="button-row">
                <Button onClick={toggleAnimPause} disabled={!modelActionsRef.current.length}>{animPlaying ? 'Pause animation' : 'Play animation'}</Button>
                <Button onClick={stopAnim} disabled={!modelActionsRef.current.length}>Stop animation</Button>
              </div>
              <Field label={`Playback speed · ${animSpeed}×`}><input type="range" min={0.25} max={2} step={0.25} value={animSpeed} aria-label="Animation speed" onChange={e => setSpeed(Number(e.target.value))} /></Field>
              <label className="check-row"><input type="checkbox" checked={animLoop} onChange={e => setLooping(e.target.checked)} /> Loop clip</label>
              {clipDuration > 0 && <Field label={`Timeline · ${clipTime.toFixed(1)}s / ${clipDuration.toFixed(1)}s`}>
                <input type="range" min={0} max={clipDuration} step={0.1} value={Math.min(clipTime, clipDuration)} aria-label="Animation timeline scrubber" onChange={e => scrubAnim(Number(e.target.value))} />
              </Field>}
              <p className="muted small">Switching clips crossfades between actions. Scrubbing pauses playback.</p>
            </> : <>
              <Field label="Procedural motion"><select value={proceduralAnim} onChange={e => setProceduralAnim(e.target.value)} aria-label="Procedural motion">{PROCEDURAL_MOTIONS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select></Field>
              <label className="check-row">
                <input type="checkbox" checked={Boolean(params.ikTarget)} onChange={e => set({ ikTarget: e.target.checked ? (params.ikTarget || { x: 0.35, y: -0.35 }) : null })} />
                Right-arm IK target
              </label>
              {params.ikTarget && <>
                <Field label={`Hand target X · ${(params.ikTarget.x).toFixed(2)} m`}><input type="range" min={-0.8} max={0.8} step={0.05} value={params.ikTarget.x} aria-label="IK hand target X" onChange={e => set({ ikTarget: { x: Number(e.target.value), y: params.ikTarget!.y } })} /></Field>
                <Field label={`Hand target Y · ${(params.ikTarget.y).toFixed(2)} m`}><input type="range" min={-1} max={0.2} step={0.05} value={params.ikTarget.y} aria-label="IK hand target Y" onChange={e => set({ ikTarget: { x: params.ikTarget!.x, y: Number(e.target.value) } })} /></Field>
              </>}
              <p className="muted small">Two-bone IK runs on the procedural figure's right arm (shoulder + elbow targets in the frontal plane). Imported skeletons use FK clip playback above.</p>
            </>}
          </section>
        </aside>
      </div>
    </>
  );
}
