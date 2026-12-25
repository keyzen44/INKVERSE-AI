import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { profileBudget, watchContextLoss } from './perf3d';

/* A genuinely interactive 3D island for the landing Worlds showcase:
 * seeded heightfield terrain with biome vertex colours, animated water,
 * instanced pines, a castle blockout and free drag-orbit. Location buttons
 * on the landing swing the camera to a viewpoint for that place.
 * Reduced-motion / no-WebGL visitors never mount this — the landing shows
 * the painted poster artwork instead. */

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

const rng = mulberry32(20261225);
const GRID = 28;
const grid = Array.from({ length: GRID * GRID }, () => rng());
function noise(x: number, z: number) {
  x = Math.min(GRID - 1.001, Math.max(0, x)); z = Math.min(GRID - 1.001, Math.max(0, z));
  const gx = Math.floor(x), gz = Math.floor(z);
  const fx = x - gx, fz = z - gz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const at = (i: number, j: number) => grid[j * GRID + i];
  return at(gx, gz) * (1 - sx) * (1 - sz) + at(gx + 1, gz) * sx * (1 - sz) + at(gx, gz + 1) * (1 - sx) * sz + at(gx + 1, gz + 1) * sx * sz;
}
function islandHeight(x: number, z: number) {
  const r = Math.sqrt(x * x + z * z) / 26;
  const falloff = Math.max(0, 1 - r * r);
  const n = noise(x * 0.08 + 14, z * 0.08 + 14) * 0.65 + noise(x * 0.3 + 40, z * 0.3 + 40) * 0.35;
  let h = Math.pow(falloff, 1.6) * 7.5 * (0.45 + n * 0.85) + (Math.sin(x * 0.85 + 2) * Math.cos(z * 0.75) * 0.4 + Math.sin(x * 1.7) * Math.cos(z * 1.3 + 1) * 0.22 + Math.sin(x * 0.45 + z * 0.4) * 0.3) * falloff;
  h -= Math.max(0, r - 1) * 6; // seabed skirt
  return h;
}

export default function IslandScene({ view }: { view: number }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const azimuthTarget = useRef(view);
  const viewRef = useRef(view);
  useEffect(() => { azimuthTarget.current = view; viewRef.current = view; }, [view]);

  useEffect(() => {
    let disposed = false;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const element = hostRef.current; if (!element) return;
    const small = window.innerWidth < 700;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ alpha: true, antialias: !small, powerPreference: 'low-power' }); }
    catch { return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75, profileBudget().pixelRatioCap));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    element.appendChild(renderer.domElement);
    element.dataset.rendered = 'true';
    const unwatch = watchContextLoss(renderer.domElement, element);

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x241a45, 55, 130);
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 400);
    scene.add(new THREE.HemisphereLight(0xb9a9ff, 0x1a1428, 1.0));
    const sun = new THREE.DirectionalLight(0xffd9a0, 2.0); sun.position.set(-22, 30, 12); scene.add(sun);
    const fill = new THREE.PointLight(0x8b5cf6, 60, 90); fill.position.set(18, 8, -14); scene.add(fill);

    // Terrain (seeded island heightfield, biome vertex colours)
    const SIZE = 72, SEG = 110;
    const terrainGeo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
    terrainGeo.rotateX(-Math.PI / 2);
    const pos = terrainGeo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const sand = new THREE.Color('#a98a5f'), grass = new THREE.Color('#4d7a52'), deepGrass = new THREE.Color('#33523c'),
      rock = new THREE.Color('#5f6270'), snow = new THREE.Color('#e9edf5'), bed = new THREE.Color('#3d4460');
    const tmp = new THREE.Color();
    const cl = (v: number) => Math.min(1, Math.max(0, v));
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = islandHeight(x, z);
      pos.setY(i, h);
      const slopeN = Math.abs(islandHeight(x + 1.2, z) - h) + Math.abs(islandHeight(x, z + 1.2) - h);
      if (h < 0.55) tmp.copy(bed).lerp(sand, cl((h + 2.2) / 2.75));
      else if (h < 1.15) tmp.copy(sand).lerp(grass, cl((h - 0.55) / 0.6));
      else if (h < 4.4) tmp.copy(grass).lerp(deepGrass, cl(slopeN * 1.6));
      else tmp.copy(rock).lerp(snow, cl((h - 7.2) / 1.2));
      if (slopeN > 1.1 && h > 1.2) tmp.lerp(rock, cl((slopeN - 1.1) * 1.4));
      colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
    }
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    terrainGeo.computeVertexNormals();
    const terrain = new THREE.Mesh(terrainGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.02, flatShading: true }));
    scene.add(terrain);

    // Water
    const water = new THREE.Mesh(
      new THREE.CircleGeometry(58, 48).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x2c4f8a, transparent: true, opacity: 0.8, roughness: 0.18, metalness: 0.35 })
    );
    water.position.y = 0.5;
    scene.add(water);

    // Pines (instanced cones + trunks)
    const treeRng = mulberry32(99);
    const spots: { x: number; z: number; h: number; s: number }[] = [];
    for (let tries = 0; tries < 600 && spots.length < 150; tries++) {
      const a = treeRng() * Math.PI * 2, r = Math.sqrt(treeRng()) * 21;
      const x = Math.cos(a) * r, z = Math.sin(a) * r, h = islandHeight(x, z);
      if (h > 1.4 && h < 4.2 && Math.abs(islandHeight(x + 1, z) - h) < 0.7) spots.push({ x, z, h, s: 0.8 + treeRng() * 0.7 });
    }
    const coneGeo = new THREE.ConeGeometry(0.85, 2.6, 7);
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.2, 0.9, 6);
    const cones = new THREE.InstancedMesh(coneGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true }), spots.length);
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x5a4230, roughness: 1 }), spots.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    const greens = [new THREE.Color('#2f5b3e'), new THREE.Color('#3d6e47'), new THREE.Color('#27503a')];
    spots.forEach((t, i) => {
      e.set(0, treeRng() * Math.PI, 0); q.setFromEuler(e);
      v.set(t.x, t.h + 1.7 * t.s, t.z); sc.set(t.s, t.s, t.s);
      m4.compose(v, q, sc); cones.setMatrixAt(i, m4);
      cones.setColorAt(i, greens[i % greens.length]);
      v.set(t.x, t.h + 0.4 * t.s, t.z);
      m4.compose(v, q, sc); trunks.setMatrixAt(i, m4);
    });
    scene.add(cones, trunks);

    // Castle blockout on the summit
    const castle = new THREE.Group();
    const stone = new THREE.MeshStandardMaterial({ color: 0x8f93a6, roughness: 0.85, flatShading: true });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x51386e, roughness: 0.7, flatShading: true });
    const keep = new THREE.Mesh(new THREE.BoxGeometry(3.4, 4.4, 3.4), stone); keep.position.y = 2.2; castle.add(keep);
    const keepRoof = new THREE.Mesh(new THREE.ConeGeometry(2.9, 2.2, 4), roofMat); keepRoof.position.y = 5.5; keepRoof.rotation.y = Math.PI / 4; castle.add(keepRoof);
    [[-2, -2], [2, -2], [-2, 2], [2, 2]].forEach(([x, z]) => {
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.9, 5, 8), stone);
      tower.position.set(x, 2.5, z); castle.add(tower);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(1.15, 1.8, 8), roofMat);
      roof.position.set(x, 5.9, z); castle.add(roof);
    });
    const winMat = new THREE.MeshBasicMaterial({ color: 0xffb45e });
    [[-0.8, 2.6, 1.72, 0], [0.7, 1.7, 1.72, 0], [0, 3.1, 1.72, 0]].forEach(([x, y, z]) => {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.66), winMat);
      win.position.set(x, y, z); castle.add(win);
    });
    const castleH = islandHeight(-1, -1.5);
    castle.position.set(-1, castleH - 0.6, -1.5);
    scene.add(castle);

    // Shore rocks
    const rockGeo = new THREE.DodecahedronGeometry(1, 0);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x5d6274, roughness: 1, flatShading: true });
    const rockRng = mulberry32(55);
    for (let i = 0; i < 16; i++) {
      const a = rockRng() * Math.PI * 2, r = 19 + rockRng() * 7;
      const rock = new THREE.Mesh(rockGeo, rockMat);
      const s = 0.5 + rockRng() * 1.3;
      rock.scale.set(s, s * 0.75, s);
      rock.position.set(Math.cos(a) * r, 0.35, Math.sin(a) * r);
      rock.rotation.set(rockRng() * 3, rockRng() * 3, rockRng() * 3);
      scene.add(rock);
    }

    // Moon + stars
    const moon = new THREE.Mesh(new THREE.SphereGeometry(2.6, 24, 16), new THREE.MeshBasicMaterial({ color: 0xdfe6ff }));
    moon.position.set(-46, 30, -70); scene.add(moon);
    const starCount = profileBudget().heroParticles;
    const starPos = new Float32Array(starCount * 3);
    const starRng = mulberry32(7);
    for (let i = 0; i < starCount; i++) {
      const a = starRng() * Math.PI * 2, elev = 0.15 + starRng() * 1.2, d = 120;
      starPos[i * 3] = Math.cos(a) * Math.cos(elev) * d;
      starPos[i * 3 + 1] = Math.sin(elev) * d;
      starPos[i * 3 + 2] = Math.sin(a) * Math.cos(elev) * d;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xcfd8ff, size: 0.55, transparent: true, opacity: 0.8 })));

    // Orbit state + interaction
    let azimuth = view, targetAzimuth = view, elevation = 0.48, radius = 37;
    let dragging = false, lastX = 0, lastY = 0, idleSince = performance.now();
    const canvas = renderer.domElement;
    canvas.style.touchAction = 'none';
    canvas.style.cursor = 'grab';
    const down = (event: PointerEvent) => { dragging = true; lastX = event.clientX; lastY = event.clientY; canvas.setPointerCapture(event.pointerId); canvas.style.cursor = 'grabbing'; idleSince = performance.now(); };
    const move = (event: PointerEvent) => {
      if (!dragging) return;
      azimuthTarget.current -= (event.clientX - lastX) * 0.005;
      azimuth += (event.clientX - lastX) * -0.005;
      elevation = Math.min(1.05, Math.max(0.16, elevation - (event.clientY - lastY) * 0.003));
      lastX = event.clientX; lastY = event.clientY; idleSince = performance.now();
    };
    const up = () => { dragging = false; canvas.style.cursor = 'grab'; idleSince = performance.now(); };
    const wheel = (event: WheelEvent) => { event.preventDefault(); radius = Math.min(54, Math.max(20, radius + event.deltaY * 0.02)); idleSince = performance.now(); };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', wheel, { passive: false });

    let visible = true, frame = 0, last = 0;
    const resize = () => {
      const w = element.clientWidth || 600, h = element.clientHeight || 420;
      renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize); ro.observe(element);
    const io = new IntersectionObserver(entries => { visible = entries[0].isIntersecting; if (visible && !frame) frame = requestAnimationFrame(draw); }, { threshold: 0 });
    io.observe(element);

    function draw(time = 0) {
      frame = 0;
      if (disposed || !visible) return;
      const dt = Math.min(0.05, (time - last) / 1000 || 0.016); last = time;
      // Swing toward the selected location's viewpoint; slow auto-orbit when idle.
      const view = viewRef.current;
      let delta = ((view - azimuth + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      if (Math.abs(azimuthTarget.current - view) < 0.001 && Math.abs(delta) > 0.02 && !dragging) azimuth += delta * Math.min(1, dt * 2.4);
      else if (!dragging) azimuth += (azimuthTarget.current - azimuth) * Math.min(1, dt * 6);
      if (!dragging && performance.now() - idleSince > 3500) azimuth += dt * 0.07;
      const target = new THREE.Vector3(0, 3.0, 0);
      camera.position.set(
        target.x + radius * Math.cos(elevation) * Math.sin(azimuth),
        target.y + radius * Math.sin(elevation),
        target.z + radius * Math.cos(elevation) * Math.cos(azimuth)
      );
      camera.lookAt(target);
      water.position.y = 0.5 + Math.sin(time * 0.0006) * 0.07;
      castle.position.y = castleH - 0.6 + Math.sin(time * 0.0004) * 0.015;
      renderer.render(scene, camera);
      frame = requestAnimationFrame(draw);
    }
    frame = requestAnimationFrame(draw);

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      ro.disconnect(); io.disconnect();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('wheel', wheel);
      scene.traverse(object => {
        const mesh = object as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = (mesh as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach(m => m.dispose());
      });
      unwatch();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return <div ref={hostRef} className="world-island" role="img" aria-label="Interactive 3D island with a castle, pine forest and animated water. Drag to orbit." />;
}
