# PERFORMANCE_REPORT — Advanced 3D Evolution cycle (2026-12-25)

## Method

Diagnostics come from the new in-app **PerfHud** (`src/PerfHud.tsx`): FPS/frame-time derived from each studio's own RAF frame counter over 500 ms windows, draw calls + triangles read from `renderer.info.render` after the last frame. Verified live in headless Chromium (SwiftShader): example world HUD reported `14–22 fps · 26 draw calls · 2,598 tris` varying with load — figures fluctuate because the counter measures real frame production under software rendering. **These are relative floors, not device claims.** GPU memory is not reported anywhere: browsers do not expose it, and this project does not fabricate it.

## Quality budgets (existing `src/perf3d.ts`, Ultra added this cycle)

| Profile | pixelRatioCap | Shadows | heroParticles budget |
|---|---|---|---|
| low | 1.0 | off | 0 (weather/vegetation/particles disabled) |
| medium | 1.5 | on | 75 |
| high | 2.0 | on | 150 |
| ultra (new) | 2.0 | on | 300 |

Auto-detection never selects Ultra; it is an explicit user choice (Account → 3D rendering quality). Profiles apply to newly opened 3D views (existing behaviour, unchanged).

## Cost controls for new features

- **Vegetation**: `InstancedMesh` (trunk + canopy + rock = 3 draw calls total), deterministic scatter from seed; caps 900 trees / 320 rocks; rebuilt only when its signature (seed|density|terrain-hash|budget) changes; zero cost at density 0 (default, preserving pre-existing worlds' look).
- **Particles (Scene)**: single `THREE.Points` draw; count = density × heroParticles × 12, capped 50–2400, none on low profile; signature-guarded rebuild.
- **Water**: one disc mesh (pre-existing), now with a sine bob in the environment step (no extra passes).
- **Terrain generation/erosion**: 1089-cell pure functions on the client; erosion ≤6 passes of O(1089) — sub-millisecond class; result persists through the existing quantised terrain field.
- **World import (Scene)**: one 33×33 terrain mesh + one mesh per world object (same counts as the World Builder itself); signature-guarded.
- **Character GLB in scenes**: template cloned per holder (shared geometry); one AnimationMixer per animated cast member, updated in the existing frame step.
- **Prop tracks**: O(keys) interpolation per tracked prop per frame during playback only.
- **PerfHud itself**: one 500 ms interval per mounted studio when enabled (default off); no per-frame cost beyond a counter increment in each studio loop.

## Budget gates preserved

Weather/clouds (World), vegetation, and scene particles all check `profileBudget().heroParticles > 0`; shadows remain profile-gated; DPR caps unchanged for low/medium/high. Reduced-motion demand rendering and visibility gating from Phases A/D are untouched (frame counters only increment when a frame is actually produced).

## Memory

New code follows the existing disposal discipline (`disposeObjectTree` on rebuilds/unmount, including the new vegetation group, particle buffers, and world-import group). GLB template clones in Scene Composer use `holder.clear()` instead of disposal to avoid freeing shared template geometry — documented in code.

## Not measured / not claimed

Real-GPU FPS, integrated-vs-discrete GPU behaviour, mobile thermal throttling, and texture-memory usage remain unverified (SwiftShader sandbox only; no CI FPS assertions by design).

---

## 2026-12-26 — Audit-cycle measurements (SwiftShader harness, fresh runs)

`node scripts/perf-profile.mjs` (software GL — relative floors only):

| Surface | Canvas-ready | FPS |
|---|---|---|
| Landing hero (incl. app boot) | 2621 ms | 60.7 |
| Story graph (3D) | 665 ms | 44.7 |
| Character studio | 795–915 ms | 14.7–17.3 (see note) |
| World builder | 505–600 ms | 28.7–32 |
| Timeline ribbon (3D) | 518 ms | 36.7 |
| Writing autosave settle | 1250 ms | debounce 1200 ms + round trip, as designed |

**Studio FPS note (OBS-01 in BUG_REPORT.md):** the harness samples
shortly after first render, so the studio number includes one-time
shader compilation for the realistic figure's physical materials +
PMREM environment — very slow on software GL. A controlled A/B probe in
one session measured sustained rAF: Realistic 7.0 fps on the first
(compile) sample, then Blocky 60.7 and Realistic 60.7 after warmup.
Sustained throughput is unchanged; the harness figure is
compile-bound, not a regression. Static hair was additionally merged
into one draw call this cycle (visuals unchanged).

Bundle (gzip, from the harness/build): initial JS 67.8 kB · three-core
106.2 kB · three-renderer 93.6 kB · GLTFLoader 14.1 kB lazy ·
DRACOLoader 3.1 kB lazy. Real-GPU numbers remain unverified (sandbox).
