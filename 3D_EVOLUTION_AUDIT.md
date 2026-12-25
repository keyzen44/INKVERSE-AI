# INKVERSE-AI — Advanced 3D Evolution: Phase 1 Source Code Audit

**Date:** 2026-12-25 · **Base:** `main` @ `e3f577c` (includes Phases A–D of the previous
3D transformation and PR #12 `feature/3d-world-studio-upgrade`) · **Scope:** read-only audit,
no code modified.

> Note: the master prompt as received is truncated mid–Phase 6 (“Display model…”). This audit
> covers everything visible (Phases 1–5 complete, Phase 6 fragment). Recommendations for
> Phase 6+ may change once the remainder is supplied.

---

## 1. Repository & stack snapshot

| Layer | Findings |
|---|---|
| App | React 18.3.1 + Vite 6, imperative Three.js `^0.188.0` (no React Three Fiber — by design, kept) |
| Server | Express 4, keyed validation schemas (`server/validation.js`), JSON store / Postgres (`pg`), PGlite for tests |
| 3D surfaces | `WorldBuilder.tsx` (828 lines), `CharacterStudio.tsx` (522) + `figure3d.ts` (320), `SceneComposer.tsx` (517), `Animatic.tsx` (344), `Graph3D.tsx` (1,298-line engine class), `RelationshipNet.tsx`, `Timeline3D.tsx`, `HeroScene.tsx` |
| Shared 3D infra | `src/perf3d.ts` — capability detection, quality profiles/budgets, context-loss + visibility watchers |
| Persistence | `server/studio3d.js` (635 lines) — worlds3d + objects + layout + states, character design/outfits/model, scenes3d + templates, relationship-network, timeline-3d |
| Storage | `server/storage.js` — local (`INKVERSE_UPLOAD_DIR`) or S3-compatible, env-configured |
| Tests / CI | 17 test files; `.github/workflows/qa.yml` (PR + push triggers, Linux + Windows): typecheck → `npm test` → build → Playwright `test:ui` (smoke + design/axe + 58 interactions). Manual profiler: `scripts/perf-profile.mjs` |
| Baseline (verified this audit) | `tsc --noEmit` clean · `npm test` **106/106** · PR #12 CI green on both OSes |

Recent history already landed: Phases A–D (perf architecture, persistent GLB/Draco model
library, writing/timeline upgrades, hardening) and PR #12 (ACES tone mapping + sRGB +
quality-scaled shadows standardised across World/Character/Scene, GPU disposal on rebuild,
offscreen-render pausing, pointer-capture drag hardening, canvas a11y labels).

## 2. Existing functionality (per master-prompt area)

### World Builder (Phase 2 area)
- Worlds/objects CRUD with kinds: location, building, mountain, forest, river, ocean,
  landmark, custom; connections; named saved states + restore; layout JSON export/import.
- Environment settings: 4 sky presets (day/dusk/night/dawn), fog toggle, grid toggle,
  procedural mountain count (0–60), forest scatter count (0–80), water level (flat plane).
- Interaction: orbit camera with tweened view presets, Top-down/2D plan modes, ground-plane
  drag (pointer capture, snap 0.5 m toggle, clamped ±40), rotate/scale sliders, duplicate,
  undo/redo snapshots, emissive selection highlight.
- Rendering: ACESFilmic, sRGB, PCF-soft quality-scaled shadows, profile pixel-ratio caps,
  visibility-gated rendering.

### Character Creator (Phase 3 area)
- Procedural `buildFigure()` designer: height, build (1–5), skin tone, eye colour, hair
  style (7) + colour, outfit top (7)/bottom (5) + colours, 6 toggleable accessories,
  5 pose presets, 6 expressions, 5 preview lightings. Designs versioned; outfits reusable.
- Imported models: GLB/glTF per-character persistent library (single active model slot),
  Draco + Meshopt decode, server-side magic-byte/glTF-2.0 validation, embedded animation
  clips playable via `AnimationMixer` with a clip picker. Procedural fallback never discarded.

### Scene Composer + Animatic (Phase 4 area)
- Perspective camera: 7 presets + azimuth/elevation/distance sliders, aspect guides
  (16:9, 2.39:1), lighting presets (key + fill + hemisphere rig), cast/props with
  x/z/rotY/pose/expression, hidden flags, templates, chapter linking, scene duplication,
  stored transition enum.
- Animatic: 2D panel timeline with playback/scrub concepts + local WebM export via
  MediaRecorder (manga-panel based, not 3D shots).

### Interaction & assets (Phases 5–6 area)
- Pointer-event dragging in World Builder; keyboard shortcuts exist app-wide (writing
  studio) but not for 3D objects. Graph3D has node focus/minimap/fullscreen.
- Reusable procedural prop factory (`buildKindMesh` kinds) shared by World + Scene.
- Server storage abstraction with security-hardened upload path (Phase D suite).

## 3. Gap matrix vs the master prompt

### Phase 2 — World Builder
| Requirement | Status |
|---|---|
| Terrain sculpting (raise/lower/smooth/flatten/paint, brush size/strength, heightmap, undo, reset) | **MISSING** — ground is a flat `CircleGeometry`; no heightfield anywhere |
| Procedural mountains/hills/valleys, forests | **PARTIAL** — scatter-count cones/trees around a flat disc; no terrain-integrated hills/valleys |
| Rivers/lakes/water, beaches/coasts | **PARTIAL** — one flat water plane + water-level slider; river/ocean only object kinds |
| Desert/snow/grass biomes | **MISSING** — ground colour derives only from sky preset |
| Day/night cycle, sun controls | **MISSING** — sun is a fixed directional light; 4 static skies only |
| Clouds, rain, snow, wind, volumetric atmosphere | **MISSING** (fog = plain `THREE.Fog` only) |
| Quality presets for effects | **PARTIAL** — global 3D profile budgets exist; no per-effect toggles |

### Phase 3 — Character Creator
| Requirement | Status |
|---|---|
| Height/proportions, skin/hair/eye colours, clothing, accessories | **EXISTS** (height+build only for proportions) |
| Head/facial proportions | **MISSING** — head built from fixed radii derived from height |
| Rigging: skeleton/bone hierarchy/transforms, IK/FK, pose editing | **MISSING** — procedural joints (arm/leg pivots) are internal to `applyPose`; imported skeletons play clips but aren't inspectable/editable |
| Pose presets | **EXISTS** (5) · Pose save/load beyond presets **MISSING** |
| Animation clips (idle/walk/run/…), playback | **PARTIAL** — imported-GLB clips only; clip picker + play. Pause/speed/loop/blend/timeline controls **MISSING** |
| Emotional expressions / gestures | **PARTIAL** — 6 preset face states; no parametric emotion |
| GLB/glTF import/export, presets, persistence | **PARTIAL** — import + persist EXISTS; no export, no cross-character preset library |

### Phase 4 — Scene Composer
| Requirement | Status |
|---|---|
| Perspective camera + presets + az/el/dist | **EXISTS** |
| Orthographic / first-person / third-person / cinematic cameras | **MISSING** — single perspective orbit camera (fixed 50° FOV, no FOV control) |
| Camera keyframes, multi-shot timeline, scrub/playback | **MISSING** in SceneComposer (Animatic timeline is a separate 2D system) |
| Key/fill/rim, spotlights, area lights, shadow + exposure controls | **PARTIAL** — key+fill+hemi rig with preset intensities; no rim/spot/area, no exposure/grading UI |
| DOF / colour grading / post-processing | **MISSING** — no EffectComposer anywhere in `src/` |
| Drag-drop, grouping, gizmos, hierarchy | **MISSING** — numeric fields only; no groups/hierarchy |
| Templates, duplication, snapping | **EXISTS** (templates, duplicate; snapping only in World Builder) |

### Phase 5 — Interaction
| Requirement | Status |
|---|---|
| Transform gizmos (translate/rotate/scale) | **MISSING** — `TransformControls` unused; sliders only |
| Selection outlines | **PARTIAL** — emissive tint in World Builder; no outline/helper |
| Multi-select, local/world modes, hierarchy panel, focus-selected | **MISSING** (Graph3D focus exists for the graph only) |
| Keyboard/touch object control | **PARTIAL** — pointer drag incl. touch works in World Builder; no keyboard nudging/shortcuts for objects |

### Phase 6 — Assets/materials (prompt truncated)
| Requirement | Status |
|---|---|
| Import/validate models | **EXISTS** for character models (hardened, Phase B/D) |
| Generic asset library, categories, cross-scene reuse, thumbnails, materials | **MISSING** — models are locked to the per-character endpoint; no category/thumbnail/material system |

## 4. Bugs & performance bottlenecks (static audit — no runtime defects reproduced)

No failing behaviour found: baseline is green (106/106, tsc clean, CI green). The following
are code-level risks/bottlenecks, labelled as such:

1. **No instancing anywhere** — forest/mountain scatter (up to 140 meshes) and any future
   weather/vegetation/terrain detail will draw-call scale linearly. Needs `InstancedMesh`/`Points` with profile budgets before Phase 2 effects.
2. **Rebuild-on-change churn** — SceneComposer rebuilds+disposes the prop group on any prop
   edit; WorldBuilder rebuilds the environment group on settings change. Acceptable today;
   slider-dragging terrain/weather parameters later would thrash unless edits mutate in place.
3. **Emissive selection mutates materials** (`WorldBuilder.applySelection`) — safe only while
   `buildKindMesh` materials are per-mesh; a future shared-material optimisation could leak
   highlights between objects. Gizmo work should replace this with a helper/outline.
4. **Renderer setup duplicated ×6** with drift (PR #12 standardised 3 studios; HeroScene,
   RelationshipNet, Timeline3D still use simpler setups, e.g. `antialias: true` unconditional
   in RelationshipNet). Each new feature copied this pattern will drift further.
5. **Known carried limitations** — quality-profile changes don't apply to mounted scenes;
   no FPS assertions in CI; SwiftShader-only perf numbers in sandbox.
6. **Data-size risk (forward-looking)** — a heightmap stored as raw JSON floats in the
   document store would bloat world payloads; must quantise/pack (e.g. int16 grid,
   base64 or delta encoding) and cap grid resolution by profile.

## 5. Architecture improvement recommendations

1. **Extract a shared scene bootstrap** (`src/sceneKit.ts` or extend `perf3d.ts`):
   renderer factory (ACES/sRGB/shadows/DPR cap), `disposeObjectTree` (currently triplicated
   in WorldBuilder/CharacterStudio/SceneComposer), camera-tween helper (exists ad-hoc in
   WorldBuilder + Graph3D `focusNode`), lighting-rig presets. Migrate surfaces incrementally,
   one per phase, keeping the verified interaction suites green.
2. **Decompose WorldBuilder (828 lines)** before terrain lands: engine (three setup, env
   build, picking/drag) → `worldEngine` module; keep React state/panels in the component.
   Terrain heightfield becomes engine state serialised through the existing layout/state flow.
3. **Persistence extensions are schema-first**: world `settings` keys are allow-listed in
   `server/validation.js` (lines 131/135) — terrain, sun cycle, weather, poses-as-joint-maps,
   camera shots/modes, asset categories all need additive validated fields + cleaners in
   `server/studio3d.js`, following the Phase B/C patterns. Additive-with-defaults keeps old
   worlds loadable (never discard existing data).
4. **Reuse Animatic's plan pattern** for the Phase 4 camera timeline (pure plan → preview →
   export) rather than inventing a third playback model; keep manga panels and 3D shots as
   distinct data.
5. **`figure3d.ts` is the right seam for Phase 3**: name the joint pivots `buildFigure`
   already creates, expose a joint-map pose format (superset of the 5 presets), and drive
   imported-model playback through the same mixer controls (pause/speed/loop are one-liners
   on `AnimationAction`).

## 6. Dependencies

**Reusable as-is (no additions needed):** `three@0.188` ships every addon the prompt needs —
`TransformControls` (gizmos), `PointerLockControls` (first-person), `Sky`/`Water2` (environment),
`EffectComposer`/`RenderPass`/`BokehPass` (DOF, high profile only), `RectAreaLightUniformsLib`,
`SkeletonUtils`, `BufferGeometryUtils` (merge/instancing prep), `RGBELoader`. Already vendored/
used: Draco decoder (`public/draco/`), Meshopt decoder addon, `fflate`, `lucide-react`.

**Genuinely new dependencies required: none** for Phases 2–6 core scope. Deferred optionals
only if profiling demands: `three-mesh-bvh` (fast terrain raycasts at high grid resolutions).
Deliberately avoided: React Three Fiber migration (would destabilise the verified imperative
architecture for no required gain) and a state-store rewrite (context + refs pattern works).

## 7. Recommended implementation sequence (for approval)

0. **Scene-kit extraction** (small, de-risks everything): shared renderer/dispose/tween helpers.
1. **Phase 2 terrain first** — data model + schema, heightfield mesh replacing the disc,
   brush tools integrated with existing undo snapshots, biome/weather/sun-cycle behind
   profile budgets with instanced/Points implementations.
2. **Phase 5 gizmos in World Builder**, then Scene Composer (TransformControls + outline helper,
   multi-select, keyboard nudging) — prompt order puts this fifth, but it is a prerequisite
   for usable terrain/object editing at the requested fidelity.
3. **Phase 4 cameras/lighting** — persisted camera mode, keyframed shots reusing the Animatic
   plan pattern, spot/rim lights, exposure control first; DOF post only on high profile.
4. **Phase 3 rig/pose/animation controls** — named joints + joint-map poses on the procedural
   figure, full clip transport (pause/speed/loop/blend) for imported models, two-bone IK for
   procedural limbs only (full IK on arbitrary rigs is out of feasible scope — flagged honestly).
5. **Phase 6 generic asset library** — per-novel assets with categories reusing the hardened
   upload/storage path, render-snapshot thumbnails, cross-scene reuse.

Each step: additive schema → server tests → UI → interaction checks → docs, PR from the
session branch (the old `feature/3d-world-studio-upgrade` branch was merged via PR #12 and
its remote branch deleted; further work continues on the session branch into `main`).

## 8. Audit verdict

The existing 3D platform is **sound and unusually complete for Phases A–D scope**: persistent
designs/models, hardened uploads, quality profiles, visibility gating, fallbacks, and a green
106-test + 58-interaction regression net. The master prompt's Phase 2–5 asks are mostly
**genuinely missing systems** (terrain, rigs, gizmos, camera modes/timeline, post), not
duplications — the main pre-work is the small scene-kit extraction so those systems land on
one shared foundation instead of a seventh copy of the renderer boilerplate.
