# INKVERSE-AI — Design System Improvements (UX pass, 2026-12-25)

This pass strengthens the existing design language rather than replacing it. The
dark violet/teal identity, Manrope/Inter pairing, and `:root` colour tokens were
already coherent; the work below documents the scale, removes drift, and makes
affordances tell the truth.

## Tokens (`src/styles.css :root`)

Existing colour tokens (unchanged): `--bg #0b111b`, `--sidebar #0d1420`,
`--card #111a27`, `--card-hover #151f2e`, `--border #202c3d`, `--muted #8492a8`,
`--text #e7edf6`, accents `--teal #5ce0bb` (primary/action), `--purple #a18cf5`,
`--amber #e9ad68`, `--blue #7bb8f5`, `--red #ef839b` (danger only).

Added this pass (documented scale, used by new studio surfaces):

| Token | Value | Used for |
|-------|-------|----------|
| `--radius-sm` | 6px | chips, small controls |
| `--radius-md` | 10px | cards, hint overlays |
| `--radius-lg` | 12px | panels, modals, viewports |
| `--shadow-card` | `0 3px 10px #00000014` | raised surfaces |

Existing surfaces already conform (cards 10px, modals 12px, pills 999px), so the
tokens standardise future work without repainting shipped UI.

## Type hierarchy (as-is, verified consistent)

Manrope 700 headings (`page-heading h1` 28px desktop), Inter body 12–13px,
9–10px letter-spaced uppercase eyebrows/labels. This pass adds one rule: enum
values must never render raw — `.chip` now capitalises (`wide` → `Wide`), fixing
the scene-composer camera presets and world-builder brush names uniformly.

## Navigation model

Sidebar regrouped by user job instead of creation order:

- **STORY** — Overview, Writing studio, Story graph, Timeline, Story branches,
  Plot board, Writing rooms (the manuscript journey)
- **PEOPLE & WORLD** — Characters, Character lab, 3D character creator, World
  bible, 3D world builder, Secrets & knowledge, Story consistency, Consistency lock
- **3D STUDIOS** — Scene composer, 3D timeline, Animatic preview, 3D asset
  library, Relationship network, Assets & visuals
- **PERSONAL** — Project memory, Personal journal, Discover stories, Community,
  Account settings

All 26 destinations preserved with identical route ids; labels the interaction
suite clicks by name are unchanged. Duplicate icons resolved
(`KeyRound`, `ShieldCheck`, `Waypoints`, `Boxes`).

## Honest affordances (the pass's core principle)

- Controls must do what they say: the landing "rotate" slider (CSS tilt of a
  photo) became a real WebGL island with drag-orbit, wheel zoom and
  location-driven camera moves (`src/IslandScene.tsx`). The painted artwork is
  now explicitly the reduced-motion/no-WebGL poster.
- Empty states explain the next action instead of showing blanks: scene
  composer's empty select + viewport hint card; existing good patterns
  (saved-layouts note, asset-library empty state) were left untouched.
- No fake AI/demo claims were added; existing fictional-demonstration labels
  on the landing remain.

## Studio chrome

- World-builder toolbar gains visible group labels (Camera · View & history ·
  Gizmo) via `.chip-group-label` — same buttons, same accessible names, legible
  clusters.
- Character creator default camera moves closer (figure fills viewport);
  preset views unchanged.
- Mobile studios (≤680px): chip-rows become single-axis scroll strips, viewport
  height caps at `min(52vh, 420px)`, side rails stack beneath the canvas.

## Deliberately unchanged

Visual identity, landing artwork, all editor logic/undo/save behaviour, every
route id and suite-clicked label, the 3D quality-profile system, and all
server contracts. No new dependencies.
