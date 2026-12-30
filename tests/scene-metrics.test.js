import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

const metrics = await import('../src/sceneMetrics.ts');

const camera = (position, aspect = 16 / 9, fov = 50) => {
  const cam = new THREE.PerspectiveCamera(fov, aspect, 0.1, 500);
  cam.position.set(...position);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld(true);
  return cam;
};

const label = (x, y, z, width = 1.4, height = 0.4) => {
  const sprite = new THREE.Object3D();
  sprite.userData.labelWorld = { width, height };
  sprite.position.set(x, y, z);
  return sprite;
};

// sprite.scale already carries the world height baked in by makeLabel, so the
// on-screen height is simply scale.y * pixels-per-world-unit at that distance.
const screenHeight = (sprite, cam, viewportHeight) =>
  sprite.scale.y * metrics.pixelsPerWorldUnit(viewportHeight, cam.fov, sprite.position.distanceTo(cam.position));

test('pixelsPerWorldUnit matches the perspective projection', () => {
  const cam = camera([0, 0, 10]);
  const ppu = metrics.pixelsPerWorldUnit(900, 50, 10);
  // a world unit at distance d spans h / (2 d tan(fov/2)) pixels
  assert.ok(Math.abs(ppu - 900 / (2 * 10 * Math.tan((25 * Math.PI) / 180))) < 1e-9);
  assert.ok(metrics.pixelsPerWorldUnit(900, 50, 5) > ppu, 'closer content covers more pixels');
  assert.equal(Number.isFinite(metrics.pixelsPerWorldUnit(0, 50, 0)), true, 'degenerate input stays finite');
});

test('fitDistanceForSphere grows with radius and shrinks with a wider lens', () => {
  const small = metrics.fitDistanceForSphere(1, 50, 1.8);
  const large = metrics.fitDistanceForSphere(4, 50, 1.8);
  const wide = metrics.fitDistanceForSphere(1, 90, 1.8);
  assert.ok(large > small && small > 0);
  assert.ok(wide < small);
  assert.ok(Number.isFinite(metrics.fitDistanceForSphere(0, 0, 0)));
});

test('boxesOverlap honours padding and separation', () => {
  const a = { x0: 0, y0: 0, x1: 10, y1: 10 };
  assert.equal(metrics.boxesOverlap(a, { x0: 5, y0: 5, x1: 15, y1: 15 }), true);
  assert.equal(metrics.boxesOverlap(a, { x0: 9, y0: 0, x1: 19, y1: 10 }), true);
  assert.equal(metrics.boxesOverlap(a, { x0: 9, y0: 0, x1: 19, y1: 10 }, 3), true);
  assert.equal(metrics.boxesOverlap(a, { x0: 20, y0: 0, x1: 30, y1: 10 }), false);
  assert.equal(metrics.boxesOverlap(a, { x0: 13, y0: 0, x1: 23, y1: 10 }, 1), false);
});

test('label manager keeps sprites the same on-screen size at any distance', () => {
  const cam = camera([0, 0, 30]);
  const manager = metrics.createLabelManager(cam);
  const near = label(-6, 0, 6);
  const far = label(6, 0, -6);
  const scene = new THREE.Group();
  scene.add(near, far);
  manager.register(near, { pixels: 16 });
  manager.register(far, { pixels: 16 });
  const stats = manager.update(800, 600);
  assert.equal(stats.registered, 2);
  assert.equal(stats.visible, 2);
  const nearPx = screenHeight(near, cam, 600);
  const farPx = screenHeight(far, cam, 600);
  assert.ok(Math.abs(nearPx - 16) < 0.5, `near label should be 16px tall, got ${nearPx}`);
  assert.ok(Math.abs(farPx - 16) < 0.5, `far label should be 16px tall, got ${farPx}`);
  assert.ok(far.scale.y > near.scale.y, 'the distant label has a larger world scale');
});

test('label manager hides overlap by priority and keeps the winner readable', () => {
  const cam = camera([0, 0, 20]);
  const manager = metrics.createLabelManager(cam);
  const scene = new THREE.Group();
  const high = label(0, 0, 0);
  const low = label(0.02, 0, 0);
  scene.add(high, low);
  manager.register(low, { priority: 1, pixels: 14 });
  manager.register(high, { priority: 5, pixels: 14 });
  const stats = manager.update(800, 600);
  assert.equal(stats.visible, 1);
  assert.equal(stats.hidden, 1);
  assert.equal(high.visible, true);
  assert.equal(low.visible, false);
});

test('label manager culls labels behind the camera and off screen', () => {
  const cam = camera([0, 0, 10]);
  const manager = metrics.createLabelManager(cam);
  const scene = new THREE.Group();
  const behind = label(0, 0, 40);
  const aside = label(400, 0, 0);
  scene.add(behind, aside);
  manager.register(behind, { pixels: 14 });
  manager.register(aside, { pixels: 14 });
  const stats = manager.update(800, 600);
  assert.equal(stats.hidden, 2);
  assert.equal(behind.visible, false);
  assert.equal(aside.visible, false);
});

test('label manager forgets sprites that left the scene', () => {
  const cam = camera([0, 0, 20]);
  const manager = metrics.createLabelManager(cam);
  const scene = new THREE.Group();
  const sprite = label(0, 0, 0);
  scene.add(sprite);
  manager.register(sprite, { pixels: 14 });
  assert.equal(manager.update(800, 600).registered, 1);
  scene.remove(sprite);
  assert.equal(manager.update(800, 600).registered, 0);
  assert.equal(manager.stats().registered, 0);
});

test('label manager ignores sprites without label metadata', () => {
  const cam = camera([0, 0, 20]);
  const manager = metrics.createLabelManager(cam);
  const plain = new THREE.Object3D();
  const scene = new THREE.Group();
  scene.add(plain);
  manager.register(plain);
  assert.equal(manager.update(800, 600).registered, 0);
});

test('fitCameraToPoints frames content that a bounding sphere would leave tiny', () => {
  const cam = camera([6, 6, 12]);
  const controls = { target: new THREE.Vector3(0, 0, 0), update() {} };
  // A flat ribbon: wide in x, deep in z, almost flat in y (the Timeline3D shape).
  const points = [];
  for (let x = 0; x <= 9; x += 1) for (let z = -3.4; z <= 3.4; z += 1.7) points.push(new THREE.Vector3(x, 0.35, z));
  const settled = metrics.fitCameraToPoints(THREE, cam, controls, points, { direction: [0.16, 0.46, 1], fill: 0.9 });
  assert.ok(settled && settled.distance > 0);
  cam.updateMatrixWorld(true);
  let extent = 0;
  const probe = new THREE.Vector3();
  for (const point of points) extent = Math.max(extent, Math.abs(probe.copy(point).project(cam).x), Math.abs(probe.copy(point).project(cam).y));
  assert.ok(extent <= 0.95, `content must stay inside the frame, got ${extent}`);
  assert.ok(extent >= 0.8, `content must actually fill the frame, got ${extent}`);
  assert.deepEqual(controls.target.toArray(), [4.5, 0.35, 0], 'controls follow the content centre');
});

test('fitCameraToBounds frames every corner inside the frustum', () => {
  const cam = camera([8, 5, 10]);
  const controls = { target: new THREE.Vector3(0, 1, 0), update() {} };
  const min = [-4, -1.4, -5];
  const max = [10, 2.2, 5];
  metrics.fitCameraToBounds(THREE, cam, controls, min, max, { fill: 0.94 });
  cam.updateMatrixWorld(true);
  const probe = new THREE.Vector3();
  let extent = 0;
  for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) {
    probe.set(x, y, z).project(cam);
    extent = Math.max(extent, Math.abs(probe.x), Math.abs(probe.y));
  }
  assert.ok(extent <= 0.96, `corners must stay inside the frame, got ${extent}`);
  assert.ok(extent >= 0.85, `corners should fill the frame, got ${extent}`);
  assert.ok(cam.near > 0 && cam.far > cam.near);
});

test('fit helpers are no-ops on empty input', () => {
  const cam = camera([1, 1, 5]);
  const controls = { target: new THREE.Vector3(), update() {} };
  assert.equal(metrics.fitCameraToPoints(THREE, cam, controls, [], {}), null);
  assert.equal(metrics.fitCameraToBounds(THREE, cam, controls, [1, 1, 1], [0, 0, 0], {}), null);
});
