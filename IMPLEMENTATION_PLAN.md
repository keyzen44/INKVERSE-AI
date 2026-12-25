# IMPLEMENTATION_PLAN — Advanced 3D Evolution (this cycle)

Strategy per prompt Phase 10: foundational systems first, small verified deliverables, honest PARTIALs.
No new npm dependencies. Everything schema-first/additive: old worlds/designs/scenes/assets load unchanged.

## Order of implementation (each step: typecheck → targeted tests → commit)

### S1. Server schemas (additive)
- Design: facial params (`noseSize`, `earSize`, `jawWidth`, `chinLength`, `eyeScale`), limb/muscle (`armLength`, `legLength`, `muscle`), per-zone material tuning (`skinRoughness`… kept minimal: `roughness`, `metalness` overrides), `skeletonPose` (bone-name → euler degrees, imported rigs), hair already exists.
- Scene: `propTracks` (per-prop position/rotation keyframes), `particles` {kind, density}, `worldId` (world→scene import), `audioName` (session label only — no server audio storage this cycle).
- Assets: `tags` (string[]), `kind: 'prefab'` JSON records (objects array), search is client-side over names/tags.
- World settings: `seed`, `waterLevel`, `vegetation` {density, seedOffset} — generated deterministically client-side; server validates shapes only.

### S2. Character Creator
- `figure3d`: apply facial params (nose/ear/jaw/chin/eye geometry scaling), limb lengths + muscle bulk scaling; defaults preserve current look.
- UI: Face & body proportions card (sliders), material roughness/metalness sliders.
- Skeleton editor (imported rigs): bone list from rig report, select bone → X/Y/Z rotation sliders → saved to `design.skeletonPose`, reapplied on load; reset button. Honest scope: FK bone rotation editing + validation report (no weight painting).
- OBJ import: extend server format gate (text-based `.obj`, size-limited) + `OBJLoader` path in Character Studio and Asset Library preview. FBX deferred (needs binary-format validation + loader deps audit) → REMAINING_ISSUES.

### S3. World Builder
- **Seeded procedural generation**: deterministic value-noise fBm heightfield (seeded PRNG) producing mountain/valley/island/desert plains shapes; auto-paint by height+slope (snow/rock/grass/sand/wetland→grass); "Generate from seed" + random-seed dice; generation preview = live apply to draft heights (undoable via existing snapshot flow — generation pushes history).
- **Erosion**: 1–3 thermal-erosion passes button (Talus angle), undoable.
- **Vegetation**: deterministic scatter (seeded) of InstancedMesh trees (trunk+canopy) and rocks on terrain by height/slope/paint rules; density slider (0–100%); regenerated on settings change; budget-gated (low profile → none/reduced). Persisted as settings only (reproducible).
- **Water**: `waterLevel` slider + animated transparent plane; shoreline auto-colour (paint override near level when generating; vertex colours already blend by height) — lakes/shore appear where terrain < level.
- **Minimap**: 2D canvas (heights+paint), click to move orbit target; object dots.
- **Camera bookmarks**: save named camera positions (localStorage per world), go/delete.
- **Fly navigation**: toggle → WASD/QE move camera+target (keeps orbit after), honest label.
- **City generation** (minimal real): "City grid" generator placing building-kind objects on a street grid with density slider, deterministic seed; roads implied by flat dark paint? Paint stays; buildings are props. Labelled honestly as blockout generator.
- **Character placement**: add story character (procedural figure from design colours) as world object; ground-aligned by terrain sampling (existing placement already samples).
- **Prefab insert**: from asset library prefabs (objects JSON) — adds objects at offset.

### S4. Scene Composer
- **Prop animation tracks**: keyframes {t, x, z, rotY} per prop; add-keyframe-from-current, list/delete; interpolated during shot playback *and* timeline scrub (poses props when scrubbing too). Persisted in scene.
- **Particles**: kind select (none/rain/snow/sparks/dust) + density; Points emitter around focus; budget-gated.
- **World→Scene**: pick saved world → terrain mesh (heights+paint), its objects as props, biome sky/weather/light approx (timeOfDay sun + fog). Live-syncs on reselect.
- **Character GLB in scene**: cast figures with saved models render the actual GLB (blob fetch like Character Studio) instead of procedural.
- **Screenshot export**: PNG download (render-then-capture, no preserveDrawingBuffer needed).
- **Video export**: `MediaRecorder` + `canvas.captureStream` recording shot playback to WebM; honest format note.
- **DOF**: EffectComposer + BokehPass toggle for perspective modes only; falls back gracefully. (Time-boxed; drop to REMAINING_ISSUES if it destabilises rendering.)
- **Audio (session-scoped)**: attach audio file → plays in sync with shot play/pause; explicitly labelled "session only, not saved with scene".
- **Grouping/alignment/locking**: minimal real subset — lock toggle per prop (excluded from drag/gizmo), visibility exists; align-to-grid snap exists via round-to-0.1 commit. Grouping deferred if time → REMAINING_ISSUES.

### S5. Cross-module & library
- Asset library: text search (name/tags), tag chips filter.
- Prefab creation: "Save selection as prefab" in World Builder (current objects) → assets3d kind=prefab; insert from library (S3).
- Project export/import: worlds already have layout JSON IO; scenes get JSON export/import buttons (download/upload scene JSON via existing CRUD shape).

### S6. Performance
- Shared `PerfHud` (FPS, frame ms, draw calls, triangles from `renderer.info`) toggleable in the three studios; update 2×/s (no fabricated GPU memory).
- Ultra profile in `perf3d` (pixelRatioCap 2, shadows on, particles 300) + select options updated in studios that list profiles.

### S7. AI assistants (preview → approve, never overwrite)
Deterministic NL keyword parsers (labelled honestly as *parameter* assistants; optional provider paraphrase not required):
- World Assistant: description → suggested biome/weather/timeOfDay/seed/waterLevel → preview card → Apply stages into settings draft.
- Character Assistant: description → appearance params (colours, hairStyle, finish, outfit) → preview → Apply merges into design params.
- Scene Assistant: description → camera preset/mode, lighting grade, particle kind → preview → Apply.

### S8. UI/UX
- Help modal gains a 3D shortcuts section (existing modal extended).
- Focused, dark, existing visual identity preserved; no new panels beyond the cards above.

### Verification gates (per prompt Phase 9)
- `tsc --noEmit`, `npm run build` per step; `node --test` targeted suites; final `npm test` + `npm run test:ui` full.
- New server tests (`tests/evolution2.test.js`): facial/skeletonPose sanitisation, scene tracks/particles/worldId, prefab+tags, OBJ upload acceptance/rejection, cross-user isolation where applicable.
- New interaction checks: seed generate, vegetation toggle, water level, minimap presence, bookmark save, facial slider, skeleton editor (needs GLB w/ bones — reuse Phase B fixture approach; if fixture lacks bones, assert editor empty-state honestly), prop keyframe add, particles select, screenshot button, world import select, AI assistant apply (world), perf HUD visible, asset search.
- Final docs: FEATURE_STATUS, FIX_REPORT, TEST_REPORT, PERFORMANCE_REPORT, REMAINING_ISSUES (+ DEBUG_AUDIT/IMPLEMENTATION_PLAN from Phase 0).

## Explicit non-goals this cycle (reported, not faked)
FBX import · weight painting · morph-target pipeline · full physics engine · visual node editor canvas (rules-based triggers only if time) · terrain resolution configurability/chunk streaming · WebGPU enabling · GPU-memory metrics (not exposed by browsers) · server-side audio storage.
