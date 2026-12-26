import { useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { effectiveProfile, profileBudget, type PerfProfile } from './perf3d';

/**
 * Lightweight imperative Three.js knowledge-graph scene.
 *
 * The scene renders on a WebGL canvas while a parallel SVG overlay carries
 * accessible, focusable node/edge hit targets and labels. The overlay is what
 * screen readers, keyboards and pointer gestures interact with; the WebGL layer
 * provides the cinematic spatial rendering behind it.
 */

export interface Graph3DHandle {
  zoomBy(delta: number): void;
  resetView(): void;
  focusNode(id: string): void;
}

export interface Graph3DNodeInput {
  id: string;
  name: string;
  type: string;
  color: string;
  avatar?: string;
  role?: string;
  featured?: boolean;
  x: number;
  y: number;
}

export interface Graph3DEdgeInput {
  id: string;
  from: string;
  to: string;
  label: string;
  status: string;
}

interface Graph3DCallbacks {
  onSelect: (id: string) => void;
  onEdgeSelect: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
  onDrop: (id: string, x: number, y: number, moved: boolean) => void;
  onCancel: (id: string) => void;
  onNudge: (id: string, x: number, y: number) => void;
  onZoom: (percent: number) => void;
  onFail: () => void;
}

interface AttachMaps {
  nodes: Map<string, SVGGElement>;
  edgePaths: Map<string, SVGPathElement>;
  edgeLabels: Map<string, SVGGElement>;
  selections: Map<string, SVGCircleElement>;
  roles: Map<string, SVGTextElement>;
}

interface SyncPayload {
  nodes: Graph3DNodeInput[];
  edges: Graph3DEdgeInput[];
  labelEdges: Set<string>;
  selected?: string;
  mobile: boolean;
}

interface Graph3DProps {
  nodes: Graph3DNodeInput[];
  edges: Graph3DEdgeInput[];
  labelEdges: Set<string>;
  selected?: string;
  compact: boolean;
  mobile: boolean;
  handleRef: { current: Graph3DHandle | null };
  onSelect: (id: string) => void;
  onEdgeSelect: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
  onDrop: (id: string, x: number, y: number, moved: boolean) => void;
  onCancel: (id: string) => void;
  onNudge: (id: string, x: number, y: number) => void;
  onZoom: (percent: number) => void;
  onFail: () => void;
}

// Graph-space bounds shared with the 2D layout (entity x/y persistence).
const GX_MIN = 45, GX_MAX = 735, GY_MIN = 45, GY_MAX = 300;
const CENTER_X = (GX_MIN + GX_MAX) / 2;
const CENTER_Y = (GY_MIN + GY_MAX) / 2;
const WORLD_SCALE = 0.02;
const FLOOR_Y = -1.7;
const DEG = Math.PI / 180;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function hash01(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) { hash ^= id.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0) / 4294967295;
}

function hasWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return false;
    (gl as WebGLRenderingContext).getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch { return false; }
}

function probeSoftwareRenderer(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2', { antialias: true }) || canvas.getContext('webgl', { antialias: true })) as WebGLRenderingContext | null;
    if (!gl) return true;
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /swiftshader|llvmpipe|software|basic render|subpixel/i.test(name);
  } catch { return true; }
}

interface ThemeSpec {
  clear: number; fog: number; fogNear: number; fogFar: number;
  gridA: number; gridB: number; gridOpacity: number;
  ambient: number; ambientI: number; key: number; keyI: number; rim: number; rimI: number;
  tealI: number; purpleI: number;
  dustColor: number; dustOpacity: number; dustAdditive: boolean;
  haloOpacity: number; haloAdditive: boolean;
  shadowOpacity: number; edgeOpacity: number;
}

const THEMES: Record<'dark' | 'light', ThemeSpec> = {
  dark: {
    clear: 0x0d1520, fog: 0x0d1520, fogNear: 13, fogFar: 42,
    gridA: 0x354962, gridB: 0x1b2637, gridOpacity: 0.55,
    ambient: 0x93a7c9, ambientI: 1.1, key: 0xfff1dd, keyI: 2.5, rim: 0x74b4ff, rimI: 1.15,
    tealI: 26, purpleI: 22,
    dustColor: 0x9fb8d8, dustOpacity: 0.5, dustAdditive: true,
    haloOpacity: 0.4, haloAdditive: true,
    shadowOpacity: 0.32, edgeOpacity: 0.55,
  },
  light: {
    clear: 0xf1f5fa, fog: 0xf1f5fa, fogNear: 13, fogFar: 42,
    gridA: 0x9db2c9, gridB: 0xc9d6e5, gridOpacity: 0.75,
    ambient: 0xffffff, ambientI: 1.55, key: 0xffffff, keyI: 2.1, rim: 0x6f9fd8, rimI: 0.8,
    tealI: 10, purpleI: 9,
    dustColor: 0x6f86a3, dustOpacity: 0.32, dustAdditive: false,
    haloOpacity: 0.16, haloAdditive: false,
    shadowOpacity: 0.16, edgeOpacity: 0.62,
  },
};

interface NodeRecord {
  input: Graph3DNodeInput;
  group: THREE.Group;
  sphere: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  halo: THREE.Sprite;
  haloMaterial: THREE.SpriteMaterial;
  coin?: THREE.Group;
  coinRim?: THREE.MeshBasicMaterial;
  coinMaterials: THREE.Material[];
  radius: number;
  height: number;
  gx: number;
  gy: number;
  world: THREE.Vector3;
  scaleCur: number;
  scaleTarget: number;
  labelW: number;
  el?: SVGGElement;
  hit?: SVGCircleElement;
  label?: SVGTextElement;
  roleEl?: SVGTextElement;
  selection?: SVGCircleElement;
  lastTx?: number;
  lastTy?: number;
  lastR?: number;
  lastAnchor?: string;
  lastAnchorX?: number;
  vis: boolean;
}

interface EdgeRecord {
  input: Graph3DEdgeInput;
  a: NodeRecord;
  b: NodeRecord;
  approved: boolean;
  color: THREE.Color;
  colorHex: string;
  curve: THREE.QuadraticBezierCurve3;
  mesh?: THREE.Mesh | THREE.Line;
  material?: THREE.Material;
  points: THREE.Vector3[];
  mid: THREE.Vector3;
  lastA: THREE.Vector3;
  lastB: THREE.Vector3;
}

interface ParticleMeta { edge: number; t0: number; speed: number; }

class GraphEngine {
  private host: HTMLDivElement;
  private overlay: SVGSVGElement;
  private attach: AttachMaps;
  private cb: { current: Graph3DCallbacks };
  private compact: boolean;
  private mobile = false;
  private reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private software: boolean;

  private renderer!: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera!: THREE.PerspectiveCamera;
  private controls!: OrbitControls;
  private nodeGroup = new THREE.Group();
  private edgeGroup = new THREE.Group();
  private grid?: THREE.GridHelper;
  private shadowFloor?: THREE.Mesh;
  private keyLight!: THREE.DirectionalLight;
  private tealLight!: THREE.PointLight;
  private purpleLight!: THREE.PointLight;
  private ambient!: THREE.AmbientLight;
  private rimLight!: THREE.DirectionalLight;
  private dust?: THREE.Points;
  private dustMaterial?: THREE.PointsMaterial;
  private particles?: THREE.Points;
  private particleMaterial?: THREE.PointsMaterial;
  private particleGeometry?: THREE.BufferGeometry;
  private particleMeta: ParticleMeta[] = [];
  private particleEdges: EdgeRecord[] = [];
  private particleSignature = '';
  private basePixelRatio = 1;
  private qualityLevel = 0;
  private profile: PerfProfile = 'medium';
  private profileFloor = 0;
  private profilePixelCap = 2;
  private frameEmaMs = 16;
  private prevTickTime = 0;
  private lastQualityCheck = 0;
  private goodChecks = 0;

  private shared = {
    sphere: new THREE.SphereGeometry(1, 22, 16),
    circle: new THREE.CircleGeometry(1, 28),
    rim: new THREE.TorusGeometry(1, 0.07, 8, 36),
    glow: null as THREE.Texture | null,
  };

  private nodes = new Map<string, NodeRecord>();
  private edges = new Map<string, EdgeRecord>();
  private avatarCache = new Map<string, Promise<THREE.Texture | null>>();
  private theme: ThemeSpec = THEMES.dark;
  private themeObserver?: MutationObserver;

  private selected?: string;
  private hover?: string;
  private hoverEdge?: string;
  private labelEdges = new Set<string>();
  private nodeSignature = '';

  private frame = 0;
  private visible = true;
  private disposed = false;
  private overlayDirty = true;
  private width = 0;
  private height = 0;
  private defaultDist = 12;
  private lastPct = 100;
  private lastFrameTime = 0;

  private drag: { id: string; pointerId: number; el: SVGGElement; startX: number; startY: number; moved: boolean; lastGx: number; lastGy: number; startGx: number; startGy: number } | null = null;
  private suppressClick: string | null = null;

  private ro?: ResizeObserver;
  private io?: IntersectionObserver;
  private raycaster = new THREE.Raycaster();
  private plane = new THREE.Plane();
  private scratch = new THREE.Vector3();
  private scratch2 = new THREE.Vector3();

  constructor(host: HTMLDivElement, overlay: SVGSVGElement, attach: AttachMaps, cb: { current: Graph3DCallbacks }, compact: boolean) {
    if (!hasWebGL()) throw new Error('WebGL unavailable');
    this.host = host;
    this.overlay = overlay;
    this.attach = attach;
    this.cb = cb;
    this.compact = compact;
    this.software = probeSoftwareRenderer();
    this.mobile = window.innerWidth <= 680;
    const profile = effectiveProfile();
    this.profile = profile;
    this.profileFloor = profile === 'low' ? 1 : 0;
    this.profilePixelCap = profileBudget(profile).pixelRatioCap;

    this.renderer = new THREE.WebGLRenderer({ antialias: !this.mobile && !this.software, alpha: false, stencil: false, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(THEMES.dark.clear, 1);
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    host.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120);
    this.camera.position.set(0, 6, 12);
    this.camera.lookAt(0, 0.4, 0);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan = false;
    this.controls.enableDamping = !this.reduced;
    this.controls.dampingFactor = 0.08;
    this.controls.rotateSpeed = 0.55;
    this.controls.zoomSpeed = 0.8;
    this.controls.minPolarAngle = 0.16;
    this.controls.maxPolarAngle = 1.46;
    this.controls.minDistance = 4;
    this.controls.maxDistance = 60;
    this.controls.target.set(0, 0.4, 0);

    this.scene.add(this.nodeGroup, this.edgeGroup);
    this.buildEnvironment();
    if (this.profile === 'low' && this.keyLight) this.keyLight.castShadow = false;
    this.applyTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
    this.resize();

    this.controls.addEventListener('change', this.onControlChange);
    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', this.wake, { passive: true });
    canvas.addEventListener('pointermove', this.wake, { passive: true });
    canvas.addEventListener('wheel', this.wake, { passive: true });
    canvas.addEventListener('webglcontextlost', this.handleContextLost);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.io = new IntersectionObserver(entries => { this.visible = entries[0]?.isIntersecting ?? true; if (this.visible) this.wake(); }, { threshold: 0 });
    this.io.observe(host);
    this.themeObserver = new MutationObserver(() => this.applyTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'));
    this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    this.requestFrame();
  }

  // ---------------------------------------------------------------- environment

  private buildEnvironment() {
    const theme = this.theme;
    this.scene.fog = new THREE.Fog(theme.fog, theme.fogNear, theme.fogFar);
    this.ambient = new THREE.AmbientLight(theme.ambient, theme.ambientI);
    this.keyLight = new THREE.DirectionalLight(theme.key, theme.keyI);
    this.keyLight.position.set(5, 9, 4);
    this.rimLight = new THREE.DirectionalLight(theme.rim, theme.rimI);
    this.rimLight.position.set(-6, 4, -6);
    this.tealLight = new THREE.PointLight(0x5ce0bb, theme.tealI, 30, 2);
    this.tealLight.position.set(-5, 2.5, 4);
    this.purpleLight = new THREE.PointLight(0xa18cf5, theme.purpleI, 30, 2);
    this.purpleLight.position.set(5.5, 2.5, -3);
    this.scene.add(this.ambient, this.keyLight, this.rimLight, this.tealLight, this.purpleLight);
    if (!this.mobile && !this.compact && !this.software) {
      this.keyLight.castShadow = true;
      this.keyLight.shadow.mapSize.set(1024, 1024);
      const c = this.keyLight.shadow.camera;
      c.left = -11; c.right = 11; c.top = 8; c.bottom = -8; c.near = 0.5; c.far = 34;
      this.keyLight.shadow.bias = -0.0006;
      this.keyLight.shadow.normalBias = 0.025;
      this.shadowFloor = new THREE.Mesh(new THREE.PlaneGeometry(70, 50), new THREE.ShadowMaterial({ opacity: theme.shadowOpacity }));
      this.shadowFloor.rotation.x = -Math.PI / 2;
      this.shadowFloor.position.y = FLOOR_Y;
      this.shadowFloor.receiveShadow = true;
      this.scene.add(this.shadowFloor);
    }
    this.rebuildGrid();
    this.buildDust();
    const glow = document.createElement('canvas');
    glow.width = glow.height = 128;
    const ctx = glow.getContext('2d')!;
    const gradient = ctx.createRadialGradient(64, 64, 3, 64, 64, 62);
    gradient.addColorStop(0, 'rgba(255,255,255,0.9)');
    gradient.addColorStop(0.35, 'rgba(255,255,255,0.3)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
    this.shared.glow = new THREE.CanvasTexture(glow);
  }

  private rebuildGrid() {
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); (this.grid.material as THREE.Material).dispose(); }
    this.grid = new THREE.GridHelper(46, 46, this.theme.gridA, this.theme.gridB);
    const material = this.grid.material as THREE.LineBasicMaterial;
    material.transparent = true;
    material.opacity = this.theme.gridOpacity;
    material.depthWrite = false;
    this.grid.position.y = FLOOR_Y;
    this.scene.add(this.grid);
  }

  private buildDust() {
    const count = this.mobile ? 26 : 64;
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 20;
      positions[i * 3 + 1] = FLOOR_Y + 0.4 + Math.random() * 5.5;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 12;
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.dustMaterial = new THREE.PointsMaterial({ size: 0.05, transparent: true, opacity: this.theme.dustOpacity, depthWrite: false, color: this.theme.dustColor, blending: this.theme.dustAdditive ? THREE.AdditiveBlending : THREE.NormalBlending });
    this.dust = new THREE.Points(geometry, this.dustMaterial);
    this.scene.add(this.dust);
  }

  private applyTheme(mode: 'dark' | 'light') {
    const theme = THEMES[mode];
    this.theme = theme;
    this.renderer.setClearColor(theme.clear, 1);
    if (this.scene.fog) { const fog = this.scene.fog as THREE.Fog; fog.color.setHex(theme.fog); fog.near = theme.fogNear; fog.far = theme.fogFar; }
    if (this.ambient) { this.ambient.color.setHex(theme.ambient); this.ambient.intensity = theme.ambientI; }
    if (this.keyLight) { this.keyLight.color.setHex(theme.key); this.keyLight.intensity = theme.keyI; }
    if (this.rimLight) { this.rimLight.color.setHex(theme.rim); this.rimLight.intensity = theme.rimI; }
    if (this.tealLight) this.tealLight.intensity = theme.tealI;
    if (this.purpleLight) this.purpleLight.intensity = theme.purpleI;
    if (this.shadowFloor) (this.shadowFloor.material as THREE.ShadowMaterial).opacity = theme.shadowOpacity;
    if (this.dustMaterial) { this.dustMaterial.color.setHex(theme.dustColor); this.dustMaterial.opacity = theme.dustOpacity; this.dustMaterial.blending = theme.dustAdditive ? THREE.AdditiveBlending : THREE.NormalBlending; this.dustMaterial.needsUpdate = true; }
    if (this.grid) this.rebuildGrid();
    for (const rec of this.nodes.values()) {
      rec.haloMaterial.opacity = theme.haloOpacity;
      rec.haloMaterial.blending = theme.haloAdditive ? THREE.AdditiveBlending : THREE.NormalBlending;
      rec.haloMaterial.needsUpdate = true;
    }
    for (const rec of this.edges.values()) {
      if (rec.material) (rec.material as THREE.Material & { opacity: number }).opacity = rec.approved ? theme.edgeOpacity : 0.55;
    }
    this.overlayDirty = true;
    this.wake();
  }

  // ---------------------------------------------------------------- lifecycle

  private wake = () => {
    if (this.disposed || !this.visible) return;
    if (!this.frame) this.frame = requestAnimationFrame(this.tick);
  };

  private onControlChange = () => {
    this.overlayDirty = true;
    this.wake();
  };

  private requestFrame() { this.wake(); }

  private handleContextLost = (event: Event) => {
    if (this.disposed) return;
    event.preventDefault();
    this.cb.current.onFail();
  };

  private resize() {
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, this.mobile ? 1.25 : this.software ? 1 : 1.5, this.profilePixelCap);
    this.basePixelRatio = ratio;
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(this.qualityPixelRatio());
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.overlayDirty = true;
    this.requestFrame();
  }

  private qualityPixelRatio() {
    const multiplier = this.qualityLevel === 0 ? 1 : this.qualityLevel === 1 ? 0.75 : 0.55;
    return Math.max(1, this.basePixelRatio * multiplier);
  }

  private applyQuality(level: number) {
    this.qualityLevel = Math.max(this.profileFloor, Math.min(2, level));
    this.renderer.setPixelRatio(this.qualityPixelRatio());
    if (this.dust) this.dust.visible = this.qualityLevel < 1;
    if (this.particles) this.particles.visible = this.qualityLevel < 2;
    this.overlayDirty = true;
    this.wake();
  }

  /** Instantly re-centre the camera on a node (double-click), preserving angle and zoom. */
  focusNode(id: string) {
    const rec = this.nodes.get(id);
    if (!rec || this.disposed) return;
    const dx = rec.world.x - this.controls.target.x;
    const dy = rec.world.y - this.controls.target.y;
    const dz = rec.world.z - this.controls.target.z;
    this.controls.target.copy(rec.world);
    this.camera.position.x += dx; this.camera.position.y += dy; this.camera.position.z += dz;
    this.camera.lookAt(rec.world);
    this.controls.update();
    this.overlayDirty = true;
    this.wake();
  }

  // ---------------------------------------------------------------- sync

  sync(payload: SyncPayload) {
    if (this.disposed) return;
    const { nodes, edges, labelEdges, selected, mobile } = payload;
    if (mobile !== this.mobile) { this.mobile = mobile; this.resize(); }
    this.selected = selected;
    this.labelEdges = labelEdges;

    const seen = new Set<string>();
    for (const input of nodes) {
      seen.add(input.id);
      let rec = this.nodes.get(input.id);
      if (!rec) { rec = this.createNode(input); this.nodes.set(input.id, rec); this.nodeGroup.add(rec.group); }
      else this.updateNode(rec, input);
      this.bindOverlay(rec);
      if (this.drag?.id !== input.id) this.setNodePosition(rec, input.x, input.y);
    }
    for (const [id, rec] of this.nodes) {
      if (!seen.has(id)) { this.nodeGroup.remove(rec.group); this.disposeNode(rec); this.nodes.delete(id); }
    }

    const edgeSeen = new Set<string>();
    for (const input of edges) {
      const a = this.nodes.get(input.from);
      const b = this.nodes.get(input.to);
      if (!a || !b) continue;
      edgeSeen.add(input.id);
      let rec = this.edges.get(input.id);
      if (!rec) { rec = this.createEdge(input, a, b); this.edges.set(input.id, rec); }
      else this.refreshEdge(rec, input, a, b);
    }
    for (const [id, rec] of this.edges) {
      if (!edgeSeen.has(id)) { if (rec.mesh) this.edgeGroup.remove(rec.mesh); this.disposeEdge(rec); this.edges.delete(id); }
    }

    for (const rec of this.nodes.values()) this.applyScaleTarget(rec);
    this.refreshParticles();
    this.overlayDirty = true;
    this.wake();

    const signature = [...this.nodes.keys()].sort().join('|');
    if (signature !== this.nodeSignature) { this.nodeSignature = signature; this.frameView(); }
  }

  private bindOverlay(rec: NodeRecord) {
    const el = this.attach.nodes.get(rec.input.id);
    if (el && rec.el !== el) {
      rec.el = el;
      rec.hit = el.querySelector<SVGCircleElement>('circle.graph-3d-hit') ?? undefined;
      rec.label = el.querySelector<SVGTextElement>('text.graph-3d-label') ?? undefined;
      rec.lastTx = undefined; rec.lastTy = undefined; rec.lastR = undefined; rec.lastAnchor = undefined; rec.lastAnchorX = undefined;
    }
    const selection = this.attach.selections.get(rec.input.id);
    const next = selection ?? undefined;
    if (rec.selection !== next) { rec.selection = next; rec.lastR = undefined; }
    const role = this.attach.roles.get(rec.input.id);
    const nextRole = role ?? undefined;
    if (rec.roleEl !== nextRole) { rec.roleEl = nextRole; rec.lastTx = undefined; rec.lastTy = undefined; rec.lastR = undefined; rec.lastAnchor = undefined; rec.lastAnchorX = undefined; this.overlayDirty = true; }
  }

  private createNode(input: Graph3DNodeInput): NodeRecord {
    const color = new THREE.Color(input.color || '#60dfbd');
    const radius = input.type === 'Character' ? (input.featured ? 0.56 : 0.52) : (input.featured ? 0.5 : 0.45);
    const height = 0.12 + hash01(input.id) * 1.05;
    const group = new THREE.Group();
    const material = new THREE.MeshStandardMaterial({
      color: color.clone().multiplyScalar(0.26),
      emissive: color,
      emissiveIntensity: 0.5,
      roughness: 0.32,
      metalness: 0.14,
    });
    const sphere = new THREE.Mesh(this.shared.sphere, material);
    sphere.castShadow = !!this.keyLight?.castShadow;
    const haloMaterial = new THREE.SpriteMaterial({ map: this.shared.glow || undefined, color, transparent: true, opacity: this.theme.haloOpacity, depthWrite: false, blending: this.theme.haloAdditive ? THREE.AdditiveBlending : THREE.NormalBlending });
    const halo = new THREE.Sprite(haloMaterial);
    halo.scale.setScalar(radius * 3.1);
    halo.renderOrder = -1;
    group.add(halo, sphere);
    group.scale.setScalar(radius);
    const rec: NodeRecord = {
      input, group, sphere, material, halo, haloMaterial, coinMaterials: [],
      radius, height, gx: input.x, gy: input.y,
      world: new THREE.Vector3(), scaleCur: 1, scaleTarget: 1,
      labelW: Math.max(30, input.name.length * 6.4), vis: true,
    };
    this.setNodePosition(rec, input.x, input.y);
    if (input.avatar) this.attachAvatar(rec, input.avatar);
    return rec;
  }

  private updateNode(rec: NodeRecord, input: Graph3DNodeInput) {
    const lookChanged = input.color !== rec.input.color || input.type !== rec.input.type || input.featured !== rec.input.featured;
    const avatarChanged = input.avatar !== rec.input.avatar;
    rec.input = input;
    rec.labelW = Math.max(30, input.name.length * 6.4);
    if (lookChanged) {
      const color = new THREE.Color(input.color || '#60dfbd');
      rec.material.color.copy(color).multiplyScalar(0.26);
      rec.material.emissive.copy(color);
      rec.haloMaterial.color.copy(color);
      if (rec.coinRim) rec.coinRim.color.copy(color);
    }
    const radius = input.type === 'Character' ? (input.featured ? 0.56 : 0.52) : (input.featured ? 0.5 : 0.45);
    if (radius !== rec.radius) { rec.radius = radius; rec.halo.scale.setScalar(radius * 3.1); }
    if (avatarChanged) {
      if (rec.coin) { rec.group.remove(rec.coin); for (const material of rec.coinMaterials) material.dispose(); rec.coin = undefined; rec.coinRim = undefined; rec.coinMaterials = []; }
      if (input.avatar) this.attachAvatar(rec, input.avatar);
    }
  }

  private attachAvatar(rec: NodeRecord, url: string) {
    let promise = this.avatarCache.get(url);
    if (!promise) {
      promise = new Promise<THREE.Texture | null>(resolve => {
        new THREE.TextureLoader().load(url, texture => { texture.colorSpace = THREE.SRGBColorSpace; resolve(texture); }, undefined, () => resolve(null));
      });
      this.avatarCache.set(url, promise);
    }
    promise.then(texture => {
      if (this.disposed) { texture?.dispose(); return; }
      if (!texture || this.nodes.get(rec.input.id) !== rec || rec.input.avatar !== url || rec.coin) return;
      const color = new THREE.Color(rec.input.color || '#60dfbd');
      const face = new THREE.Mesh(this.shared.circle, new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }));
      face.scale.setScalar(0.9);
      const rimMaterial = new THREE.MeshBasicMaterial({ color, toneMapped: false });
      const rim = new THREE.Mesh(this.shared.rim, rimMaterial);
      rim.scale.setScalar(0.98);
      const coin = new THREE.Group();
      coin.add(face, rim);
      coin.position.z = rec.radius * 0.62;
      rec.coin = coin;
      rec.coinRim = rimMaterial;
      rec.coinMaterials = [face.material as THREE.Material, rimMaterial];
      rec.group.add(coin);
      this.wake();
    });
  }

  private setNodePosition(rec: NodeRecord, gx: number, gy: number) {
    const x = clamp(gx, GX_MIN, GX_MAX);
    const y = clamp(gy, GY_MIN, GY_MAX);
    if (rec.gx === x && rec.gy === y && rec.world.lengthSq() > 0) return;
    rec.gx = x; rec.gy = y;
    rec.world.set((x - CENTER_X) * WORLD_SCALE, rec.height, (y - CENTER_Y) * WORLD_SCALE);
    rec.group.position.copy(rec.world);
    this.overlayDirty = true;
    this.wake();
  }

  private applyScaleTarget(rec: NodeRecord) {
    let target = 1;
    if (this.selected === rec.input.id) target *= 1.16;
    if (this.hover === rec.input.id) target *= 1.07;
    rec.scaleTarget = target;
    if (this.reduced) { rec.scaleCur = target; rec.group.scale.setScalar(rec.radius * target); }
  }

  private disposeNode(rec: NodeRecord) {
    rec.material.dispose();
    rec.haloMaterial.dispose();
    for (const material of rec.coinMaterials) material.dispose();
    rec.coinMaterials = [];
  }

  // ---------------------------------------------------------------- edges

  private createEdge(input: Graph3DEdgeInput, a: NodeRecord, b: NodeRecord): EdgeRecord {
    const approved = input.status !== 'suggested';
    const colorHex = a.input.color || '#60dfbd';
    const rec: EdgeRecord = {
      input, a, b, approved,
      color: new THREE.Color(colorHex),
      colorHex,
      curve: new THREE.QuadraticBezierCurve3(a.world.clone(), a.world.clone(), b.world.clone()),
      points: [], mid: new THREE.Vector3(),
      lastA: a.world.clone(), lastB: b.world.clone(),
    };
    this.buildEdgeGeometry(rec);
    return rec;
  }

  private refreshEdge(rec: EdgeRecord, input: Graph3DEdgeInput, a: NodeRecord, b: NodeRecord) {
    const colorHex = a.input.color || '#60dfbd';
    const statusChanged = rec.input.status !== input.status;
    const colorChanged = rec.colorHex !== colorHex;
    const moved = !rec.lastA.equals(a.world) || !rec.lastB.equals(b.world);
    rec.input = input;
    rec.a = a; rec.b = b;
    if (statusChanged || colorChanged || moved) {
      rec.approved = input.status !== 'suggested';
      rec.color.set(colorHex);
      rec.colorHex = colorHex;
      this.buildEdgeGeometry(rec);
    }
  }

  private buildEdgeGeometry(rec: EdgeRecord) {
    const a = rec.a.world, b = rec.b.world;
    const mid = new THREE.Vector3().copy(a).add(b).multiplyScalar(0.5);
    const dx = b.x - a.x, dz = b.z - a.z;
    const distance = Math.hypot(dx, dz) || 0.001;
    const lift = 0.28 + distance * 0.16;
    const bend = (hash01(rec.input.id) > 0.5 ? 1 : -1) * Math.min(0.5, distance * 0.07);
    mid.y += lift;
    mid.x += (-dz / distance) * bend;
    mid.z += (dx / distance) * bend;
    rec.curve = new THREE.QuadraticBezierCurve3(a.clone(), mid.clone(), b.clone());
    rec.points = rec.curve.getPoints(12).map(point => point.clone());
    rec.curve.getPoint(0.5, rec.mid);

    if (rec.mesh) { this.edgeGroup.remove(rec.mesh); rec.mesh.geometry.dispose(); (rec.material as THREE.Material | undefined)?.dispose(); rec.mesh = undefined; rec.material = undefined; }

    let mesh: THREE.Mesh | THREE.Line;
    if (rec.approved) {
      const geometry = new THREE.TubeGeometry(rec.curve, 20, 0.028, 5, false);
      const material = new THREE.MeshBasicMaterial({ color: rec.color, transparent: true, opacity: this.theme.edgeOpacity, depthWrite: false });
      mesh = new THREE.Mesh(geometry, material);
      rec.material = material;
    } else {
      const geometry = new THREE.BufferGeometry().setFromPoints(rec.curve.getPoints(22));
      const material = new THREE.LineDashedMaterial({ color: rec.color, transparent: true, opacity: 0.55, dashSize: 0.13, gapSize: 0.1, depthWrite: false });
      const line = new THREE.Line(geometry, material);
      line.computeLineDistances();
      mesh = line;
      rec.material = material;
    }
    rec.mesh = mesh;
    this.edgeGroup.add(mesh);
    rec.lastA.copy(rec.a.world);
    rec.lastB.copy(rec.b.world);
    this.overlayDirty = true;
    this.wake();
  }

  private disposeEdge(rec: EdgeRecord) {
    rec.mesh?.geometry.dispose();
    (rec.material as THREE.Material | undefined)?.dispose();
  }

  private refreshParticles() {
    const approved = [...this.edges.values()].filter(edge => edge.approved);
    const signature = approved.map(edge => `${edge.input.id}:${edge.colorHex}`).join('|');
    if (signature === this.particleSignature) return;
    this.particleSignature = signature;
    this.particleEdges = approved;
    if (this.particles) { this.scene.remove(this.particles); this.particleGeometry?.dispose(); this.particleMaterial?.dispose(); this.particles = undefined; this.particleGeometry = undefined; }
    const count = this.compact ? 34 : this.mobile ? 60 : 120;
    if (!approved.length || !count) { this.particleMeta = []; return; }
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    this.particleMeta = [];
    for (let i = 0; i < count; i++) {
      const edgeIndex = i % approved.length;
      const edge = approved[edgeIndex];
      const meta: ParticleMeta = { edge: edgeIndex, t0: (i / count + hash01(edge.input.id + i)) % 1, speed: 0.035 + hash01(edge.input.id) * 0.03 };
      this.particleMeta.push(meta);
      colors[i * 3] = edge.color.r; colors[i * 3 + 1] = edge.color.g; colors[i * 3 + 2] = edge.color.b;
      const point = edge.curve.getPoint(meta.t0);
      positions[i * 3] = point.x; positions[i * 3 + 1] = point.y; positions[i * 3 + 2] = point.z;
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.particleMaterial = new THREE.PointsMaterial({ size: 0.055, vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending });
    this.particles = new THREE.Points(geometry, this.particleMaterial);
    this.particles.frustumCulled = false;
    this.particleGeometry = geometry;
    this.scene.add(this.particles);
    this.wake();
  }

  // ---------------------------------------------------------------- interaction

  setHover(id: string | null) {
    if (this.hover === id) return;
    this.hover = id ?? undefined;
    for (const rec of this.nodes.values()) this.applyScaleTarget(rec);
    this.overlayDirty = true;
    this.wake();
  }

  setHoverEdge(id: string | null) {
    if (this.hoverEdge === id) return;
    const previous = this.hoverEdge ? this.edges.get(this.hoverEdge) : undefined;
    if (previous?.material) (previous.material as THREE.Material & { opacity: number }).opacity = previous.approved ? this.theme.edgeOpacity : 0.55;
    this.hoverEdge = id ?? undefined;
    const next = id ? this.edges.get(id) : undefined;
    if (next?.material) (next.material as THREE.Material & { opacity: number }).opacity = Math.min(1, (next.approved ? this.theme.edgeOpacity : 0.55) + 0.3);
    this.wake();
  }

  handleNodePointerDown = (event: ReactPointerEvent<SVGGElement>, id: string) => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.stopPropagation();
    this.suppressClick = null;
    const element = event.currentTarget;
    try { element.setPointerCapture(event.pointerId); } catch { /* capture is best-effort */ }
    const rec = this.nodes.get(id);
    this.drag = { id, pointerId: event.pointerId, el: element, startX: event.clientX, startY: event.clientY, moved: false, lastGx: rec?.gx ?? CENTER_X, lastGy: rec?.gy ?? CENTER_Y, startGx: rec?.gx ?? CENTER_X, startGy: rec?.gy ?? CENTER_Y };
  };

  handleOverlayPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (Math.abs(event.clientX - drag.startX) + Math.abs(event.clientY - drag.startY) > 4) drag.moved = true;
    if (!drag.moved) return;
    event.preventDefault();
    const point = this.screenToGraph(event.clientX, event.clientY, drag.id);
    if (!point) return;
    drag.lastGx = point.x; drag.lastGy = point.y;
    const rec = this.nodes.get(drag.id);
    if (rec) this.setNodePosition(rec, point.x, point.y);
    this.cb.current.onMove(drag.id, point.x, point.y);
  };

  handleOverlayPointerEnd = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    this.drag = null;
    if (drag.el.hasPointerCapture?.(drag.pointerId)) { try { drag.el.releasePointerCapture(drag.pointerId); } catch { /* already released */ } }
    if (event.type === 'pointercancel' || event.type === 'lostpointercapture') {
      const rec = this.nodes.get(drag.id);
      if (rec) {
        // Revert to the position captured at drag start (mirrors the 2D graph)
        // and push the overlay transform immediately so the visual state does
        // not depend on the next animation frame or the React roundtrip.
        this.setNodePosition(rec, drag.startGx, drag.startGy);
        this.updateNodeOverlay(rec);
      }
      this.overlayDirty = true;
      this.wake();
      this.cb.current.onCancel(drag.id);
      return;
    }
    if (drag.moved) this.suppressClick = drag.id;
    this.cb.current.onDrop(drag.id, drag.lastGx, drag.lastGy, drag.moved);
  };

  handleNodeClick = (id: string) => {
    if (this.suppressClick === id) { this.suppressClick = null; return; }
    if (!this.drag?.moved) this.cb.current.onSelect(id);
  };

  handleNodeKeyDown = (event: ReactKeyboardEvent<SVGGElement>, id: string) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); this.cb.current.onSelect(id); return; }
    const directions: Record<string, [number, number]> = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, -12], ArrowDown: [0, 12] };
    const step = directions[event.key];
    if (!step) return;
    event.preventDefault();
    const rec = this.nodes.get(id);
    if (!rec) return;
    const x = clamp(rec.gx + step[0], GX_MIN, GX_MAX);
    const y = clamp(rec.gy + step[1], GY_MIN, GY_MAX);
    this.setNodePosition(rec, x, y);
    this.cb.current.onNudge(id, x, y);
  };

  private screenToGraph(clientX: number, clientY: number, id: string): { x: number; y: number } | null {
    const rec = this.nodes.get(id);
    if (!rec || !this.width || !this.height) return null;
    const rect = this.host.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    this.plane.set(new THREE.Vector3(0, 1, 0), -rec.height);
    const hit = this.raycaster.ray.intersectPlane(this.plane, this.scratch);
    if (!hit) return null;
    return {
      x: clamp(hit.x / WORLD_SCALE + CENTER_X, GX_MIN, GX_MAX),
      y: clamp(hit.z / WORLD_SCALE + CENTER_Y, GY_MIN, GY_MAX),
    };
  }

  // ---------------------------------------------------------------- camera

  private viewDirection(): THREE.Vector3 {
    const azimuth = this.compact ? -0.26 : -0.34;
    const elevation = this.compact ? 0.66 : this.mobile ? 0.6 : 0.54;
    return new THREE.Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation)).normalize();
  }

  private frameView() {
    const box = new THREE.Box3();
    let any = false;
    for (const rec of this.nodes.values()) { box.expandByPoint(rec.world); any = true; }
    if (!any) box.set(new THREE.Vector3(-4, -1, -3), new THREE.Vector3(4, 2, 3));
    const target = box.getCenter(new THREE.Vector3());
    const records = any ? Array.from(this.nodes.values()) : [];
    const dir = this.viewDirection();
    const xLimit = this.mobile ? 0.84 : this.compact ? 0.88 : 0.9;
    const yTop = 0.86;
    const yBottom = this.compact ? 0.64 : this.mobile ? 0.7 : 0.8;
    let distance = Math.max(box.getBoundingSphere(new THREE.Sphere()).radius * 2.1, 6);
    // Fit the camera so every node center lands inside the viewport margins —
    // projecting nodes (not a padded box) keeps the content filling the frame
    // regardless of the camera angle, with room left below for labels.
    for (let i = 0; i < 10 && records.length; i++) {
      this.camera.position.copy(target).addScaledVector(dir, distance);
      this.camera.lookAt(target);
      this.camera.updateMatrixWorld(true);
      let over = 0;
      for (const rec of records) {
        this.scratch2.copy(rec.world).project(this.camera);
        over = Math.max(over, Math.abs(this.scratch2.x) / xLimit, this.scratch2.y >= 0 ? this.scratch2.y / yTop : -this.scratch2.y / yBottom);
      }
      if (over >= 0.96 && over <= 1.004) break;
      distance = clamp(distance * (over > 1 ? over * 1.02 : Math.max(over, 0.4) * 1.02), 3.5, 90);
    }
    this.camera.position.copy(target).addScaledVector(dir, distance);
    this.camera.lookAt(target);
    this.controls.target.copy(target);
    this.controls.minDistance = distance / 1.6;
    this.controls.maxDistance = distance / 0.6;
    this.controls.update();
    this.defaultDist = distance;
    this.lastPct = 100;
    this.cb.current.onZoom(100);
    this.overlayDirty = true;
    this.wake();
  }

  zoomBy(delta: number) {
    const current = this.camera.position.distanceTo(this.controls.target) || this.defaultDist;
    const percent = clamp(Math.round((this.defaultDist / current) * 100) + Math.round(delta * 100), 60, 160);
    const distance = this.defaultDist / (percent / 100);
    const offset = this.scratch.copy(this.camera.position).sub(this.controls.target).setLength(distance);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
    this.overlayDirty = true;
    this.wake();
  }

  resetView() { this.frameView(); }

  private reportZoom() {
    const current = this.camera.position.distanceTo(this.controls.target) || this.defaultDist;
    const percent = clamp(Math.round((this.defaultDist / current) * 100), 60, 160);
    if (percent !== this.lastPct) { this.lastPct = percent; this.cb.current.onZoom(percent); }
  }

  // ---------------------------------------------------------------- frame loop

  private tick = (time: number) => {
    this.frame = 0;
    if (this.disposed || !this.visible) return;
    if (this.prevTickTime) {
      const dt = time - this.prevTickTime;
      if (dt > 0 && dt < 250) this.frameEmaMs = this.frameEmaMs * 0.95 + dt * 0.05;
    }
    this.prevTickTime = time;
    if (!this.reduced && time - this.lastQualityCheck > 2000 && this.prevTickTime) {
      this.lastQualityCheck = time;
      if (this.frameEmaMs > 26 && this.qualityLevel < 2) { this.applyQuality(this.qualityLevel + 1); this.goodChecks = 0; }
      else if (this.frameEmaMs < 12 && this.qualityLevel > 0) { this.goodChecks += 1; if (this.goodChecks >= 2) { this.applyQuality(this.qualityLevel - 1); this.goodChecks = 0; } }
      else this.goodChecks = 0;
    }
    if ((this.mobile || this.software) && time - this.lastFrameTime < 32) { this.wake(); return; }
    this.lastFrameTime = time;

    const animating = this.updateDynamics(time);
    this.controls.update();
    this.camera.updateMatrixWorld();
    if (animating || this.overlayDirty) this.updateOverlay();
    this.overlayDirty = false;
    if (this.width > 0 && this.height > 0) this.renderer.render(this.scene, this.camera);
    this.reportZoom();
    if (animating) this.wake();
  };

  private updateDynamics(time: number): boolean {
    let animating = false;
    const factor = this.reduced ? 1 : 0.16;
    for (const rec of this.nodes.values()) {
      const delta = rec.scaleTarget - rec.scaleCur;
      if (Math.abs(delta) > 0.003) {
        rec.scaleCur += delta * factor;
        rec.group.scale.setScalar(rec.radius * rec.scaleCur);
        animating = true;
        this.overlayDirty = true;
      } else if (rec.scaleCur !== rec.scaleTarget) {
        rec.scaleCur = rec.scaleTarget;
        rec.group.scale.setScalar(rec.radius * rec.scaleCur);
        animating = true;
        this.overlayDirty = true;
      }
      if (rec.coin) rec.group.quaternion.copy(this.camera.quaternion);
    }
    if (this.particles && this.particleGeometry && !this.reduced) {
      const attribute = this.particleGeometry.attributes.position as THREE.BufferAttribute;
      const array = attribute.array as Float32Array;
      for (let i = 0; i < this.particleMeta.length; i++) {
        const meta = this.particleMeta[i];
        const edge = this.particleEdges[meta.edge];
        if (!edge) continue;
        const t = (meta.t0 + time * 0.001 * meta.speed) % 1;
        edge.curve.getPoint(t, this.scratch);
        array[i * 3] = this.scratch.x; array[i * 3 + 1] = this.scratch.y; array[i * 3 + 2] = this.scratch.z;
      }
      attribute.needsUpdate = true;
      animating = true;
    }
    if (this.dust && !this.reduced) { this.dust.rotation.y = time * 0.000014; animating = true; }
    return animating;
  }

  private updateNodeOverlay(rec: NodeRecord) {
    const width = this.width, height = this.height;
    const el = rec.el;
    if (!width || !height || !el) return;
    const camera = this.camera;
    const fovScale = (height * 0.5) / Math.tan(camera.fov * 0.5 * DEG);
    this.scratch.copy(rec.world).project(camera);
    if (this.scratch.z > 1) {
      if (rec.vis) { el.style.display = 'none'; if (rec.roleEl) rec.roleEl.style.display = 'none'; rec.vis = false; }
      return;
    }
    if (!rec.vis) { el.style.display = ''; if (rec.roleEl) rec.roleEl.style.display = ''; rec.vis = true; }
    const sx = (this.scratch.x * 0.5 + 0.5) * width;
    const sy = (-this.scratch.y * 0.5 + 0.5) * height;
    const tx = Math.round(sx * 10) / 10;
    const ty = Math.round(sy * 10) / 10;
    if (tx !== rec.lastTx || ty !== rec.lastTy) {
      el.setAttribute('transform', `translate(${tx} ${ty})`);
      if (rec.roleEl) rec.roleEl.setAttribute('transform', `translate(${tx} ${ty})`);
      rec.lastTx = tx; rec.lastTy = ty;
    }
    this.scratch2.copy(rec.world).applyMatrix4(camera.matrixWorldInverse);
    const viewDistance = Math.max(0.5, -this.scratch2.z);
    const screenR = (rec.radius * rec.scaleCur) * fovScale / viewDistance;
    const hitR = Math.round(clamp(screenR + (this.mobile ? 9 : 6), this.mobile ? 18 : 13, 46));
    // Keep the label clear of the canvas edges as the node moves across the frame.
    const half = rec.labelW / 2 + 6;
    let anchor = 'middle', offsetX = 0;
    if (sx + half > width - 4) { anchor = 'end'; offsetX = Math.round(width - 4 - sx); }
    else if (sx - half < 4) { anchor = 'start'; offsetX = Math.round(4 - sx); }
    if (anchor !== rec.lastAnchor || offsetX !== rec.lastAnchorX) {
      // Set the anchor as an inline style: the stylesheet's `text-anchor`
      // would otherwise override the SVG presentation attribute.
      rec.label?.style.setProperty('text-anchor', anchor);
      rec.label?.setAttribute('x', String(offsetX));
      rec.roleEl?.style.setProperty('text-anchor', anchor);
      rec.roleEl?.setAttribute('x', String(offsetX));
      rec.lastAnchor = anchor;
      rec.lastAnchorX = offsetX;
    }
    if (hitR !== rec.lastR) {
      rec.lastR = hitR;
      rec.hit?.setAttribute('r', String(hitR));
      rec.label?.setAttribute('y', String(hitR + (this.mobile ? 17 : 13)));
      if (rec.roleEl) {
        rec.roleEl.setAttribute('y', String(hitR + (this.mobile ? 31 : 27)));
        if (rec.roleEl.style.display === 'none') rec.roleEl.style.display = '';
      }
      if (rec.selection) rec.selection.setAttribute('r', String(hitR + 8));
    } else if (rec.roleEl && rec.roleEl.style.display === 'none' && rec.vis) {
      rec.roleEl.style.display = '';
    }
  }

  private updateOverlay() {
    const width = this.width, height = this.height;
    if (!width || !height) return;
    for (const rec of this.nodes.values()) this.updateNodeOverlay(rec);
    const camera = this.camera;
    for (const rec of this.edges.values()) {
      const path = this.attach.edgePaths.get(rec.input.id);
      if (path) {
        let d = '';
        for (const point of rec.points) {
          this.scratch.copy(point).project(camera);
          d += `${d ? 'L' : 'M'}${Math.round(((this.scratch.x * 0.5 + 0.5) * width) * 10) / 10} ${Math.round(((-this.scratch.y * 0.5 + 0.5) * height) * 10) / 10} `;
        }
        path.setAttribute('d', d);
      }
      const label = this.attach.edgeLabels.get(rec.input.id);
      if (label) {
        const visible = this.shouldShowEdgeLabel(rec);
        this.scratch.copy(rec.mid).project(camera);
        const display = visible && this.scratch.z <= 1 ? '' : 'none';
        if (label.getAttribute('display') !== display) label.setAttribute('display', display);
        if (display === '') {
          const lx = Math.round(((this.scratch.x * 0.5 + 0.5) * width) * 10) / 10;
          const ly = Math.round(((-this.scratch.y * 0.5 + 0.5) * height) * 10) / 10;
          label.setAttribute('transform', `translate(${lx} ${ly})`);
        }
      }
    }
  }

  private shouldShowEdgeLabel(rec: EdgeRecord): boolean {
    if (this.labelEdges.has(rec.input.id)) return true;
    if (this.selected && (rec.input.from === this.selected || rec.input.to === this.selected)) return true;
    if (this.hover && (rec.input.from === this.hover || rec.input.to === this.hover)) return true;
    return false;
  }

  // ---------------------------------------------------------------- teardown

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.controls.removeEventListener('change', this.onControlChange);
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.wake);
    canvas.removeEventListener('pointermove', this.wake);
    canvas.removeEventListener('wheel', this.wake);
    canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.controls.dispose();
    this.ro?.disconnect();
    this.io?.disconnect();
    this.themeObserver?.disconnect();
    for (const rec of this.nodes.values()) this.disposeNode(rec);
    for (const rec of this.edges.values()) this.disposeEdge(rec);
    this.nodes.clear();
    this.edges.clear();
    if (this.particles) { this.scene.remove(this.particles); this.particleGeometry?.dispose(); this.particleMaterial?.dispose(); }
    if (this.dust) { this.scene.remove(this.dust); this.dust.geometry.dispose(); this.dustMaterial?.dispose(); }
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); (this.grid.material as THREE.Material).dispose(); }
    if (this.shadowFloor) { this.scene.remove(this.shadowFloor); this.shadowFloor.geometry.dispose(); (this.shadowFloor.material as THREE.Material).dispose(); }
    this.shared.sphere.dispose();
    this.shared.circle.dispose();
    this.shared.rim.dispose();
    this.shared.glow?.dispose();
    for (const promise of this.avatarCache.values()) promise.then(texture => texture?.dispose());
    this.scene.clear();
    this.renderer.dispose();
    canvas.remove();
  }
}

// ---------------------------------------------------------------- component

export default function GraphScene3D(props: Graph3DProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<SVGSVGElement>(null);
  const attach = useRef<AttachMaps>({ nodes: new Map(), edgePaths: new Map(), edgeLabels: new Map(), selections: new Map(), roles: new Map() });
  const callbacks = useRef<Graph3DCallbacks>(props);
  callbacks.current = props;
  const engineRef = useRef<GraphEngine | null>(null);

  const payload = useMemo<SyncPayload>(() => ({
    nodes: props.nodes,
    edges: props.edges,
    labelEdges: props.labelEdges,
    selected: props.selected,
    mobile: props.mobile,
  }), [props.nodes, props.edges, props.labelEdges, props.selected, props.mobile]);

  useEffect(() => {
    const host = hostRef.current;
    const overlay = overlayRef.current;
    if (!host || !overlay) return;
    let engine: GraphEngine;
    try {
      engine = new GraphEngine(host, overlay, attach.current, callbacks, props.compact);
    } catch {
      callbacks.current.onFail();
      return;
    }
    engineRef.current = engine;
    props.handleRef.current = engine;
    engine.sync({
      nodes: props.nodes,
      edges: props.edges,
      labelEdges: props.labelEdges,
      selected: props.selected,
      mobile: props.mobile,
    });
    host.dataset.rendered = 'true';
    return () => {
      delete host.dataset.rendered;
      props.handleRef.current = null;
      engineRef.current = null;
      engine.dispose();
    };
    // The engine is bound to the mount; data flows through sync() below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.sync(payload);
  }, [payload]);

  const nodeById = useMemo(() => new Map(props.nodes.map(node => [node.id, node])), [props.nodes]);

  const bindRecord = (id: string, el: SVGGElement | null) => {
    const engine = engineRef.current as unknown as { nodes?: Map<string, NodeRecord> } | null;
    const record = engine?.nodes?.get(id);
    if (!record) return;
    if (el) {
      record.el = el;
      record.hit = el.querySelector<SVGCircleElement>('circle.graph-3d-hit') ?? undefined;
      record.label = el.querySelector<SVGTextElement>('text.graph-3d-label') ?? undefined;
      record.lastTx = undefined; record.lastTy = undefined; record.lastR = undefined;
    } else {
      record.el = undefined; record.hit = undefined; record.label = undefined;
    }
  };

  const attachNode = (id: string) => (el: SVGGElement | null) => {
    if (el) attach.current.nodes.set(id, el); else attach.current.nodes.delete(id);
    bindRecord(id, el);
  };

  const attachSelection = (id: string) => (el: SVGCircleElement | null) => {
    if (el) attach.current.selections.set(id, el); else attach.current.selections.delete(id);
    const engine = engineRef.current as unknown as { nodes?: Map<string, NodeRecord> } | null;
    const record = engine?.nodes?.get(id);
    if (record) { record.selection = el ?? undefined; record.lastR = undefined; }
  };

  const attachRole = (id: string) => (el: SVGTextElement | null) => {
    if (el) attach.current.roles.set(id, el); else attach.current.roles.delete(id);
  };

  const attachEdgePath = (id: string) => (el: SVGPathElement | null) => {
    if (el) attach.current.edgePaths.set(id, el); else attach.current.edgePaths.delete(id);
  };

  const attachEdgeLabel = (id: string) => (el: SVGGElement | null) => {
    if (el) attach.current.edgeLabels.set(id, el); else attach.current.edgeLabels.delete(id);
  };

  const { compact, selected, onSelect, onEdgeSelect } = props;

  return (
    <div className="graph-3d" ref={hostRef}>
      <svg
        ref={overlayRef}
        className="graph-3d-overlay"
        role="group"
        aria-label="Interactive story knowledge graph"
        onPointerMove={event => engineRef.current?.handleOverlayPointerMove(event)}
        onPointerUp={event => engineRef.current?.handleOverlayPointerEnd(event)}
        onPointerCancel={event => engineRef.current?.handleOverlayPointerEnd(event)}
        onLostPointerCapture={event => engineRef.current?.handleOverlayPointerEnd(event)}
      >
        <g className="graph-3d-edges">
          {props.edges.map(edge => {
            const from = nodeById.get(edge.from);
            const to = nodeById.get(edge.to);
            if (!from || !to) return null;
            const editable = !compact;
            return (
              <g
                key={edge.id}
                className="graph-3d-edge"
                role={editable ? 'button' : undefined}
                tabIndex={editable ? 0 : undefined}
                aria-label={editable ? `Edit connection: ${from.name} ${edge.label} ${to.name}` : undefined}
                onPointerEnter={() => engineRef.current?.setHoverEdge(edge.id)}
                onPointerLeave={() => engineRef.current?.setHoverEdge(null)}
                onKeyDown={editable ? event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onEdgeSelect(edge.id); } } : undefined}
                onClick={editable ? () => onEdgeSelect(edge.id) : undefined}
              >
                <path ref={attachEdgePath(edge.id)} className="graph-3d-edge-hit" d="" />
                <g ref={attachEdgeLabel(edge.id)} className="graph-3d-edge-label" display="none">
                  <rect x={-Math.max(24, edge.label.length * 3.1)} y={-8} width={Math.max(48, edge.label.length * 6.2)} height={16} rx={5} />
                  <text textAnchor="middle" dominantBaseline="central">{edge.label}</text>
                </g>
              </g>
            );
          })}
        </g>
        <g className="graph-3d-nodes">
          {props.nodes.map(node => {
            const isSelected = selected === node.id;
            return (
              <g key={node.id} className="graph-3d-node-wrap">
                <g
                  ref={attachNode(node.id)}
                  className={`graph-3d-node${isSelected ? ' selected' : ''}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`Open ${node.name}`}
                  aria-pressed={isSelected || undefined}
                  onPointerDown={event => engineRef.current?.handleNodePointerDown(event, node.id)}
                  onPointerEnter={() => engineRef.current?.setHover(node.id)}
                  onPointerLeave={() => engineRef.current?.setHover(null)}
                  onClick={() => engineRef.current?.handleNodeClick(node.id)}
                  onDoubleClick={event => { event.preventDefault(); engineRef.current?.focusNode(node.id); }}
                  onKeyDown={event => engineRef.current?.handleNodeKeyDown(event, node.id)}
                >
                  <circle className="graph-3d-hit" r={20} fill="transparent" />
                  <text className="graph-3d-label" y={33}>{node.name}</text>
                  {isSelected ? <circle ref={attachSelection(node.id)} className="graph-3d-selection" r={30} /> : null}
                </g>
                {isSelected && node.role ? <text ref={attachRole(node.id)} className="graph-3d-role" aria-hidden="true" y={47}>{node.role}</text> : null}
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
