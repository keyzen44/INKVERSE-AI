# FIX_REPORT — Advanced 3D Evolution cycle (2026-12-25)

## Bugs fixed in application code

1. **Asset library uploads returned 415** (found previous cycle, fixed in PR #14, regress-verified this cycle): the global JSON-only body guard in `server/index.js` now also exempts `/assets3d/model` raw uploads. The exemption list remains hand-maintained per raw route — noted as debt, not refactored (risk > benefit).
2. **Skeleton pose reapply referenced an unbound `THREE`** in `CharacterStudio.showModel` (caught by `tsc` during S2): now uses the stage's `refs.THREE` namespace.
3. **`canvas.toBlob` callback implicit-any** in SceneComposer screenshot export (caught by `tsc`): annotated.
4. **PerfHud diagnostics text** lacked a label separator in rendered output; the strip now renders `Label: stats` (the underlying FPS/call data was always correct — verified by direct DOM probe: `World: 14–22 fps · 26 draw calls · 2,598 tris` on a SwiftShader example world).

## Behavioural clarifications discovered during QA (not bugs)

- The seeded example story intentionally starts with **no world selected** in the World Builder (create/select flow); canvas engine mounts before a world loads, so world-gated UI (terrain card, Perf HUD strip) correctly appears only after selection. A probe initially misread this as a HUD bug; the suite's create-world flow confirms correct behaviour.
- HUD on/off state persists in `localStorage` (`inkverse.perfHud`) across studios by design; the interaction suite now reads `aria-pressed` before toggling to avoid inverting state left by an earlier studio check.

## Test-harness fixes (no app impact)

- Interaction suite: React controlled `<select>` handling under design-save re-render churn solved with a node-stability probe + trusted keyboard/`selectOption` fallbacks (carried from PR #14).
- `innerText` inserts a newline between flex spans, so HUD assertions match `/Label:\s*\d+ fps/` instead of `/Label:.*fps/`.
- Skeleton-editor assertion waits for either the honest no-skeleton warning or the bone editor (the Phase B probe GLB has no bones).

## Known issues carried (not fixed here)

See `REMAINING_ISSUES.md`. No critical runtime errors remain in tested workflows; `tsc`, build, unit tests (114/114) and the full browser suite (88/88 + axe) are green.
