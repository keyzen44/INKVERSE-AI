# FEATURE_GAP_REPORT — INKVERSE-AI (2026-12-26)

Classification of everything the audit found missing or incomplete.
"Implemented" claims cross-checked against routes/UI/tests; nothing
here is silently implied to exist. Canonical backlog remains
`REMAINING_ISSUES.md`; this file adds the audit's classification.

## Required but incomplete (core-shaped gaps)

| Feature | State | Evidence |
|---|---|---|
| Project version restore UI | Snapshots exist server-side (≤20/design), no restore UI for designs/worlds/scenes | REMAINING_ISSUES #12 |
| Server-side audio storage | Scene audio is session-only (labelled in UI), no upload route | REMAINING_ISSUES #11 |
| Per-user AI usage/cost attribution | Global per-provider totals only (`store.data.aiUsage`) | `server/index.js` usage sink |

## Planned enhancements (designed-for, not built)

| Feature | State | Notes |
|---|---|---|
| Depth of field (BokehPass) | Not implemented; bloom shipped on High/Ultra in the live viewport | Composer path exists; captures stay direct-render. REMAINING_ISSUES #1 |
| FBX import | Not implemented (GLB/glTF/OBJ only) | Needs magic validation + loader compat pass |
| Animation retargeting between rigs | Not implemented | Bone-name mapping is the feasible first step |
| Weight painting / joint constraints | Not implemented | Imported-rig editor; high effort |
| Visual node scripting (world builder) | Not implemented | Rules-based trigger list is the pragmatic first step |
| Grouping / alignment / collections (world builder) | Not implemented; lock/hide/duplicate/snap exist | Props are flat list today |
| Terrain resolution configurability + streaming/LOD | Explicit non-goal: schema fixes 33×33 | Breaking schema change to alter |
| Physics (gravity/collision/cloth) | Not implemented | No engine dependency by design decision |
| Per-light colour/temperature + HDR env maps | Intensity/exposure/grade only; procedural RoomEnvironment IBL | Licensed HDRI could slot into `scene.environment` |
| Full/half-float texture tooling (painting, UV editor) | Procedural canvas bump maps only | Repo asset policy: no committed binaries |

## Optional future / architecture-tier (P4)

| Feature | State | Notes |
|---|---|---|
| Skinned-mesh character rig | Pivot rig with joint volumes ships today | New engine tier; see REMAINING_ISSUES realism limits |
| Facial blendshape rig + phoneme lip-sync | Expression presets × intensity + lid blink + talk scaling | No morph targets by design |
| Strand hair cards + hair physics | Spike clumps + vertex-lifted cap, merged to one draw call |  |
| Cloth simulation | Baked drape (lathe profiles, wrinkle rings, hems) |  |
| WebGPU renderer | WebGL2 only, graceful Low fallback | three WebGPU path is a separate renderer project |
| MCP/Agent tooling, plugin system | Not present | Product-level decision, out of audit scope |

## Verified implemented (spot-checked this audit)

Novel/chapter/branch CRUD with optimistic persistence + backups;
rich-text editor (sanitized); accounts + reader publishing with
publication scheduling and preview tokens; 3D character creator
(realistic + blocky builders, topology inspector, turnaround,
reference sheets PNG/PDF/JSON, GLB import/export, procedural motions);
3D world builder (terrain, props, scenes, persistence); manga
storyboard API + UI (projects, panels, reorder, regenerate);
journal with consent-gated AI reflection; consistency/secrets tooling;
asset library with upload; jobs (session/token pruning, scheduled
publishing); containerised deployment config.

## Classification policy used

- **Required but incomplete:** user-facing capability the product
  narrative implies (sharing/publishing exists; restore doesn't).
- **Planned enhancement:** documented intent with a credible path.
- **Optional future:** valuable but architecture-tier or product-level;
  explicitly not defects.
