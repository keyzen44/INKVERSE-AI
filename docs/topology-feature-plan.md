# Topology-Driven Character Pipeline + Reference Sheet — Implementation Plan

Inspiration: CGArena-style face edge-flow studies, quad base-mesh turnarounds,
and character reference sheets (hero pose, face/eye details, callouts, spec
panel, palette). Structures/layouts only — no reference assets are copied;
every mesh is generated procedurally by the existing figure builder.

## Stack audit (existing conventions, followed — no new framework)

- React 18.3.1 + imperative Three.js 0.188 (`three/addons`), Express + `pg`
  (PGlite in tests). No R3F/Drei/Zustand — keep it that way.
- Character authority: `src/figure3d.ts` (`buildFigure`, `DesignParams`,
  `FALLBACK_DESIGN`) renders procedural figures; `src/CharacterStudio.tsx`
  owns the studio page (scene, RAF loop, camera, exports).
- Persistence: design params are stored flat per character via
  `PUT /novels/:id/characters/:characterId/design`; server cleansing in
  `server/studio3d.js` (`cleanDesignParams`, `DESIGN_DEFAULTS`, `DESIGN_KEYS`),
  request schemas in `server/validation.js` (keyed `${method} ${route.path}`;
  unregistered fields are rejected with 400).
- Shared renderer factory: `src/sceneKit.ts#createStudioRenderer`.
- `pdf-lib` is already a dependency (used server-side for story PDFs) — reuse
  it client-side via dynamic import for sheet PDF export.
- No AI vision/image-analysis endpoint exists (`imageProvider` in
  `/api/health` is generation config only). Reference-image support is
  therefore honest client-side colour extraction, clearly labelled — no
  hard-coded keys, no fake "AI vision" claims.
- Tests: `npm test` (node:test, 114), `npm run test:ui`
  (`scripts/interactions.mjs`, 88 contract checks), `npm run test:design`
  (axe, 120 scans). Existing CharacterStudio contracts (headings, aria
  labels, AI suggest/status regexes) must not change.

## Design decisions

1. **v2 schema at the JSON boundary, flat storage inside.** The storage
   format stays the flat `DesignParams` set (single source of truth, already
   versioned snapshots). The documented v2 spec (`{version:2, meta, head,
   body, outfit[], hair, eyes, style, palette}`) is the export/import shape:
   `src/characterSpec.ts` maps both ways. `cleanDesignParams` accepts *either*
   shape, which is also the migration path for older saved characters: v1
   payloads gain v2 defaults; v2 payloads flatten. No DB migration needed.
2. **Head construction `sphere` | `box`.** `box` builds a subdivided box
   cranium spherified onto the same ellipsoid as the sphere cranium, so face
   part layout (eyes/brows/mouth/nose/jaw) is identical either way — only the
   underlying quad flow differs, which is exactly what the inspector shows.
3. **Mouth/nose topology presets `a|b|c|d`** are geometry variants in
   `buildFigure` (soft / defined / stylized-minimal / anime-simple): tube
   radius, arc vs line, width/height multipliers — composed with the existing
   expression system, not replacing it.
4. **Morphs = the existing slider system, honestly labelled.** True morph
   targets don't exist for primitives; face/body "morphs" are the parametric
   scales already driving the mesh. The inspector reports real computed
   topology stats (welded verts, tris, paired quads via shared-edge pairing,
   triangle ratio) from the actual geometries — numbers are computed, never
   decorative.
5. **Subdivision preview** is a post-build `TessellateModifier` pass
   (levels 0–3) + smooth normals, labelled "subdivision preview
   (tessellation)". It is a preview of the low-poly mesh smoothed, not a
   Catmull-Clark surface.
6. **Shader presets:** `flat` (current), `soft` (smooth-shaded standard
   materials), `toon` (MeshToonMaterial + gradient map, inverted-hull outline
   when `styleOutline` is on). Outline/inspector-only meshes are stripped
   before GLB export.
7. **Turnaround & sheet captures** use a dedicated orthographic camera and an
   opt-in alpha renderer (`createStudioRenderer` gains an additive options
   arg; other studios unchanged). Transparent PNGs are real alpha captures.
8. **Reference sheet templates are data** (`SHEET_TEMPLATES` in
   `src/referenceSheet.ts`): grid regions per template, composed on a 2D
   canvas from live captures. PDF embeds the composed JPEG via pdf-lib.
9. **AI stays text-to-parameters.** The suggester gains age, build type,
   topology and hair/outfit keywords; output is always editable parameters.
   Reference-image flow extracts dominant colours locally and labels itself
   as colour matching, not vision AI.

## Files

| File | Change |
|---|---|
| `docs/topology-feature-plan.md` | this plan |
| `server/validation.js` | design schema: construction, mouth/nose topology, buildType, hipScale, age, styleShader, styleOutline, subdivisionLevel; poses `a-pose`/`t-pose` |
| `server/studio3d.js` | `cleanDesignParams` (+ v2 nested-spec import), `DESIGN_DEFAULTS`, `DESIGN_KEYS` |
| `tests/topology.test.js` | new: schema/migration unit tests |
| `src/figure3d.ts` | new params; box/sphere cranium; mouth/nose variants; buildType modifiers; hipScale; A/T poses; shader styles + outline pass; feature tagging; subdivision post-pass |
| `src/meshStats.ts` | new: pure topology statistics (weld + quad pairing) |
| `src/characterSpec.ts` | new: DesignParams ⇄ v2 spec mapping, palette derivation |
| `src/referenceSheet.ts` | new: sheet templates (data), 2D composer, PDF writer |
| `src/sceneKit.ts` | additive renderer options (alpha, preserveDrawingBuffer) |
| `src/CharacterStudio.tsx` | Topology & style inspector section; Turnaround section; Reference Sheet section; new Face/Body controls; AI extensions; image colour extraction |
| `scripts/interactions.mjs` | additive checks for new sections (contracts preserved) |
| `CHANGELOG.md`, `FEATURE_STATUS.md`, `REMAINING_ISSUES.md` | document shipped state + remaining honest gaps |

## Commit sequence (each keeps typecheck/build green)

1. `docs(creator): topology pipeline + reference sheet plan`
2. `creator: v2 design schema (topology, build type, style) + migration + tests`
3. `creator: topology-aware figure builder (box/sphere head, mouth/nose presets, shaders, subdivision) + mesh stats`
4. `creator: reference sheet composer (templates, palette/spec, PDF) + v2 spec mapper`
5. `creator: topology inspector, turnaround renderer, reference sheet UI, AI extensions`
6. `docs(creator): changelog/status/issues for topology pipeline`

## Verification

- `npx tsc --noEmit`, `npm run build` per commit.
- Final: `npm test`, `npm run test:ui`, `npm run test:design`.
- Browser probe: box vs sphere wireframe differs; stats numbers sane;
  turnaround strip + reference sheet PNG render with hero/face/eye/callouts;
  AI prompt with age/build/topology maps correctly.
