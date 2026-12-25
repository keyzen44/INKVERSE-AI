# INKVERSE-AI — Responsive Test Report (UX pass, 2026-12-25)

Method: `scripts/ux-audit.mjs` captures before/after at 1440 (desktop),
834 (tablet), 390 and 360 (phones) against a production build with an isolated
data store. Evidence: `docs/ux-before/`, `docs/ux-after/`.

## Widths exercised

| Width | Pages captured | Result |
|-------|---------------|--------|
| 1440 | landing hero, landing worlds, overview, world builder, character creator, scene composer, asset library, 3D timeline | ✅ no overflow; fixes verified visually |
| 834 | landing, overview | ✅ layouts hold; sidebar overlays via hamburger below 850px (existing behaviour) |
| 390 | landing, landing worlds, world builder, character creator | ✅ after V-11 fixes (see below) |
| 360 | world builder | ✅ no horizontal overflow |

## Findings per surface

- **Landing (390)** — hero copy readable over artwork; CTAs fit on one row;
  worlds section stacks (artwork/3D above controls). Island canvas is
  touch-orbitable (`touch-action:none` on host, pointer capture).
- **Overview (834/390)** — metric cards reflow 4→2 columns (existing rules);
  new sidebar groups remain reachable via the scrollable nav; no clipped
  controls observed.
- **World builder (390, before)** — control wall + tall fixed viewport buried
  the canvas mid-scroll. **After:** first screen = heading, single-axis
  scrollable tool strip (CAMERA / VIEW & HISTORY labels visible), viewport
  capped at `min(52vh,420px)` directly beneath (`docs/ux-after/worlds3d-390.jpg`).
  Side rail (terrain, environment, layouts) stacks below — long but reachable
  by scroll; no horizontal overflow at 360 either (`worlds3d-360.jpg`).
- **Character creator (390)** — layout stacks (existing ≤680 rules); tighter
  default framing helps the figure read at small widths (`characters3d-390.jpg`).
- **Scene composer (1440)** — empty-state hint + readable placeholder option;
  no mobile capture changed by this pass beyond the shared studio rules.

## Automated coverage (unchanged, still green)

`npm run test:design` (axe, 120 scans + layout assertions) exit 0;
`npm run test:ui` (88 interaction checks incl. mobile-nav and reduced-motion
hero behaviour) exit 0. These suites run at desktop viewport primarily;
responsive *visual* verification above is screenshot-based and SwiftShader-only
(no real-device matrix — recorded as a known limitation, unchanged).

## Known remaining responsive debt (not introduced here)

- World-builder right rail is intrinsically long on phones (terrain + environment
  + prefabs + layouts). It is scrollable and ordered after the canvas; a future
  pass could collapse panels into accordions.
- The landing hero at 390 keeps headline-over-artwork composition; contrast is
  acceptable but the book artwork competes slightly with the sub-copy.
