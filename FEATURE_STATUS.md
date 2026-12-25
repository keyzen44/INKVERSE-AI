# FEATURE_STATUS — INKVERSE-AI 3D (final, 2026-12-25)

Status key: ✅ shipped · 🟡 partial (labelled in UI) · ❌ not implemented (see REMAINING_ISSUES)

## World Builder (`#/worlds3d`)
| Feature | Status |
|---|---|
| World CRUD, objects, layout save/load, JSON import/export | ✅ |
| Terrain sculpt brushes (raise/lower/smooth/flatten/paint), undo/redo | ✅ |
| Seeded procedural terrain generation (mountains/valleys/islands/desert/plains) | ✅ deterministic per seed |
| Height/slope auto-paint rules on generation | ✅ |
| Thermal erosion passes | ✅ |
| Biome presets + vertex-colour painting | ✅ |
| Instanced vegetation scatter (trees/rocks, density, slope/height/biome rules, seeded) | ✅ budget-gated |
| Water surface + water level (lakes/shoreline via terrain intersection) | ✅ animated level disc |
| Rivers/ocean waves | 🟡 paint kinds + level water only |
| Rain/snow/wind/clouds/fog/day-night sun cycle | ✅ |
| Procedural city grid generator (density, seeded) | ✅ building blockout objects |
| Minimap (click-to-focus camera) | ✅ |
| Camera bookmarks (per-world, localStorage) | ✅ |
| Fly navigation (WASD/QE toggle) | ✅ |
| Character placement (saved-design figures, terrain-aligned) | ✅ |
| Prefab save/insert (object sets via asset library) | ✅ |
| Gizmo, outlines, multi-select, hierarchy, keyboard ops | ✅ |
| Terrain chunking/LOD, configurable resolution | ❌ fixed 33×33 schema (honest non-goal) |

## Character Creator (`#/characters3d`)
| Feature | Status |
|---|---|
| Height/head/breadth proportions, colours, hair styles, outfits, accessories | ✅ |
| Facial proportions (nose/ears/jaw/chin/eyes sliders) | ✅ parametric geometry |
| Limb lengths / muscle bulk | ✅ |
| Material finishes + roughness/metalness tuning | ✅ |
| Expressions/poses presets | ✅ |
| Joint editor (FK sliders) + two-bone IK target | ✅ |
| Skeleton hierarchy editor (bone select + FK rotate, saved `skeletonPose`, reapplied on load) | ✅ imported rigs |
| Weight painting/normalization, joint constraints | ❌ |
| Clip transport (play/pause/speed/loop/scrub/crossfade), procedural motions | ✅ |
| Animation retargeting between rigs | ❌ |
| GLB/glTF import (Draco/Meshopt, persisted) | ✅ |
| OBJ import (studio + asset library preview) | ✅ |
| FBX import | ❌ deferred (see REMAINING_ISSUES) |
| Shared character presets | ✅ |
| Character Assistant (description → design params, preview→apply) | ✅ |

## Scene Composer (`#/scenes3d`)
| Feature | Status |
|---|---|
| Templates, cast, props, dialogue, chapter link | ✅ |
| Camera modes (orbit/ortho/FP/TP/cinematic), FOV, guides | ✅ |
| Shot timeline (keyframes, transitions, play/scrub) | ✅ |
| Prop transform animation tracks (keyframe at shot time, interpolated in play/scrub) | ✅ |
| Lighting rig (key/fill/rim/spot/exposure/grades) | ✅ |
| Per-light colour/temperature | ❌ |
| Particles (rain/snow/sparks/dust + density) | ✅ budget-gated |
| World→Scene import (terrain, objects, sky/fog) | ✅ |
| Character saved-model (GLB/OBJ) rendering + first-clip playback in scenes | ✅ |
| Prop locking | ✅ |
| Screenshot PNG export | ✅ |
| Video export (WebM via MediaRecorder + captureStream) | ✅ |
| Session audio attach (plays with shot playback) | 🟡 not persisted (labelled) |
| Depth of field / bloom / motion blur | ❌ |
| Grouping/alignment/distribution tools | ❌ (snap + duplicate + lock shipped) |
| Physics, node-based scripting | ❌ |
| Scene JSON export/import | ✅ |
| Scene Assistant (description → camera/grade/particles, preview→apply) | ✅ |

## Cross-module / platform
| Feature | Status |
|---|---|
| Asset library (categories, preview, thumbnails, apply-to-character) | ✅ |
| Asset search (name/tags/category) + tag filters | ✅ |
| Prefabs (world object sets) | ✅ |
| World Assistant (description → environment params, preview→apply) | ✅ |
| Perf HUD (FPS/ms/draw calls/tris from renderer.info) | ✅ toggleable, persisted |
| Quality profiles incl. Ultra | ✅ |
| Context-loss watch, reduced motion, visibility gating | ✅ |
| Version history / recovery snapshots UI | ❌ (design snapshots exist server-side, no UI) |

## Honest limitations
- IK solves only the procedural figure's arm; imported rigs get FK clip playback + FK bone-pose editing.
- Shot transitions stored for planning; preview interpolates. Prop tracks interpolate linearly.
- AI assistants map descriptions to *supported parameters* (keyword heuristics) — they do not generate geometry.
- SwiftShader FPS figures are relative floors, not device claims. Live S3/Postgres/SMTP remain operator-dependent.
