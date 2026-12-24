# Inkverse AI — security and QA audit report

Continuation: [Master development audit and feature status](MASTER_AUDIT.md).

Date: 2026-12-23

Branch: `arena/54e270da-inkverse-ai`

Base commit: `cb27817996c8e3df913b42ed19e3aae30c1179f9`

Previous implementation commit: `affe854`

## Summary

The audit covered the full Express API, JSON store, narrative/roleplay engine, branch model, React views and dialogs, graph interactions, responsive CSS, package scripts, and CI. The existing design and workflows were retained. No npm dependencies were added. The application remains open by default for local development; protected deployments can configure workspace or project-scoped bearer tokens.

## Bug register

| ID | Original problem / cause | Fix | Exact paths | Verification / status |
| --- | --- | --- | --- | --- |
| SEC-01 | The API had no authentication or project authorization; any caller could list, export, or modify all stories. | Optional administrator token and project-scoped tokens; filtered lists; 401/403/404 boundaries; same-origin checks; browser token prompt and authenticated export. | `server/security.js`, `server/index.js`, `src/api.ts`, `src/App.tsx`, `src/Branches.tsx`, `src/Graph.tsx`, `src/Modals.tsx`, `.env.example`, `README.md` | **Pass** — unauthenticated, wrong-token, cross-project read/write/export, and scoped creation tests in `tests/security.test.js`. |
| SEC-02 | Routes coerced values, accepted invalid IDs/enums/arrays, and could silently ignore malformed writes. Asset URLs accepted arbitrary `data:image/` strings. | Route schemas validate types, lengths, IDs, references, enums, arrays, chapter/state values, and knowledge maps; 3 MB request limit; image MIME/magic/size checks and safe local paths. | `server/validation.js`, `server/index.js`, `src/Secrets.tsx`, `src/Extras.tsx` | **Pass** — malformed requests across every write family, invalid IDs, cross-branch references, oversized JSON, and unsafe image tests. |
| SEC-03 | Error middleware returned raw error messages; provider failures could expose details; provider responses and redirects were unbounded. | Generic production 500/parser errors; safe 400/404 messages; no raw provider errors; redirect blocking; 25-second default timeout; 1 MB response cap; output key redaction. | `server/security.js`, `server/engine.js`, `server/index.js`, `tests/security.test.js` | **Pass** — malformed JSON, 500 sanitization, provider key redaction, timeout fallback, and mock-provider tests. |
| SEC-04 | AI endpoints had no rate, concurrency, or duplicate protection. | Per-token/IP rate window, per-client and global concurrency, duplicate detection for effective branch and normalized inputs, 409/429 responses and retry headers. | `server/security.js`, `server/validation.js`, `server/index.js`, `tests/security.test.js` | **Pass** — concurrent duplicate and distinct requests, cooldown, rate exhaustion, and timeout tests. |
| SEC-05 | Generation sent all secret descriptions to the provider; roleplay sent full character objects and could echo unknown facts. | POV/chapter-aware knowledge; unknown facts removed from provider context and plan; prompt/output redaction; safe character context; known/suspected behavior remains distinct. | `server/knowledge.js`, `server/engine.js`, `server/branches.js`, `tests/security.test.js` | **Pass** — local and mocked-provider tests for unknown titles, descriptions, numeric facts, and provider context. Arbitrary paraphrase detection remains heuristic. |
| DATA-01 | Deleting or unlinking assets left stale avatars; deleting entities left dangling references; deleting a secret could delete a linked non-secret object. | Clear or fall back matching avatars, unlink old entities, clean event/relationship/asset/knowledge references, preserve linked non-secret entities, and back up before destructive writes. | `server/index.js`, `server/store.js`, `src/Extras.tsx`, `src/Modals.tsx`, `src/Secrets.tsx`, `src/Timeline.tsx`, `tests/api.test.js` | **Pass** — asset unlink/delete/relink, backup, entity cleanup, and linked object preservation tests; browser upload/delete. |
| DATA-02 | Graph drag handlers were SVG-only, used stale React positions, and reset did not restore persisted defaults. | Pointer capture/release, outside and cancel handling, latest coordinates in a ref, zoom-aware coordinates, persisted defaults, atomic reset endpoint, and branch-scoped reset. | `server/graph.js`, `server/index.js`, `server/store.js`, `server/seed.js`, `src/Graph.tsx`, `src/types.ts`, `src/styles.css`, `tests/api.test.js`, `scripts/smoke.mjs` | **Pass** — API persistence/reset; desktop outside drag and cancel; mobile touch drag/reset; reload verification. |
| DATA-03 | Forks retained future revelation timestamps; merge could duplicate ideas; branch switching could reuse editor state and lose unsaved drafts. | Forks clear future knowledge and preserve chronological history; merge is idempotent; promotion preserves backup naming; branch-keyed views and session drafts prevent cross-branch state leakage. | `server/branches.js`, `server/seed.js`, `server/index.js`, `src/App.tsx`, `src/Branches.tsx`, `src/Writing.tsx`, `tests/api.test.js`, `scripts/smoke.mjs` | **Pass** — fork isolation, comparison, duplicate merge, archive/restore, promotion backup, branch switching, and unsaved draft restoration. |
| COMP-01 | `npm start` used Unix-only environment assignment; test glob and browser setup relied on shell/Unix paths. | Cross-platform Node production launcher; Node’s native test discovery; portable browser helper with Playwright on Windows and bundled Chromium fallback on Linux. | `server/start.js`, `package.json`, `scripts/browser.mjs`, `scripts/smoke.mjs`, `tests/start.test.js`, `README.md` | **Pass** — `npm start` tested locally and on GitHub’s Windows runner; Windows and Linux browser suites passed. |
| QA-01 | No CI workflow and limited regression coverage. | Ubuntu and Windows workflow for PRs and QA/Arena pushes; expanded Node and Playwright tests; isolated temporary stores; screenshots as ignored artifacts. | `.github/workflows/qa.yml`, `tests/api.test.js`, `tests/security.test.js`, `tests/start.test.js`, `scripts/smoke.mjs`, `scripts/browser.mjs` | **Pass** — GitHub Actions run `51531806540` passed all steps on Ubuntu and Windows. |

## Verification

| Check | Result | Evidence |
| --- | --- | --- |
| Baseline | **Pass** | Original suite: 16/16; `npm ci`, typecheck, and build passed before changes. |
| Clean dependency install | **Pass** | `npm ci`: 165 packages, 0 vulnerabilities. No dependency was added or changed. |
| Typecheck | **Pass** | `npm run typecheck`. |
| Node tests | **Pass** | `npm test`: 26/26, including API, engine, security, and startup tests. |
| Production build | **Pass** | `npm run build`: Vite production output generated successfully. |
| Production start | **Pass** | `npm start` tested in `tests/start.test.js`; health endpoint returned 200. Also passed on Windows CI. |
| Playwright | **Pass** | `npm run test:ui`: all 10 views at 1366×768, 768×1024, and 390×844; no overflow/broken images; navigation, dialogs, forms, graph capture/cancel/reset, touch drag, asset upload/delete, roleplay canon, branch merge, and unsaved draft isolation. Browser errors: `[]`. |
| GitHub Actions | **Pass** | [Run 51531806540](https://github.com/keyzen44/INKVERSE-AI/actions/runs/51531806540): Ubuntu and Windows jobs passed install, typecheck, tests, build, Chromium setup, and browser suite. |
| Git diff | **Pass** | `git diff --check` clean. |
| Live OpenAI provider | **Not verified** | No provider key was configured. A local mock verified request context, output filtering, timeout, and key redaction. |
| Deployment | **Not verified** | No deployment was requested or performed. |

## Windows commands

```powershell
npm ci
npm run dev
npm run typecheck
npm test
npm run build
npm start
npx playwright install chromium
npm run test:ui
```

`npm start` no longer relies on Unix shell syntax. The Windows CI job executed the same install/typecheck/test/build/browser commands successfully.

## Files and dependencies

- Backend: `server/index.js`, `server/store.js`, `server/seed.js`, `server/engine.js`, `server/security.js`, `server/validation.js`, `server/knowledge.js`, `server/branches.js`, `server/graph.js`, `server/start.js`.
- Frontend: `src/App.tsx`, `src/Graph.tsx`, `src/Branches.tsx`, `src/Writing.tsx`, `src/Lab.tsx`, `src/Extras.tsx`, `src/Modals.tsx`, `src/Secrets.tsx`, `src/Timeline.tsx`, `src/api.ts`, `src/types.ts`, `src/styles.css`.
- Tests/CI: `tests/api.test.js`, `tests/security.test.js`, `tests/start.test.js`, `scripts/browser.mjs`, `scripts/smoke.mjs`, `.github/workflows/qa.yml`.
- Documentation/config: `README.md`, `.env.example`, `package.json`.
- Dependencies: none added or removed; `package-lock.json` unchanged. Existing Playwright and bundled Chromium dependencies are reused.

## Remaining risks and scope notes

- Authentication is opt-in for local development. Set `INKVERSE_API_TOKEN` or `INKVERSE_PROJECT_TOKENS` before public exposure; `INKVERSE_PUBLIC=true` fails closed without credentials. This is project-scoped access, not a multi-user account system or multi-tenant database.
- Secret detection is conservative but heuristic; arbitrary provider paraphrases cannot be guaranteed without a model-specific policy layer and manual writer review.
- The JSON store is single-process and uses a latest-state `.bak` backup before destructive operations. It is not a replacement for external backups or a multi-user database.
- The requested `qa/bug-fixes` ref was not created or switched to because Arena fixes this session to `arena/54e270da-inkverse-ai`. The workflow covers both `qa/bug-fixes` and `arena/**`.
- The earlier PR #1 was reported merged remotely. The QA commits were pushed to the fixed Arena branch; no new PR was opened for this audit.

## Git commits

- `d4c5b21c1cd8a7896e5a00cfd53a09129c832889` — `Harden API security and add QA regressions` (implementation and tests; pushed).
- `ba88b6682434e219f01ee3dee710686cd92415f5` — `Update QA workflow actions to Node 24 releases` (pushed; verified by run `51531806540`).
