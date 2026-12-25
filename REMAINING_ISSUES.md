# REMAINING_ISSUES — Advanced 3D Evolution (honest backlog, 2026-12-25)

Items below are **not implemented** in this cycle. They are listed so nothing is silently implied to exist. Ordered by likely value.

## 3D correctness / depth

1. **Depth of field, bloom, motion blur** — preview renders directly (no EffectComposer). BokehPass in three addons is the likely path; needs care with orthographic/first-person camera switching and the reduced-motion demand-render path. Screenshot/record export captures the direct render.
2. **FBX import** — server gate accepts GLB/glTF/OBJ. FBX needs binary-format validation (`Kaydara` magic) plus an FBXLoader compatibility pass (embedded textures, units/axis conversion); deferred rather than half-supported.
3. **Animation retargeting** — no skeleton mapping between rigs yet. Bone-name-compatible clip transfer is feasible for similarly-named rigs; needs a mapping preview UI to be honest.
4. **Weight painting / normalization + joint constraints** — no skin-weight editor. Would require per-vertex weight UI on imported skinned meshes; high effort, deferred.
5. **Morph targets / blend-shape facial system + phoneme lip-sync** — procedural figures use adjustable geometry, expression blending (× intensity), mouth/nose topology presets (a–d) and a selectable cranium construction (sphere vs box-subdivision); the topology inspector reports computed quad flow. There are still no true morph targets/blendshapes, no morph pipeline for imported heads, talk motion is not phoneme-driven, and the subdivision preview is tessellation rather than a Catmull-Clark surface.
6. **Full physics** — no rigid-body engine (prompt requires evaluating compatibility first; adding cannon-es was judged out of scope for this cycle). No gravity/cloth/destruction simulation exists.
7. **Visual node scripting** — no node canvas. A rules-based trigger list (enter radius → show/hide/play) would be the pragmatic first step if pursued.
8. **Per-light colour/temperature, HDR environment maps, volumetrics** — lighting rig controls intensities/exposure/grade only.
9. **Grouping, alignment/distribution tools, collections** — props support lock/hide/duplicate/snap; no parent-child grouping or align/distribute.
10. **Terrain resolution configurability + chunk streaming/LOD** — schema fixes the grid at 33×33 (1089 values, server-validated); chunking is unnecessary at this scale and would be a breaking schema change.

## Platform / persistence

11. **Server-side audio storage** — scene audio attachment is session-only (labelled in UI); persisting it needs an upload route + validation + storage lifecycle like models.
12. **Project version history UI** — design versions snapshot server-side (existing, ≤20) but have no restore UI; worlds/scenes have `updatedAt` only. Recovery UX remains future work.
13. **Live-service verification** — server PostgreSQL, live S3/MinIO, SMTP, and AI image provider remain operator-dependent PARTIALs (PGlite/local equivalents are tested; live endpoints are not).
14. **Vercel deployment confirmation** — PR #14 merged to `main` with Vercel enabled; no Vercel status was visible via the GitHub API at merge time, so deployment should be confirmed in the Vercel dashboard.

## Performance evidence

15. **Real-device matrix** — all FPS evidence is SwiftShader-relative. No integrated/discrete GPU or mobile measurements exist; CI intentionally has no FPS assertions.
16. **WebGPU** — detect-only by design (baseline stays WebGL2); enabling a WebGPU renderer path is a separate evaluation.

## Deliberate non-goals

- No fake buttons/placeholder interactions were shipped: every control added this cycle performs its advertised action (verified by the 88-check browser suite), and AI assistants are labelled as parameter suggesters with preview→apply, never silent overwrites.
- No new npm dependencies were introduced; three r188 addons (TransformControls, PointerLockControls, GLTF/OBJ loaders, DRACO/Meshopt) covered the scope.
