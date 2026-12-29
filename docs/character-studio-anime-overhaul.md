# INKVERSE AI — 3D Character Creator anime overhaul

Branch: `arena/973128f2-inkverse-ai`
Date: 2026-12-26
Scope: character model quality, face/eye/hair construction, UI controls, persistence and export validation.

## 1. Features delivered

- **New anime cel figure engine** (`src/animeFigure.ts`) used only when `figureStyle: 'anime'` is selected. Existing `realistic` and `blocky` designs keep their previous builders unchanged.
- **Smooth anime head** built from a deformed sphere with face width/length, jaw width/sharpness, chin length/shape, cheeks, forehead, ear size/position/shape and a tapered cranium/chin.
- **Layered eye construction**: sclera, dark iris rim, coloured iris, lower iris glow, pupil (round/slit), two catchlights, upper lash curve, lash wing, lower lash and eyelid crease. Eye size/width/spacing/angle/iris size/lash style and brow thickness/angle are live controls.
- **Nose/mouth**: three nose shapes, nose position, mouth width/position, lip fullness, expression-driven mouth curvature/opening, lower lip, nose shadow.
- **Hair clump system**: open hair shell with a face-shaped hairline, side-part groove, crown layers, hairline shelf, side curtains, nape locks, fringe, gradient roots/tips and per-clump tone variation. All 13 existing styles are supported (`bald`, `buzz`, `short`, `bob`, `curly`, `layered`, `long`, `hime`, `ponytail`, `twintails`, `braid`, `bun`, `mohawk`).
- **Hair controls**: length, volume, fringe density, bangs, gradient/highlight tips. Hair follows head morphs and sways through the existing `hairMotion` animation contract.
- **Cel-shaded materials**: four-band toon ramps for skin/cloth/hair, vertex-coloured hair gradients, adjustable inverted-hull outline thickness, outline on/off, and hair-specific darker under-layer shading.
- **Anime body**: tapered torso with chest/back volume, shoulder-sloped sleeves, hip/leg proportions, arm/leg length, head/hand/foot size, build types, muscle, cargo/loose trouser silhouettes, raglan seams, shirt hem/drape lines, modelled hands with fingers and rounded shoes with light soles.
- **Clothing variants for the new builder**: sleeveless, shirt/raglan, hoodie, jacket, tunic, armor, dress, robe; cargo/jeans/trousers/shorts/skirt/leggings/formal/fantasy bottoms; sneakers/boots/platform/formal/flats footwear; separate sleeve/collar colours.
- **Accessories for the new builder**: glasses, hat, earring(s), necklace, headphones, gloves, belt, bracelet, cloak, sword. Unsupported legacy controls are hidden in anime mode rather than left as fake controls.
- **Expressions**: Neutral, Smiling, Happy, Serious, Fierce, Angry, Sad, Surprised, Confused, Nervous, Determined, Tired, Embarrassed, with intensity blending and blinking on calm animation clips.
- **Studio controls**: the existing 12 nav categories remain, plus **Randomize** and **Before / after** comparison against the last saved design, undo/redo, save/load presets, outfit presets and version history.
- **Persistence**: new parameters are allow-listed and clamped on the server, saved through the existing versioned design endpoint, and survive reload. Old designs still load with defaults.
- **Export**: PNG, GLB, JSON v2 and the reference sheet/PDF all work with the new model. The reference-sheet callout crops now derive their positions from the rendered silhouette instead of fixed assumptions.

## 2. Files modified

| File | Change |
| --- | --- |
| `src/animeFigure.ts` | **New.** Procedural anime head, eyes, hair, body, clothing, shoes, rig and cel materials. |
| `src/figure3d.ts` | Added the additive anime `DesignParams` fields, defaults, and dispatch to `buildAnimeFigure` when `figureStyle === 'anime'`. |
| `src/CharacterStudio.tsx` | Anime controls, 13 expressions, randomize, before/after, hidden legacy controls, AI keywords, camera framing, reference-sheet crops, copy. |
| `src/characterSpec.ts` | v2 spec round-trip for anime morphs, hair gradient/volume/fringe, sleeve/collar colours, outline width and figure style. |
| `src/CharacterLab.tsx` | Accessibility follow-up caught by the browser suite: keep an `aria-controls` panel target while the active lab tab is still loading. |
| `server/studio3d.js` | Server allow-list, clamps, defaults, `DESIGN_KEYS`, v2 flattening for all new fields. |
| `server/validation.js` | Request schema for every new design field and the new expression values; nose-size lower bound 0.45. |
| `tests/topology.test.js` | Three new tests for anime allow-listing/clamping, defaults and nested v2 flattening. |
| `docs/realism/after-*.png` | Updated visual-acceptance captures. |
| `docs/ux-after/characters3d-{1440,390}-anime.jpg` | Updated studio layout captures. |
| `docs/anime/*` | Reference sheet PNG/PDF, accessory/QA captures. |

## 3. New dependencies

**None.** The implementation stays on the existing Three.js + React/Vite stack. No paid service, model file, texture pack or external asset was added. Three.js loaders/exporters already present in the project are reused.

## 4. Assets

- No external character mesh or anime texture was available in the repository and **no reference image file was attached to the request**. The character is generated from source code in `src/animeFigure.ts`.
- The starting preset is data in `STUDIO_PRESETS` (`Silver-Gray · Amber Eyes`), not hardcoded into the mesh: all of its values can be changed with the sliders.
- Generated validation artifacts (kept only where useful for review): `docs/anime/reference-sheet.png`, `docs/anime/reference-sheet.pdf`, `docs/anime/accessories.png`, `docs/anime/qa-final.png`.
- Generated GLB/JSON files from the export test were not committed (binary/generated artifacts); the export run produced a 4.20 MB GLB and a 2.47 KB v2 spec on the test server.

## 5. Bugs fixed

1. **Four-legged artifact** — anime arm groups were positioned relative to the torso length but added to the figure root, so arms started at knee height. Arms are now anchored at shoulder height (`hipY + torsoLen`), which also restored hands at hip level.
2. **Inside-out hair shell** — the hair shell's triangle winding made the dark inverted-hull outline cover the shell. Winding was corrected; loft/strand winding was left intact.
3. **Hair cap covering the face** — a uniform sphere cap was replaced by the face-shaped hairline shell; the fringe now starts below the hairline instead of hiding behind the cap.
4. **Detached shoulder pads** — separate white/black shoulder balls were removed in favour of the torso/sleeve silhouette.
5. **Trouser “shackle” rings and extra side columns** — removed the torus folds and outseam tube that read as additional legs.
6. **Mouth hidden by the face** — the lip was built as two half-curves and moved forward; the mouse-like single-sided line is now a full mouth curve.
7. **Camera framing** — the preset camera distance multiplier was inverted, leaving the character tiny in frame. Front/profile/back/¾/face framing now fills the viewport, and reference-sheet face captures use the same correction.
8. **Reference-sheet crops** — collar/sleeve/pants/footwear crops now use the measured silhouette bounding box instead of hardcoded fractions.
9. **`noseSize` save rejected** — the anime preset uses 0.55 while validation still started at 0.7. Client slider, server cleaner and request schema now agree on 0.45–1.4.
10. **Fake legacy controls in anime mode** — topology/material/shader controls that cannot affect the anime mesh are hidden; `eyelashStyle: 'none'`, `hairGradient: false` and an empty hair highlight now actually remove the effect.
11. **Character-lab ARIA target during load** — the active tab's `aria-controls` pointed at a panel that only mounted after `loadLab()`, so axe reported `aria-valid-attr-value` at 1280 px. A hidden target now covers the loading state for the active tab as well.
12. **Spec/palette omissions** — v2 export now carries the anime morphs, hair gradient/volume, outline width, figure style and sleeve/collar colours; the palette derives sleeves from the real sleeve colour instead of the shirt colour.

## 6. Tests and QA

Verified locally on this checkout:

| Check | Result |
| --- | --- |
| `npm run check:syntax` | Passed, 155 JavaScript files |
| `npm run typecheck` | Passed |
| `npm test` | 274 passed, 0 failed (includes the three new anime topology/spec tests; topology suite 8/8) |
| `npm run test:ui` | 15/15 browser suites passed |
| Browser QA (temporary Playwright harness) | 13/13 hair styles applied, 13/13 expressions applied, 11/11 accessories toggled, randomize + save + before/after + slider edits, **0 page errors, 0 console errors** |
| Save/reload | `figureStyle: anime` and all 26 new face/hair/cloth/outline keys persisted; second save produced a version snapshot |
| Export PNG | 58,746 bytes |
| Export GLB | 4,204,260 bytes |
| Export JSON v2 | 2,472 bytes; `style.figureStyle = anime`, 18 head morphs, 9 eye morphs, 3 outfit slots |
| Reference sheet | PNG 495 KB preview + PDF 770,650 bytes, both generated with no console errors |
| Visual captures | 1440/390 studio screenshots; front/side/back/face captures regenerated |

The full suite was re-run after the final test additions. CI on commit `99a7a63` also passed linux, windows and docker, including the full 15-suite browser run on both platforms.

## 7. Performance

- The anime figure is roughly 200 meshes and reuses shared toon materials and gradient textures. Hair clumps use one vertex-coloured material; outlines reuse one `MeshBackSide` material.
- Existing performance profiles (`low`/`medium`/`high`/`ultra`), pixel-ratio caps, shadow toggles, context-loss recovery, visibility-gated RAF, disposal on rebuild and the performance HUD remain in place.
- **Not yet done:** merging static hair clumps into a single BufferGeometry, LOD tiers, texture atlasing, and mobile GPU profiling. The GLB is ~4.2 MB because every clump is separate geometry.

## 8. Security and data compatibility

- All new fields pass `server/validation.js` and are independently clamped in `cleanDesignParams`; unknown keys are dropped.
- New fields are additive. Existing designs without them resolve to `DESIGN_DEFAULTS` / `FALLBACK_DESIGN` and keep the old realistic or blocky builder.
- No credentials, API keys or external model URLs were added. Model upload paths retain their existing size/format checks.
- Version snapshots are still capped at 20; the first save creates the baseline and subsequent saves push a version.

## 9. Known limitations

- This is a **procedural, stylised anime figure**, not a hand-sculpted production mesh. It has no sculpted pores, cloth simulation, blend-shape facial rig, UV texture set or strand-groom hair. The silhouette and material language are cel-shaded anime, but it does not reach the fidelity of a Blender/ZBrush character.
- **No reference image was available** to compare against. The written brief was used; there is no pixel-level or side-by-side similarity claim.
- The face uses deformed primitives and attached feature meshes, not a unified quad face mesh. Mouth/eye corners can show small intersections at extreme slider values.
- Hair is clump geometry; some styles are close in silhouette at full-body distance, and the ponytail/braid/twintail styles are simplified.
- The side profile of the torso and loose trousers is still relatively flat compared with a tailored garment.
- Cloak/sword/armor are simplified procedural props, not rigged cloth/weapon assets.
- The reference-sheet callout and eye crops are now silhouette-aware but still approximate; the eye crop includes part of the nose/mouth at some aspect ratios.
- The AI text→character path remains a local keyword/spec mapper. Image→character performs local palette extraction only; **no vision model is connected**, and the UI says so. No claim is made that a 2D image becomes a 3D mesh.

## 10. Not completed

- Full 20-phase parity: dedicated left category column + right control column with every category split exactly as specified (the current studio uses top section chips + right controls + bottom toolbar).
- Real image understanding/vision model for image→character; no paid provider was added.
- Story→character consistency was not reworked beyond the existing character/design plumbing.
- Per-joint anatomical rotation limits (soft clamps exist, but not a full joint-constraint graph).
- Skinned mesh + blend shapes; the procedural builder still rebuilds geometry on parameter changes.
- Geometry merging/LOD/mobile benchmark, draw-call reduction, and texture atlases.
- A Blender-style asset pipeline or downloadable `.blend`; no Blender file is shipped.
- Exhaustive 20-case QA matrix as a committed automated test suite; the browser harness used here was temporary and is not committed.
- Full multi-browser/mobile-device visual verification; only Chromium in-sandbox plus the existing 15 browser suites.

## 11. Screenshots

- Studio, desktop: `docs/ux-after/characters3d-1440-anime.jpg`
- Studio, mobile: `docs/ux-after/characters3d-390-anime.jpg`
- Full body / profile / back / face: `docs/realism/after-{front,side,back,face}.png`
- Before comparison: `docs/realism/before-{front,side,back,face}.png`
- Reference sheet: `docs/anime/reference-sheet.png` and `docs/anime/reference-sheet.pdf`
- Accessories stress test: `docs/anime/accessories.png`
- Randomize / before-after / slider QA: `docs/anime/qa-final.png` (a randomized variant, so it intentionally differs from the reference preset used in the studio screenshots).

**Visual acceptance, stated honestly:** the captures show the requested palette and wardrobe (silver layered hair, golden-amber eyes, white raglan with black sleeves/collar, loose black trousers, black sneakers with pale soles) on a cel-shaded 3D figure with layered eyes and clumped hair. They do **not** demonstrate reference-grade sculpting; the model is a stylised procedural anime figure and should be reviewed as such.

## 12. Run instructions

```bash
npm install
npm run dev
# open the app, go to #characters3d
# apply "Silver-Gray · Amber Eyes" in the Presets section
# adjust Face / Eyes / Hair / Body / Clothing / Accessories / Expressions
# Save design, then use Before / after or Randomize
```

Production check and visual harness:

```bash
npm run build
npm start                       # serves dist/ + API on PORT (default 3000)
node scripts/probe-realism.mjs after
# writes docs/realism/after-{front,side,back,face}.png
```

Quality gates:

```bash
npm run check:syntax
npm run typecheck
npm test
npm run test:ui
```

The character engine is code-only; there is no external asset download step. To reproduce the captured preset, apply the first studio preset (Silver-Gray · Amber Eyes) and save; the exported v2 JSON is generated on demand and was not committed.
