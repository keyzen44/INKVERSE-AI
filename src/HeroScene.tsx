import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { profileBudget, watchContextLoss } from './perf3d';

/* Ambient WebGL layer for the landing hero. The painted book artwork stays
 * the hero visual; this layer renders drifting golden dust and violet motes
 * above it (scroll-faded, pointer-parallaxed) so the 3D contributes visible
 * depth instead of an unseen model hidden behind the painting. Reduced
 * motion: the canvas still initializes but CSS hides the layer and the
 * static artwork carries the hero (asserted by the interaction suite). */
export default function HeroScene() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let disposed = false; let cleanup = () => {};
    Promise.resolve().then(() => {
      if (disposed || !host.current) return;
      const element = host.current; const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches; const small = window.innerWidth < 700;
      let renderer: import('three').WebGLRenderer;
      try { renderer = new THREE.WebGLRenderer({ alpha: true, antialias: !small, powerPreference: 'low-power' }); } catch { return; }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.2 : 1.5, profileBudget().pixelRatioCap)); renderer.setClearColor(0x080812, 0); renderer.outputColorSpace = THREE.SRGBColorSpace; element.appendChild(renderer.domElement); const unwatchContext = watchContextLoss(renderer.domElement, element); element.dataset.rendered = 'true';
      const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(38, 1, .1, 100); camera.position.set(0, 0, 9);
      const makeDust = (count: number, color: number, size: number, opacity: number, spread: number) => {
        const geo = new THREE.BufferGeometry(); const coords = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) { coords[i * 3] = (Math.random() - .5) * spread; coords[i * 3 + 1] = (Math.random() - .5) * spread * .62; coords[i * 3 + 2] = (Math.random() - .5) * 5; }
        geo.setAttribute('position', new THREE.BufferAttribute(coords, 3));
        return new THREE.Points(geo, new THREE.PointsMaterial({ color, size, transparent: true, opacity, depthWrite: false }));
      };
      const budget = profileBudget().heroParticles;
      const gold = makeDust(Math.max(60, budget), 0xd4af37, .045, .8, 13); scene.add(gold);
      const violet = makeDust(Math.max(40, Math.round(budget * .6)), 0xa78bfa, .07, .5, 11); violet.position.z = -1.5; scene.add(violet);
      let visible = true; let frame = 0; let last = 0; let pointerX = 0; let pointerY = 0; let progress = 0;
      const resize = () => { const width = element.clientWidth || 600; const height = element.clientHeight || 650; renderer.setSize(width, height); camera.aspect = width / height; camera.updateProjectionMatrix(); }; resize();
      const move = (e: PointerEvent) => { const rect = element.getBoundingClientRect(); pointerX = rect.width ? (e.clientX - rect.left) / rect.width - .5 : 0; pointerY = rect.height ? (e.clientY - rect.top) / rect.height - .5 : 0; };
      const scroll = () => { progress = Math.min(1, Math.max(0, window.scrollY / (window.innerHeight * .9))); element.style.opacity = String(.5 + .45 * progress); if (visible && !frame) frame = requestAnimationFrame(draw); };
      const observer = new IntersectionObserver(entries => { visible = entries[0].isIntersecting; if (visible && !frame) frame = requestAnimationFrame(draw); }, { threshold: 0 }); observer.observe(element);
      const ro = new ResizeObserver(resize); ro.observe(element);
      window.addEventListener('pointermove', move, { passive: true }); window.addEventListener('scroll', scroll, { passive: true }); scroll();
      function draw(time = 0) {
        frame = 0; if (disposed || !visible) return;
        if (time - last < 32) { frame = requestAnimationFrame(draw); return; }
        last = time; const t = time * .001;
        if (!reduced) { gold.rotation.y = t * .03; violet.rotation.y = -t * .02; gold.position.y = Math.sin(t * .4) * .12; }
        camera.position.x = pointerX * .7; camera.position.y = -pointerY * .45; camera.lookAt(0, 0, 0);
        renderer.render(scene, camera);
        if (!reduced) frame = requestAnimationFrame(draw);
      }
      frame = requestAnimationFrame(draw);
      cleanup = () => { cancelAnimationFrame(frame); observer.disconnect(); ro.disconnect(); window.removeEventListener('pointermove', move); window.removeEventListener('scroll', scroll); scene.traverse(object => { const mesh = object as import('three').Mesh; if (mesh.geometry) mesh.geometry.dispose(); const mat = mesh.material as import('three').Material | import('three').Material[] | undefined; (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach(m => m.dispose()); }); unwatchContext(); renderer.dispose(); renderer.domElement.remove(); };
    }).catch(() => {});
    return () => { disposed = true; cleanup(); };
  }, []);
  return <div ref={host} className="hero-webgl" aria-hidden="true"/>;
}
