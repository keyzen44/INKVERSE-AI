/*
 * Pure camera/label maths shared by the 3D studios.
 *
 * Kept free of imports (and of any Three.js singleton) so it can be unit-tested
 * in Node with plain `three` objects: the studios pass the namespace in, exactly
 * like they do for `buildFigure`.
 */

/* ------------------------------------------------------------------ framing */

/**
 * Distance from a target at which a bounding sphere of `radius` fills the
 * narrower of the two axes. Pure math so it can be unit-tested without a GPU.
 */
export function fitDistanceForSphere(radius: number, fovYDeg: number, aspect: number, padding = 1.4): number {
  const safeRadius = Math.max(0.001, radius);
  const fovY = (Math.max(1, Math.min(179, fovYDeg)) * Math.PI) / 180;
  const fovX = 2 * Math.atan(Math.tan(fovY / 2) * Math.max(0.05, aspect || 1));
  const narrowest = Math.min(fovY, fovX);
  return (safeRadius / Math.sin(narrowest / 2)) * Math.max(1, padding);
}

/** Pixels covered by one world unit at `distance`, for a vertical field of view. */
export function pixelsPerWorldUnit(viewportHeight: number, fovYDeg: number, distance: number): number {
  const fovY = (Math.max(1, Math.min(179, fovYDeg)) * Math.PI) / 180;
  return (Math.max(1, viewportHeight) * 0.5) / (Math.max(0.01, distance) * Math.tan(fovY / 2));
}

export interface ScreenBox { x0: number; y0: number; x1: number; y1: number }

export function boxesOverlap(a: ScreenBox, b: ScreenBox, padding = 0): boolean {
  return a.x0 < b.x1 + padding && a.x1 > b.x0 - padding && a.y0 < b.y1 + padding && a.y1 > b.y0 - padding;
}

/**
 * Frame a set of world points with the camera.
 *
 * The distance is solved by projecting the real points and iterating until they
 * fill `fill` of the viewport. Framing the bounding box instead over-estimates
 * whenever content is deep along the view axis (a flat ribbon then opens as a
 * speck in the middle of an empty viewport) and under-estimates corners that
 * hold nothing at all.
 */
export function fitCameraToPoints(
  THREE: any,
  camera: any,
  controls: any,
  points: any[],
  options: { direction?: [number, number, number]; fill?: number; minDistance?: number; maxDistance?: number } = {},
) {
  const pts = points
    .map(p => (p?.isVector3 ? p.clone() : Array.isArray(p) ? new THREE.Vector3(p[0], p[1], p[2]) : null))
    .filter(Boolean);
  if (!pts.length) return null;
  const box = new THREE.Box3().setFromPoints(pts);
  const center = box.getCenter(new THREE.Vector3());
  const dir = options.direction ? new THREE.Vector3(...options.direction) : camera.position.clone().sub(controls?.target || center);
  if (dir.lengthSq() < 1e-6) dir.set(0.3, 0.45, 1);
  dir.normalize();
  const fill = Math.max(0.3, Math.min(1, options.fill ?? 0.9));
  const radius = Math.max(0.5, box.getBoundingSphere(new THREE.Sphere()).radius);
  const fovY = (Math.max(1, Math.min(179, camera.fov)) * Math.PI) / 180;
  let distance = Math.max(options.minDistance ?? 1.5, Math.min(options.maxDistance ?? 400, radius / Math.max(0.05, Math.sin(fovY / 2))));
  const probe = new THREE.Vector3();
  const place = () => {
    camera.position.copy(center).addScaledVector(dir, distance);
    camera.up.set(0, 1, 0);
    camera.lookAt(center);
    camera.updateMatrixWorld(true);
  };
  for (let pass = 0; pass < 8; pass += 1) {
    place();
    let extent = 0;
    for (const point of pts) {
      probe.copy(point).project(camera);
      extent = Math.max(extent, Math.abs(probe.x), Math.abs(probe.y));
    }
    if (!Number.isFinite(extent) || extent <= 1e-4) break;
    const factor = extent / fill;
    if (Math.abs(factor - 1) < 0.012) break;
    distance = Math.max(0.2, Math.min(options.maxDistance ?? 400, distance * Math.pow(factor, pass < 2 ? 0.75 : 1)));
  }
  place();
  camera.near = Math.max(0.05, distance / 200);
  camera.far = Math.max(200, distance * 16);
  camera.updateProjectionMatrix();
  if (controls?.target) controls.target.copy(center);
  controls?.update?.();
  return { center, distance };
}

/**
 * Frame a min/max box. Corner and edge points are framed with the same
 * projection solve as `fitCameraToPoints`, keeping the current view direction
 * unless `direction` is given.
 */
export function fitCameraToBounds(
  THREE: any,
  camera: any,
  controls: any,
  min: [number, number, number],
  max: [number, number, number],
  options: { direction?: [number, number, number]; fill?: number; padding?: number; minDistance?: number; maxDistance?: number } = {},
) {
  const lo = new THREE.Vector3(...min);
  const hi = new THREE.Vector3(...max);
  if (hi.x < lo.x || hi.y < lo.y || hi.z < lo.z) return null;
  const mid = lo.clone().add(hi).multiplyScalar(0.5);
  const points: any[] = [];
  for (const x of [lo.x, mid.x, hi.x]) {
    for (const y of [lo.y, mid.y, hi.y]) {
      for (const z of [lo.z, mid.z, hi.z]) points.push(new THREE.Vector3(x, y, z));
    }
  }
  const fill = Math.max(0.3, Math.min(1, (options.fill ?? 0.94) / Math.max(1, options.padding ?? 1)));
  return fitCameraToPoints(THREE, camera, controls, points, { ...options, fill });
}

/* -------------------------------------------------------------------- labels */

export interface LabelEntryOptions { priority?: number; pixels?: number }
export interface LabelManagerStats { registered: number; visible: number; hidden: number }

/**
 * Keeps canvas sprite labels readable at any zoom: every label is rescaled to a
 * constant on-screen height, then overlapping labels are hidden (highest
 * priority first, nearest first on ties). Call `update(cssWidth, cssHeight)`
 * after the camera moves and before rendering.
 */
export function createLabelManager(camera: any) {
  const entries: { sprite: any; priority: number; pixels: number }[] = [];
  const scratch = camera.position.clone();
  const stats: LabelManagerStats = { registered: 0, visible: 0, hidden: 0 };
  const distances = new Map<any, number>();
  return {
    register(sprite: any, options: LabelEntryOptions = {}) {
      if (!sprite?.userData?.labelWorld) return sprite;
      entries.push({ sprite, priority: options.priority ?? 1, pixels: Math.max(8, Math.round(options.pixels ?? 15)) });
      stats.registered = entries.length;
      return sprite;
    },
    clear() { entries.length = 0; distances.clear(); stats.registered = 0; stats.visible = 0; stats.hidden = 0; },
    stats: () => ({ ...stats }),
    update(width: number, height: number, view: any = camera): LabelManagerStats {
      stats.visible = 0; stats.hidden = 0;
      // Drop labels whose objects left the scene (incremental syncs reparent
      // sprites all the time, and a stale entry would keep its slot forever).
      for (let i = entries.length - 1; i >= 0; i -= 1) if (!entries[i].sprite.parent) entries.splice(i, 1);
      stats.registered = entries.length;
      if (!width || !height || !entries.length) return stats;
      const ortho = Boolean(view?.isOrthographicCamera);
      const orthoHeight = ortho ? Math.max(1e-3, (view.top - view.bottom) / Math.max(1e-3, view.zoom || 1)) : 0;
      distances.clear();
      for (const entry of entries) distances.set(entry.sprite, entry.sprite.position.distanceTo(view.position));
      const ordered = entries.slice().sort((a, b) => b.priority - a.priority || (distances.get(a.sprite) as number) - (distances.get(b.sprite) as number));
      const placed: ScreenBox[] = [];
      for (const entry of ordered) {
        const world = entry.sprite.userData.labelWorld as { width: number; height: number };
        const distance = Math.max(0.05, distances.get(entry.sprite) as number);
        const ppu = ortho ? height / orthoHeight : pixelsPerWorldUnit(height, view.fov, distance);
        const scale = Math.max(0.2, Math.min(6, entry.pixels / Math.max(0.0001, ppu * world.height)));
        entry.sprite.scale.set(world.width * scale, world.height * scale, 1);
        scratch.copy(entry.sprite.position).project(view);
        if (!Number.isFinite(scratch.x) || !Number.isFinite(scratch.y) || scratch.z > 1 || scratch.z < -1) {
          if (entry.sprite.visible) entry.sprite.visible = false;
          stats.hidden += 1;
          continue;
        }
        const boxWidth = world.width * scale * ppu;
        const boxHeight = world.height * scale * ppu;
        const cx = (scratch.x * 0.5 + 0.5) * width;
        const cy = (-scratch.y * 0.5 + 0.5) * height;
        const box: ScreenBox = { x0: cx - boxWidth / 2, y0: cy - boxHeight / 2, x1: cx + boxWidth / 2, y1: cy + boxHeight / 2 };
        const offScreen = box.x1 < 0 || box.x0 > width || box.y1 < 0 || box.y0 > height;
        if (offScreen || placed.some(other => boxesOverlap(box, other, 3))) {
          if (entry.sprite.visible) entry.sprite.visible = false;
          stats.hidden += 1;
          continue;
        }
        if (!entry.sprite.visible) entry.sprite.visible = true;
        placed.push(box);
        stats.visible += 1;
      }
      return stats;
    },
  };
}
