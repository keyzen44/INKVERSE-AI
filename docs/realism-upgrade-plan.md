# Realism Upgrade Plan — from blocky primitives to a believable character

Baseline captures (current build, Gothic Streetwear preset):
`docs/realism/before-{front,side,back,face}.png`. After captures land in
`docs/realism/after-*.png` on completion.

## Audit findings (existing stack — no new engine)

- React 18.3.1 + imperative Three.js 0.188; the character is built
  procedurally by `src/figure3d.ts#buildFigure` from primitives (sphere
  cranium, cylinder torso/limbs, box hair locks/shoes), driven by the flat
  `DesignParams` set (server-cleansed in `server/studio3d.js`, schema in
  `server/validation.js`). `src/CharacterStudio.tsx` owns scene, camera,
  lights (key/fill/rim + hemisphere), RAF loop, procedural motions.
- Quality profiles already exist in `src/perf3d.ts`
  (`low/medium/high/ultra`, key `inkverse.3d.profile`, `profileBudget()`),
  consumed by `src/sceneKit.ts#createStudioRenderer` (ACES, sRGB, PCF soft
  shadows already on). The studio's quality UI must reuse this, not invent
  a parallel system.
- Materials: MeshStandardMaterial flat-shaded everywhere via `mat()` in
  figure3d (finish presets matte/satin/glossy/metallic + roughness/metalness
  tune). Toon/soft styles from the topology pipeline already branch there.
- Poses: `stand/heroic/relaxed/action/seated/a-pose/t-pose` via
  `applyPose` + `poseJoints` overrides; procedural motions (idle breathing,
  walk, run, sit, talk, think, celebrate…) drive named joint pivots,
  including blinking via `userData.faceParts`.
- No textures are used on the figure today; no env map; floor is a plain
  disc; camera FOV 42.

## Assumptions (simplest consistent choices)

1. **Pivot rig, not skinned mesh.** The figure is hierarchical groups;
   "skinning" is approximated with joint volumes (deltoids, elbows, knees,
   wrists) and two-segment limbs with real knee pivots, which also improves
   walk/run/sit. True skinned meshes + cloth sim are listed as next steps.
2. **Procedural canvas textures only** (weave bump, skin micro-noise,
   leather grain) — generated at runtime, zero binary assets, no licensing
   questions. Tiled via `CanvasTexture` repeat.
3. **Environment reflections** from `RoomEnvironment` + PMREM (procedural,
   no HDRI file to license/host); intensity scales with quality.
4. **Post-processing (SSAO + bloom) only at High/Ultra quality** via
   EffectComposer in the live viewport; captures/exports always render
   direct (clean). Depth of field (BokehPass) is deferred — cost/benefit on
   the current capture pipeline is poor; noted as a next step.
5. **`figureStyle: 'realistic' | 'blocky'`** is a new additive design field
   (default realistic for new designs via `DESIGN_DEFAULTS`; older saved
   designs gain it by client fallback merge). Blocky is the exact legacy
   builder path, kept behind the toggle.
6. Proportions target ~7.5 heads at `headScale = 1` (headR 0.075H → 0.0667H),
   legs 0.49H, visible neck + trapezius slope, contrapposto in `relaxed`.

## Work order (small commits)

1. This plan + before screenshots.
2. Server: `figureStyle` field (validation, cleansing, defaults, DESIGN_KEYS)
   + topology-schema test extended.
3. `src/materialTextures.ts`: procedural textures + PBR material factories
   (skin w/ sheen, fabric weave, leather, hair sheen, glossy plastic, metal).
4. `figure3d` realistic branch: proportions/neck/torso-lathe/pelvis,
   two-segment arms+legs with knees/elbows, hands with fingers, rounded
   shoes, belt/pouches detail, detailed face (layered eyes: eyeball/iris/
   pupil/lid+lash, brows as capsules, lips, cheekbones, better ears/nose),
   spike/clump hair; blocky path untouched behind the flag. Pose: relaxed
   gains contrapposto.
5. Scene: RoomEnvironment PMREM, radial-gradient floor disc, CSS vignette,
   camera FOV 42 → 34 (~40mm) with distance compensation, EffectComposer
   (SSAO+bloom, High+ only) in the RAF path, Quality select wired to
   perf3d profiles (pixel ratio, shadows, env intensity, composer).
6. UI: Figure style segmented toggle (Body) + Render quality select
   (bottom bar), keyboard-labelled; interactions checks added.
7. After screenshots (front/side/back/face), docs (CHANGELOG,
   FEATURE_STATUS, REMAINING_ISSUES, README "extending" section), verify.

## Verification

- `npx tsc --noEmit`, build, `npm test` (schema/migration), `test:ui`
  (existing contracts preserved + new presence checks), `test:design`.
- Browser probes: before/after screenshot sets; blocky toggle restores
  legacy look; quality switch applies without breaking the viewport;
  customization (colours/outfit/hair) still drives the realistic figure.

## Status (2026-12-25)

Implemented: `figureStyle` schema field + defaults (existing saves load
unchanged), procedural PBR materials, the realistic builder (proportions,
neck/trapezius, two-segment limbs with knees, hands+fingers, layered eyes
with pivoting lids, sculpted nose/lips, spiky hair, PBR clothing and
padded headphones), the scene pass (RoomEnvironment IBL, gradient
backdrop/floor, vignette, 34° lens with compensated presets, magenta rim,
High-profile-only composer + bloom with direct-render captures), quality
wiring through perf3d, Figure style + Render quality UI, breathing idle
and knee motion. Verified: tsc clean, production build, 118/118 unit
tests, 104/104 interaction checks, axe scans clean; before/after
screenshots in `docs/realism/`. Deferred as planned: depth of field,
strand hair cards, cloth simulation, skinned mesh, texture painting.
