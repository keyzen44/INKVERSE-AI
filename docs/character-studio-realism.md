# INKVERSE AI — 3D Character Creator: semi-realistic character upgrade

Branch: `arena/973128f2-inkverse-ai`
Date: 2026-12-26
Scope: model construction, PBR materials, eyes, hair, clothing, lighting rig, style presets, verification and delivery for the 3D character creator (`#characters3d`).

---

## 1. What was built

The figure builder now has a **semi-realistic mode** on top of the previously shipped anime-cel engine. The cel engine is untouched and remains selectable (**Classic Anime**), so existing designs and the previous look are preserved.

| Area | Implementation |
| --- | --- |
| Geometry | `sculptHeadGeometry()` builds a high-density cranium (up to ~9.2k verts) with orbital sockets, brow ridge, zygomatic cheekbones, mandible taper, chin projection, philtrum plane and temple hollows. Neck is a tapered loft growing out of the trapezius. Torso is a UV-mapped loft with chest/back displacement, shirt volume and a straight hem. Legs/arms are tapered lofts with knee/elbow joint spheres. Hands have a wrist, palm, four three-segment fingers with nails and an opposed thumb. |
| Skin | `MeshPhysicalMaterial` + procedural albedo/normal/roughness tile set (`createSkinMaps`): low-frequency warmth, pore noise, freckle speckle, roughness break-up. Restrained clearcoat (0.02), muted sheen, `envMapIntensity` ~0.46. |
| Eyes | Sclera sphere + iris disc (`createIrisTexture`: radial fibres, collarette, limbal ring) + pupil + cornea shell + two catchlights. Aperture is formed by a skin rim mesh with a **dark upper lash line**, lash wing, individual lashes, lower lash line, wet waterline and a **raised lid fold** above the aperture. Blink is a skin shutter driven by the animation loop. |
| Hair | Open shell + per-clump **hair cards** (`createHairCardGeometry` — curved, tapered ribbons with continuous UVs, edge occlusion in vertex colours, alpha-tested strand texture). Back clumps, crown layers, hairline shelf (front sector excluded so it never covers the eyes), side locks, nape locks, asymmetric side-parted fringe, temple locks. |
| Clothing | Shirt volume is generated from the body profile plus cloth offset, raglan sleeves that roll over the shoulder, cuff rings, collar, waistband, hem fold, trouser breaks at the knee/ankle, sneaker sole/upper/toe/heel/laces. Fabric normal + roughness maps carry weave, slub and wrinkle scale. |
| Lighting | Six rigs (`LIGHT_SETUPS`): Studio, Cinematic, Daylight, Sunset, Night, Anime Illustration. Each defines key/fill/rim colour + position + intensity, hemisphere light, environment intensity and tone-mapping exposure. Intensities were re-balanced in this pass so white cloth keeps detail instead of clipping. |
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
| `node scripts/interactions.mjs` | 117 / 117 (includes the new realism checks) |
| `npm run check:syntax` | pass |
| `npm run test:ui` | 12/15 suites passed before `publishing-ui` hit a `waitForResponse` timeout; re-running `node scripts/publishing-ui.mjs` alone passes (0 errors, 2 a11y scans). Unrelated to this change; the run aborts remaining suites, so `interactions` was run standalone. |
| CI on PR #38 | `linux` 5m17s pass · `windows` 6m01s pass · `docker` 54s pass · Vercel preview pass. |

New interaction checks (all PASS): realism section renders · five style presets offered · seven realism sliders render · realistic-3d activates and drops the outline (0) · classic-anime restores a strong outline (0.9) · six lighting presets available · lighting selection applies.

### Screenshots

`docs/realism/after-front.png` (full body, front), `after-threequarter.png` (¾), `after-side.png` (profile), `after-face.png` (face close-up), `after-full.png` (tall full-body framing). `before-*.png` are the same framings from before this pass. `docs/realism/debug-bald.png` and `debug-layered.png` are diagnostic close-ups (bald vs layered) used while tuning the head and hair.

---

## 4. Honest limitations

These are deliberate statements of what this delivery is and is not:

- **No reference image was ever supplied** in this task. Nothing here is a pixel or similarity match to a specific character; the reference preset (`silver-amber-studio`) reproduces the described *properties* (silver layered hair, amber eyes, lean athletic build, white shirt with black sleeves/collar, black cargo trousers, black sneakers).
- **The figure is procedural**, built from code in the browser. It is not a sculpted, artist-retopologised production mesh, and it does not reach the fidelity of a AAA game character. It reads as a stylised semi-realistic anime figure.
- **No skinned mesh or blend shapes.** The rig is a group hierarchy (shoulders, elbows, hips, knees, neck, head) with procedural motion. Blinking uses a lid shutter panel, not morph targets; there is no cloth or hair simulation, only driven sway.
- **Textures are generated at runtime** (skin 256², fabric 192², iris/sclera/hair 512²-ish) rather than authored 4K maps, to keep the app self-contained and mobile-friendly.
- The ¾ camera preset differs from the front view by ~20–35°; because the procedural body is fairly symmetric the change is subtle in a still frame.

### Known gaps / next steps

1. Head silhouette still reads a little wide through the jaw and flat through the cheek plane in profile; a proper scan-based base mesh would fix this far more than further procedural tweaks.
2. Hair is card-based and reads as clumped locks, not individually shaded strands; per-card curl randomness and a second shell tier would help.
3. Body is still a lofted volume — shoulders and upper arms would benefit from a deltoid blend mesh.
4. Eyes are geometry-composed rather than a refractive eyeball with parallax and a proper caruncle/canthus.
5. Mobile: shadow-casting hair cards are the main cost; the low/medium quality profiles already disable shadows and lower segments.
