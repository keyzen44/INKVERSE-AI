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
| Facial proportions (nose/ears/jaw/chin/eyes, eye spacing+shape, brow thickness, lip+cheek fullness, skin/eye colours) | ✅ adjustable geometry |
| Head construction (sphere cranium / box-subdivision cranium, same face layout) | ✅ |
| Mouth/nose topology presets a–d (soft/defined/stylized-minimal/anime-simple) | ✅ geometry variants |
| Topology inspector: Shaded/Wireframe/+Wire/Edge-flow modes, feature-loop highlight, subdivision preview 0–3, computed mesh stats (verts/tris/quads/quad ratio/warnings) | ✅ |
| Shader styles: Flat low-poly / Toon + outline / Soft realistic | ✅ |
| Realistic figure style (7.5-head proportions, neck, two-segment limbs w/ knees, hands+fingers, layered eyes/lids, sculpted nose/lips) — default for new designs | ✅ pivot rig, not skinned (see REMAINING_ISSUES) |
| Blocky (legacy) figure style — original primitive builder preserved behind the toggle | ✅ |
| Procedural PBR materials (canvas bump textures: skin/fabric/leather; sheen/clearcoat/metal/rubber factories) | ✅ no binary assets |
| Studio scene: gradient backdrop + vignette, fading floor, RoomEnvironment IBL, magenta rim, 34° lens, High-profile bloom composer | ✅ DOF deferred |
| Render quality select (Auto/Low/Medium/High/Ultra via perf3d profiles) | ✅ |
| Build types (neutral/lean/athletic/curvy/heavy), shoulder + hip width, age | ✅ |
| Turnaround renderer: orthographic 5 views, A/T-pose shoot, transparent PNGs + strip | ✅ |
| Reference sheet generator: Portrait-tall/Landscape templates, hero+face studies+eye crop+callouts+spec/palette, PNG 1×/2×/4×, PDF, spec JSON v2 | ✅ |
| True morph targets / blendshapes (procedural sliders + topology presets serve as morphs) | ❌ see REMAINING_ISSUES |
| Limb lengths / muscle bulk | ✅ |
| Material finishes + roughness/metalness tuning | ✅ |
| Expressions (10 presets × intensity slider, brows/eyes/mouth geometry) + pose presets | ✅ |
| Joint editor (FK sliders) + two-bone IK target | ✅ |
| Skeleton hierarchy editor (bone select + FK rotate, saved `skeletonPose`, reapplied on load) | ✅ imported rigs |
| Weight painting/normalization, joint constraints | ❌ |
| Clip transport (play/pause/speed/loop/scrub/crossfade), procedural motions (idle/wave/walk/run/sit/talk/think/look/turn/celebrate, blinking) | ✅ |
| Animation retargeting between rigs | ❌ |
| GLB/glTF import (Draco/Meshopt, persisted) | ✅ |
| OBJ import (studio + asset library preview) | ✅ |
| FBX import | ❌ deferred (see REMAINING_ISSUES) |
| Shared character presets (per-story saved designs) | ✅ |
| Editable starter library (8 presets: Gothic Streetwear reference look, Fantasy Warrior, Cyberpunk, Modern Student, Royal Fantasy, Sci-Fi Explorer, Anime Protagonist, Mysterious Villain) | ✅ |
| Character Assistant (description → design params, preview→apply; drafts name/personality/backstory/appearance writable to the character profile) | ✅ text-to-parameters only — no text-to-3D generation |
| Hair styles (10, real geometry) + length/bangs/highlight colour | ✅ |
| Wardrobe: 8 tops × 8 bottoms × 5 footwear, separate bottom/shoe/glove colours, outfit presets | ✅ |
| Undo/redo design history, viewport fullscreen, camera presets + tweens, backdrop swatches | ✅ |
| Export PNG preview / GLB (posed meshes, animation not baked) / design JSON; import design JSON; duplicate character | ✅ |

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
