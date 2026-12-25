# INKVERSE-AI — Human-Perspective UX Audit

Date: 2026-12-25 · Branch: `arena/e82c0f40-inkverse-ai` · Evidence: `docs/ux-before/` (15 screenshots, 1440/834/390/360)

Method: a first-time visitor's walk — landing hero → worlds showcase → workspace entry →
3D world builder → character creator → scene composer — at desktop, tablet and mobile
widths. Judged as a human would: does it read as one premium product, do controls do what
they promise, can I find the 3D tools, does anything look unfinished or fake?

## What already works (preserve)

- The dark violet/teal identity is coherent from landing to workspace; typography
  (Manrope headings, Inter body) and the token set in `:root` are consistent.
- The workspace Overview is genuinely strong: clear hierarchy, live knowledge graph,
  continuity watch, character spotlight — it feels like a real product.
- Honest demo labelling on the landing ("Fictional demonstration · not a live AI
  request", "Fictional character / 01") sets a good precedent.
- The 3D studios are real WebGL with working tools, undo, save states and feedback
  toasts ("World scene created.").

## The visitor journey, as experienced

1. **Landing hero (1440/390)** — the painted book is beautiful and the promise
   ("writing, character creation, world-building, visual storytelling") is clear.
   But the advertised interactive 3D book is *invisible at rest*: the WebGL layer
   only fades in after scrolling, over the painting. A visitor who never scrolls
   never sees it; a visitor who does sees two books briefly. (`docs/ux-before/landing-1440.jpg`,
   `landing-390.jpg`)
2. **Worlds showcase** — the centrepiece defect. "ROTATE THE WORLD" is a slider that
   tilts a **flat image** with CSS `perspective/rotateY`. It advertises 3D and
   delivers a photograph trick — exactly the fake-3D pattern this product must avoid,
   in a product whose core promise is real 3D. The location buttons beside it only
   change the caption text, which compounds the feeling that the control is decorative.
   (`docs/ux-before/landing-worlds-1440.jpg`)
3. **Workspace navigation** — 24 items in 3 groups; CREATE has 13. At a 900px-tall
   window the 3D tools (world builder, character creator, scene composer, asset
   library) sit *below the fold* in a scrollable sidebar — the product's headline
   capability is the hardest to find. Three icon pairs collide (`LockKeyhole` ×2
   adjacent, `Network` ×2, `Mountain` ×2), and "Story consistency" / "Consistency
   lock" sit side by side saying almost the same thing in different words.
   (`docs/ux-before/overview-1440.jpg`, `worlds3d-1440.jpg`)
4. **3D world builder** — a real editor buried under an undifferentiated wall of
   ~16 pill buttons (camera presets, view modes, gizmo modes, snap, HUD, export all
   at the same visual weight). Nothing says "this cluster moves the gizmo". The
   viewport itself is good (real terrain, water, vegetation) but the chrome around
   it reads like a debug panel. (`docs/ux-before/worlds3d-1440.jpg`)
5. **Character creator** — the figure stands small in a large empty viewport; the
   camera framing wastes the most valuable pixels. Preset pills (Front/Profile/¾/Top)
   crowd against the Turntable checkbox. (`docs/ux-before/characters3d-1440.jpg`)
6. **Scene composer (fresh project)** — the first screen a new user meets is an
   *empty* scene selector (a blank, tiny dropdown), an empty ground plane, and a
   row of giant white squares where character checkboxes should be. It reads as
   broken/unfinished — the single worst first impression in the product.
   (`docs/ux-before/scenes3d-1440.jpg`)
7. **Manga showcase** — the same artwork is used three times in one section
   (page + two panels), which a visitor notices immediately as repetition.
8. **Mobile (390/360)** — landing is serviceable; the world builder stacks the full
   control wall before the viewport and the viewport is a fixed tall slab, so the
   actual 3D canvas is buried under scrolling. (`docs/ux-before/worlds3d-390.jpg`,
   `worlds3d-360.jpg`)

## Cross-cutting observations

- **Design tokens exist but are ad hoc**: `--bg/--card/--border/--teal/--purple`
  are used well, but radius/shadow values vary per component (6px, 8px, 10px, 12px,
  999px pills) with no documented scale, and studio CSS re-declares hex fallbacks
  (`var(--line, #33404f)`) instead of tokens.
- **Empty states are inconsistent**: the scene composer shows a blank select and
  empty plane; other pages (e.g. saved layouts) explain themselves well.
- **Capitalisation drift**: scene-composer camera presets render raw lowercase
  values ("wide", "close-up") next to sentence-case labels everywhere else.
- **Feedback is generally good** (toasts, saved chips, aria-pressed toggles) — the
  failures are it
...[truncated 737 chars]