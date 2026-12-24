# Inkverse AI — UI/UX redesign audit

Date: 2026-12-23

Branch: `arena/54e270da-inkverse-ai` (Arena status: `pr_open`)

Base: `cb27817996c8e3df913b42ed19e3aae30c1179f9`

Previous implementation: `a3ec8f402bcb12477ae0ea945aabe2f0edcf1e82`

This audit covers the workspace redesign and its regressions. It continues the [master development audit](MASTER_AUDIT.md) and [security/QA report](QA_REPORT.md). The existing React/Express/JSON architecture, story data, API contracts and hash routes were retained. The backend was not redesigned. Browser tests use isolated temporary stores; the workspace’s `data/store.json` was not manually changed.

## Scope and design decisions

- Kept the existing dark-first Inkverse identity and the cinematic landing page; the workspace, public pages and dialogs share a centralized responsive visual system in `src/workspace.css`.
- Added a grouped navigation hierarchy (`WORKSPACE`, `CREATE`, `PERSONAL`), a skip link, keyboard focus indicators, explicit accessible labels and a mobile navigation dialog. The mobile sidebar includes a story-branch switcher; the main shell becomes inert while navigation is open.
- Improved overview onboarding, recent chapters and continue-writing actions; added chapter-specific character state history, clearer filters, semantic timeline and knowledge-matrix markup, and explicit branch confirmations.
- Improved mobile graph inspection and relationship-label density, mobile writing/chapter selection, scrollable Secrets matrix, mobile navigation/branch switching and mobile-friendly suggestions. The desktop graph retains its relationship labels.
- Added opt-in light-theme contrast rules for navigation, cards, graph, writing, secrets, dialogs and public routes. The landing page retains its own visual identity in either theme.
- Lazy-loaded workspace routes and dialogs. Shared UI controls now use explicit button types, accessible loading/progress states, focus trapping/restoration, scroll locking and inert backgrounds for dialogs.
- No new backend dependencies or API changes were introduced. `axe-core` is a development-only dependency for reproducible accessibility checks.

## Findings and resolutions

| Finding | Resolution | Primary paths |
| --- | --- | --- |
| Navigation badges and search shortcut text contaminated accessible names; Kael’s graph role was part of a focusable group. | Removed redundant navigation labels, named search explicitly, marked decorative avatar images/shortcut text appropriately, and moved Kael’s role to a separate `aria-hidden` sibling. | `src/App.tsx`, `src/Graph.tsx`, `src/ui.tsx` |
| Progress and media indicators were unnamed; fields could lack explicit labels; dialogs did not reliably restore focus or isolate the background. | Added accessible progress/media names, linked field IDs/hints/errors, a portal-based focus trap, nested modal stack, scroll lock, inert shells and focus restoration. | `src/ui.tsx`, `src/Modals.tsx` |
| Mobile navigation lacked dialog semantics and could leave its background active; mobile branch switching was not available from the sidebar. | Added a mobile dialog, focus trap/Escape handling, main-shell inertness and a branch switcher with active/archived-current options. Regression covers switching away and back. | `src/App.tsx`, `src/workspace.css`, `scripts/smoke.mjs` |
| The knowledge matrix overflowed the page at 1024, 768, 390 and 360 pixels. | Made the card/scroll region constrain overflow, preserved a sticky first column and added a mobile swipe hint and full accessible character column names. | `src/Secrets.tsx`, `src/workspace.css` |
| Mobile graph inspection had duplicated accessible names; relationship labels crowded the graph. | Marked avatar wrappers decorative, labeled inspect explicitly, and limited mobile relationship labels to three for the selected entity. | `src/Graph.tsx`, `src/ui.tsx` |
| Light mode had low-contrast text, dark table headers, and unreadable active character-dialog tabs. | Added scoped light colors/backgrounds for shared controls, graph, writing, secrets, state history and modal tabs; verified both theme routes and interactive states. | `src/workspace.css` |
| The landing emitted a React `fetchPriority` DOM warning; baseline accessibility found low-contrast supporting copy. | Used React 18-compatible `fetchpriority`; raised supporting-copy contrast without changing the landing artwork or composition. | `src/Landing.tsx`, `src/workspace.css` |
| Journal could remain in loading state when opened directly with accounts disabled. | Fixed the direct-route loading condition while retaining account-mode privacy. | `src/App.tsx` |

## Verification

| Check | Result |
| --- | --- |
| TypeScript | `npm run typecheck` passed. |
| Backend and platform regressions | `npm test`: 32/32 passed, including account privacy, journal consent, reader scoping, manuscript versions/exports, graph/branch behavior and security regressions. |
| Production build | `npm run build` passed. Vite emitted separate route/dialog chunks and lazy Three.js chunks. |
| Browser workflows | `npm run test:ui` passed. It covers landing/WebGL, navigation, modal focus/restore/scroll lock, search autofocus, state history, mobile chapter switching, keyboard matrix scroll, mobile graph touch/inspect, branch switching/merge confirmation, visual edit/delete, journal, writing autosave and reduced motion. |
| Dark responsive QA | 14 routes × 6 widths (1440, 1280, 1024, 768, 390, 360): 84 route reports/scans. |
| Light responsive QA | The same 14 routes at 1440 and 390: 28 route reports/scans. |
| Interactive accessibility | Desktop character identity/state and mobile navigation/branch menu in both themes: 8 additional axe scans. |
| Combined QA | 112 route reports, 120 axe scans, 56 screenshots, zero axe violations, zero layout issues, zero browser errors and zero browser warnings. |
| Baseline comparison | The original capture had 28 route reports/scans, 33 axe rule violations across 136 affected nodes, and one React DOM warning. The current scan has no reported violations or warnings. Baseline screenshots were retained separately. |
| Whitespace | `git diff --check` passed. |

QA checks `wcag2a`, `wcag2aa`, `wcag21a` and `wcag21aa` with axe, plus page/control overflow, broken images and browser errors/warnings. This is automated and targeted manual/keyboard verification, not a WCAG certification or a substitute for assistive-technology testing. The 120 scans cover the listed routes/states; other dynamic dialogs and user-created content are not exhaustively scanned. The light theme is checked at desktop and mobile widths, not every intermediate width.

## Evidence and reproduction

- `artifacts/redesign/before/`: original 28 route screenshots and `results.json` (ignored by Git).
- `artifacts/redesign/after/`: 56 route screenshots and `results.json` (ignored by Git). Light screenshots use the `light-` prefix. The JSON includes theme, width, route and violation details.
- `scripts/design-qa.mjs`: responsive capture, layout checks and axe scans; `npm run test:design` runs it, with `-- --light-only` or `-- --dark-only` for a single theme.
- `scripts/smoke.mjs`: end-to-end workflows, mobile touch/keyboard regressions and focus assertions.
- `README.md`: local, production and test commands.

The preview runs on port `5173` with an isolated temporary store. No deployment was performed. Vercel is connected but off; it must be enabled before use. Live AI/SMTP and external deployment behavior were not verified and are outside this UI redesign; see the master audit for those limitations.
