# FEATURE_STATUS — INKVERSE-AI 3D (updated 2026-12-25, Phase 0 baseline)

Status key: ✅ shipped · 🟡 partial · ❌ not implemented · ⏳ planned this cycle (see IMPLEMENTATION_PLAN)

## World Builder (`#/worlds3d`)
| Feature | Status |
|---|---|
| World CRUD, objects, layout save/load, JSON import/export | ✅ |
| Terrain sculpt brushes (raise/lower/smooth/flatten/paint), undo/redo | ✅ |
| Seeded procedural terrain generation + shapes (mountain/valley/island/desert) | ⏳ S3 |
| Thermal erosion pass | ⏳ S3 |
| Biome presets + vertex-colour painting | ✅ |
| Height/slope auto-paint rules | ⏳ S3 (with generation) |
| Instanced vegetation scatter (trees/rocks, density, rules) | ⏳ S3 |
| Water surface + water level (lakes/shoreline) | ⏳ S3 |
| Rivers/ocean waves | 🟡 paint kinds only (honest) |
| Rain/snow/wind/clouds/fog/day-night sun cycle | ✅ |
| Procedural city grid generator | ⏳ S3 (blockout buildings) |
| Minimap | ⏳ S3 |
| Camera bookmarks | ⏳ S3 |
| Fly navigation (WASD) | ⏳ S3 |
| Character placement (terrain-aligned) | ⏳ S3 |
| Gizmo, outlines, multi-select, hierarchy, keyboard ops | ✅ |
| Terrain chunking/LOD, configurable resolution | ❌ fixed 33×33 by design (schema) |

## Character Creator (`#/characters3d`)
| Feature | Status |
|---|---|
| Height/head/breadth proportions, colours, hair styles, outfits, accessories | ✅ |
| Facial proportions (nose/ears/jaw/chin/eyes) | ⏳ S2 |
| Limb lengths / muscle bulk | ⏳ S2 |
| Material finishes + roughness/metalness tuning | 🟡 finish ✅, tuning ⏳ S2 |
| Expressions/poses presets | ✅ |
| Joint editor (FK sliders) + two-bone IK target | ✅ |
| Skeleton hierarchy editor (bone select + rotate, saved) | ⏳ S2 |
| Weight painting/normalization, joint constraints | ❌ (see REMAINING_ISSUES) |
| Clip transport (play/pause/speed/loop/scrub/crossfade), procedural motions | ✅ |
| Animation retargeting between rigs | ❌ (deferred; see plan) |
| GLB/glTF import/export-persistence (Draco/Meshopt) | ✅ |
| OBJ import | ⏳ S2 |
| FBX import | ❌ deferred with rationale |
| Shared character presets | ✅ |

## Scene Composer (`#/scenes3d`)
| Feature | Status |
|---|---|
| Templates, cast, props, dialogue, chapter link | ✅ |
| Camera modes (orbit/ortho/FP/TP/cinematic), FOV, guides | ✅ |
| Shot timeline (keyframes, transitions, play/scrub) | ✅ |
| Prop transform animation tracks | ⏳ S4 |
| Lighting rig (key/fill/rim/spot/exposure/grades) | ✅ |
| Per-light colour/temperature | ❌ |
| Particles (rain/snow/sparks/dust) | ⏳ S4 |
| World→Scene import (terrain/objects/env) | ⏳ S4 |
| Character saved-GLB rendering in scenes | ⏳ S4 |
| Screenshot PNG export | ⏳ S4 |
| Video export (WebM via MediaRecorder) | ⏳ S4 |
| Depth of field | ⏳ S4 (time-boxed) |
| Grouping/locking/alignment tools | 🟡 hidden+dupe ✅; lock ⏳ S4 |
| Physics, node scripting, audio tracks | ❌ session audio ⏳ S4 (labelled); rest deferred |
| Animatic (separate page, WebM) | ✅ pre-existing |

## Cross-module / platform
| Feature | Status |
|---|---|
| Asset library (categories, preview, thumbnails, apply-to-character) | ✅ |
| Asset search + tags | ⏳ S5 |
| Prefabs (save/insert object sets) | ⏳ S5 |
| Scene JSON export/import | ⏳ S5 |
| AI assistants (world/character/scene, preview→approve) | ⏳ S7 |
| Perf HUD (FPS/calls/tris) + Ultra profile | ⏳ S6 |
| Quality profiles, context-loss watch, reduced motion | ✅ |
| Version history / recovery snapshots | ❌ (deferred) |

## Honest limitations (unchanged from PR #14)
DOF/post-processing in preview render path remains limited to what's listed above · IK is procedural-arm only · imported rigs: FK clip playback + (this cycle) FK bone-pose editing, no IK solving on arbitrary skeletons · SwiftShader sandbox FPS is a relative floor, not device evidence · live S3/Postgres/SMTP remain operator-dependent PARTIALs.
