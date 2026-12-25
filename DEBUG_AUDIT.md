# DEBUG_AUDIT — INKVERSE-AI Advanced 3D Evolution (Phase 0)

Date: 2026-12-25 · Baseline: `main` @ `52ff4ed` (PR #14 merged: master-prompt Phases 2–6)
Toolchain: React 18.3, Three.js 0.188, Express, `pg` (PGlite in tests), fingerprint-free local/S3 storage.
Baseline verification at audit time: `tsc --noEmit` clean, `npm test` 110/110, `test:ui` green (70/70 interactions + axe).

## 1. Architecture inventory (verified by inspection)

| Layer | Implementation | Notes |
|---|---|---|
| Frontend | React 18 SPA, hash routing, lazy pages | `src/App.tsx` nav incl. `assets3d` |
| 3D engine | Imperative Three.js 0.188 (no R3F by design) | Shared `src/sceneKit.ts` (renderer, dispose, tweens, finishes) |
| Quality system | `src/perf3d.ts`: capability detect, low/medium/high budgets, context-loss/visibility watchers | Profiles apply to newly opened scenes |
| World Builder | `src/WorldBuilder.tsx` | 33×33 terrain + paint, brushes, biomes, day-cycle, weather, gizmo, multi-select |
| Character Creator | `src/CharacterStudio.tsx` + `src/figure3d.ts` | Procedural figure (two-bone arms, named joints), GLB/glTF import w/ Draco+Meshopt, outfits, presets |
| Scene Composer | `src/SceneComposer.tsx` | 5 camera modes, shot timeline, lighting rig, prop gizmo/drag |
| Asset library | `src/AssetLibrary.tsx` + `/assets3d` routes | Categories, previews+thumbnails, apply-to-character |
| Backend | `server/studio3d.js`, `validation.js`, `storage.js` | Schema-first additive fields; ownership enforced; magic-byte upload validation |
| Tests | node:test suites under `tests/`, Playwright `scripts/interactions.mjs` (70 checks), smoke+axe | CI Linux+Windows `.github/workflows/qa.yml` |

## 2. Requirement gap matrix (this prompt vs current state)

Legend: ✅ implemented · 🟡 partial · ❌ missing

### Phase 1 — World Builder
| Requirement | State | Evidence / gap |
|---|---|---|
| Procedural terrain + seed | 🟡 | Manual sculpting only; no seeded noise generation ❌ generation |
| Terrain presets (mountain/valley/island/desert…) | 🟡 | Biome presets re-paint flat terrain; no shaped heightmaps ❌ |
| Brushes raise/lower/smooth/flatten + paint | ✅ | Stroke undo integrated |
| Erosion / noise painting / heightmap IO | ❌ | No erosion pass; terrain JSON exists in settings but no import/export UI beyond world layout IO |
| Terrain layers, brush preview | 🟡 | Single layer; brush ring preview exists |
| Vegetation scattering (instanced) | ❌ | Prop objects only |
| Biome blending/materials/rules | 🟡 | Vertex-colour paint bands; no slope/height auto-rules or blending |
| Water (lakes/rivers/ocean, waves, shoreline) | ❌ | Paint only; no water surface |
| Rain/snow/fog/wind/day-night/sun | ✅ | Budget-gated |
| Procedural city | ❌ | `building` prop kind exists; no generator |
| Minimap, bookmarks, fly nav, search | ❌ | Hierarchy exists; no minimap/bookmarks/fly |
| Chunking/LOD | ❌ | Single 33×33 mesh (adequate at this scale; see plan) |

### Phase 2 — Character Creator
| Requirement | State | Evidence / gap |
|---|---|---|
| Height/body/head proportions | ✅ | height, headScale, breadth |
| Muscle/limb proportion editing | ❌ | No limb-length/muscle params |
| Facial customization (nose/ears/jaw/chin/eyes…) | 🟡 | Expression presets + mouth variants only |
| Morph targets | ❌ | Parametric geometry only |
| Skin/hair/fabric/metal materials | 🟡 | Colour + finish presets; no per-zone roughness/metalness UI |
| Hairstyles/clothing/outfits/layering | 🟡 | hairStyle + outfits exist; no layering/blending |
| Skeleton hierarchy editor + bone transforms | ❌ | Rig *report* only (counts) |
| IK/FK | 🟡 | Procedural arm IK + joint sliders; no FK bone editor |
| Joint constraints, weight painting/normalization | ❌ | Infeasible honestly for primitive figure; weight viz for imported rigs possible later |
| Animation studio (clips, speed, loop, blend, timeline) | ✅ | Transport + crossfade + scrub (imported); procedural motions |
| Facial animation/lip-sync | 🟡 | Expression presets; no blend-shape/phoneme system |
| Retargeting | ❌ | No clip transfer between rigs |
| Import GLB/glTF | ✅ | Draco/Meshopt, persisted |
| FBX / OBJ import | ❌ | Server magic-byte gate is GLB/glTF only |

### Phase 3 — Scene Composer
| Requirement | State | Evidence / gap |
|---|---|---|
| Multi-select/group/duplicate/align/distribute/lock/visibility | 🟡 | Duplication + hidden exist (Phase B); grouping/alignment/locking missing |
| Multi-track timeline (pos/rot/scale/camera/light/env/char/particles/audio keys) | 🟡 | Camera shot timeline only |
| Cameras: multiple/presets/orbit/tracking/dolly/crane/switch/FOV/DOF/focus/guides | 🟡 | Modes + FOV + guides exist; tracking/dolly/crane keyframes, DOF missing |
| Lighting studio (dir/point/spot/area/HDR/shadows/temp/volumetric) | 🟡 | Key/fill/rim/spot rig + grades; no per-light colour/temp UI |
| Particles (smoke/fire/sparks/dust/magic emitters) | ❌ | None in Scene Composer |
| Physics/simulation | ❌ | None (no engine; prompt says evaluate first) |
| Node-based scripting | ❌ | None |
| Audio tracks | ❌ | Dialogue text only |
| Render preview/export (image/video/DOF/bloom/motion blur) | ❌ | None; only animatic WebM exists elsewhere |

### Phase 4 — Cross-module integration
| Requirement | State | Evidence / gap |
|---|---|---|
| World→Scene (terrain/materials/lighting/props) | ❌ | Scenes standalone (props + figures only) |
| Character→Scene (materials/skeleton/clips/placement) | 🟡 | Procedural figures from designs; saved GLB not posed in scenes |
| Character→World (terrain-aligned placement) | ❌ | World objects are props |
| Shared asset library (search/filter/preview/tag/reuse) | 🟡 | Categories+preview+reuse ✅; search/tags ❌ |
| Prefabs | ❌ | No reusable object/scene-arrangement saves |
| Project mgmt (autosave/version history/recovery/export-import) | 🟡 | World layout import/export ✅; version history ❌ |

### Phase 5 — UI/UX
Toolbar/panels/hierarchy exist (🟡). Missing: searchable commands (global search exists), 3D shortcut reference, context menus, undo/redo affordance indicators beyond buttons, loading states partially present.

### Phase 6 — Performance
✅ quality profiles, DPR caps, lazy addons, disposal, context-loss watch, reduced motion. Missing: FPS/draw-call/triangle diagnostics HUD; Ultra profile; terrain chunk streaming (n/a at 33×33 — honest non-goal); WebGPU detect-only (by design).

### Phase 7 — Backend/persistence
✅ ownership, validation, versioned-ish additive schemas, safe uploads, byte-identical round-trips (tests). Gaps: no migration framework need (additive defaults working); DB query efficiency not instrumented.

### Phase 8 — AI creation
❌ No NL→config assistants. Existing provider plumbing (`storyApi`/local engine) can be reused; assistants must preview+approve and never overwrite.

## 3. Bugs / technical debt found during inspection

1. **Asset-model uploads were 415-blocked** by the global JSON guard — fixed in PR #14 (`/assets3d/model` exemption).
2. `server/index.js` JSON guard exemption list is hand-maintained per raw-upload route — fragile; note for future routes. (Not refactored now: risk > benefit.)
3. Interaction-suite flakiness around React controlled `<select>` under re-render churn (design-save echoes): mitigated with node-stability probing in the suite; app code itself is standard controlled inputs.
4. `TransformControls` in three r188 requires `scene.add(controls.getHelper())` — handled in both studios.
5. Terrain is a single fixed 33×33 grid (`terrainField` = exactly 1089 values): procedural generation must target this grid; "configurable resolution" would be a schema break — deferred honestly.

## 4. Risks

- Scope: this prompt is ~3× the previous master prompt. Phase 10 prescribes incremental, verified deliverables — this plan follows that and reports PARTIALs explicitly rather than simulating features.
- New dependencies: avoided so far (three addons cover OBJLoader, EffectComposer). A physics engine (cannon-es) is *not* added without compatibility/perf evaluation; a minimal custom gravity/ground-collision sandbox is planned instead and labelled as such.
- Performance: all new geometry (vegetation, water, particles) is budget-gated by existing quality profiles.

## 5. Baseline metrics (from Phase D/PR #14 era, SwiftShader-relative floors)

See `PERFORMANCE_REPORT.md` (updated this cycle). No regressions accepted silently.
