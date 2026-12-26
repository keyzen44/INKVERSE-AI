/*
 * Shared WebGL capability detection + rendering-quality profiles (Phase A).
 *
 * One place decides how expensive 3D may be on this device: an "auto" profile
 * derived from hardware signals, overridable in Account settings. Every 3D
 * scene reads its pixel-ratio cap / particle budget / shadow policy from here
 * so LOW/MEDIUM/HIGH behaves consistently across the graph, studios and
 * timeline. WebGPU is *detected* for reporting, but rendering stays on the
 * WebGL2 renderer (Three.js WebGLRenderer) for maximum compatibility — see
 * ARCHITECTURE.md. If WebGL is unavailable entirely, callers fall back to
 * their 2D modes; nothing in the writing flow depends on this module.
 */

export type PerfProfile = 'low' | 'medium' | 'high' | 'ultra';
export type ProfileSetting = PerfProfile | 'auto';

export interface GpuCapabilities {
  webgl2: boolean;
  webgl1: boolean;
  /** WebGPU presence is reported only; the scenes still render via WebGL2. */
  webgpu: boolean;
  maxTextureSize: number;
  cores: number;
  memoryGb: number | null;
  mobile: boolean;
  softwareRenderer: boolean;
}

let cached: GpuCapabilities | null = null;

export function detectCapabilities(): GpuCapabilities {
  if (cached) return cached;
  let webgl2 = false;
  let webgl1 = false;
  let maxTextureSize = 0;
  let softwareRenderer = false;
  try {
    const canvas = document.createElement('canvas');
    const gl2 = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
    webgl2 = !!gl2;
    const gl = (gl2 || canvas.getContext('webgl') || (canvas.getContext as any)('experimental-webgl')) as WebGLRenderingContext | null;
    webgl1 = !!gl;
    if (gl) {
      maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0;
      try {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
        softwareRenderer = /swiftshader|llvmpipe|software/i.test(renderer);
      } catch { /* extension unavailable — treat as hardware */ }
      try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* probe context is disposable */ }
    }
  } catch { /* leave defaults: no WebGL */ }
  const nav = navigator as any;
  cached = {
    webgl2,
    webgl1,
    webgpu: typeof nav.gpu !== 'undefined' && !!nav.gpu,
    maxTextureSize,
    cores: nav.hardwareConcurrency || 4,
    memoryGb: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    mobile: /Android|iPhone|iPad|iPod|Mobi/i.test(nav.userAgent || '')
      || (window.matchMedia?.('(pointer: coarse)').matches && Math.min(window.screen.width || 9999, window.screen.height || 9999) < 900),
    softwareRenderer,
  };
  return cached;
}

export function autoProfile(caps: GpuCapabilities = detectCapabilities()): PerfProfile {
  if (!caps.webgl2 || caps.softwareRenderer) return 'low';
  if (caps.mobile && (caps.cores <= 4 || (caps.memoryGb !== null && caps.memoryGb <= 4))) return 'low';
  if (!caps.mobile && caps.cores >= 8 && caps.maxTextureSize >= 8192) return 'high';
  return 'medium';
}

const STORAGE_KEY = 'inkverse.3d.profile';

export function getProfileSetting(): ProfileSetting {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === 'low' || value === 'medium' || value === 'high' || value === 'ultra' || value === 'auto') return value;
  } catch { /* storage unavailable */ }
  return 'auto';
}

export function setProfileSetting(value: ProfileSetting): void {
  try {
    if (value === 'auto') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, value);
  } catch { /* storage unavailable — setting applies to this visit only via state */ }
}

export function effectiveProfile(): PerfProfile {
  const setting = getProfileSetting();
  return setting === 'auto' ? autoProfile() : setting;
}

export interface ProfileBudget {
  /** Hard cap applied on top of each scene's own pixel-ratio heuristics. */
  pixelRatioCap: number;
  /** Whether shadow casting lights may stay enabled. */
  shadows: boolean;
  /** Landing-hero dust particle count. */
  heroParticles: number;
}

export function profileBudget(profile: PerfProfile = effectiveProfile()): ProfileBudget {
  if (profile === 'low') return { pixelRatioCap: 1, shadows: false, heroParticles: 0 };
  if (profile === 'ultra') return { pixelRatioCap: 2, shadows: true, heroParticles: 300 };
  if (profile === 'high') return { pixelRatioCap: 2, shadows: true, heroParticles: 150 };
  return { pixelRatioCap: 1.5, shadows: true, heroParticles: 75 };
}

/*
 * Context-loss overlay for imperative scenes: prevents the default (so the
 * browser may restore), shows a calm explanation over the viewport, and
 * invokes onRestored so the scene can redraw. Returns a cleanup function.
 */
/*
 * IntersectionObserver gate for RAF loops: reports false while the element
 * is scrolled out of view so scenes can skip rendering untouched pixels.
 * Browsers already pause RAF in hidden tabs; this covers in-page scrolling
 * (especially costly on mobile GPUs). Returns a cleanup function.
 */
export function watchVisibility(element: Element, onChange: (visible: boolean) => void): () => void {
  if (typeof IntersectionObserver === 'undefined') { onChange(true); return () => {}; }
  const observer = new IntersectionObserver(entries => onChange(entries[0]?.isIntersecting ?? true), { threshold: 0 });
  observer.observe(element);
  return () => observer.disconnect();
}

export function watchContextLoss(canvas: HTMLCanvasElement, host: HTMLElement, onRestored?: () => void): () => void {
  const overlay = document.createElement('div');
  overlay.className = 'webgl-lost-overlay';
  overlay.setAttribute('role', 'alert');
  overlay.innerHTML = '<strong>Graphics context lost</strong><span>The 3D view paused while the GPU recovered. It resumes automatically when the context is restored — your work is saved server-side.</span>';
  overlay.style.display = 'none';
  host.appendChild(overlay);
  const lost = (event: Event) => { event.preventDefault(); overlay.style.display = 'flex'; };
  const restored = () => { overlay.style.display = 'none'; onRestored?.(); };
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', restored);
  return () => {
    canvas.removeEventListener('webglcontextlost', lost);
    canvas.removeEventListener('webglcontextrestored', restored);
    overlay.remove();
  };
}
