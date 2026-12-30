/*
 * Shared Three.js scene helpers for the 3D studios (Advanced 3D Evolution,
 * Phase 1 audit extraction). Every studio used to duplicate renderer setup,
 * disposal traversal and camera tweening; they now share this module so
 * quality/profile behaviour stays identical across surfaces.
 */
import { profileBudget } from './perf3d';

/** Recursively dispose geometries/materials/textures under a root object. */
export function disposeObjectTree(root: any) {
  if (!root) return;
  root.traverse?.((node: any) => {
    node.geometry?.dispose?.();
    const materials = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
    for (const material of materials) {
      for (const value of Object.values(material)) {
        // Shared/cached procedural textures outlive a single figure rebuild.
        if ((value as any)?.isTexture && !(value as any)?.userData?.shared) (value as any).dispose?.();
      }
      material.dispose?.();
    }
  });
  root.clear?.();
}

/**
 * Create a renderer configured like the studios' standard setup: sRGB output,
 * ACES filmic tone mapping, quality-scaled shadows and pixel-ratio cap.
 * The caller still owns sizing, DOM attributes and appending.
 */
export function createStudioRenderer(THREE: any, exposure = 1.05, options?: { alpha?: boolean; preserveDrawingBuffer?: boolean }) {
  const budget = profileBudget();
  const renderer = new THREE.WebGLRenderer({ antialias: budget.pixelRatioCap > 1, alpha: options?.alpha ?? false, preserveDrawingBuffer: options?.preserveDrawingBuffer ?? false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, budget.pixelRatioCap));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;
  renderer.shadowMap.enabled = budget.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  return renderer;
}

/** Material finish presets shared by figures and world/scene props. */
export const MATERIAL_FINISHES: Record<string, { roughness: number; metalness: number; label: string }> = {
  matte: { roughness: 0.9, metalness: 0.0, label: 'Matte' },
  satin: { roughness: 0.55, metalness: 0.1, label: 'Satin' },
  glossy: { roughness: 0.25, metalness: 0.25, label: 'Glossy' },
  metallic: { roughness: 0.35, metalness: 0.9, label: 'Metallic' },
};

export function finishParams(finish?: string | null) {
  return MATERIAL_FINISHES[finish || 'matte'] || MATERIAL_FINISHES.matte;
}

/**
 * Smoothly tween a camera + orbit target to a new position/target pair.
 * Runs its own rAF (surfaces render continuously or on demand); a second
 * call cancels the first. Positions/targets are plain [x, y, z] tuples.
 */
export function tweenCameraTo(
  camera: any,
  controls: any,
  toPosition: [number, number, number],
  toTarget: [number, number, number],
  durationMs = 700,
  reducedMotion = false,
) {
  const token = Symbol('camera-tween');
  camera.userData.__cameraTween = token;
  const fromPos = camera.position.clone();
  const fromTarget = controls?.target?.clone?.() || toTarget;
  const destPos = new camera.position.constructor(...toPosition);
  const destTarget = new camera.position.constructor(...toTarget);
  if (reducedMotion || durationMs <= 0) {
    camera.position.copy(destPos);
    if (controls?.target) controls.target.copy(destTarget);
    controls?.update?.();
    return () => undefined;
  }
  const start = performance.now();
  let raf = 0;
  const step = () => {
    if (camera.userData.__cameraTween !== token) return;
    const t = Math.min(1, (performance.now() - start) / durationMs);
    const eased = 1 - Math.pow(1 - t, 3);
    camera.position.lerpVectors(fromPos, destPos, eased);
    if (controls?.target) controls.target.lerpVectors(fromTarget, destTarget, eased);
    controls?.update?.();
    if (t < 1) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return () => { if (camera.userData.__cameraTween === token) camera.userData.__cameraTween = null; cancelAnimationFrame(raf); };
}

export {
  fitDistanceForSphere,
  pixelsPerWorldUnit,
  boxesOverlap,
  fitCameraToPoints,
  fitCameraToBounds,
  createLabelManager,
} from './sceneMetrics';
export type { ScreenBox, LabelEntryOptions, LabelManagerStats } from './sceneMetrics';
