# Female 3D Character Creator Redesign

A redesign of the 3D character studio's female figure pipeline: genuinely
three-dimensional, orbit/zoom-inspectable models with smooth coherent
geometry, an anime-inspired feminine face, detailed blinking eyes, layered
hairstyles with procedural motion, detailed outfits, and natural idle
animation. Everything is generated in-browser by the existing Three.js
builder (`src/figure3d.ts`) — no flat images, no external model files, and
the existing realistic/blocky pipelines, poses, expressions, GLB import/export,
turnaround sheets, and save/load flows are unchanged.

## What changed

### Body (`buildType: 'feminine'` + enhanced `'curvy'`)
- New **feminine** build type (slim hourglass) and a fuller hourglass for
  **curvy**, registered end-to-end (builder, studio UI chips, API validation,
  design cleansing, v2 spec flattening).
- Feminine lathe torso profile: hip flare, pinched waist, rounded bust,
  sloping shoulders (replaces the gender-neutral straight profile).
- Slimmer neck and shoulders, fuller thigh with a finer calf taper, and a
  wider hip stance for feminine builds.

### Face
- **Egg-shaped feminine silhouette**: the lower cranium is pinched toward the
  chin by smooth vertex displacement (no extra mesh, no seams); jaw width,
  smaller nose, closer/smaller ears, smaller mouth and thinner, higher brows
  follow the build type.
- **Anime eye shape** (`eyeShape: 'anime'`): taller eyes, larger iris and
  limbal ring, double catchlights, thicker upper lash line, lighter lids.
  Eyes are layered (eyeball, limbal ring, iris, pupil, catchlights, upper-lid
  pivot, lower lid shelf, lash arc) and still blink via the existing driver.
- **Blush** slider (`blush: 0..1`): soft translucent cheek discs.
- Text-to-design parsing ("big anime eyes") now also selects the anime shape.

### Hair
- Calmer, thicker tousled spikes (fewer, shorter, less scatter; smooth styles
  such as ponytail/twintails/long get a cleaner crown).
- New **hime** cut (blunt curved fringe, long straight side locks, back panel)
  and the previously builder-only **bob** and **curly** styles are now exposed
  in the UI and accepted by the API.
- Bangs are now a curved sphere-segment shell that hugs the forehead instead
  of a floating box/cylinder band.
- `long`/`layered` falls are tapered panels with front shoulder locks instead
  of an ellipsoid slab.
- **Procedural hair motion**: ponytail, twintails, braid, long/hime back panels
  ride sway pivots driven by the studio animation loop (idle sway, stronger
  in walk/run/turntable spin; frozen with motion off or reduced-motion).

### Outfits
- Dress/robe gown is now a waistband-to-hem cylinder (no pelvis poke-through)
  with accent hem trim; dresses gain a waist sash, chest bow, and puff sleeve
  caps; the robe gains a crimson collar trim. Skirt cones got the same
  cylinder-top fix and are suppressed under a dress/robe gown.

### Presets
- **Anime Protagonist** reworked as a feminine anime heroine (ponytail, anime
  eyes, blush, frill dress).
- New **Sakura Idol** (pink twintails), **Moon Priestess** (hime + robe), and
  **Violet Witch** (curvy, long violet hair, hat) presets.

## Verification (2026-12-26)
- `npm run build` + `tsc --noEmit`: clean.
- Unit tests: **125/125** (incl. new cleansing tests for feminine/anime/blush).
- Browser harness: smoke clean; design-qa 120 axe scans, 0 violations;
  interactions **104/104**; realism probe captured Front/Profile/Back/Face.
- API smoke: design save with `hime`/`anime`/`feminine`/`blush` persists and
  round-trips; invalid enum values still return 400.
- Motion check: with procedural motion off, consecutive frames are
  byte-identical; idle/walk animate body, blink, and hair sway.

## Honest limits
- Geometry is still procedural (lathe/tapered primitives composed into a
  coherent figure), not a sculpted mesh — there is no suitable
  properly-licensed anime GLB that fits the app's size/offline constraints,
  and inventing one was out of scope. The result is a polished stylized
  figure, not a photorealistic portrait.
- Hair motion is procedural sway, not cloth/hair simulation; strands are
  tapered shells/segments, not individual hairs.
- Hands can clip the gown hem mid-stride during the walk cycle (pre-existing
  procedural-animation trait, unchanged by this redesign).
