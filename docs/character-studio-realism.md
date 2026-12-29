# INKVERSE AI — 3D Character Creator: semi-realistic character upgrade

Branch: `arena/973128f2-inkverse-ai`
Date: 2026-12-26
Scope: model construction, PBR materials, eyes, hair, clothing, lighting rig, style presets, verification and delivery for the 3D character creator (`#characters3d`).

---

## 1. What was built

The figure builder now has a **semi-realistic mode** on top of the previously shipped anime-cel engine. The cel engine is untouched and remains selectable (**Classic Anime**), so existing designs and the previous look are preserved.

### Open-source asset + shading round

This round replaces the parts that hand-rolled code does worst with properly licensed
open-source resources and established rendering technique:

| Change | Detail |
| --- | --- |
| **CC0 HDRI image-based lighting** | Five Poly Haven HDRIs (CC0 1.0) are vendored in `public/assets/hdri` and baked to PMREM once per file. Every lighting preset now has a real environment: Studio → `monochrome_studio_02`, Cinematic → `ferndale_studio_04`, Daylight → `blouberg_sunrise_2`, Sunset → `venice_sunset`, Night → `moonless_golf`, Anime → `monochrome_studio_02` (rotated). Attribution: `public/assets/hdri/ATTRIBUTION.md`. |
| **Subsurface scattering approximation** | `applySubsurfaceScattering()` patches the physical lighting chunk with a wrap-lit diffuse term and a red-shifted terminator (the "pre-integrated" trick used by Filament/UE). Applied to skin and lips, so they no longer end in a hard plastic edge. Guarded against future `ShaderChunk` changes. |
| **Combed hair cards** | `buildHairFlowCards()` replaces radial clumps: roots are distributed over the scalp with a golden-ratio sequence, each card follows the skull along the flow direction and only then falls free. Cards carry per-card twist, lengthwise curl and a rounded root/tip taper, and any card that would hang through the face window is discarded. |
| **Hair card texture** | Rebuilt as an opaque clump with internal strand structure, ragged silhouette, tip fade and highlight bands — the previous all-strokes texture rendered as wire at card scale. |
| **Eye fixes** | Eyeball inset deeper, aperture rim tightened to the lid margin, thicker dark lash line, bright lid-fold tube replaced by a shadowed lid band. |

| Area | Implementation |
| --- | --- |
| Geometry | `sculptHeadGeometry()` builds a high-density cranium (up to ~9.2k verts) with orbital sockets, brow ridge, zygomatic cheekbones, mandible taper, chin projection, philtrum plane and temple hollows. Neck is a tapered loft growing out of the trapezius. Torso is a UV-mapped loft with chest/back displacement, shirt volume and a straight hem. Legs/arms are tapered lofts with knee/elbow joint spheres. Hands have a wrist, palm, four three-segment fingers with nails and an opposed thumb. |
| Skin | `MeshPhysicalMaterial` + procedural albedo/normal/roughness tile set (`createSkinMaps`): low-frequency warmth, pore noise, freckle speckle, roughness break-up. Restrained clearcoat (0.02), muted sheen, `envMapIntensity` ~0.46. |
| Eyes | Sclera sphere + iris disc (`createIrisTexture`: radial fibres, collarette, limbal ring) + pupil + cornea shell + two catchlights. Aperture is formed by a skin rim mesh with a **dark upper lash line**, lash wing, individual lashes, lower lash line, wet waterline and a **raised lid fold** above the aperture. Blink is a skin shutter driven by the animation loop. |
| Hair | Open shell + per-clump **hair cards** (`createHairCardGeometry` — curved, tapered ribbons with continuous UVs, edge occlusion in vertex colours, alpha-tested strand texture). Back clumps, crown layers, hairline shelf (front sector excluded so it never covers the eyes), side locks, nape locks, asymmetric side-parted fringe, temple locks. |
| Clothing | Shirt volume is generated from the body profile plus cloth offset, raglan sleeves that roll over the shoulder, cuff rings, collar, waistband, hem fold, trouser breaks at the knee/ankle, sneaker sole/upper/toe/heel/laces. Fabric normal + roughness maps carry weave, slub and wrinkle scale. |
| Lighting | Six rigs (`LIGHT_SETUPS`): Studio, Cinematic, Daylight, Sunset, Night, Anime Illustration. Each defines key/fill/rim colour + position + intensity, hemisphere light, environment HDRI + rotation + intensity, and tone-mapping exposure. Intensities were re-balanced in this pass so white cloth keeps detail instead of clipping. |
| Rendering | Existing stack: ACES Filmic tone mapping, sRGB output, PMREM environment, PCF soft shadow map, MSAA/AA from `sceneKit`, quality profiles (`low → ultra`), pixel-ratio cap. No bloom, no sharpening, no screen-space fake reflections. |
| Realism control | Five style presets + seven sliders. Presets are **offsets on real build parameters**, not labels (see §3). |
| Animation | Existing procedural rig drives idle breathing, head sway, weight shift, arm swing, blinking and eye movement; hair pivots sway via `userData.hairMotion`. |

### Files

| File | Change |
| --- | --- |
| `src/realism.ts` | **New.** Procedural skin/fabric/iris/sclera/hair-card textures, hair-card ribbon geometry, head sculpt. Texture results are cached by detail level and flagged `shared`. |
| `src/animeFigure.ts` | Semi-realistic material set, sculpted head, ears/nose/mouth/lids, hair cards, hands, neck, cloth, sneaker laces, preset tuning, outline control. |
| `src/figure3d.ts` | Eight new `DesignParams` fields + defaults, dispatch. |
| `src/CharacterStudio.tsx` | `LIGHTING_OPTIONS`/`LIGHTING_ALIASES`, `LIGHT_SETUPS`, `REALISM_PRESETS`, the **Realism & materials** card (`#char-sec-realism`), light-rig application, blink/lid animation, debug hook for automated audits. |
| `src/characterSpec.ts` | Spec v2 `style` block round-trips all eight fields. |
| `server/studio3d.js` | Allow-list, clamps, defaults for the new fields. |
| `server/validation.js` | PUT `…/design` schema mirrors the fields (lighting enum + realism params). |
| `src/sceneKit.ts` | Teardown skips cached/shared textures so repeated rebuilds do not free maps still in use (and no longer leak a new copy per rebuild). |
| `public/assets/hdri/*` | **New.** CC0 Poly Haven HDRIs (5 files) + `ATTRIBUTION.md`. |
| `src/realism.ts` | `applySubsurfaceScattering()`, `buildHairFlowCards()`, `seededNum()`, twisted/curled card geometry, opaque clump texture. |
| `scripts/probe-realism.mjs` | Captures the five reference views and audits every style preset against the live figure graph. |
| `scripts/interactions.mjs` | Seven new browser checks for the realism section, presets, sliders and the six lighting rigs. |

---

## 2. Controls

**Realism & materials** (`#char-sec-realism`)

- Style preset: Classic Anime · Semi-Realistic Anime · Cinematic Anime · Realistic 3D · Stylized Game Character
- Skin detail · Eye realism · Hair realism · Facial detail · Material roughness · Lighting intensity · Outline strength

**Preview lighting** (viewport section): Studio, Cinematic, Daylight, Sunset, Night, Anime Illustration. Legacy stored values `warm`, `noir`, `moonlit` are aliased to sunset/night instead of being dropped.

All values are clamped server-side, so a saved design cannot come back out of range, and older designs load with defaults.

---

## 3. Verification

### Presets change the asset (live figure audit)

Measured from `window.__INKVERSE_STUDIO_FIGURE__` after selecting each preset (`node scripts/probe-realism.mjs after`):

| Preset | Meshes | Vertices | Hair cards | Outline shells | Material kinds |
| --- | --- | --- | --- | --- | --- |
| Classic Anime | 247 | 62,493 | 0 | 72 | 31 |
| Semi-Realistic Anime | 299 | 63,715 | 99 | 42 | 37 |
| Cinematic Anime | 303 | 66,043 | 103 | 42 | 37 |
| Realistic 3D | 267 | 44,874 | 104 | 5 | 36 |
| Stylized Game Character | 292 | 59,372 | 94 | 42 | 37 |

Each preset changes face density, eye/hair construction, outline shells, material roughness and environment strength — the numbers above are a direct consequence of those parameters, not of hiding/showing UI.

### Test results

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 errors |
| `npm run build` | pass (~8 s) |
| `npm test` | 274 / 274 |
| `node scripts/interactions.mjs` | 118 / 118 (includes the realism checks and the CC0 HDRI asset check) |
| `npm run check:syntax` | pass |
| `npm run test:ui` | 12/15 suites passed before `publishing-ui` hit a `waitForResponse` timeout; re-running `node scripts/publishing-ui.mjs` alone passes (0 errors, 2 a11y scans). Unrelated to this change; the run aborts remaining suites, so `interactions` was run standalone. |
| CI on PR #38 | `linux` pass · `windows` pass (first attempt hit the known `publishing-ui` browser-suite flake — re-run green) · `docker` pass · Vercel preview pass. |

New interaction checks (all PASS): realism section renders · five style presets offered · seven realism sliders render · realistic-3d activates and drops the outline (0) · classic-anime restores a strong outline (0.9) · six lighting presets available · lighting selection applies · CC0 HDRI environments are served (HTTP 200 ×5).

### Screenshots

`docs/realism/after-front.png` (full body, front), `after-threequarter.png` (¾), `after-side.png` (profile), `after-face.png` (face close-up), `after-full.png` (tall full-body framing). `before-*.png` are the same framings from before this pass. `docs/realism/debug-bald.png` and `debug-layered.png` are diagnostic close-ups (bald vs layered) used while tuning the head and hair.

### Debug pass (feature audit)

A scripted audit (`/tmp` harness, not shipped) drove every studio control on the production build: 5 realism presets, all 13 hair styles in both figure styles, 6 lighting rigs, 6 camera views, all 11 procedural motions, both export paths (PNG rounded-trip, GLB, spec-v2 JSON) and save/reload persistence. Everything was functionally live — presets, hair styles, lighting, camera views, motions, exports and persistence all changed the rendered figure. Five real defects came out of it and were fixed in this pass:

| Defect | Cause | Fix |
| --- | --- | --- |
| Blink never happened on the default (Realistic) figure | The realistic rig stored `faceParts.eyes` as the sclera *meshes* and blinked by scaling them, but the iris/pupil/limbal caps are siblings — squashing the white left a full-size iris floating over a collapsed eyeball. Its lid pivots also carried no `userData.openY`, so the shutter-style blink wrote `position.y = 0` forever. | Realistic eyes are now registered as whole eye *groups* (sclera + iris + pupil + lash + lids squash together), lid pivots declare `blinkMode: 'rotate'` with their rest tilt in `userData.restX`, and `blinkLid()` in `CharacterStudio.tsx` drives either construction. A side effect of the same bug was that the expression eye-squint (`eyeY`) was pinned back to `1` on every frame; it now respects `eyeBaseY`. |
| Studio froze under `prefers-reduced-motion` | In that mode the renderer draws on demand and `renderOnce` is the OrbitControls `'change'` handler, but it called `controls.update()`, which re-dispatches `'change'` — recursion until `Maximum call stack size exceeded`, and the frame was never drawn. | Re-entrancy guard (`renderingOnChange`) around `controls.update()` + `renderFrame()`. Camera chips now move the reduced-motion studio instead of throwing. |
| Slider drags rebuilt the whole figure per input event | `useEffect(..., [params])` called `rebuildFigure()` synchronously for every pixel of movement (190 hair cards + SSS materials + PMREM env). | Coalesced to at most one rebuild per animation frame, latest params winning (`paramsRef` is read inside the rebuild). |
| Three.js deprecation warnings on every studio load | `THREE.Clock` (deprecated in 0.188 → `Timer`), `RGBELoader` (→ `HDRLoader`), `DRACOLoader.setDecoderConfig` (removed in r194). | Both render loops use `THREE.Timer` (`update()`/`getDelta()`, `connect(document)` for tab-visibility deltas, `reset()` in place of `start()`, `dispose()` on cleanup); HDRIs load through `HDRLoader`; `setDecoderConfig` dropped — the loader already selects the wasm decoder when `WebAssembly` is present, which is what `{ type: 'wasm' }` was asking for. |
| **Outline strength was an on/off switch on the realistic figure** | The realistic builder added its inverted-hull outline at a fixed `1.035` inflate and never read `outlineStrength` (only `styleOutline`). | Hull inflation is now `1.005 + strength × 0.05`, so the slider grades the outline on both engines. |
| **The five realism presets only affected the anime engine** | `realismPreset` is consumed by `animeFigure.ts`; the default Realistic figure reads it nowhere, so on that figure the chips only changed the outline. | Kept the architecture (the realistic sculptor is separate) and added an honest in-UI note under the preset chips: switch Figure style to *Anime cel* for the full preset. Routing the realistic style through the anime sculptor would be a redesign, not a fix. |
| `hair: long` looked like it did not change the model | Probe artifact: the audit compared mesh counts, which are equal for styles that only reshape the cap. | Re-measured per style by vertices and geometry signature — every style (and both figure styles) produces different geometry. No code change. |

New interaction checks cover the regressions: `studio loads without three.js deprecation warnings`, `realistic eyes blink as whole groups`, `realistic lids animate by rotation`, `reduced-motion: studio camera moves without recursion`.

---

## 4. Honest limitations

These are deliberate statements of what this delivery is and is not:

- **No reference image was ever supplied** in this task. Nothing here is a pixel or similarity match to a specific character; the reference preset (`silver-amber-studio`) reproduces the described *properties* (silver layered hair, amber eyes, lean athletic build, white shirt with black sleeves/collar, black cargo trousers, black sneakers).
- **The figure is procedural**, built from code in the browser. It is not a sculpted, artist-retopologised production mesh, and it does not reach the fidelity of a AAA game character. It reads as a stylised semi-realistic anime figure.
- **No skinned mesh or blend shapes.** The rig is a group hierarchy (shoulders, elbows, hips, knees, neck, head) with procedural motion. Blinking is geometry-driven, not a morph target: the anime figure slides a shutter panel, the realistic figure rotates a lid shell on a pivot and squashes the whole eye group; there is no cloth or hair simulation, only driven sway.
- **Textures are generated at runtime** (skin 256², fabric 192², iris/sclera/hair 512²-ish) rather than authored 4K scans, to keep the app self-contained and mobile-friendly. The only third-party assets bundled are the CC0 HDRIs in `public/assets/hdri` (Poly Haven, attribution included). No model, head scan or fabric scan is shipped: the licensed options that were reachable from this sandbox (three.js examples, Khronos sample assets, VRM samples, npm) are either low-poly, closed-eye scans, or under licences that do not permit redistribution (Mixamo, VRoid/VRM sample avatars, Face Cap).
- **Card hair still reads as clumps, not strands**, and the scalp layer can peek through where card coverage is thin; a strand-level system or a second card tier would be needed to close that gap.
- **Subsurface scattering is an approximation** (wrap diffuse + tint), not a screen-space or thickness-map SSS pass.
- The ¾ camera preset differs from the front view by ~20–35°; because the procedural body is fairly symmetric the change is subtle in a still frame.

### Known gaps / next steps

1. Head silhouette still reads a little wide through the jaw and flat through the cheek plane in profile; a proper scan-based base mesh would fix this far more than further procedural tweaks.
2. Hair needs a second tier of shorter cards over the crown and a denser fringe to close the scalp gaps visible in the face close-up.
3. Body is still a lofted volume — shoulders and upper arms would benefit from a deltoid blend mesh.
4. Eyes are geometry-composed rather than a refractive eyeball with parallax and a proper caruncle/canthus.
5. Mobile: shadow-casting hair cards are the main cost; the low/medium quality profiles already disable shadows and lower segments.
