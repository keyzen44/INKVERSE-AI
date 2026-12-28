# INKVERSE-AI Functional Audit — 3D Studios, Authentication and Persistence

**Audit date:** 2026-12-28  
**Repository:** `keyzen44/INKVERSE-AI`  
**Reviewed base:** `main`  
**Working branch:** `audit/3d-functional-audit-2026-12-28`  
**Scope:** Source and automated-test review. This is not a claim of a completed manual browser test on the deployed Vercel site.

## Executive result

The repository has substantial 3D implementation: all three studios create real Three.js renderers, use resize observers, provide WebGL context-loss handling, and share disposal/performance helpers. The key weakness is verification coverage: the current browser suite does not navigate to the three dedicated 3D routes. Passing typecheck, unit/API tests and a production build therefore does not prove the 3D user journeys work.

The source review also identified concrete defects in the 3D Character Creator and persistence/authentication paths. These should be fixed on this branch and covered by regression tests before any production promotion.

## Findings

### P1 — 3D Character Creator crashes when a story has no characters

**Evidence:** `src/CharacterStudio.tsx` derives `character` from the selected character or first character, but does not provide an empty-state guard before rendering. The JSX dereferences `character.id` in the character selector and `character.name` in the preview accessibility label and profile copy. A newly created story with no Character entity can therefore crash when opening the 3D character creator.

**Required fix:** Add a clear first-run empty state with a direct action to create a character, and ensure no character-dependent effect or action dereferences an absent character.

### P2 — Restoring a character version does not reliably restore accessories

**Evidence:** `saveDesign(extra, ...)` spreads `extra` into the payload and then unconditionally overwrites `accessories` with `paramsRef.current.accessories`. `restoreVersion(version)` calls `saveDesign(fields, ...)`, so the accessory list from the selected historical version is discarded.

**Required fix:** Preserve the accessory list supplied by the version being restored, falling back to the current parameter list only when no override is supplied. Add a regression test where two versions have different accessories.

### P1 — Dedicated 3D browser journeys are missing from the standard UI suite

**Evidence:** `package.json` runs `scripts/character-ui.mjs` and `scripts/world-ui.mjs` as part of `test:ui`. Those scripts navigate to `#lab` (Character lab) and `#world` (World bible). The dedicated routes are `#characters3d`, `#worlds3d`, and `#scenes3d`; no dedicated end-to-end browser suite for those three routes is included in the current `test:ui` command. `tests/studio3d.test.js` covers API behaviour, not the browser rendering and interaction flows.

**Required fix:** Add dedicated Playwright coverage for each 3D route. At minimum test first-run state, canvas/WebGL availability, create/load, key controls, save/reload persistence, error feedback, mobile layout, and browser console/page errors.

### P2 — Scene Composer first-run experience is too dependent on template discovery

**Evidence:** When no scenes exist, the component leaves `draft` null and displays a blank scene viewport with an overlay. Creation depends on templates loading and the user selecting one before `Compose scene` becomes enabled. The select has a placeholder but there is no explicit loading, no-template, or template-load-failure state.

**Required fix:** Distinguish loading, no templates, template request failure, and ready states. Provide a retry or actionable recovery message when templates cannot be loaded. Keep the empty scene visually intentional rather than presenting an apparently broken editor.

### P2 — World Builder needs a first-run journey test

**Evidence:** The component loads existing worlds and leaves `world` unset when the list is empty. The UI does provide a “New world name” field and “Create world” action, so this is not by itself a defect. However, there is no dedicated browser test proving create → load → edit terrain → save → reload.

**Required fix:** Include this flow in the missing 3D browser suite and verify terrain/settings survive a reload.

### P1 — Serverless PostgreSQL write failures can be swallowed after the debounce fires

**Evidence:** `server/postgres.js`, `PostgresBackend.scheduleSave()`, assigns a promise chain ending in `.catch(error => logger.error(...))`. That catch converts a failed upsert into a fulfilled promise. If the debounce timer has already fired before `flush()` runs, `flush()` awaits the fulfilled chain and cannot surface the failed write. This conflicts with the stated guarantee in `server/runtime.js` that a failed persistence flush returns a retryable 503 rather than confirming a lost write.

**Required fix:** Retain the failed persistence state (or rethrow from the chain) so the response middleware can fail closed. Add a test that forces a debounced PostgreSQL upsert to fail before response-end/flush and asserts the request cannot return a successful confirmation.

### P1 — Required email verification can be bypassed by the registration session

**Evidence:** In `server/accounts.js`, registration creates a session immediately after issuing the verification token. The `INKVERSE_REQUIRE_VERIFIED=true` check is applied in the login handler, but not before the registration handler calls `createSession()`. A newly registered, unverified user can therefore receive an authenticated session even when verified email is configured as a sign-in requirement.

**Required fix:** When verification is required, do not issue an authenticated session until the email is verified. Return a clear pending-verification state and test that protected endpoints reject the unverified registration session.

### P1 — Whole-document PostgreSQL writes remain last-write-wins across Vercel instances

**Evidence:** `server/postgres.js` upserts the complete `inkverse_store.data` JSONB document by replacing the single row. There is no document revision predicate or compare-and-swap in that upsert. `docs/VERCEL_DEPLOYMENT.md` already documents the multi-instance last-write-wins boundary.

**Required fix:** Before multi-author or concurrent public use, add optimistic document versioning/locking or move high-contention records to independently updated relational rows. Until then, describe the deployment as suitable only for low-traffic/single-workspace use and test concurrent update behaviour.

### P2 — Account and AI throttling are process-local

**Evidence:** Account request/failure budgets in `server/accounts.js` and AI request/concurrency budgets in `server/security.js` use in-memory Maps/Sets. On a serverless deployment, independent function instances do not share these counters.

**Required fix:** Treat current throttling as per-instance protection, not a global abuse-control guarantee. For public multi-instance use, move limits to a shared store or edge-level rate limiter. Keep secrets and user data out of rate-limit keys/logs.

## Positive controls to preserve

- The three 3D pages use the shared renderer setup and explicit GPU resource disposal.
- The 3D pages observe viewport resizing and include WebGL context-loss handling.
- Character model uploads have a chunked path for larger files and keep procedural figures available as a fallback.
- Account passwords use scrypt with per-user salts and timing-safe comparison.
- Session tokens are random, stored hashed server-side, and sent in HttpOnly cookies.
- Cross-origin write requests are rejected by the security middleware.
- Vercel demo mode is explicitly labelled as browser-backed and non-durable; it does not pretend to provide cloud persistence.
- PostgreSQL-backed writes are flushed before response completion in the serverless middleware when the backend reports a failure.

## Verification status

The latest GitHub QA workflow observed during this review had completed `npm run typecheck`, `npm test`, and `npm run build` successfully on Windows and Linux. Browser-suite steps were still in progress at the time of this snapshot. No independent local Playwright run or live Vercel deployment test was performed in this review.

## Recommended implementation order

1. Fix the Character Creator empty-character crash and version accessory restore.
2. Fix PostgreSQL debounced-write error propagation and add the failing-upsert regression test.
3. Enforce required email verification at registration and add an unverified-session test.
4. Add browser end-to-end coverage for `#characters3d`, `#worlds3d`, and `#scenes3d`.
5. Improve Scene Composer first-run/loading/error states.
6. Add concurrency protection before promoting a multi-author deployment.
