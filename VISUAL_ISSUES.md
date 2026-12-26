# INKVERSE-AI — Visual & Interaction Issue Register

Evidence screenshots: `docs/ux-before/` (before) and `docs/ux-after/` (after fixes).
Severity: **S1** user-blocking or credibility-damaging · **S2** noticeable quality defect ·
**S3** polish.

| ID | Page / component | Severity |
|----|------------------|----------|
| V-01 | Landing — Worlds showcase | S1 |
| V-02 | Landing — hero WebGL layer | S2 |
| V-03 | Landing — manga artwork repetition | S2 |
| V-04 | Workspace sidebar — grouping & 3D discoverability | S1 |
| V-05 | Workspace sidebar — duplicate icons | S2 |
| V-06 | World builder — toolbar hierarchy | S2 |
| V-07 | Scene composer — broken checkbox rendering | S1 |
| V-08 | Scene composer — empty first-run state | S1 |
| V-09 | Scene composer — lowercase camera preset labels | S3 |
| V-10 | Character creator — viewport framing | S2 |
| V-11 | Studios — mobile layout order/density | S1 |
| V-12 | Design system — undocumented radius/shadow/token drift | S3 |

---

## V-01 — "Rotate the world" tilts a flat photograph (Landing, Worlds section)

- **Original problem:** the showcase control is a range slider applying
  `perspective(1000px) rotateY(...)` to a static WebP. The 3D world builder — the
  product's real 3D capability — is pitched with a CSS trick, and the adjacent
  location buttons change only caption text.
- **Why it looks/feels wrong:** the slider promises spatial exploration of a place;
  a flat tilt reveals the trick instantly (no parallax between castle, forest and
  waterfalls). On a landing page whose promise is *real* 3D creation, this is the
  one place the product must not fake it.
- **Evidence:** `docs/ux-before/landing-worlds-1440.jpg`, `landing-worlds-390.jpg`.
- **Fix:** replaced with a genuine interactive Three.js island (heightfield terrain,
  vertex-coloured biomes, animated water, instanced pines, castle blockout, orbit
  drag + idle auto-rotate). Location buttons now swing the camera to a viewpoint for
  that place. The painted artwork remains as the reduced-motion / no-WebGL poster.
  Label changed to the truthful "Drag to orbit this island".
- **Verification:** after-screenshot `docs/ux-after/landing-worlds-1440.jpg`; canvas
  renders headless (SwiftShader) within the existing lazy-load pattern.

## V-02 — Hero WebGL book invisible at rest, doubles the painting on scroll (Landing hero)

- **Original problem:** `HeroScene` renders a procedural 3D book whose opacity is 0
  until the visitor scrolls ~8% of the viewport, and which then fades in *over* the
  painted book artwork — two books, one cheap-looking.
- **Why it looks/feels wrong:** GPU work nobody sees at rest; the scroll transition
  reads as a glitch, not cinema. The painting was always the better hero visual.
- **Evidence:** `docs/ux-before/landing-1440.jpg` (no 3D visible), source
  `src/HeroScene.tsx` scroll/opacity logic, `.hero-webgl` z-index in `landing.css`.
- **Fix:** hero keeps the painted artwork as the visual; the WebGL layer now renders
  only the golden dust particles (visible depth over the painting, no fake book),
  with the same scroll fade, budget gating and reduced-motion behaviour. Suites
  asserting `.hero-webgl[data-rendered=true] canvas` remain satisfied.
- **Verification:** `docs/ux-after/landing-1440.jpg`; `npm run test:ui` hero checks.

## V-03 — Same manga artwork three times (Landing, Visual stories)

- **Original problem:** `landing-manga.webp` is used for the page preview and both
  quoted panels.
- **Why it looks/feels wrong:** visitors read repetition as placeholder content;
  the section is about visual storytelling, so its own visuals must not repeat.
- **Evidence:** `src/Landing.tsx` manga section; `public/assets/` inventory.
- **Fix:** generated a distinct second B&W manga panel (`landing-manga-2.jpg`,
  lantern at the forest threshold) and wired it to the second panel. No other
  asset changed; loading stays lazy.
- **Verification:** `docs/ux-after/landing-1440.jpg` (manga section below fold in
  full-page capture) + asset present in `public/assets/`.

## V-04 — 3D tools buried below the fold; 13-item CREATE group (Workspace sidebar)

- **Original problem:** groups WORKSPACE(9) / CREATE(13) / PERSONAL(4); at 900px
  viewport height everything from "3D world builder" down is off-screen until the
  sidebar is scrolled. The product's headline feature is its least discoverable.
- **Why it feels wrong:** a visitor hunting for "the 3D stuff" must scan 24 items
  and scroll; the two 3D creators that do show require knowing CREATE ≈ "all the
  tools, plus writing".
- **Evidence:** `docs/ux-before/overview-1440.jpg`, `worlds3d-1440.jpg`.
- **Fix:** regrouped by job (STORY 7 · PEOPLE & WORLD 8 · 3D STUDIOS 6 · PERSONAL 5),
  preserving every route id and every suite-clicked label. 3D world builder and
  character creator now sit in PEOPLE & WORLD; scene composer, 3D timeline,
  animatic, asset library and relationship network form a dedicated 3D STUDIOS
  group directly below. No destination removed.
- **Verification:** `docs/ux-after/overview-1440.jpg`; full nav still resolves
  (`npm run test:ui` nav checks unchanged).

## V-05 — Duplicate icons and near-identical labels (Workspace sidebar)

- **Original problem:** `LockKeyhole` for both "Secrets & knowledge" and
  "Consistency lock" (adjacent rows); `Network` for both "Story graph" and
  "Relationship network"; `Mountain` for both "3D world builder" and
  "3D asset library". "Story consistency" vs "Consistency lock" read as the same
  destination twice.
- **Why it feels wrong:** icon-recognition fails; users re-read labels and hesitate.
- **Evidence:** `src/App.tsx` navigation array; `docs/ux-before/overview-1440.jpg`.
- **Fix:** distinct icons — Secrets & knowledge → `KeyRound`, Consistency lock →
  `ShieldCheck`, Relationship network → `Waypoints`, 3D asset library → `Boxes`.
  Labels kept verbatim (suites and muscle memory depend on them); the regrouping
  also separates the two consistency entries into different task contexts.
- **Verification:** `docs/ux-after/overview-1440.jpg`.

## V-06 — Undifferentiated 16-button toolbar wall (3D world builder)

- **Original problem:** camera presets, view toggles, undo/redo, movement lock, fly,
  Perf HUD, snap, gizmo enable + 3 gizmo modes + 2 gizmo spaces + export/import all
  render as same-weight pills in wrapping rows; no visual grouping communicates
  which cluster does what.
- **Why it feels wrong:** first-time users cannot predict where "make the gizmo
  rotate" lives; experts re-scan on every visit. It reads as a debug console.
- **Evidence:** `docs/ux-before/worlds3d-1440.jpg`.
- **Fix:** added visible group labels (Camera · View & history · Gizmo) to the
  toolbar chip-rows and tightened chip-row rhythm; all button names and
  `aria-pressed` behaviour preserved (suite clicks "Snap 0.5m" and "Gizmo rotate"
  by exact name).
- **Verification:** `docs/ux-after/worlds3d-1440.jpg`; interaction suite gizmo
  checks pass.

## V-07 — Giant white squares instead of checkboxes (Scene composer)

- **Original problem:** character checkboxes in "New scene from template" render as
  ~40px white boxes with names flung to the opposite edge. Root cause:
  `.field input:not([type=range]) { width:100% }` also matches checkboxes inside
  `.check-row` labels, stretching them across the grid cell.
- **Why it feels wrong:** looks broken on the exact screen where a new user makes
  their first scene; white slabs scream "unfinished".
- **Evidence:** `docs/ux-before/scenes3d-1440.jpg`; `src/styles.css` `.field input`
  rule; `src/workspace.css` `.check-row`.
- **Fix:** scoped checkbox sizing (`16px`, `accent-color: var(--teal)`,
  `flex-shrink:0`) under `.check-row` so field inputs keep full width but
  checkboxes render as checkboxes everywhere this pattern is used.
- **Verification:** `docs/ux-after/scenes3d-1440.jpg`.

## V-08 — Blank scene selector + empty plane on first run (Scene composer)

- **Original problem:** with no scenes composed, the "Scene" `<select>` is an empty
  narrow box and the viewport shows a bare ground grid — no explanation, no next
  action in the main pane.
- **Why it feels wrong:** the first-run screen of a flagship studio reads as a bug;
  the actual path forward (template panel, right rail) is disconnected from the
  empty viewport.
- **Evidence:** `docs/ux-before/scenes3d-1440.jpg`.
- **Fix:** the select now carries a readable placeholder option ("No scenes yet —
  compose one from a template →"), and the viewport shows an honest empty-state
  hint card ("No scene composed yet — choose a template on the right…") centred
  over the grid. The 3D layer itself is unchanged (real ground plane is correct
  once a scene exists).
- **Verification:** `docs/ux-after/scenes3d-1440.jpg`.

## V-09 — Raw lowercase camera preset names (Scene composer)

- **Original problem:** presets render as "wide · medium · close-up · extreme-close-up
  · over-the-shoulder…" — enum values leaking into the UI.
- **Why it feels wrong:** inconsistent with sentence-case labels across every other
  studio; reads like debug output.
- **Evidence:** `docs/ux-before/scenes3d-1440.jpg`.
- **Fix:** chips now capitalise via CSS (`text-transform: capitalize` on `.chip`),
  a presentation-only change — underlying values and suite selectors untouched.
- **Verification:** `docs/ux-after/scenes3d-1440.jpg`.

## V-10 — Character lost in an oversized viewport (3D character creator)

- **Original problem:** the mannequin occupies a small fraction of the viewport
  height; most of the studio's prime pixels are empty gradient.
- **Why it feels wrong:** facial/limb controls (the studio's purpose) can't be
  judged on a figure that small; the page feels emptier than it is.
- **Evidence:** `docs/ux-before/characters3d-1440.jpg`.
- **Fix:** default camera distance reduced so the figure fills the viewport
  (still fully orbitable; preset views unchanged).
- **Verification:** `docs/ux-after/characters3d-1440.jpg`.

## V-11 — Mobile studios: control wall before the canvas (390/360)

- **Original problem:** at phone widths the editor lays out toolbar → full-height
  viewport → long control rail; the canvas — the thing a phone user came for — sits
  below a wall of buttons, and the fixed 380px viewport wastes the small screen.
- **Why it feels wrong:** thumb-first navigation drops the user into forms; the
  3D surface requires scrolling past panels that only make sense after seeing it.
- **Evidence:** `docs/ux-before/worlds3d-390.jpg`, `worlds3d-360.jpg`,
  `characters3d-390.jpg`.
- **Fix:** mobile studio CSS — viewport becomes `52vh`-capped and first in the
  visual flow (toolbar compacts to horizontally scrollable chip-rows), side rails
  stack full-width beneath it. Desktop layout untouched.
- **Verification:** `docs/ux-after/worlds3d-390.jpg`, `worlds3d-360.jpg`;
  see `RESPONSIVE_TEST_REPORT.md`.

## V-12 — Undocumented design-token drift (system-wide)

- **Original problem:** colour tokens are centralised, but radius (6/8/10/12px,
  999px), shadow and spacing values are per-component improvisations; studio CSS
  falls back to private hexes instead of the token set.
- **Why it feels wrong:** panels, cards and chips land within a pixel or two of
  each other everywhere — the "almost consistent" uncanny valley of a maturing
  product. New components keep drifting further.
- **Evidence:** `src/styles.css` `:root`; `.card`/`.modal`/`.chip` radius spread.
- **Fix:** documented the existing scale in `DESIGN_IMPROVEMENTS.md` and added the
  missing tokens (`--radius-sm/md/lg`, `--shadow-card`) to `:root`, applied to the
  studio surfaces touched by this pass. No visual identity change.
- **Verification:** `DESIGN_IMPROVEMENTS.md`; screenshots show no regressions.
