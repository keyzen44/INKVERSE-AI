# INKVERSE-AI — Live Site QA and Bug-Fix Report

**Target:** <https://inkverse-ai.vercel.app/>

**Repository:** `keyzen44/INKVERSE-AI` (`main` at `f9d231d`, PR #31 merged)

**QA branch:** `arena/973128f2-inkverse-ai`

**Session date:** 2026-12-26 (workspace clock)

---

## 0. Access, method, and what was actually tested

This report follows one rule strictly: **observed is labelled observed; untested is labelled untested.**

### Live site access

The sandbox cannot open a real browser to the live host. Both of these were attempted and failed:

- `curl -I https://inkverse-ai.vercel.app/` → `OpenSSL SSL_connect: SSL_ERROR_SYSCALL`
- Playwright `page.goto('https://inkverse-ai.vercel.app/')` → `net::ERR_CONNECTION_CLOSED`

The live site **was** reachable through the read-only page tool, and API status codes were confirmed through a public read-only text proxy. That gives reliable evidence for page rendering and HTTP status, but **not** for:

- browser console output or uncaught page errors on the live host,
- live network waterfalls, timings, caching or Core Web Vitals,
- live keyboard/touch/3D interaction,
- live accessibility scans,
- live responsive layout at specific viewport sizes,
- live cookies, session refresh/logout, or authorization attempts.

A Vercel integration token is connected but limited: `get_authenticated_user` succeeds (`positivelyallies-7833`, team `team_aZxAnfJeywtOcbIeGGZgeNaH`, `limited: true`), while `get_project` and `list_projects` return **“Access denied. Your token may not have the required permissions.”** The Vercel project settings therefore could not be inspected directly.

### Functional substitute environment

To test the application code that is in this repository, a production build was served by the real Node server on local port 4173 with an isolated copy of the QA data store. A seeded QA account was used; its credentials are deliberately not reproduced in this document. This is a **substitute**, not the live Vercel deployment. Every local result below is labelled as such.

### Scope of the repository review

The repository was inspected before any change: build scripts, Vite configuration, the Express route table, `src/api.ts`, all direct `fetch('/api…')` call sites, the account/reader/dashboard error paths, deployment descriptors, and the production test suites. No production deployment or production data was modified.

---

## 1. Executive summary

**The live Vercel deployment is frontend-only. Its API does not exist on that host.**

Every `/api/*` URL on `https://inkverse-ai.vercel.app/` returns Vercel’s **HTML 404 page**, not Inkverse JSON. The landing page and static assets deploy correctly; the workspace, accounts, reader, journal, and all data-backed views cannot work because there is no server behind them.

Observed on the live host:

| Request | Result |
|---|---|
| `GET /` | **200**, full landing page renders |
| `GET /api/health` | **404 `NOT_FOUND`** (Vercel HTML) |
| `GET /api/options` | **404 `NOT_FOUND`** |
| `GET /api/account/status` | **404 `NOT_FOUND`** |
| `GET /api/account/login` | **404 `NOT_FOUND`** |
| `GET /api/novels` | **404 `NOT_FOUND`** |
| `GET /api/reader/stories?page=1` | **404 `NOT_FOUND`** |

This is not an application crash. It is a deployment-topology fault: `npm run build` emits static `dist/`, but the API is an Express application (`server/index.js`). The repository contains no `vercel.json`, no `api/` serverless functions, and no `/api` rewrite. A static Vercel project has nothing to execute or forward those routes to.

The live symptoms follow exactly from that:

- `#account` → *“Accounts are disabled in this local workspace…”* (the status request failed and the old code swallowed the failure, leaving `enabled: false`).
- `#reader` → *“Something went wrong. Please try again.”* twice, then *“No stories found / 0 stories.”*
- `#dashboard` → *“Your dashboard could not load.”*
- Every workspace route (`#overview`, `#writing`, `#graph`, … `#animatic`) → brand emblem + *“Something went wrong. Please try again.”*
- `#journal` → static form shell renders, but every data call fails.

The code fixes in this branch make the failure honest and make a frontend/API split deployable, but **they cannot make the live URL functional without a deployment change.** The live site remains red until the Node API is deployed behind it (or the Vercel project is proxied to that API). That production change was not made, per the instruction to obtain authorization before changing production.

---

## 2. Root-cause analysis (before changes)

### 2.1 The frontend always calls a relative `/api`

`src/api.ts` originally contained:

```ts
const response = await fetch(`/api${url}`, { ...options, headers: headers(options.headers) });
```

Seven other modules also called `/api` directly (Writing stream, Character Studio, Scene Composer, Asset Library, Rooms EventSource, Writer Studio, Image Studio download). There was no build-time API origin. If the interface is served from a host that does not also run Inkverse, every one of those calls goes to the static host.

### 2.2 The API is an Express app, not static output

`server/index.js` registers `/api/health`, `/api/account/*`, `/api/novels`, `/api/reader`, `/api/journal`, generation/SSE routes, uploads, and the rest of the workspace. It is started by `npm start` / `node server/index.js` and also serves `dist/`. `package.json`'s `build` script is only `vite build`.

### 2.3 The repository has no Vercel API topology

Evidence from the checkout:

```text
$ find . -maxdepth 3 \( -name 'vercel.json' -o -name 'vercel.*' -o -name 'api' -o -name 'netlify.toml' \) -not -path './node_modules/*'
./Dockerfile
```

- no `vercel.json`
- no root `api/` directory
- no rewrite/proxy configuration
- only a `Dockerfile` for the supported single-origin deployment

`docs/DEPLOYMENT.md` and `docs/PRODUCTION_DEPLOYMENT.md` describe the Node/Docker topology and never describe Vercel.

### 2.4 The error handling hid the cause

The old API helper parsed **every** response as JSON and fell back to `{}`:

```ts
const data = await response.json().catch(() => ({}));
if (!response.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
```

An HTML 404 therefore became the generic message. The account page then did `.catch(() => {})`, so its initial `{ enabled: false }` state was displayed as a deliberate “local workspace” configuration. The live site was not merely broken; it **misdiagnosed its own deployment**.

### 2.5 What was *not* the cause

- The frontend bundle is deployed and executes (the landing page, hash router, WebGL capability detection, and static assets all work).
- The assets are present (`/assets/landing-*.webp`, `/assets/originals/*.jpg`, `/assets/brand-emblem.png` all resolve).
- The failure is not an `ErrorBoundary` catch; the live strings are route-level API error states, not the boundary fallback (“Something interrupted your workspace.”).

---

## 3. Phase 1 — Authentication

| Check | Live | Local substitute | Evidence / note |
|---|---|---|---|
| Account status / mode detection | **FAIL (blocked)** | PASS | Live `/api/account/status` = 404; local returns account mode |
| Registration | **BLOCKED** | Not re-run with a real new account this session | Live `/api/account/register` host route absent; form exists but cannot submit |
| Login | **BLOCKED** | PASS | Local QA account signed in through `#account`; reached `#dashboard` and all 31 workspace views |
| Session persists across reload | **UNTESTED** | PASS | Local sweep stayed authenticated across navigation; full UI suite exercises reloads |
| Session refresh | **UNTESTED** | Not separately tested this session | No live cookie exists to refresh |
| Logout | **UNTESTED** | Not separately tested this session | UI present; live endpoint 404 |
| Auth redirect loops | **UNTESTED** | No loop observed | Cannot exercise live login |
| Console errors during auth | **NOT OBSERVABLE** | None observed in local sweep | Sandbox cannot attach to live browser |

No credentials were printed, committed, or sent to the live host. No registration/login attempt was made against a 404 endpoint beyond the non-destructive GET evidence above.

---

## 4. Phase 2 — Feature checklist

### 4.1 Live observations (every workspace route was opened)

Legend: **FAIL** = opened and observed the stated failure; **PASS** = opened and observed the feature render/behave; **BLOCKED** = cannot be exercised because its API is missing.

| Feature / route | Live result | What was observed |
|---|---|---|
| Landing `/` | **PASS (static only)** | Hero, five sections, originals, 3D island copy, footer all render |
| Account `#account` | **FAIL** | “Accounts are disabled in this local workspace…” + 3D capability card |
| Reader `#reader` | **FAIL** | Two error blocks, “No stories found”, “0 stories” |
| Dashboard `#dashboard` | **FAIL** | “Your dashboard could not load” |
| Journal `#journal` | **FAIL (partial shell)** | Full form renders, data-layer error banner |
| Overview `#overview` | **FAIL** | Emblem + “Something went wrong” |
| Writing `#writing` | **FAIL** | Same |
| Characters `#characters` | **FAIL** | Same |
| World `#world` | **FAIL** | Same |
| Character lab `#lab` | **FAIL** | Same |
| Community `#community` | **FAIL** | Same |
| AI Studio `#aiStudio` | **FAIL** | Same |
| 3D world builder `#worlds3d` | **FAIL** | Same |
| Story graph `#graph` | **FAIL** | Same |
| Timeline `#timeline` | **FAIL** | Same |
| Branches `#branches` | **FAIL** | Same |
| Plot board `#plot` | **FAIL** | Same |
| Intelligence `#intelligence` | **FAIL** | Same |
| Image Studio `#imageStudio` | **FAIL** | Same |
| Manga Studio `#mangaStudio` | **FAIL** | Same |
| Writing rooms `#rooms` | **FAIL** | Same |
| 3D character creator `#characters3d` | **FAIL** | Same |
| Scene composer `#scenes3d` | **FAIL** | Same |
| 3D timeline `#timeline3d` | **FAIL** | Same |
| 3D asset library `#assets3d` | **FAIL** | Same |
| Relationship network `#network` | **FAIL** | Same |
| Assets `#assets` | **FAIL** | Same |
| Project memory `#memory` | **FAIL** | Same |
| Secrets `#secrets` | **FAIL** | Same |
| Story consistency `#consistency` | **FAIL** | Same |
| Consistency lock `#lock` | **FAIL** | Same |
| Animatic `#animatic` | **FAIL** | Same |

All 32 route shells were opened. The failure is uniform and matches the missing `/api` root cause. No feature can be marked “passed” on the live host except static landing rendering.

### 4.2 Local substitute — all 31 workspace views

A signed-in production-build sweep navigated all views and checked: a route heading, body text, route-loading leftovers, broken images, generic failure strings, and console/page errors.

**Result: 31/31 views clean, 0 broken images, 0 generic failure strings, 0 console/page errors.** Screenshots are in `artifacts/human/*.png` (git-ignored workspace evidence).

Covered views: Dashboard, Overview, Writing, AI Studio, Graph, Timeline, Branches, Plot board, Intelligence, Image Studio, Manga Studio, Rooms, Characters, Character Lab, 3D Character Creator, World Builder, 3D World Builder, Secrets, Consistency, Consistency Lock, Scene Composer, 3D Timeline, Animatic, 3D Asset Library, Relationship Network, Assets, Memory, Journal, Reader, Community, Account.

This is strong regression evidence for the code, **not** evidence that the live Vercel site works.

### 4.3 Specific behaviours not re-exercised in this session

The following are covered by the repository’s existing automated suites (which passed), but were not manually replayed in a live browser because the live API is absent:

- AI generation streaming and cancellation
- uploads (3D models, covers, attachments)
- branch creation/merge/revert
- publication scheduling and reader progress
- journal client-side passphrase encryption
- export formats and downloads
- writing-room realtime events
- deep 3D manipulation (orbit, transform, camera shots, animatic)
- cross-account authorization attempts

---

## 5. Phase 3 — Human UX audit

### What works well (observed live, landing only)

- The landing page has a clear narrative arc: hero → 01 Create → 02 Connect → 03 Write → 04 Visualize → 05 Originals.
- “Every Universe Begins With a Thought.” is legible and distinctive.
- The 3D island is labelled “DRAG TO ORBIT THIS ISLAND”, keeping the 3D identity discoverable rather than decorative-only.
- The originals shelf presents 10 complete stories with covers and genre labels.
- Static artwork, type scale and spacing are coherent at the page level.

### Where the live experience fails a real user

1. **The primary call to action leads to a dead workspace.** A visitor sees a polished landing page, clicks into the workspace, and hits a generic error with no explanation of whether the site is down, gated, or broken.
2. **The account message is factually wrong.** “Accounts are disabled in this local workspace” describes a deliberate local configuration. The actual cause is a missing server.
3. **The reader presents two contradictory states at once:** an error banner *and* “No stories found / 0 stories.” A user cannot tell whether the library is empty or the request failed.
4. **Errors do not offer a route forward.** Only the dashboard has “Try again”; most workspace routes show a dead end.
5. **The 3D identity is invisible in failure states.** Instead of the island/workspace shell, users get an emblem and a sentence. The visual identity is strong when static and absent when it matters.

### Local substitute UX (with a working API)

The signed-in sweep shows the intended experience: coherent headings, no broken images, no generic errors, and the full 3D/2D workspace hierarchy. Screenshots:

- `artifacts/human/overview.png`
- `artifacts/human/writing.png`
- `artifacts/human/dashboard.png`
- `artifacts/human/characters3d.png`
- `artifacts/human/worlds3d.png`
- `artifacts/human/scenes3d.png`
- `artifacts/human/journal.png`
- `artifacts/human/reader.png`
- `artifacts/human/account.png`

**No live screenshots are included.** The sandbox cannot capture the live host, and inventing or recreating one would violate the testing rules.

---

## 6. Phase 4 — Technical testing

| Area | Live | Local substitute / repository | Notes |
|---|---|---|---|
| Console errors | **NOT OBSERVABLE** | 0 in 31-view sweep; full UI suite reports 0 browser errors | Live browser inaccessible |
| Network / API | **FAIL** | PASS | `/api/*` live = HTML 404; local API returns JSON |
| Authorization | **BLOCKED** | Full Node suite 234/234 incl. cross-account tests | No live session exists |
| Persistence | **BLOCKED** | PASS in Node/UI suites; local store persists | Live has no writable API |
| Responsive desktop | **UNTESTED** | PASS at 1366×768; dashboard 390/768; error state 390 | `fetch_page` has no viewport control |
| Responsive mobile | **UNTESTED** | PASS (390 × 844, 768) | Mobile screenshots from local sweep; layout checks passed |
| Performance | **UNTESTED** | Build succeeds; prior performance audit exists | No live browser/timing data |
| Memory leaks | **UNTESTED live** | Existing suites exercise route transitions | No live profiling |
| Accessibility | **UNTESTED live** | 128 axe scans completed, no reported violations; 4 reader + 2 publishing scans | No live DOM scanning |
| Security headers | **UNTESTED live** | Server sets nosniff/referrer/HSTS/CORS rules; tests cover authz | `fetch_page` does not expose headers |
| XSS / injection | **UNTESTED live** | Covered by existing Node/UI suites | No live endpoints to probe |
| Upload limits / file safety | **BLOCKED live** | Tests cover magic bytes, size, ownership | Live upload route absent |
| Secrets exposure | **PASS (review)** | No new secrets added; no credentials logged | `.env.example` contains names only |

**Vercel token limitation:** project/deployment inspection and logs are unavailable because the token lacks the required scope. This is an access limitation, not an application result.

---

## 7. Phase 5 — Severity-ranked bug table

| ID | Feature | Issue | Steps to reproduce | Expected | Actual | Severity | Evidence | Suggested fix | Status |
|---|---|---|---|---|---|---|---|---|---|
| **LIVE-01** | Deployment / all API features | Vercel serves only the static frontend; `/api/*` is Vercel’s HTML 404 | Open `https://inkverse-ai.vercel.app/api/health` (or any workspace route) | JSON health / workspace | `404 NOT_FOUND` HTML; every data view errors | **Critical** | Live `/api/health`, `/api/options`, `/api/account/status`, `/api/account/login`, `/api/novels`, `/api/reader/stories` all 404; landing 200; repo has no Vercel API config | Deploy `server/index.js` behind the frontend (single origin) or add a Vercel `/api/:path*` proxy rewrite to a persistent Node API; see `docs/VERCEL_DEPLOYMENT.md` | **Open — requires production authorization** |
| **LIVE-02** | Account | Missing API is reported as “Accounts are disabled in this local workspace” | Open `/#account` | “Account server unreachable” with a real explanation | Wrong local-mode message | **High** | Live `#account`; `Account.tsx` swallowed `/account/status` failures | Track status error separately and render “Account server unavailable”; disable submit | **Fixed in branch; live pending deploy** |
| **LIVE-03** | All data views | Generic “Something went wrong. Please try again.” hides HTML/non-JSON responses | Open `/#overview`, `/#dashboard`, `/#reader`, any workspace route | Actionable connection error | Generic error, no diagnosis | **High** | 32 live routes; `api.ts` parsed HTML as `{}` | Reject non-JSON with explicit `api_unreachable` message; preserve real JSON server errors | **Fixed in branch; live pending deploy** |
| **LIVE-04** | Reader | Error state and “No stories found / 0 stories” render together | Open `/#reader` | Only the failure state, with retry | Contradictory empty-library + error | **Medium** | Live `#reader` output | Suppress empty state and pagination when `error` is set | **Fixed in branch; live pending deploy** |
| **QA-01** | Frontend deployment | API origin is hardcoded to same-origin `/api`; no way to point at a separate API host | Build frontend for a static host and configure API elsewhere | Build-time `VITE_API_BASE_URL` | All calls go to static host | **Medium** | `src/api.ts` old line 8; 7 direct `/api` fetches | Add `apiUrl()` and `VITE_API_BASE_URL`; route every direct call through it | **Fixed** |
| **QA-02** | Downloads/direct fetches | Some modules bypassed the API helper; a static-host HTML response could be saved as a file | Click a model/image/journal download against a static host | Clear error, no file | HTML page could be downloaded | **Low** | `AssetLibrary`, `CharacterStudio`, `SceneComposer`, `Writing`, `Rooms`, `studio.ts` direct fetches | Use `apiUrl()`; reject HTML on downloads | **Fixed** |
| **QA-03** | Test coverage | Resilience suite did not cover a frontend-only host, the account misdiagnosis, or the reader contradiction | Run old resilience suite against an HTML `/api` response | Tests fail / detect | No such checks | **Low** | `scripts/resilience-ui.mjs` before change | Add 6 regression checks | **Fixed** |

No invented bugs. No unverified item is listed as “passed”.

---

## 8. Phase 6 — Fixes and changed files

### Fix 1 — Make API failures truthful and deployable (`src/api.ts`)

- Adds `apiUrl()`, with optional build-time `VITE_API_BASE_URL`; defaults to `/api`.
- Rejects non-JSON/HTML responses with an explicit `ApiFailure` (`code: 'api_unreachable'`) instead of parsing them as `{}`.
- Converts network failures into the same actionable message.
- Preserves real JSON server errors and HTTP status/code.
- Handles `204 No Content`.
- Rejects HTML on story/file downloads, while still allowing real JSON exports.
- Keeps the existing bearer-token behaviour and same-origin default.

### Fix 2 — Separate “server unreachable” from “accounts disabled” (`src/Account.tsx`)

- Tracks `statusError`; renders “**Account server unavailable.**” with the API explanation.
- Does not render the local-workspace message when the status request failed.
- Disables submit while the status is unknown/unreachable.
- Clears the error after a successful status request.

### Fix 3 — Stop claiming an empty library on a failed read (`src/Reader.tsx`)

- The empty state and pagination only render when there is no error.
- The real API error remains visible.

### Fix 4 — Route every direct API call through the configured origin

Updated `src/Writing.tsx`, `src/AssetLibrary.tsx`, `src/CharacterStudio.tsx`, `src/SceneComposer.tsx`, `src/Rooms.tsx`, and `src/modules/writer/studio.ts`.

### Fix 5 — Deployment documentation

- New `docs/VERCEL_DEPLOYMENT.md`: explains the static-only limitation, the supported single-origin topology, a proxy rewrite example, `VITE_API_BASE_URL`, the account-cookie boundary, a verification command, and a deployment checklist.
- `docs/DEPLOYMENT.md` and `README.md` link to it.
- `.env.example` documents the build-time variable.

### Fix 6 — Regression tests

`scripts/resilience-ui.mjs` now verifies:

1. A static host returning HTML for `/api/health` produces the explicit missing-API message.
2. A retry action is available.
3. The account page reports an unreachable server.
4. It does **not** claim accounts are disabled when the status call failed.
5. A failed reader request shows the API error.
6. It does **not** show “No stories found”.

### Changed files

```text
.env.example
README.md
docs/DEPLOYMENT.md
docs/VERCEL_DEPLOYMENT.md                (new)
docs/LIVE_QA_REPORT_2026-12-26.md        (this report)
scripts/resilience-ui.mjs
src/Account.tsx
src/AssetLibrary.tsx
src/CharacterStudio.tsx
src/Reader.tsx
src/Rooms.tsx
src/SceneComposer.tsx
src/Writing.tsx
src/api.ts
src/modules/writer/studio.ts
src/vite-env.d.ts                        (new)
```

No feature was deleted. No page was redesigned. The 3D views, their visual identity, and their data flows are unchanged except for the shared request helper.

---

## 9. Phase 7 — Retest results

### Live retest

**Not possible for the fixes**: the live site still serves the old bundle and has no API. A branch preview was built by Vercel (`inkverse-ai-git-arena-973128f2-ink-931956-positivelyallies-7833.vercel.app`) and the Vercel check passed, but that preview is protected by Vercel Authentication. Opening it from the sandbox redirects to a Vercel login page, so its UI could not be inspected; it would in any case have the same missing API as production because it deploys the same static output.

The final commit (`931d1ff`) also passed the repository's Linux and Windows CI jobs, which run `typecheck`, `npm test`, `npm run build`, and the full `npm run test:ui` browser suite.

After the API is connected, retest with:

```bash
curl -i https://inkverse-ai.vercel.app/api/health
# must be 200 + JSON, not HTML 404
```

Then sign in at `/#account`, confirm no “accounts are disabled” message, and open `/#reader`, `/#dashboard`, `#overview`, `#writing`, `#journal`, `#characters3d`, `#worlds3d`, `#scenes3d`.

### Local production-build retest

| Gate | Result |
|---|---|
| `npm run typecheck` | **PASS** |
| `npm run build` | **PASS** |
| `npm test` | **PASS — 234/234** |
| `npm run test:ui` | **PASS** — smoke, manga, 128 axe scans, 110/110 interactions, dashboard, studio, character, world, image, manga studio, reader universe, publishing, journal, resilience |
| `scripts/resilience-ui.mjs` | **PASS — 14/14** |
| 31-view signed-in sweep | **PASS — 31/31 clean, 0 console/page errors, 0 broken images** |
| `VITE_API_BASE_URL=https://api.example.test npm run build` | **PASS — URL present in emitted bundle; normal build restored afterward** |

The first full UI run hit a known transient Playwright “element is not stable” click on the chapter dialog. The same `smoke.mjs` passed standalone, and the complete suite passed on rerun. This is recorded as a **flake**, not a fixed feature; it should be watched in CI.

### Static-host simulation

With `/api/health` returning an HTML 404:

- Overview: explicit “The Inkverse server is not reachable from this page. It returned an HTML page instead of JSON (HTTP 404) …” + **Try again**.
- Account: “Account server unavailable.” — no “accounts are disabled” message.
- Reader: explicit API error; no “No stories found”.

---

## 10. Deliverables 1–10

1. **Testing report** — this document.
2. **Authentication report** — §3.
3. **Feature checklist** — §4 (live: 1 static pass, 31 blocked/failed; local: 31/31 clean).
4. **UX audit + screenshots** — §5; local screenshots under `artifacts/human/`; no fabricated live screenshots.
5. **Bugs ranked by severity** — §7.
6. **Root-cause analysis** — §2, written from repository inspection before changes.
7. **Unused/redundant files** — §11.
8. **Fixes and changed files** — §8.
9. **Test/build results** — §9.
10. **Final QA status** — §12.

---

## 11. Unused / redundant file audit

Method: static importer scan of every `src/` and `server/` module, plus grep evidence for each candidate. Dynamic route imports were included. No file was deleted.

| File | Evidence | Assessment |
|---|---|---|
| `src/modules/ai/index.ts` | `grep -R "modules/ai" src` → 0 importers | Unused domain barrel; overlaps direct `api('/providers/*')` calls |
| `src/modules/characters/index.ts` | `grep -R "modules/characters" src` → 0 | Unused; components call `api` directly |
| `src/modules/journal/index.ts` | `grep -R "modules/journal" src` → 0 | Unused; `Journal.tsx` calls `api` directly |
| `src/modules/manga/index.ts` | `grep -R "modules/manga" src` → 0 | Unused |
| `src/modules/publishing/index.ts` | `grep -R "modules/publishing" src` → 0 | Unused |
| `src/modules/reader/index.ts` | `grep -R "modules/reader" src` → 0 | Unused |
| `src/modules/world/index.ts` | `grep -R "modules/world" src` → 0 | Unused |
| `public/assets/originals/brand-logo-source.png` | Not referenced by `src`, `server`, `index.html`, CSS or docs; 389 KB | Source artwork kept as an asset, but does not need to ship in `public/` |
| `scripts/human-*.mjs` (untracked) | One-off QA probes created during this session; not imported or referenced by `package.json` | Not shipped, not committed; contains local test-only credentials — do **not** commit |

**Checked and found genuinely used (do not delete):**

- `src/modules/profile/index.ts` — imported by `Account.tsx`.
- `src/modules/writer/index.ts` and `src/modules/writer/studio.ts` — imported by Dashboard, AiStudio, and studio panels.
- `src/modules/notifications/index.ts` — imported by Dashboard.
- `public/assets/originals/*.jpg` — referenced dynamically by `server/originals/catalog.js` (`/assets/originals/${slug}.jpg`) and `src/Landing.tsx`; filename grep alone gives false positives.
- `public/draco/*` — loaded via `DRACOLoader.setDecoderPath('/draco/')`.
- favicons/apple-touch icon — referenced by `index.html`.

No duplicate component files were found; the 31 views map to distinct route components. Historical phase reports and `docs/HUMAN_QA_REPORT.md` are retained as history, not “redundant” code.

---

## 12. Final QA status

| Area | Status |
|---|---|
| Live landing page | **PASS (static rendering only)** |
| Live authentication | **BLOCKED — API 404** |
| Live workspace features | **FAIL/BLOCKED — API 404** |
| Live reader/journal/dashboard | **FAIL/BLOCKED — API 404** |
| Live 3D features | **BLOCKED — no story data, no API** |
| Live responsive/a11y/performance | **UNTESTED — no interactive live browser** |
| Live console/network | **UNTESTED — no interactive live browser** |
| Local production build | **PASS** |
| Local full test suite | **PASS (234/234; UI suite all green; 14/14 resilience)** |
| Local 31-view signed-in sweep | **PASS (31/31 clean)** |
| Final commit CI (Linux + Windows) | **PASS** |
| Vercel branch preview build | **PASS (Ready), UI inaccessible behind Vercel Authentication** |
| Code-level deployment fix | **IMPLEMENTED, NOT DEPLOYED TO PRODUCTION** |
| Vercel project inspection | **BLOCKED — token lacks scope** |

### Verdict

**The live site does not pass QA.** It is a correctly deployed static landing page with no backend. The repository itself is healthy on the tested production build, and the client now reports the deployment fault accurately, but the live URL will remain broken until the API is deployed and connected.

### Authorization needed

No production deployment, Vercel project setting, or production data was changed. To make the live URL usable, one of these production decisions is needed:

1. Deploy the full Node stack (Docker/Caddy or a Node host) and point the public domain at it; or
2. Authorize a Vercel `/api/:path*` rewrite to a separately hosted Node API (see `docs/VERCEL_DEPLOYMENT.md`); or
3. Keep the Vercel URL as a marketing-only landing page and change its workspace calls to action to a “full experience coming soon” state rather than a dead workspace.
