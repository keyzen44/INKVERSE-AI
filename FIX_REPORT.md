# INKVERSE-AI — UX Fix Report (2026-12-25)

Companion to `HUMAN_UX_AUDIT.md` and `VISUAL_ISSUES.md` (V-01…V-12).
Before/after evidence: `docs/ux-before/` → `docs/ux-after/` (capture script
`scripts/ux-audit.mjs`, widths 1440/834/390/360).

## Verification evidence (actually executed)

| Command | Result |
|---------|--------|
| `npx tsc --noEmit` | exit 0 |
| `npm run build` | exit 0 (built in ~5s) |
| `npm test` | **114/114 pass** |
| `npm run test:ui` | exit 0 — **88/88 interaction checks**, no page errors |
| `npm run test:design` | exit 0 — 120 axe scans, Layout issues `[]`, browser errors `[]` |

No command is claimed that was not run. Headless rendering is SwiftShader
(software GL); frame rates are floors, not GPU claims.

## Fixes by issue

### V-01 Landing Worlds — fake-3D slider → real interactive 3D island
`src/IslandScene.tsx` (new): seeded heightfield island (biome vertex colours,
clamped colour mixes), animated water, ~150 instanced pines, castle blockout
with lit windows, moon/stars, drag-orbit + wheel zoom + idle auto-rotate.
Location buttons swing the camera to that place's viewpoint. Painted artwork
kept as reduced-motion/no-WebGL poster (`.world-poster`); label now truthfully
reads "Drag to orbit this island". Debug iterations included fixing a value-noise
clamp overflow (heights to −9×10⁷) and negative colour-lerp extrapolation that
blew the summit white — both diagnosed via bounding-box probe, fixed, and
re-screenshotted. Evidence: `docs/ux-after/landing-worlds-1440.jpg`.

### V-02 Landing hero — invisible WebGL book
`src/HeroScene.tsx` rewritten: renders only drifting gold/violet dust above the
painted artwork (base opacity 0.5 rising on scroll, pointer parallax), instead of
a box-book hidden at opacity 0 behind the painting. Suite contract preserved
(`.hero-webgl[data-rendered=true] canvas`, reduced-motion layer attached but
CSS-hidden). Evidence: `docs/ux-after/landing-1440.jpg`.

### V-03 Manga artwork repetition
Generated a distinct second B&W panel (`public/assets/landing-manga-2.jpg`,
lantern at forest threshold) for the second quoted panel; page preview and the
zoom-crop detail panel keep the original. All remain lazy-loaded and under the
section's existing "Fictional preview" labelling.

### V-04/V-05 Sidebar grouping, discoverability, icons
`src/App.tsx`: groups WORKSPACE(9)/CREATE(13)/PERSONAL(4) → STORY(7) /
PEOPLE & WORLD(8) / 3D STUDIOS(6) / PERSONAL(5). All 26 route ids preserved;
suite-clicked labels unchanged. Icons de-duplicated: Secrets & knowledge
`LockKeyhole→KeyRound`, Consistency lock `LockKeyhole→ShieldCheck`,
Relationship network `Network→Waypoints`, 3D asset library `Mountain→Boxes`.
Evidence: `docs/ux-after/overview-1440.jpg` (3D studios now one scroll-step away,
grouped and labelled).

### V-06 World-builder toolbar hierarchy
Added visible group labels (Camera · View & history · Gizmo) to the existing
chip-rows (`src/WorldBuilder.tsx`, `.chip-group-label` in `workspace.css`).
Button names/`aria-pressed` untouched — suite checks for "Snap 0.5m" and
"Gizmo rotate" still pass. Evidence: `docs/ux-after/worlds3d-1440.jpg`.

### V-07 Scene-composer checkboxes
Root cause: `.field input:not([type=range]){width:100%}` stretched checkboxes in
`.check-row` to full cell width. Fix in `src/workspace.css`:
`.field .check-row input[type=checkbox], .check-row input[type=checkbox]`
16px + `accent-color: var(--teal)`. Evidence: `docs/ux-after/scenes3d-1440.jpg`
(proper checkboxes with adjacent names).

### V-08 Scene-composer first-run empty state
Empty `<select>` gained a readable placeholder option ("No scenes yet — compose
one from a template"); viewport shows a hint card over the grid naming the next
action ("choose a template… press Compose scene") when no draft exists
(`.scene-empty-hint`). Evidence: `docs/ux-after/scenes3d-1440.jpg`.

### V-09 Camera preset capitalisation
`.chip { text-transform: capitalize }` — presentation-only; values unchanged.
Also normalises world-builder brush chips ("Brush Raise" etc.).

### V-10 Character creator framing
Default/reset camera `(2.4,1.5,3.4) → (1.55,1.12,2.3)` in both setup sites
(`src/CharacterStudio.tsx`); figure now fills the viewport. Evidence:
`docs/ux-after/characters3d-1440.jpg`.

### V-11 Mobile studio layout
≤680px (`src/workspace.css`): chip-rows single-axis scroll (`flex-wrap:nowrap;
overflow-x:auto`, no visible scrollbar, items `flex-shrink:0`), viewport capped
`min(52vh,420px)`, rails stack beneath canvas. Evidence:
`docs/ux-after/worlds3d-390.jpg` (true first screen: heading → scrollable tool
strip → canvas). Note: the *before* 390 capture retained mid-page scroll from
hash navigation (harness artifact — real sidebar clicks start at top); the
audit script now scrolls to top so captures show first-screen state.

### V-12 Design tokens
`--radius-sm/md/lg` + `--shadow-card` added to `:root` (`src/styles.css`),
documented in `DESIGN_IMPROVEMENTS.md`, referenced by new surfaces
(`.scene-empty-hint`). No repaint of conforming surfaces.

## Honest limitations

- The landing island is a stylised low-poly scene (SwiftShader-verified), not
  photoreal — but it is real, manipulable 3D, labelled as such.
- Hero dust is ambient dressing; the painting remains the hero visual (by design).
- Mobile world-builder side rail remains long (inherent to the editor); it now
  sits beneath a reachable canvas instead of before it.
- `Vercel` deployment status of this branch's PR to be confirmed post-merge
  via the Vercel dashboard.

---

## 2026-12-26 — Repository audit fixes (companion: BUG_REPORT.md)

Five confirmed defects fixed with regression tests (detail and
reproduction evidence in `BUG_REPORT.md`):

- **BUG-01 (P2):** dev-mode Vite middleware no longer serves the data
  store (`fs.deny` for `data/**` + the configured store file). Verified
  live: 403 on both `/data/store.json` and `/@fs/...` paths; app and
  source modules unaffected.
- **BUG-02 (P2):** `INKVERSE_TRUST_PROXY` support so rate limits key on
  the real client behind reverse proxies (was one shared proxy-IP bucket).
- **BUG-03 (P3):** unlisted preview tokens compared in constant time.
- **BUG-04 (P3):** `POST /api/providers/test` rate-limited (10/min).
- **BUG-05 (P3):** account deletion now purges the user's stored blobs,
  not just file records.
- **Perf:** realistic hair geometry merged into a single draw call
  (visuals verified unchanged by re-capture).

Test count 118 → 121. Untracked `artifacts/` test output (30 MB local)
was deleted; tracked tree had no junk files.

---

## 2026-12-26 re-verification pass

Completions (each with regression evidence in the test suite):
- Writing studio Co-Author suggestions editable before accept
  (`src/Writing.tsx`); accept still saves as a new revision, reject
  leaves the manuscript untouched, prior versions remain restorable
  from History.
- Per-user AI usage attribution: `AsyncLocalStorage` request context
  (`server/security.js`), sink records `aiUsageByUser`
  (`server/index.js`), migration guard (`server/store.js`), caller’s
  own totals at `GET /api/providers/status`. Test:
  `tests/intelligence.test.js` “AI usage is attributed to the acting
  account” (stub provider; cross-account isolation asserted).
- Production CSP middleware (`server/index.js`, NODE_ENV=production
  only). Test: `tests/security.test.js` “production responses carry a
  Content-Security-Policy”.
- Character custom fields in the Profile tab (`src/Characters.tsx`):
  add/edit/remove arbitrary profile keys; saved via the existing
  whole-profile merge; not exposed in reader output.
- Cover designer “Save cover” now applies the asset as the story
  cover: `POST /assets` returns `createdAsset`; `PATCH
  /api/novels/:id` accepts `coverAssetId` (validated to the story’s
  own assets; `null` resets to the default cover)
  (`server/index.js`, `server/validation.js`, `src/VisualStudio.tsx`).
  Test: `tests/api.test.js` “cover assets can be applied as the story
  cover and reset”.
Suite: 124/124 pass; typecheck clean; production build OK.
