import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Camera, Copy, Download, Lock, Magnet, Map as MapIcon, Mountain, Plus, Redo2, RotateCcw, Save, Trash2, Undo2, Unlock, Upload } from 'lucide-react';
import { api } from './api';
import { useApp } from './context';
import { Badge, Button, Field, PageHeading } from './ui';
import { buildFigure, buildKindMesh, FALLBACK_DESIGN, makeLabel, shade } from './figure3d';
import { createLabelManager } from './sceneMetrics';
import { profileBudget, watchContextLoss, watchVisibility } from './perf3d';
import { createStudioRenderer, disposeObjectTree, tweenCameraTo } from './sceneKit';
import PerfHud, { usePerfHudSetting } from './PerfHud';

interface WorldObject {
  id: string; kind: string; name: string; description: string; entityId: string | null;
  chapterId: string | null; x: number; z: number; rotY: number; scale: number;
  color: string | null; connections: string[]; material?: string;
}
interface WorldSettings {
  sky: string; fog: boolean; grid: boolean; mountainCount: number; forestCount: number; waterLevel: number;
  terrain?: string; terrainPaint?: string; timeOfDay?: number; dayCycle?: boolean;
  weather?: string; wind?: number; clouds?: boolean;
  seed?: number; vegetation?: { density: number };
}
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
const KINDS = ['location', 'building', 'mountain', 'forest', 'river', 'ocean', 'landmark', 'custom', 'character'];
const snapshotOfWorld = (w: any) => (w ? JSON.parse(JSON.stringify({ objects: w.objects || [], settings: w.settings || {} })) : null);

// ---- Terrain heightfield (Advanced 3D Evolution Phase 2) ----
// 33x33 grid over the 72m disc, heights quantised to 0.05m steps and stored
// as a comma string in settings.terrain (validated server-side, 1089 values).
const TERRAIN_N = 33;
const TERRAIN_SIZE = 72;
const TERRAIN_CELLS = TERRAIN_N * TERRAIN_N;
const TERRAIN_PAINTS = [
  { label: 'Ground cover', color: '' },
  { label: 'Sand', color: '#d9c08a' },
  { label: 'Rock', color: '#8a8378' },
  { label: 'Snow', color: '#eef2f5' },
  { label: 'Moss', color: '#4a6b5a' },
];
const DEFAULT_SETTINGS: WorldSettings = {
  sky: 'dusk', fog: true, grid: true, mountainCount: 10, forestCount: 24, waterLevel: 30,
  weather: 'none', wind: 0.5, clouds: false, dayCycle: false, seed: 42, vegetation: { density: 0 },
};
const normalizeSettings = (s: any): WorldSettings => ({ ...DEFAULT_SETTINGS, ...(s || {}) });
function decodeTerrain(encoded?: string): number[] {
  const out = new Array(TERRAIN_CELLS).fill(0);
  if (!encoded || typeof encoded !== 'string') return out;
  const parts = encoded.split(',');
  for (let i = 0; i < Math.min(out.length, parts.length); i++) {
    const v = Number(parts[i]);
    if (Number.isFinite(v)) out[i] = Math.max(-40, Math.min(120, v)) / 20;
  }
  return out;
}
const encodeTerrain = (heights: number[]) => heights.map(h => Math.max(-40, Math.min(120, Math.round(h * 20)))).join(',');
const decodePaint = (encoded?: string): string[] => {
  const out = new Array(TERRAIN_CELLS).fill('0');
  if (encoded && typeof encoded === 'string') for (let i = 0; i < Math.min(out.length, encoded.length); i++) if ('01234'.includes(encoded[i])) out[i] = encoded[i];
  return out;
};
function sampleTerrainHeight(heights: number[], x: number, z: number): number {
  const gx = Math.max(0, Math.min(TERRAIN_N - 1, ((x + TERRAIN_SIZE / 2) / TERRAIN_SIZE) * (TERRAIN_N - 1)));
  const gz = Math.max(0, Math.min(TERRAIN_N - 1, ((z + TERRAIN_SIZE / 2) / TERRAIN_SIZE) * (TERRAIN_N - 1)));
  const x0 = Math.floor(gx); const z0 = Math.floor(gz);
  const x1 = Math.min(TERRAIN_N - 1, x0 + 1); const z1 = Math.min(TERRAIN_N - 1, z0 + 1);
  const fx = gx - x0; const fz = gz - z0;
  const at = (xx: number, zz: number) => heights[zz * TERRAIN_N + xx] || 0;
  return (at(x0, z0) * (1 - fx) + at(x1, z0) * fx) * (1 - fz) + (at(x0, z1) * (1 - fx) + at(x1, z1) * fx) * fz;
}
const lerpHex = (a: string, b: string, t: number) => {
  const pa = [1, 3, 5].map(i => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map(i => parseInt(b.slice(i, i + 2), 16));
  return `#${pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
};
const SKY_TOD: Record<string, number> = { day: 13, dusk: 18.4, night: 22, dawn: 6.8 };
const DAY_STOPS = [
  { h: 0, bg: '#070b1d', sun: '#8fa3d9', i: 0.25 },
  { h: 5.5, bg: '#0d1330', sun: '#8fa3d9', i: 0.22 },
  { h: 7, bg: '#c98d6d', sun: '#ffb37a', i: 0.9 },
  { h: 10, bg: '#8fb8d8', sun: '#fff4e0', i: 1.7 },
  { h: 16, bg: '#8fb8d8', sun: '#fff1d8', i: 1.55 },
  { h: 18.6, bg: '#43355e', sun: '#ff9e66', i: 0.75 },
  { h: 20, bg: '#0b1026', sun: '#8fa3d9', i: 0.28 },
  { h: 24, bg: '#070b1d', sun: '#8fa3d9', i: 0.25 },
];
function skyAtTime(settings: WorldSettings) {
  const tod = typeof settings.timeOfDay === 'number' ? settings.timeOfDay : (SKY_TOD[settings.sky] ?? 18.4);
  let a = DAY_STOPS[0]; let b = DAY_STOPS[DAY_STOPS.length - 1];
  for (let i = 0; i < DAY_STOPS.length - 1; i++) if (tod >= DAY_STOPS[i].h && tod <= DAY_STOPS[i + 1].h) { a = DAY_STOPS[i]; b = DAY_STOPS[i + 1]; break; }
  const t = Math.max(0, Math.min(1, (tod - a.h) / Math.max(0.01, b.h - a.h)));
  const angle = ((tod - 6) / 12) * Math.PI;
  const elev = Math.max(0.06, Math.sin(angle));
  return {
    tod,
    bg: lerpHex(a.bg, b.bg, t),
    sunColor: lerpHex(a.sun, b.sun, t),
    sunIntensity: a.i + (b.i - a.i) * t,
    hemiIntensity: 0.35 + elev * 0.85,
    sunPos: [Math.cos(angle) * 55, 6 + elev * 46, 24] as [number, number, number],
  };
}
const BIOME_PRESETS: Record<string, { label: string; patch: Partial<WorldSettings>; paint: (h: number, n: number) => string }> = {
  highlands: { label: 'Highlands', patch: { sky: 'day', timeOfDay: 10, mountainCount: 28, forestCount: 12, waterLevel: 22 }, paint: (h, n) => (h > 2.4 || n > 0.72 ? '2' : h < -0.3 ? '4' : '0') },
  desert: { label: 'Desert', patch: { sky: 'day', timeOfDay: 13, mountainCount: 6, forestCount: 2, waterLevel: 8 }, paint: (h, n) => (h > 3 ? '2' : '1') },
  snowfield: { label: 'Snowfield', patch: { sky: 'day', timeOfDay: 11, mountainCount: 12, forestCount: 18, waterLevel: 34 }, paint: h => (h < -0.4 ? '4' : '3') },
  coast: { label: 'Coast', patch: { sky: 'day', timeOfDay: 15, mountainCount: 4, forestCount: 14, waterLevel: 62 }, paint: h => (h < 0.4 ? '1' : h > 3 ? '2' : '0') },
  vale: { label: 'Forest vale', patch: { sky: 'dawn', timeOfDay: 7.5, mountainCount: 8, forestCount: 60, waterLevel: 30 }, paint: (h, n) => (n > 0.6 ? '4' : '0') },
};

/** Dispose GPU resources before replacing generated scene graphs. Group.clear() only detaches nodes; it does not release geometries, materials or textures. */

function seeded(seedText: string) {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i++) { h ^= seedText.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => { h = Math.imul(h ^ (h >>> 15), h | 1); h ^= h + Math.imul(h ^ (h >>> 7), h | 61); return ((h ^ (h >>> 14)) >>> 0) / 4294967296; };
}

// ---- Seeded procedural generation (Advanced 3D Evolution S3) ----
// Deterministic value-noise heightfields on the fixed 33x33 grid. Heights
// are metres (quantised on save by encodeTerrain). Shapes reuse the same
// seeded() PRNG the scenery scatter already uses, so a seed always
// reproduces the same world.
const GEN_SHAPES = ['mountains', 'valleys', 'islands', 'desert', 'plains'] as const;
type GenShape = typeof GEN_SHAPES[number];
function makeValueNoise(rand: () => number) {
  const grid = 64;
  const values = new Float32Array((grid + 1) * (grid + 1));
  for (let i = 0; i < values.length; i++) values[i] = rand();
  const at = (x: number, y: number) => values[y * (grid + 1) + x];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  return (x: number, y: number) => {
    const gx = Math.floor(x); const gy = Math.floor(y);
    const fx = smooth(x - gx); const fy = smooth(y - gy);
    const x0 = Math.max(0, Math.min(grid, gx)); const y0 = Math.max(0, Math.min(grid, gy));
    const x1 = Math.min(grid, x0 + 1); const y1 = Math.min(grid, y0 + 1);
    const top = at(x0, y0) * (1 - fx) + at(x1, y0) * fx;
    const bot = at(x0, y1) * (1 - fx) + at(x1, y1) * fx;
    return top * (1 - fy) + bot * fy;
  };
}
function generateHeightfield(seedNum: number, shape: GenShape): number[] {
  const rand = seeded(`gen-${seedNum}-${shape}`);
  const noise = makeValueNoise(rand);
  const fbm = (x: number, y: number, octaves: number) => {
    let sum = 0; let amp = 0.5; let freq = 4; let norm = 0;
    for (let o = 0; o < octaves; o++) { sum += amp * noise((x * freq) / TERRAIN_N * 8, (y * freq) / TERRAIN_N * 8); norm += amp; amp *= 0.5; freq *= 2; }
    return sum / norm;
  };
  const out = new Array(TERRAIN_CELLS).fill(0);
  const centre = (TERRAIN_N - 1) / 2;
  for (let gz = 0; gz < TERRAIN_N; gz++) {
    for (let gx = 0; gx < TERRAIN_N; gx++) {
      const n = fbm(gx, gz, 5);
      const dist = Math.hypot(gx - centre, gz - centre) / centre; // 0 centre .. ~1.4 corners
      let h = 0;
      if (shape === 'mountains') h = -0.6 + Math.pow(n, 1.6) * 5.4 + (dist > 1 ? -0.8 : 0);
      else if (shape === 'valleys') h = -0.4 + Math.pow(n, 2.2) * 2.2 + dist * dist * 3.2;
      else if (shape === 'islands') h = -1.6 + Math.pow(n, 1.5) * 3.4 - Math.pow(Math.max(0, dist - 0.25), 2) * 6.5;
      else if (shape === 'desert') h = -0.3 + n * 1.1 + Math.sin(gx * 0.35 + n * 6) * 0.35;
      else h = -0.2 + n * 1.3;
      out[gz * TERRAIN_N + gx] = Math.max(-2, Math.min(6, h));
    }
  }
  return out;
}
function terrainSlopeAt(heights: number[], gx: number, gz: number): number {
  const at = (x: number, z: number) => heights[Math.max(0, Math.min(TERRAIN_N - 1, z)) * TERRAIN_N + Math.max(0, Math.min(TERRAIN_N - 1, x))] || 0;
  const dx = at(gx + 1, gz) - at(gx - 1, gz);
  const dz = at(gx, gz + 1) - at(gx, gz - 1);
  return Math.hypot(dx, dz) / 2;
}
function autoPaintFor(heights: number[], seedNum: number): string[] {
  const rand = seeded(`paint-${seedNum}`);
  const mossNoise = makeValueNoise(rand);
  const out = new Array(TERRAIN_CELLS).fill('0');
  for (let gz = 0; gz < TERRAIN_N; gz++) {
    for (let gx = 0; gx < TERRAIN_N; gx++) {
      const idx = gz * TERRAIN_N + gx;
      const h = heights[idx] || 0;
      const slope = terrainSlopeAt(heights, gx, gz);
      let paint = '0'; // ground cover
      if (h > 3.1) paint = '3'; // snow caps
      else if (slope > 0.85 || h > 2.2) paint = '2'; // rock faces/peaks
      else if (h < 0.05) paint = '1'; // sand at/below shoreline
      else if (mossNoise(gx / 4, gz / 4) > 0.62 && slope < 0.5) paint = '4'; // moss patches
      out[idx] = paint;
    }
  }
  return out;
}
function erodeHeights(src: number[], passes: number): number[] {
  const heights = [...src];
  const at = (arr: number[], x: number, z: number) => arr[z * TERRAIN_N + x];
  for (let p = 0; p < passes; p++) {
    const next = [...heights];
    for (let gz = 0; gz < TERRAIN_N; gz++) {
      for (let gx = 0; gx < TERRAIN_N; gx++) {
        const idx = gz * TERRAIN_N + gx;
        const h = heights[idx];
        let lowest = h; let lowIdx = idx;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nx = gx + dx; const nz = gz + dz;
          if (nx < 0 || nz < 0 || nx >= TERRAIN_N || nz >= TERRAIN_N) continue;
          const nh = at(heights, nx, nz);
          if (nh < lowest) { lowest = nh; lowIdx = nz * TERRAIN_N + nx; }
        }
        const diff = h - lowest;
        if (diff > 0.45 && lowIdx !== idx) {
          const move = (diff - 0.45) * 0.35;
          next[idx] = h - move;
          next[lowIdx] = lowest + move * 0.8;
        }
      }
    }
    heights.splice(0, heights.length, ...next);
  }
  return heights.map(h => Math.max(-2, Math.min(6, h)));
}
interface ScatterItem { x: number; y: number; z: number; scale: number; rot: number }
function scatterVegetation(seedNum: number, heights: number[], paint: string[], density: number): { trees: ScatterItem[]; rocks: ScatterItem[] } {
  const trees: ScatterItem[] = []; const rocks: ScatterItem[] = [];
  if (!density || density <= 0) return { trees, rocks };
  const rand = seeded(`veg-${seedNum}`);
  const cap = 900;
  for (let gz = 1; gz < TERRAIN_N - 1; gz++) {
    for (let gx = 1; gx < TERRAIN_N - 1; gx++) {
      if (rand() > density) continue;
      const wx = ((gx + rand() - 0.5) / (TERRAIN_N - 1) - 0.5) * TERRAIN_SIZE;
      const wz = ((gz + rand() - 0.5) / (TERRAIN_N - 1) - 0.5) * TERRAIN_SIZE;
      if (Math.hypot(wx, wz) > 35) continue;
      const h = sampleTerrainHeight(heights, wx, wz);
      const slope = terrainSlopeAt(heights, gx, gz);
      const p = paint[gz * TERRAIN_N + gx] || '0';
      const item: ScatterItem = { x: wx, y: h, z: wz, scale: 0.75 + rand() * 0.7, rot: rand() * Math.PI * 2 };
      if (p === '2' || slope > 0.8) { if (rocks.length < 320) rocks.push(item); }
      else if ((p === '0' || p === '4') && h > 0.1 && slope < 0.55 && trees.length < cap) trees.push(item);
    }
  }
  return { trees, rocks };
}
function terrainSignature(heights: number[], paint: string[]): string {
  let hash = 0;
  for (let i = 0; i < heights.length; i += 7) hash = (hash * 31 + Math.round((heights[i] || 0) * 20) + (paint[i]?.charCodeAt(0) || 48)) | 0;
  return `${hash}`;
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
  const [brushMode, setBrushMode] = useState('select');
  const brushModeRef = useRef('select');
  brushModeRef.current = brushMode;
  const [brushSize, setBrushSize] = useState(6);
  const brushSizeRef = useRef(6);
  brushSizeRef.current = brushSize;
  const [brushStrength, setBrushStrength] = useState(0.8);
  const brushStrengthRef = useRef(0.8);
  brushStrengthRef.current = brushStrength;
  const [brushPaint, setBrushPaint] = useState(2);
  const brushPaintRef = useRef(2);
  brushPaintRef.current = brushPaint;
  const [gizmoMode, setGizmoMode] = useState<'translate' | 'rotate' | 'scale'>('translate');
  const gizmoModeRef = useRef<'translate' | 'rotate' | 'scale'>('translate');
  gizmoModeRef.current = gizmoMode;
  const [gizmoSpace, setGizmoSpace] = useState<'local' | 'world'>('world');
  const gizmoSpaceRef = useRef<'local' | 'world'>('world');
  gizmoSpaceRef.current = gizmoSpace;
  const [gizmoEnabled, setGizmoEnabled] = useState(true);
  const gizmoEnabledRef = useRef(true);
  gizmoEnabledRef.current = gizmoEnabled;
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectedIdsRef = useRef<string[]>([]);
  selectedIdsRef.current = selectedIds;
  const heightsRef = useRef<number[]>(new Array(TERRAIN_CELLS).fill(0));
  const paintRef = useRef<string[]>(new Array(TERRAIN_CELLS).fill('0'));
  const brushStrokeRef = useRef<any>(null);
  const gizmoSnapshotRef = useRef<any>(null);
  const selectObjectRef = useRef<(id: string | null, additive?: boolean) => void>(() => undefined);
  selectObjectRef.current = (id, additive) => {
    if (!id) { setSelectedId(null); setSelectedIds([]); return; }
    setSelectedId(id);
    setSelectedIds(prev => additive ? (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]) : [id]);
  };
  const worldImportRef = useRef<HTMLInputElement | null>(null);
  const cameraTweenRef = useRef(0);
  const pushHistoryRef = useRef<(snap?: any) => void>(() => undefined);
  const flyModeRef = useRef(false);
  const characterDesignsRef = useRef<Map<string, any>>(new Map());
  const [flyMode, setFlyMode] = useState(false);
  const [genSeed, setGenSeed] = useState(42);
  const [genShape, setGenShape] = useState<GenShape>('mountains');
  const [erodePasses, setErodePasses] = useState(2);
  const [terrainVersion, setTerrainVersion] = useState(0);
  const [placeCharacterId, setPlaceCharacterId] = useState('');
  const [cityDensity, setCityDensity] = useState(0.55);
  const [prefabs, setPrefabs] = useState<any[]>([]);
  const [insertPrefabId, setInsertPrefabId] = useState('');
  const [bookmarks, setBookmarks] = useState<{ name: string; pos: number[]; target: number[] }[]>([]);
  const [bookmarkName, setBookmarkName] = useState('');
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const perfFramesRef = useRef(0);
  const [perfHud, togglePerfHud] = usePerfHudSetting();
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
    setSettingsDraft(normalizeSettings(loaded.settings));
    setSelectedId(null); setSelectedIds([]);
    setObjectDraft(null);
    if (loadedWorldIdRef.current !== loaded.id) { loadedWorldIdRef.current = loaded.id; setPast([]); setFuture([]); }
  }, [story.id, story.branchId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void loadWorlds().then(list => { if (list[0]) void loadWorld(list[0].id); }).catch(() => undefined); }, [loadWorlds, loadWorld]);

  // ---- Three.js scene lifecycle ----
  const syncScene = useCallback((THREE: any, scene: any, current: World) => {
    const refs = sceneRef.current;
    if (!refs) return;
    const settings = normalizeSettings(current.settings);
    refs.currentSettings = settings;
    heightsRef.current = decodeTerrain(settings.terrain);
    paintRef.current = decodePaint(settings.terrainPaint);
    const sky = SKIES[settings.sky] || SKIES.dusk;
    const skyInfo = skyAtTime(settings);
    refs.skyInfo = skyInfo;
    refs.dayTod = skyInfo.tod;
    scene.background = new THREE.Color(skyInfo.bg);
    const foggy = settings.weather === 'rain';
    scene.fog = settings.fog ? new THREE.Fog(skyInfo.bg, foggy ? 13 : 26, foggy ? 52 : 78) : null;
    if (refs.sun) {
      refs.sun.position.set(...skyInfo.sunPos);
      refs.sun.intensity = skyInfo.sunIntensity;
      refs.sun.color.set(skyInfo.sunColor);
    }
    if (refs.hemi) refs.hemi.intensity = skyInfo.hemiIntensity;

    // Environment group
    disposeObjectTree(refs.envGroup);
    refs.terrainMesh = null;
    refs.weatherPoints = null;
    refs.clouds = [];
    const refreshTerrain = () => {
      const mesh = refs.terrainMesh;
      if (!mesh) return;
      const pos = mesh.geometry.attributes.position;
      const colors = mesh.geometry.attributes.color;
      const tmp = new THREE.Color();
      const snow = new THREE.Color('#eef2f5');
      const bed = new THREE.Color('#39544c');
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i); const z = pos.getZ(i);
        const gx = Math.max(0, Math.min(TERRAIN_N - 1, Math.round(((x + TERRAIN_SIZE / 2) / TERRAIN_SIZE) * (TERRAIN_N - 1))));
        const gz = Math.max(0, Math.min(TERRAIN_N - 1, Math.round(((z + TERRAIN_SIZE / 2) / TERRAIN_SIZE) * (TERRAIN_N - 1))));
        const idx = gz * TERRAIN_N + gx;
        const h = heightsRef.current[idx] || 0;
        pos.setY(i, h);
        const paint = paintRef.current[idx] || '0';
        const base = paint === '0' ? sky.ground : (TERRAIN_PAINTS[Number(paint)]?.color || sky.ground);
        tmp.set(base);
        if (h > 3.4) tmp.lerp(snow, Math.min(0.78, (h - 3.4) / 2.2));
        else if (h < -0.9) tmp.lerp(bed, Math.min(0.62, (-0.9 - h) / 1.6));
        if (colors) colors.setXYZ(i, tmp.r, tmp.g, tmp.b);
      }
      pos.needsUpdate = true;
      if (colors) colors.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    };
    refs.refreshTerrain = refreshTerrain;
    const terrainGeo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, TERRAIN_N - 1, TERRAIN_N - 1);
    terrainGeo.rotateX(-Math.PI / 2);
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(terrainGeo.attributes.position.count * 3), 3));
    const ground = new THREE.Mesh(terrainGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    ground.name = 'terrain';
    ground.receiveShadow = profileBudget().shadows;
    refs.envGroup.add(ground);
    refs.terrainMesh = ground;
    refreshTerrain();
    const maxHeight = Math.max(0, ...heightsRef.current);
    const grid = new THREE.GridHelper(72, 36, 0x9fb4c8, 0x5a6b7d);
    (grid.material as any).transparent = true; (grid.material as any).opacity = 0.35;
    grid.position.y = maxHeight + 0.07;
    grid.visible = Boolean(settings.grid);
    refs.envGroup.add(grid);
    const water = new THREE.Mesh(
      new THREE.CircleGeometry(35, 48),
      new THREE.MeshStandardMaterial({ color: '#2f6fb8', roughness: 0.15, metalness: 0.25, transparent: true, opacity: 0.55 }),
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = -0.45 + (Number(settings.waterLevel) || 30) / 100 * 1.1;
    refs.envGroup.add(water);
    refs.water = water;
    refs.waterBaseY = water.position.y;

    // Instanced vegetation (Evolution S3): deterministic scatter from the
    // world seed + terrain, rebuilt only when its inputs change.
    const vegDensity = Math.max(0, Math.min(1, Number(settings.vegetation?.density) || 0));
    const vegBudget = profileBudget();
    const vegSig = `${settings.seed ?? 42}|${vegDensity}|${terrainSignature(heightsRef.current, paintRef.current)}|${vegBudget.heroParticles > 0 ? 1 : 0}`;
    if (!refs.vegGroup) { refs.vegGroup = new THREE.Group(); scene.add(refs.vegGroup); }
    if (refs.vegSig !== vegSig) {
      refs.vegSig = vegSig;
      disposeObjectTree(refs.vegGroup);
      if (vegDensity > 0 && vegBudget.heroParticles > 0) {
        const scatter = scatterVegetation(Number(settings.seed ?? 42), heightsRef.current, paintRef.current, vegDensity);
        const dummy = new THREE.Object3D();
        const trunkGeo = new THREE.CylinderGeometry(0.06, 0.1, 0.9, 6); trunkGeo.translate(0, 0.45, 0);
        const canopyGeo = new THREE.ConeGeometry(0.65, 1.7, 8); canopyGeo.translate(0, 1.55, 0);
        const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: '#6b4632', roughness: 1 }), Math.max(1, scatter.trees.length));
        const canopies = new THREE.InstancedMesh(canopyGeo, new THREE.MeshStandardMaterial({ color: '#3f6b3a', roughness: 1, flatShading: true }), Math.max(1, scatter.trees.length));
        scatter.trees.forEach((t, i) => {
          dummy.position.set(t.x, t.y - 0.05, t.z);
          dummy.rotation.set(0, t.rot, 0);
          dummy.scale.setScalar(t.scale);
          dummy.updateMatrix();
          trunks.setMatrixAt(i, dummy.matrix);
          canopies.setMatrixAt(i, dummy.matrix);
        });
        trunks.count = scatter.trees.length; canopies.count = scatter.trees.length;
        trunks.castShadow = vegBudget.shadows; canopies.castShadow = vegBudget.shadows;
        refs.vegGroup.add(trunks, canopies);
        if (scatter.rocks.length) {
          const rockGeo = new THREE.IcosahedronGeometry(0.4, 0);
          const rocks = new THREE.InstancedMesh(rockGeo, new THREE.MeshStandardMaterial({ color: '#8a8378', roughness: 1, flatShading: true }), scatter.rocks.length);
          scatter.rocks.forEach((r, i) => {
            dummy.position.set(r.x, r.y + 0.05, r.z);
            dummy.rotation.set(r.rot, r.rot * 1.7, 0);
            dummy.scale.set(r.scale, r.scale * 0.7, r.scale);
            dummy.updateMatrix();
            rocks.setMatrixAt(i, dummy.matrix);
          });
          rocks.castShadow = vegBudget.shadows;
          refs.vegGroup.add(rocks);
        }
      }
    }

    const rand = seeded(current.id);
    for (let i = 0; i < (settings.mountainCount || 0); i++) {
      const angle = rand() * Math.PI * 2;
      const radius = 40 + rand() * 16;
      const m = buildKindMesh(THREE, 'mountain', null, 1.6 + rand() * 2.4);
      m.position.set(Math.cos(angle) * radius, sampleTerrainHeight(heightsRef.current, Math.cos(angle) * radius, Math.sin(angle) * radius) - 0.12, Math.sin(angle) * radius);
      m.rotation.y = rand() * Math.PI;
      m.traverse((child: any) => { if (child.isMesh) { child.castShadow = profileBudget().shadows; child.receiveShadow = profileBudget().shadows; } });
      refs.envGroup.add(m);
    }
    for (let i = 0; i < (settings.forestCount || 0); i++) {
      const angle = rand() * Math.PI * 2;
      const radius = 5 + rand() * 27;
      const t = buildKindMesh(THREE, 'forest', null, 0.8 + rand() * 0.9);
      t.position.set(Math.cos(angle) * radius, sampleTerrainHeight(heightsRef.current, Math.cos(angle) * radius, Math.sin(angle) * radius) - 0.05, Math.sin(angle) * radius);
      t.traverse((child: any) => { if (child.isMesh) { child.castShadow = profileBudget().shadows; child.receiveShadow = profileBudget().shadows; } });
      refs.envGroup.add(t);
    }

    // Weather particles + clouds (budget-gated: off on the low profile)
    const particleBudget = profileBudget().heroParticles || 0;
    if ((settings.weather === 'rain' || settings.weather === 'snow') && particleBudget > 0) {
      const count = Math.min(1600, particleBudget * 10);
      const positions = new Float32Array(count * 3);
      const wrand = seeded(`${current.id}-weather`);
      for (let i = 0; i < count; i++) { positions[i * 3] = wrand() * 84 - 42; positions[i * 3 + 1] = wrand() * 26; positions[i * 3 + 2] = wrand() * 84 - 42; }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const points = new THREE.Points(geo, new THREE.PointsMaterial({
        color: settings.weather === 'rain' ? '#bcd6ff' : '#ffffff',
        size: settings.weather === 'rain' ? 0.13 : 0.2, transparent: true,
        opacity: settings.weather === 'rain' ? 0.65 : 0.9, depthWrite: false,
      }));
      points.userData.weather = settings.weather;
      refs.envGroup.add(points);
      refs.weatherPoints = points;
    }
    if (settings.clouds && particleBudget > 0) {
      const cloudCount = 6 + Math.round(particleBudget / 25);
      const cloudMat = new THREE.MeshStandardMaterial({ color: '#f4f7fa', transparent: true, opacity: 0.72, roughness: 1 });
      const crand = seeded(`${current.id}-clouds`);
      for (let i = 0; i < cloudCount; i++) {
        const cloud = new THREE.Group();
        for (let j = 0; j < 3; j++) {
          const puff = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), cloudMat);
          puff.position.set(j * 1.7 - 1.7, crand() * 0.5, crand() * 1.2 - 0.6);
          puff.scale.set(2.4 + crand() * 1.4, 0.65, 1.3 + crand() * 0.5);
          cloud.add(puff);
        }
        const a = crand() * Math.PI * 2;
        const r = 12 + crand() * 36;
        cloud.position.set(Math.cos(a) * r, 17 + crand() * 7, Math.sin(a) * r);
        cloud.userData.cloud = true;
        refs.envGroup.add(cloud);
        refs.clouds.push(cloud);
      }
    }

    // Objects + connection paths
    disposeObjectTree(refs.objectGroup);
    const byId = new Map((current.objects || []).map(o => [o.id, o]));
    for (const obj of current.objects || []) {
      const mesh = obj.kind === 'character'
        ? buildFigure(THREE, { ...FALLBACK_DESIGN, ...((characterDesignsRef.current.get(obj.entityId || '') as any) || {}) })
        : buildKindMesh(THREE, obj.kind, obj.color, obj.scale || 1, obj.material);
      if (obj.kind === 'character') mesh.scale.setScalar(obj.scale || 1);
      mesh.position.set(obj.x, sampleTerrainHeight(heightsRef.current, obj.x, obj.z) - 0.05, obj.z);
      mesh.rotation.y = ((obj.rotY || 0) * Math.PI) / 180;
      mesh.traverse((child: any) => { child.userData.objectId = obj.id; if (child.isMesh) { child.castShadow = profileBudget().shadows; child.receiveShadow = profileBudget().shadows; } });
      const label = makeLabel(THREE, obj.name, '#ffffff', 0.85, { maxChars: 20 });
      label.position.y = 2.6 * (obj.scale || 1);
      label.traverse((child: any) => { child.userData.objectId = obj.id; });
      mesh.add(label);
      refs.labels?.register(label, { priority: 2, pixels: 14 });
      refs.objectGroup.add(mesh);
    }
    const lineMat = new THREE.LineBasicMaterial({ color: 0x60dfbd, transparent: true, opacity: 0.75 });
    for (const obj of current.objects || []) {
      for (const targetId of obj.connections || []) {
        const target = byId.get(targetId);
        if (!target) continue;
        const yA = sampleTerrainHeight(heightsRef.current, obj.x, obj.z);
        const yB = sampleTerrainHeight(heightsRef.current, target.x, target.z);
        const curve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(obj.x, yA + 1.1, obj.z),
          new THREE.Vector3((obj.x + target.x) / 2, Math.max(yA, yB) + 2.6, (obj.z + target.z) / 2),
          new THREE.Vector3(target.x, yB + 1.1, target.z),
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
      const renderer = createStudioRenderer(THREE);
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
      const hemi = new THREE.HemisphereLight(0xdfe8ff, 0x3a4a3f, 1.05);
      scene.add(hemi);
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

      const findTopObject = (id: string) => objectGroup.children.find((c: any) => { let found = false; c.traverse((n: any) => { if (n.userData.objectId === id) found = true; }); return found; });
      // Transform gizmo (Phase 5): translate/rotate/scale the selected object.
      const { TransformControls } = await import('three/addons/controls/TransformControls.js');
      const gizmo = new TransformControls(camera, renderer.domElement);
      gizmo.setMode(gizmoModeRef.current);
      gizmo.setSpace(gizmoSpaceRef.current);
      gizmo.enabled = gizmoEnabledRef.current;
      scene.add(gizmo.getHelper());
      const selectionHelpers: any[] = [];
      const attachedObjectId = () => {
        const target: any = gizmo.object;
        if (!target) return null;
        let found: string | null = null;
        target.traverse?.((n: any) => { if (!found && n.userData.objectId) found = n.userData.objectId; });
        return found;
      };
      const persistGizmo = async () => {
        const id = attachedObjectId();
        const current = worldRef.current;
        const obj: any = gizmo.object;
        if (!id || !current || !obj) return;
        const round1 = (v: number) => Math.round(v * 10) / 10;
        const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
        const payload: any = {
          x: round1(clamp(obj.position.x, -40, 40)), z: round1(clamp(obj.position.z, -40, 40)),
          rotY: Math.round(THREE.MathUtils.radToDeg(obj.rotation.y)), scale: round1(clamp(obj.scale.x, 0.3, 4)),
        };
        try {
          const result: any = await api(`/novels/${story.id}/worlds3d/${current.id}/objects/${id}`, { method: 'PATCH', body: JSON.stringify({ ...branchBody, ...payload }) });
          if (result.world) setWorld(result.world); else void loadWorld(current.id);
        } catch { void loadWorld(current.id); }
      };
      gizmo.addEventListener('mouseDown', () => {
        gizmoSnapshotRef.current = snapshotOfWorld(worldRef.current);
        gizmo.setTranslationSnap(snapRef.current ? 0.5 : null);
        gizmo.setRotationSnap(Math.PI / 12);
        gizmo.setScaleSnap(0.1);
      });
      gizmo.addEventListener('dragging-changed', (event: any) => {
        controls.enabled = !event.value;
        if (!event.value && gizmoSnapshotRef.current) {
          pushHistoryRef.current(gizmoSnapshotRef.current);
          gizmoSnapshotRef.current = null;
          void persistGizmo();
        }
      });
      gizmo.addEventListener('objectChange', () => { for (const h of selectionHelpers) h.update?.(); });
      const attachGizmo = (id: string | null) => {
        if (!gizmoEnabledRef.current || !id) { gizmo.detach(); return; }
        const top = findTopObject(id);
        if (top) { gizmo.attach(top); gizmo.setMode(gizmoModeRef.current); gizmo.setSpace(gizmoSpaceRef.current); gizmo.enabled = true; }
        else gizmo.detach();
      };
      const focusObject = (id: string) => {
        const top = findTopObject(id);
        if (!top) return;
        const p = top.position;
        const dir = camera.position.clone().sub(controls.target);
        if (dir.lengthSq() < 0.01) dir.set(8, 6, 10);
        dir.normalize().multiplyScalar(Math.max(6, (top.scale.x || 1) * 7));
        tweenCameraTo(camera, controls, [p.x + dir.x, p.y + 1 + dir.y, p.z + dir.z], [p.x, p.y + 1, p.z], 700, window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      };

      const selectionGroup = new THREE.Group();
      scene.add(selectionGroup);
      const applySelection = () => {
        const ids = selectedIdsRef.current?.length ? selectedIdsRef.current : (selectedRef.current ? [selectedRef.current] : []);
        const idSet = new Set(ids);
        objectGroup.traverse((child: any) => {
          if (child.material && 'emissive' in child.material && child.userData.objectId) {
            child.material.emissive = new THREE.Color(idSet.has(child.userData.objectId) ? 0x2a6b57 : 0x000000);
          }
        });
        while (selectionGroup.children.length) {
          const helper: any = selectionGroup.children[0];
          selectionGroup.remove(helper);
          helper.geometry?.dispose?.();
          helper.material?.dispose?.();
        }
        selectionHelpers.length = 0;
        for (const id of ids) {
          const top = findTopObject(id);
          if (!top) continue;
          const helper: any = new THREE.BoxHelper(top, 0x5ce0bb);
          helper.material.depthTest = false;
          helper.renderOrder = 99;
          selectionGroup.add(helper);
          selectionHelpers.push(helper);
        }
        attachGizmo(selectedRef.current);
      };
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      let viewportVisible = true;
      let raf = 0;
      let lastNow = performance.now();
      const flyKeys = new Set<string>();
      const stepEnvironment = () => {
        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0, (now - lastNow) / 1000));
        lastNow = now;
        const refs: any = sceneRef.current;
        if (!refs) return;
        const settings: any = refs.currentSettings || {};
        const wind = Number(settings.wind) || 0;
        if (refs.weatherPoints) {
          const attr = refs.weatherPoints.geometry.attributes.position;
          const falling = refs.weatherPoints.userData.weather === 'rain' ? 24 : 2.4;
          for (let i = 0; i < attr.count; i++) {
            let y = attr.getY(i) - falling * dt;
            let x = attr.getX(i) + wind * 3 * dt;
            if (y < 0) y = 26;
            if (x > 42) x = -42;
            attr.setY(i, y); attr.setX(i, x);
          }
          attr.needsUpdate = true;
        }
        for (const cloud of refs.clouds || []) {
          cloud.position.x += (0.5 + wind * 1.6) * dt;
          if (cloud.position.x > 58) cloud.position.x = -58;
        }
        if (refs.water) refs.water.position.y = (refs.waterBaseY ?? refs.water.position.y) + Math.sin(now / 900) * 0.03;
        if (flyModeRef.current && flyKeys.size && refs.camera && refs.controls) {
          const THREE_NS = refs.THREE;
          const forward = new THREE_NS.Vector3();
          refs.camera.getWorldDirection(forward);
          forward.y = 0;
          if (forward.lengthSq() < 0.0001) forward.set(0, 0, -1);
          forward.normalize();
          const right = new THREE_NS.Vector3().crossVectors(forward, new THREE_NS.Vector3(0, 1, 0));
          const move = new THREE_NS.Vector3();
          if (flyKeys.has('w')) move.add(forward);
          if (flyKeys.has('s')) move.sub(forward);
          if (flyKeys.has('a')) move.sub(right);
          if (flyKeys.has('d')) move.add(right);
          if (flyKeys.has('e')) move.y += 1;
          if (flyKeys.has('q')) move.y -= 1;
          if (move.lengthSq() > 0) {
            move.normalize().multiplyScalar(14 * dt);
            refs.camera.position.add(move);
            refs.controls.target.add(move);
          }
        }
        if (settings.dayCycle && refs.sun) {
          refs.dayTod = ((refs.dayTod ?? 12) + dt * 0.05) % 24;
          const info = skyAtTime({ ...settings, timeOfDay: refs.dayTod });
          refs.skyInfo = info;
          if ((scene.background as any)?.isColor) (scene.background as any).set(info.bg);
          refs.sun.position.set(...info.sunPos);
          refs.sun.intensity = info.sunIntensity;
          refs.sun.color.set(info.sunColor);
          if (refs.hemi) refs.hemi.intensity = info.hemiIntensity;
          if ((scene.fog as any)?.color) (scene.fog as any).color.set(info.bg);
        }
      };
      const labels = createLabelManager(camera);
      const paint = () => {
        controls.update();
        labels.update(renderer.domElement.clientWidth || mount.clientWidth, renderer.domElement.clientHeight || mount.clientHeight, camera);
        renderer.render(scene, camera);
      };
      const renderOnce = () => { paint(); };
      const loop = () => {
        if (!viewportVisible) { raf = 0; return; }
        raf = requestAnimationFrame(loop);
        perfFramesRef.current++;
        stepEnvironment();
        paint();
      };
      const unwatchVisibility = watchVisibility(mount, visible => {
        viewportVisible = visible;
        if (visible && !reducedMotion && !raf) loop();
        else if (reducedMotion && visible) renderOnce();
      });
      const getCameraState = () => ({ pos: camera.position.toArray(), target: controls.target.toArray() });
      const applyCameraState = (state: any) => {
        if (!state?.pos || !state?.target) return;
        tweenCameraTo(camera, controls, state.pos, state.target, 800, window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      };
      const focusPoint = (x: number, z: number) => {
        const y = sampleTerrainHeight(heightsRef.current, x, z);
        const dir = camera.position.clone().sub(controls.target);
        if (dir.lengthSq() < 0.01) dir.set(10, 8, 12);
        dir.normalize().multiplyScalar(14);
        tweenCameraTo(camera, controls, [x + dir.x, y + 2 + dir.y, z + dir.z], [x, y + 0.5, z], 700, window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      };
      sceneRef.current = { THREE, scene, camera, renderer, controls, envGroup, objectGroup, applySelection, sun, hemi, renderOnce, gizmo, attachGizmo, focusObject, getCameraState, applyCameraState, focusPoint, labels };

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
      const setPointerFromEvent = (event: PointerEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = ((event.clientY - rect.top) / rect.height) * -2 + 1;
        raycaster.setFromCamera(pointer, camera);
      };
      const applyBrushAt = (wx: number, wz: number) => {
        const mode = brushModeRef.current;
        const radius = brushSizeRef.current;
        const strength = brushStrengthRef.current;
        const heights = heightsRef.current;
        const falloff = (d: number) => { const t = Math.max(0, 1 - d / radius); return t * t * (3 - 2 * t); };
        if (mode === 'paint') {
          const paint = String(brushPaintRef.current);
          for (let gz = 0; gz < TERRAIN_N; gz++) for (let gx = 0; gx < TERRAIN_N; gx++) {
            const vx = ((gx / (TERRAIN_N - 1)) - 0.5) * TERRAIN_SIZE;
            const vz = ((gz / (TERRAIN_N - 1)) - 0.5) * TERRAIN_SIZE;
            if (Math.hypot(vx - wx, vz - wz) <= radius) paintRef.current[gz * TERRAIN_N + gx] = paint;
          }
        } else if (mode === 'smooth') {
          const prev = [...heights];
          const k = Math.min(1, strength * 0.55);
          for (let gz = 0; gz < TERRAIN_N; gz++) for (let gx = 0; gx < TERRAIN_N; gx++) {
            const vx = ((gx / (TERRAIN_N - 1)) - 0.5) * TERRAIN_SIZE;
            const vz = ((gz / (TERRAIN_N - 1)) - 0.5) * TERRAIN_SIZE;
            if (Math.hypot(vx - wx, vz - wz) > radius) continue;
            const idx = gz * TERRAIN_N + gx;
            const neighbours = [prev[idx - 1], prev[idx + 1], prev[idx - TERRAIN_N], prev[idx + TERRAIN_N]].filter(v => Number.isFinite(v));
            const avg = neighbours.reduce((a, b) => a + b, 0) / Math.max(1, neighbours.length);
            heights[idx] = prev[idx] + (avg - prev[idx]) * k * Math.max(0.25, falloff(Math.hypot(vx - wx, vz - wz)));
          }
        } else {
          const centre = brushStrokeRef.current?.centerHeight ?? sampleTerrainHeight(heights, wx, wz);
          for (let gz = 0; gz < TERRAIN_N; gz++) for (let gx = 0; gx < TERRAIN_N; gx++) {
            const vx = ((gx / (TERRAIN_N - 1)) - 0.5) * TERRAIN_SIZE;
            const vz = ((gz / (TERRAIN_N - 1)) - 0.5) * TERRAIN_SIZE;
            const d = Math.hypot(vx - wx, vz - wz);
            if (d > radius) continue;
            const idx = gz * TERRAIN_N + gx;
            const f = falloff(d);
            if (mode === 'raise') heights[idx] += strength * 0.14 * f;
            else if (mode === 'lower') heights[idx] -= strength * 0.14 * f;
            else if (mode === 'flatten') heights[idx] += (centre - heights[idx]) * Math.min(1, strength * 0.3) * Math.max(0.2, f);
          }
        }
        for (let i = 0; i < heights.length; i++) heights[i] = Math.max(-2, Math.min(6, heights[i]));
        sceneRef.current?.refreshTerrain?.();
        if (brushStrokeRef.current) brushStrokeRef.current.moved = true;
      };
      const startBrush = (event: PointerEvent) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        const mesh = sceneRef.current?.terrainMesh;
        if (!mesh) return;
        setPointerFromEvent(event);
        const hits = raycaster.intersectObject(mesh);
        if (!hits.length) return;
        const p = hits[0].point;
        brushStrokeRef.current = { snapshot: snapshotOfWorld(worldRef.current), centerHeight: sampleTerrainHeight(heightsRef.current, p.x, p.z), moved: false };
        controls.enabled = false;
        try { renderer.domElement.setPointerCapture(event.pointerId); } catch { /* capture optional */ }
        applyBrushAt(p.x, p.z);
      };
      const onPointerDown = (event: PointerEvent) => {
        if (brushModeRef.current !== 'select') { startBrush(event); return; }
        if ((gizmo as any).axis) return; // the gizmo handles this pointer
        const id = pickObject(event);
        if (id) {
          selectObjectRef.current(id, event.shiftKey);
          if (dragEnabledRef.current && event.button === 0 && !event.shiftKey) {
            draggingRef.current = { id, moved: false, snapshot: snapshotOfWorld(worldRef.current) };
            controls.enabled = false;
            try { renderer.domElement.setPointerCapture(event.pointerId); } catch { /* capture is optional on older browsers */ }
          }
        }
      };
      const onPointerMove = (event: PointerEvent) => {
        if (brushStrokeRef.current && brushModeRef.current !== 'select') {
          const mesh = sceneRef.current?.terrainMesh;
          if (!mesh) return;
          setPointerFromEvent(event);
          const hits = raycaster.intersectObject(mesh);
          if (hits.length) applyBrushAt(hits[0].point.x, hits[0].point.z);
          return;
        }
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
          if (targetMesh) {
            const nx = clamp(snapped(hitPoint.x)); const nz = clamp(snapped(hitPoint.z));
            targetMesh.position.set(nx, sampleTerrainHeight(heightsRef.current, nx, nz) - 0.05, nz);
          }
          drag.moved = true;
        }
      };
      const onPointerUp = async (event: PointerEvent) => {
        if (brushStrokeRef.current) {
          const stroke = brushStrokeRef.current;
          brushStrokeRef.current = null;
          controls.enabled = true;
          if (stroke.moved) {
            pushHistoryRef.current(stroke.snapshot);
            const current = worldRef.current;
            if (current) {
              try {
                const payload = { terrain: encodeTerrain(heightsRef.current), terrainPaint: paintRef.current.join('') };
                const result: any = await api(`/novels/${story.id}/worlds3d/${current.id}`, { method: 'PATCH', body: JSON.stringify({ ...branchBody, ...payload }) });
                if (result.world) setWorld(result.world); else void loadWorld(current.id);
              } catch { void loadWorld(current.id); }
            }
          }
          return;
        }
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
          if (!id) selectObjectRef.current(null);
        }
      };
      const onFlyKeyDown = (event: KeyboardEvent) => {
        const key = event.key.toLowerCase();
        if (!['w', 'a', 's', 'd', 'q', 'e'].includes(key)) return;
        const target = event.target as HTMLElement | null;
        if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
        flyKeys.add(key);
      };
      const onFlyKeyUp = (event: KeyboardEvent) => { flyKeys.delete(event.key.toLowerCase()); };
      window.addEventListener('keydown', onFlyKeyDown);
      window.addEventListener('keyup', onFlyKeyUp);
      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      renderer.domElement.addEventListener('pointermove', onPointerMove);
      const onPointerCancel = () => {
        if (brushStrokeRef.current) {
          brushStrokeRef.current = null;
          controls.enabled = true;
          const current = worldRef.current;
          heightsRef.current = decodeTerrain(current?.settings?.terrain);
          paintRef.current = decodePaint(current?.settings?.terrainPaint);
          sceneRef.current?.refreshTerrain?.();
          return;
        }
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
        window.removeEventListener('keydown', onFlyKeyDown);
        window.removeEventListener('keyup', onFlyKeyUp);
        renderer.domElement.removeEventListener('pointercancel', onPointerCancel);
        try { gizmo.detach(); gizmo.dispose?.(); } catch { /* gizmo already gone */ }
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

  useEffect(() => { applySelectionEffect(); }, [selectedId, selectedIds]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const refs = sceneRef.current;
    if (refs?.gizmo) { refs.gizmo.setMode(gizmoMode); refs.gizmo.setSpace(gizmoSpace); }
  }, [gizmoMode, gizmoSpace]);
  useEffect(() => {
    const refs = sceneRef.current;
    if (refs?.gizmo) { refs.gizmo.enabled = gizmoEnabled; if (!gizmoEnabled) refs.gizmo.detach(); }
  }, [gizmoEnabled]);
  useEffect(() => { sceneRef.current?.attachGizmo?.(selectedId); }, [selectedId, world]);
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
      setSettingsDraft(normalizeSettings(next.settings));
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
    const payload: any = { ...branchBody, ...settingsDraft };
    if (sceneRef.current?.terrainMesh) {
      payload.terrain = encodeTerrain(heightsRef.current);
      payload.terrainPaint = paintRef.current.join('');
    }
    const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
    if (result.world) { setWorld(result.world); setSettingsDraft(normalizeSettings(result.world.settings)); }
    toast('World settings saved.');
  });

  const persistTerrain = () => act(async () => {
    if (!world) return;
    pushHistory();
    try {
      const payload = { terrain: encodeTerrain(heightsRef.current), terrainPaint: paintRef.current.join('') };
      const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}`, { method: 'PATCH', body: JSON.stringify({ ...branchBody, ...payload }) });
      if (result.world) { setWorld(result.world); setSettingsDraft(normalizeSettings(result.world.settings)); }
      setTerrainVersion(v => v + 1);
    } catch { void loadWorld(world.id); }
  });

  const resetTerrain = () => act(async () => {
    if (!world) return;
    if (!confirm('Flatten this world\'s terrain back to a level plain? Object positions are kept.')) return;
    heightsRef.current = new Array(TERRAIN_CELLS).fill(0);
    paintRef.current = new Array(TERRAIN_CELLS).fill('0');
    sceneRef.current?.refreshTerrain?.();
    await persistTerrain();
    toast('Terrain flattened.');
  });

  // ---- Evolution S3: generation, erosion, vegetation, world tools ----
  useEffect(() => {
    if (world?.settings?.seed !== undefined) setGenSeed(Number(world.settings.seed) || 0);
  }, [world?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!world) return;
    let cancelled = false;
    void (async () => {
      for (const entity of story.data.entities.filter(e => e.type === 'Character')) {
        if (characterDesignsRef.current.has(entity.id)) continue;
        try {
          const result: any = await api(`/novels/${story.id}/characters/${entity.id}/design`);
          if (!cancelled && result.design?.current) characterDesignsRef.current.set(entity.id, result.design.current);
        } catch { /* fallback design renders */ }
      }
    })();
    return () => { cancelled = true; };
  }, [world?.id, story.id, story.data.entities]);

  useEffect(() => {
    if (!world) return;
    try {
      const raw = localStorage.getItem(`inkverse.world.bookmarks.${world.id}`);
      setBookmarks(raw ? JSON.parse(raw) : []);
    } catch { setBookmarks([]); }
    setBookmarkName('');
  }, [world?.id]);

  useEffect(() => {
    if (!world) return;
    void (async () => {
      try {
        const result: any = await api(`/novels/${story.id}/assets3d?branchId=${story.branchId}`);
        setPrefabs((result.assets || []).filter((a: any) => a.kind === 'prefab'));
      } catch { setPrefabs([]); }
    })();
  }, [world?.id, story.id, story.branchId]);

  useEffect(() => {
    const canvas = minimapRef.current;
    if (!canvas || !world) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(TERRAIN_N, TERRAIN_N);
    const wl = Number(world.settings.waterLevel ?? 30) || 30;
    const waterY = -0.45 + (wl / 100) * 1.1;
    for (let gz = 0; gz < TERRAIN_N; gz++) {
      for (let gx = 0; gx < TERRAIN_N; gx++) {
        const idx = gz * TERRAIN_N + gx;
        const h = heightsRef.current[idx] || 0;
        const p = paintRef.current[idx] || '0';
        let hex = p === '0' ? '#5d8152' : (TERRAIN_PAINTS[Number(p)]?.color || '#5d8152');
        if (h < waterY) hex = '#2f6fb8';
        else if (h > 3.4) hex = '#eef2f5';
        const o = idx * 4;
        img.data[o] = parseInt(hex.slice(1, 3), 16);
        img.data[o + 1] = parseInt(hex.slice(3, 5), 16);
        img.data[o + 2] = parseInt(hex.slice(5, 7), 16);
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [terrainVersion, world?.id, world?.settings.waterLevel]); // eslint-disable-line react-hooks/exhaustive-deps

  const generateTerrain = () => act(async () => {
    if (!world) return;
    const seedNum = Math.floor(Math.abs(Number(genSeed) || 0));
    heightsRef.current = generateHeightfield(seedNum, genShape);
    paintRef.current = autoPaintFor(heightsRef.current, seedNum);
    sceneRef.current?.refreshTerrain?.();
    pushHistory();
    try {
      const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...branchBody, terrain: encodeTerrain(heightsRef.current), terrainPaint: paintRef.current.join(''), seed: seedNum }),
      });
      if (result.world) { setWorld(result.world); setSettingsDraft(normalizeSettings(result.world.settings)); }
    } catch { void loadWorld(world.id); }
    setTerrainVersion(v => v + 1);
    toast(`Generated ${genShape} terrain from seed ${seedNum} — painted by height and slope. Undo restores the previous terrain.`);
  });

  const erodeTerrain = () => act(async () => {
    if (!world) return;
    heightsRef.current = erodeHeights(heightsRef.current, erodePasses);
    sceneRef.current?.refreshTerrain?.();
    await persistTerrain();
    toast(`Thermal erosion applied (${erodePasses} pass${erodePasses === 1 ? '' : 'es'}).`);
  });

  const setVegetationDensity = (density: number) => {
    if (!world) return;
    setSettingsDraft(d => (d ? { ...d, vegetation: { density } } : d));
    void (async () => {
      try {
        const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ ...branchBody, vegetation: { density }, seed: Math.floor(Math.abs(Number(genSeed) || 0)) }),
        });
        if (result.world) setWorld(result.world);
      } catch { /* draft updated; next Save environment persists it too */ }
    })();
  };

  const toggleFly = () => {
    const next = !flyMode;
    setFlyMode(next);
    flyModeRef.current = next;
    toast(next ? 'Fly mode on — click the viewport, then WASD to move and Q/E for down/up.' : 'Fly mode off — orbit navigation resumed.');
  };

  const persistBookmarks = (list: { name: string; pos: number[]; target: number[] }[]) => {
    setBookmarks(list);
    if (world) { try { localStorage.setItem(`inkverse.world.bookmarks.${world.id}`, JSON.stringify(list)); } catch { /* storage unavailable */ } }
  };
  const saveBookmark = () => {
    const state = sceneRef.current?.getCameraState?.();
    if (!state) { toast('The 3D viewport is not ready yet.', 'error'); return; }
    const name = bookmarkName.trim() || `View ${bookmarks.length + 1}`;
    persistBookmarks([...bookmarks, { name, pos: state.pos, target: state.target }]);
    setBookmarkName('');
    toast(`Bookmark “${name}” saved for this world.`);
  };
  const minimapFocus = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = minimapRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const wx = (((event.clientX - rect.left) / rect.width) - 0.5) * TERRAIN_SIZE;
    const wz = (((event.clientY - rect.top) / rect.height) - 0.5) * TERRAIN_SIZE;
    sceneRef.current?.focusPoint?.(wx, wz);
  };

  const createObjectsBatch = (items: any[]) => act(async () => {
    if (!world || !items.length) return;
    pushHistory();
    let placed = 0;
    for (const item of items) {
      try {
        const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}/objects`, { method: 'POST', body: JSON.stringify({ ...branchBody, ...item }) });
        if (result.world) setWorld(result.world);
        placed++;
      } catch { /* keep placing the rest */ }
    }
    toast(`Placed ${placed} object${placed === 1 ? '' : 's'}.`);
  });

  const placeCharacter = () => {
    const entity = story.data.entities.find(e => e.id === placeCharacterId && e.type === 'Character')
      || story.data.entities.find(e => e.type === 'Character');
    if (!entity) { toast('This story has no characters to place.', 'error'); return; }
    void createObjectsBatch([{ kind: 'character', name: entity.name, entityId: entity.id, x: 0, z: 4, rotY: 0, scale: 1 }]);
  };

  const generateCity = () => {
    if (!world) return;
    const rand = seeded(`${world.id}-city-${genSeed}`);
    const items: any[] = [];
    let row = 0;
    for (let bx = -30; bx <= 30; bx += 7.5) {
      let col = 0;
      for (let bz = -30; bz <= 30; bz += 7.5) {
        col++;
        if (rand() > cityDensity) continue;
        items.push({
          kind: 'building', name: `Block ${col}-${row + 1}`,
          x: Math.round((bx + (rand() - 0.5) * 1.5) * 10) / 10,
          z: Math.round((bz + (rand() - 0.5) * 1.5) * 10) / 10,
          rotY: rand() > 0.5 ? 0 : 90,
          scale: Math.round((0.9 + rand() * 1.5) * 10) / 10,
        });
      }
      row++;
    }
    if (!items.length) { toast('City generation placed nothing — raise the density.', 'error'); return; }
    void createObjectsBatch(items);
  };

  const savePrefab = () => act(async () => {
    if (!world || !world.objects?.length) { toast('Place some objects first, then save them as a prefab.', 'error'); return; }
    const name = `Prefab from ${world.name}`;
    const result: any = await api(`/novels/${story.id}/assets3d`, {
      method: 'POST',
      body: JSON.stringify({
        ...branchBody, name, category: 'world', kind: 'prefab',
        prefab: { objects: world.objects.map(o => ({ kind: o.kind === 'character' ? 'custom' : o.kind, name: o.name, x: o.x, z: o.z, rotY: o.rotY || 0, scale: o.scale || 1 })) },
        tags: ['world-prefab'],
      }),
    });
    setPrefabs((result.assets || []).filter((a: any) => a.kind === 'prefab'));
    toast(`Saved “${name}” to the asset library.`);
  });

  const insertPrefab = () => {
    const prefab = prefabs.find(p => p.id === insertPrefabId) || prefabs[0];
    if (!prefab) { toast('No prefabs saved yet — build something and choose “Save objects as prefab”.', 'error'); return; }
    const items = (prefab.prefab?.objects || []).map((o: any) => ({ kind: o.kind, name: o.name, x: o.x, z: o.z, rotY: o.rotY, scale: o.scale }));
    void createObjectsBatch(items);
  };


  // ---- World Assistant (Evolution S7): description -> environment suggestion ----
  const [worldAiPrompt, setWorldAiPrompt] = useState('');
  const [worldAiSuggestion, setWorldAiSuggestion] = useState<{ shape: GenShape; seed: number; weather: string; timeOfDay: number; waterLevel: number; vegetation: number; summary: string } | null>(null);
  const suggestWorld = () => {
    const text = worldAiPrompt.toLowerCase();
    const shape: GenShape = /desert|dune|sand/.test(text) ? 'desert'
      : /island|atoll|archipelago|volcan/.test(text) ? 'islands'
      : /valley|glade|dale|canyon/.test(text) ? 'valleys'
      : /plain|meadow|prairie|flat/.test(text) ? 'plains' : 'mountains';
    const weather = /rain|storm|monsoon/.test(text) ? 'rain' : /snow|blizzard|frost|arctic|tundra/.test(text) ? 'snow' : 'none';
    const timeOfDay = /night|midnight/.test(text) ? 0.5 : /dawn|sunrise|morning/.test(text) ? 6.5 : /noon|midday/.test(text) ? 12 : 18.4;
    const waterLevel = /lake|ocean|sea|lagoon|marsh|wetland|swamp/.test(text) ? 55 : 30;
    const vegetation = /forest|woods|jungle|grove|pine|trees/.test(text) ? 0.7 : /sparse|barren|wasteland/.test(text) ? 0.15 : 0.35;
    const seed = Math.floor(Math.random() * 100000);
    setWorldAiSuggestion({
      shape, seed, weather, timeOfDay, waterLevel, vegetation,
      summary: `${shape} terrain · ${weather === 'none' ? 'clear weather' : weather} · ${(timeOfDay).toFixed(1)}h · water ${waterLevel}% · vegetation ${Math.round(vegetation * 100)}% · seed ${seed}`,
    });
  };
  const applyWorldSuggestion = () => {
    if (!worldAiSuggestion) return;
    setGenSeed(worldAiSuggestion.seed);
    setGenShape(worldAiSuggestion.shape);
    setSettingsDraft(d => (d ? { ...d, weather: worldAiSuggestion.weather, timeOfDay: worldAiSuggestion.timeOfDay, waterLevel: worldAiSuggestion.waterLevel, vegetation: { density: worldAiSuggestion.vegetation }, seed: worldAiSuggestion.seed } : d));
    toast('Suggestion staged — press “Generate terrain”, adjust vegetation if needed, then “Save environment”.');
    setWorldAiSuggestion(null);
    setWorldAiPrompt('');
  };

  const applyBiome = (key: string) => {
    if (!world || !settingsDraft) return;
    const preset = BIOME_PRESETS[key];
    if (!preset) return;
    const rand = seeded(`${world.id}-biome-${key}`);
    const paint = heightsRef.current.map(h => preset.paint(h, rand())).join('');
    setSettingsDraft({ ...settingsDraft, ...preset.patch, terrainPaint: paint });
    toast(`${preset.label} biome staged — press “Save environment” to apply.`);
  };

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
    if (fields.material) payload.material = fields.material;
    const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}/objects`, { method: 'POST', body: JSON.stringify(payload) });
    if (result.world) setWorld(result.world);
    if (result.object?.id) { setSelectedId(result.object.id); setSelectedIds([result.object.id]); }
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
    for (const key of [...Object.keys(DEFAULT_SETTINGS), 'sky', 'terrain', 'terrainPaint', 'timeOfDay', 'dayCycle', 'weather', 'wind', 'clouds']) if (settings[key] !== undefined) allowed[key] = settings[key];
    const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}/layout`, { method: 'PUT', body: JSON.stringify({ ...branchBody, objects, ...allowed }) });
    if (result.world) setWorld(result.world);
    toast(`Imported ${objects.length} object${objects.length === 1 ? '' : 's'} into “${world.name}”.`);
  });

  const deleteObject = () => act(async () => {
    if (!world || !selected) return;
    if (!confirm(`Delete “${selected.name}” from this world?`)) return;
    pushHistory();
    await api(`/novels/${story.id}/worlds3d/${world.id}/objects/${selected.id}`, { method: 'DELETE', body: JSON.stringify(branchBody) });
    setSelectedId(null); setSelectedIds([]);
    await loadWorld(world.id);
    toast('Object deleted.');
  });

  const selectedIdList = () => selectedIdsRef.current.length ? selectedIdsRef.current : (selectedRef.current ? [selectedRef.current] : []);

  const deleteSelected = () => act(async () => {
    if (!world) return;
    const ids = selectedIdList();
    if (!ids.length) return;
    if (!confirm(`Delete ${ids.length} selected object${ids.length === 1 ? '' : 's'} from this world?`)) return;
    pushHistory();
    for (const id of ids) await api(`/novels/${story.id}/worlds3d/${world.id}/objects/${id}`, { method: 'DELETE', body: JSON.stringify(branchBody) });
    setSelectedId(null); setSelectedIds([]);
    await loadWorld(world.id);
    toast(`Deleted ${ids.length} object${ids.length === 1 ? '' : 's'}.`);
  });

  const duplicateSelected = () => act(async () => {
    if (!world) return;
    const ids = selectedIdList();
    if (!ids.length) return;
    pushHistory();
    const copies: string[] = [];
    for (const id of ids) {
      const src = (world.objects || []).find(o => o.id === id);
      if (!src) continue;
      const payload: any = {
        ...branchBody, kind: src.kind, name: `${src.name} copy`, rotY: src.rotY, scale: src.scale,
        entityId: src.entityId || null, chapterId: src.chapterId || null,
        x: Math.max(-39, Math.min(39, (src.x || 0) + 1.5)), z: Math.max(-39, Math.min(39, (src.z || 0) + 1.5)),
      };
      if (src.description) payload.description = src.description;
      if (src.color) payload.color = src.color;
      if (src.material) payload.material = src.material;
      const result: any = await api(`/novels/${story.id}/worlds3d/${world.id}/objects`, { method: 'POST', body: JSON.stringify(payload) });
      if (result.object?.id) copies.push(result.object.id);
    }
    await loadWorld(world.id);
    if (copies[0]) { setSelectedId(copies[0]); setSelectedIds(copies); }
    toast(`Duplicated ${copies.length} object${copies.length === 1 ? '' : 's'}.`);
  });

  const nudgeSelected = (dx: number, dz: number) => act(async () => {
    const id = selectedRef.current;
    const current = worldRef.current;
    const obj = current?.objects?.find(o => o.id === id);
    if (!current || !obj) return;
    const clamp = (v: number) => Math.max(-40, Math.min(40, Math.round(v * 10) / 10));
    const result: any = await api(`/novels/${story.id}/worlds3d/${current.id}/objects/${obj.id}`, {
      method: 'PATCH', body: JSON.stringify({ ...branchBody, x: clamp(obj.x + dx), z: clamp(obj.z + dz) }),
    });
    if (result.world) setWorld(result.world);
  });
  const deleteSelectedRef = useRef(deleteSelected);
  deleteSelectedRef.current = deleteSelected;
  const nudgeSelectedRef = useRef(nudgeSelected);
  nudgeSelectedRef.current = nudgeSelected;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (target?.isContentEditable) return;
      if ((event.key === 'Delete' || event.key === 'Backspace')) {
        if (selectedRef.current) { event.preventDefault(); void deleteSelectedRef.current(); }
        return;
      }
      const step = event.shiftKey ? 2 : 0.5;
      const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      const move = moves[event.key];
      if (move && selectedRef.current) { event.preventDefault(); void nudgeSelectedRef.current(move[0], move[1]); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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
            <div className="chip-row" role="group" aria-label="Camera presets"><span className="chip-group-label">Camera</span>
              {viewMode === '3d' && <>
                <Button icon={Camera} onClick={() => cameraPreset('overview')}>Overview</Button>
                <Button icon={Camera} onClick={() => cameraPreset('top')}>Top-down</Button>
                <Button icon={Camera} onClick={() => cameraPreset('ground')}>Ground level</Button>
              </>}
            </div>
            <div className="chip-row" role="group" aria-label="View mode and history"><span className="chip-group-label">View & history</span>
              <Button icon={Box} onClick={() => setViewMode('3d')} aria-pressed={viewMode === '3d'}>3D view</Button>
              <Button icon={MapIcon} onClick={() => setViewMode('plan')} aria-pressed={viewMode === 'plan'}>2D plan</Button>
              <Button icon={Undo2} onClick={() => void undo()} disabled={!past.length || Boolean(busy)} aria-label="Undo last edit">Undo</Button>
              <Button icon={Redo2} onClick={() => void redo()} disabled={!future.length || Boolean(busy)} aria-label="Redo last undone edit">Redo</Button>
              <Button
                icon={dragEnabled ? Unlock : Lock}
                onClick={() => setDragEnabled(v => !v)}
                aria-pressed={dragEnabled}
              >{dragEnabled ? 'Movement unlocked' : 'Movement locked'}</Button>
              <Button onClick={toggleFly} aria-pressed={flyMode}>{flyMode ? 'Flying (WASD)' : 'Fly navigation'}</Button>
              <Button onClick={togglePerfHud} aria-pressed={perfHud}>Perf HUD</Button>
              <Button icon={Magnet} onClick={() => setSnapEnabled(v => !v)} aria-pressed={snapEnabled}>Snap 0.5m</Button>
              <span className="chip-group-label">Gizmo</span><Button icon={Box} onClick={() => setGizmoEnabled(v => !v)} aria-pressed={gizmoEnabled}>Transform gizmo</Button>
              {gizmoEnabled && <>
                <Button onClick={() => setGizmoMode('translate')} aria-pressed={gizmoMode === 'translate'}>Gizmo move</Button>
                <Button onClick={() => setGizmoMode('rotate')} aria-pressed={gizmoMode === 'rotate'}>Gizmo rotate</Button>
                <Button onClick={() => setGizmoMode('scale')} aria-pressed={gizmoMode === 'scale'}>Gizmo scale</Button>
                <Button onClick={() => setGizmoSpace('world')} aria-pressed={gizmoSpace === 'world'}>Gizmo space world</Button>
                <Button onClick={() => setGizmoSpace('local')} aria-pressed={gizmoSpace === 'local'}>Gizmo space local</Button>
              </>}
              <Button icon={Download} onClick={exportWorld} disabled={!world}>Export layout</Button>
              <input ref={worldImportRef} type="file" accept=".json,application/json" className="hidden-file-input" aria-label="Import world layout JSON" onChange={e => { const f = e.target.files?.[0]; if (f) void importWorld(f); e.target.value = ''; }} />
              <Button icon={Upload} onClick={() => worldImportRef.current?.click()} disabled={!world}>Import layout</Button>
            </div>
          </div>
          <div ref={mountRef} className="scene-viewport" style={viewMode === 'plan' ? { display: 'none' } : undefined} role="img" aria-label="Interactive 3D world viewport. Drag to orbit, scroll to zoom, drag objects to move them." />
          {perfHud && world && <PerfHud label="World" getStats={() => ({ frames: perfFramesRef.current, calls: sceneRef.current?.renderer?.info?.render?.calls || 0, triangles: sceneRef.current?.renderer?.info?.render?.triangles || 0 })} />}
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
              <p className="muted small">Hierarchy — click to select, Shift-click to multi-select. Delete key removes the selection; arrow keys nudge it.</p>
              <div className="chip-row">
                {(world.objects || []).map(obj => (
                  <button key={obj.id} type="button" className={`chip ${selectedIds.includes(obj.id) || obj.id === selectedId ? 'chip-active' : ''}`} onClick={e => selectObjectRef.current(obj.id, e.shiftKey)} aria-pressed={selectedIds.includes(obj.id)}>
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

          {world && (
            <section className="card">
              <h3>Terrain sculpting</h3>
              <p className="muted small">Pick a brush, then drag directly on the terrain. Strokes save on release and join undo history. The low 3D quality profile disables weather/clouds for performance.</p>
              <div className="chip-row" role="group" aria-label="Terrain brush">
                {['select', 'raise', 'lower', 'smooth', 'flatten', 'paint'].map(mode => (
                  <button key={mode} type="button" className={`chip ${brushMode === mode ? 'chip-active' : ''}`} aria-pressed={brushMode === mode} onClick={() => setBrushMode(mode)}>
                    {mode === 'select' ? 'Select' : `Brush ${mode}`}
                  </button>
                ))}
              </div>
              {brushMode !== 'select' && <>
                <Field label={`Brush size · ${brushSize}m`}><input type="range" min={2} max={14} step={0.5} value={brushSize} onChange={e => setBrushSize(Number(e.target.value))} /></Field>
                <Field label={`Brush strength · ${brushStrength}`}><input type="range" min={0.1} max={2} step={0.1} value={brushStrength} onChange={e => setBrushStrength(Number(e.target.value))} /></Field>
                {brushMode === 'paint' && (
                  <Field label="Paint">
                    <span className="swatch-row">{TERRAIN_PAINTS.map((paint, i) => (
                      <button key={paint.label} type="button" className={`swatch ${brushPaint === i ? 'swatch-active' : ''}`} style={{ background: paint.color || '#5d8152' }} aria-label={`Paint ${paint.label}`} aria-pressed={brushPaint === i} onClick={() => setBrushPaint(i)} />
                    ))}</span>
                  </Field>
                )}
              </>}
              <Button icon={RotateCcw} onClick={resetTerrain} disabled={Boolean(busy)}>Reset terrain</Button>
              <div className="field-grid-2">
                <Field label="World seed"><input type="number" min={0} step={1} value={genSeed} aria-label="World generation seed" onChange={e => setGenSeed(Number(e.target.value))} /></Field>
                <Field label="Terrain shape"><select value={genShape} aria-label="Terrain shape" onChange={e => setGenShape(e.target.value as GenShape)}>{GEN_SHAPES.map(s => <option key={s} value={s}>{s}</option>)}</select></Field>
              </div>
              <div className="button-row">
                <Button onClick={generateTerrain} disabled={Boolean(busy)}>Generate terrain</Button>
                <Field label={`Erosion passes · ${erodePasses}`}><input type="range" min={1} max={6} step={1} value={erodePasses} aria-label="Erosion passes" onChange={e => setErodePasses(Number(e.target.value))} /></Field>
                <Button onClick={erodeTerrain} disabled={Boolean(busy)}>Erode terrain</Button>
              </div>
              <p className="muted small">Generation replaces the heightfield from the seed (mountains, valleys, islands, desert or plains) and repaints by height and slope. It joins undo history.</p>
            </section>
          )}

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
              <Field label={`Vegetation density · ${Math.round(Number(settingsDraft.vegetation?.density || 0) * 100)}%`}><input type="range" min={0} max={1} step={0.05} value={settingsDraft.vegetation?.density || 0} aria-label="Vegetation density" onChange={e => setVegetationDensity(Number(e.target.value))} /></Field>
              <p className="muted small">Instanced trees and rocks scatter by biome rules from the world seed and apply immediately (0% = off). Save environment persists the seed with the world.</p>
              <Field label={`Time of day · ${Number(settingsDraft.timeOfDay ?? SKY_TOD[settingsDraft.sky] ?? 18.4).toFixed(1)}h`}><input type="range" min={0} max={24} step={0.1} value={settingsDraft.timeOfDay ?? SKY_TOD[settingsDraft.sky] ?? 18.4} onChange={e => setSettingsDraft({ ...settingsDraft, timeOfDay: Number(e.target.value) })} /></Field>
              <label className="check-row"><input type="checkbox" checked={Boolean(settingsDraft.dayCycle)} onChange={e => setSettingsDraft({ ...settingsDraft, dayCycle: e.target.checked })} /> Day/night cycle (sun animates)</label>
              <Field label="Weather"><select value={settingsDraft.weather || 'none'} onChange={e => setSettingsDraft({ ...settingsDraft, weather: e.target.value })}><option value="none">Clear</option><option value="rain">Rain</option><option value="snow">Snow</option></select></Field>
              <Field label={`Wind · ${Number(settingsDraft.wind ?? 0.5).toFixed(1)}`}><input type="range" min={0} max={2} step={0.1} value={settingsDraft.wind ?? 0.5} onChange={e => setSettingsDraft({ ...settingsDraft, wind: Number(e.target.value) })} /></Field>
              <label className="check-row"><input type="checkbox" checked={Boolean(settingsDraft.clouds)} onChange={e => setSettingsDraft({ ...settingsDraft, clouds: e.target.checked })} /> Clouds</label>
              <Field label="Biome preset">
                <span className="chip-row">{Object.entries(BIOME_PRESETS).map(([key, preset]) => (
                  <button key={key} type="button" className="chip" onClick={() => applyBiome(key)}>{preset.label}</button>
                ))}</span>
              </Field>
              <Button icon={Save} onClick={saveSettings} disabled={Boolean(busy)}>Save environment</Button>
            </section>
          )}

          {world && (
            <section className="card">
              <h3>World tools</h3>
              <h4>World assistant</h4>
              <p className="muted small">Describe a place — the assistant suggests supported environment parameters for preview. Nothing changes until you apply.</p>
              <Field label="World description"><textarea value={worldAiPrompt} onChange={e => setWorldAiPrompt(e.target.value)} rows={2} placeholder="A snowy island with pine forests and a lake at dawn" aria-label="World assistant description" /></Field>
              <div className="button-row tight">
                <Button onClick={suggestWorld}>Suggest world</Button>
                {worldAiSuggestion && <Button onClick={applyWorldSuggestion}>Apply suggestion</Button>}
              </div>
              {worldAiSuggestion && <p className="muted small" role="status">Suggested: {worldAiSuggestion.summary}. Applying stages it — then Generate terrain and Save environment.</p>}
              <Field label="Minimap — click to focus the camera">
                <canvas ref={minimapRef} width={33} height={33} style={{ width: 165, height: 165, imageRendering: 'pixelated', borderRadius: 8, cursor: 'crosshair' }} aria-label="Terrain minimap. Click to move the camera focus." onClick={minimapFocus} />
              </Field>
              <div className="inline-form">
                <Field label="Bookmark name"><input value={bookmarkName} onChange={e => setBookmarkName(e.target.value)} placeholder="Home view" /></Field>
                <Button onClick={saveBookmark}>Save camera bookmark</Button>
              </div>
              {bookmarks.map((bookmark, i) => (
                <div key={`${bookmark.name}-${i}`} className="list-row">
                  <span><strong>{bookmark.name}</strong></span>
                  <span className="button-row tight">
                    <Button onClick={() => sceneRef.current?.applyCameraState?.(bookmark)}>Go to</Button>
                    <Button icon={Trash2} variant="danger" onClick={() => persistBookmarks(bookmarks.filter((_, j) => j !== i))} aria-label={`Delete bookmark ${bookmark.name}`}>Delete</Button>
                  </span>
                </div>
              ))}
              <Field label="Place character">
                <select value={placeCharacterId || story.data.entities.find(e => e.type === 'Character')?.id || ''} aria-label="Character to place" onChange={e => setPlaceCharacterId(e.target.value)}>
                  {story.data.entities.filter(e => e.type === 'Character').map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
              <div className="button-row tight">
                <Button onClick={placeCharacter} disabled={Boolean(busy)}>Place character in world</Button>
                <Button onClick={savePrefab} disabled={Boolean(busy)}>Save objects as prefab</Button>
              </div>
              <Field label={`City density · ${Math.round(cityDensity * 100)}%`}><input type="range" min={0.1} max={0.95} step={0.05} value={cityDensity} aria-label="City density" onChange={e => setCityDensity(Number(e.target.value))} /></Field>
              <div className="button-row tight">
                <Button onClick={generateCity} disabled={Boolean(busy)}>Generate city grid</Button>
              </div>
              <Field label="Insert prefab">
                <select value={insertPrefabId || prefabs[0]?.id || ''} aria-label="Prefab to insert" onChange={e => setInsertPrefabId(e.target.value)}>
                  {prefabs.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </Field>
              <div className="button-row tight">
                <Button onClick={insertPrefab} disabled={Boolean(busy) || !prefabs.length}>Insert prefab</Button>
              </div>
              <p className="muted small">City blocks are building objects on a street grid — a blockout generator you can edit or delete afterwards. Prefabs save this world’s objects to the asset library for reuse in any world.</p>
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
              <Field label="Material finish"><select value={objectDraft.material || 'matte'} onChange={e => setObjectDraft({ ...objectDraft, material: e.target.value })}><option value="matte">Matte</option><option value="satin">Satin</option><option value="glossy">Glossy</option><option value="metallic">Metallic</option></select></Field>
              <div className="button-row">
                <Button icon={Save} variant="primary" onClick={saveObject} disabled={Boolean(busy)}>Save object</Button>
                <Button icon={Copy} onClick={duplicateObject} disabled={Boolean(busy)}>Duplicate</Button>
                <Button icon={Trash2} variant="danger" onClick={deleteObject}>Delete</Button>
              </div>
              <div className="button-row">
                <Button icon={Camera} onClick={() => sceneRef.current?.focusObject?.(objectDraft.id)}>Focus camera</Button>
                {selectedIds.length > 1 && <><Button icon={Copy} onClick={duplicateSelected} disabled={Boolean(busy)}>Duplicate selected ({selectedIds.length})</Button><Button icon={Trash2} variant="danger" onClick={deleteSelected}>Delete selected ({selectedIds.length})</Button></>}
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
