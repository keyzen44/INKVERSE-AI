# INKVERSE AI — verified audit addendum (2026-12-26)

This pass started from PR #34 (`fix/reader-library-errors-2026`, commit
`75fec5f`) and re-ran the repository checks before changing code. It is an
addendum to the existing audits (`BUG_REPORT.md`, `SECURITY_AUDIT.md`,
`REPOSITORY_AUDIT.md`), not a claim that every external service is available.

## Verified stack

| Layer | Verified implementation |
|---|---|
| Frontend | React 18.3, TypeScript 5.7, Vite 6; hash navigation + lazy route components; React context for workspace state |
| Backend | Node 22, Express 4.21, `server/index.js` route composition |
| Persistence | JSON `Store` by default; optional PostgreSQL (`pg`) backend; PGlite used by database tests |
| Auth | Account sessions in `server/accounts.js`; scrypt password hashes; HttpOnly cookies; optional API/project tokens |
| Security | Central middleware, per-identity AI guard, production CSP, request/body validation, rate limits, ownership checks |
| Files | Local upload storage or S3-compatible storage (`server/storage.js`) |
| AI | Local engines, OpenAI-compatible text, Ollama, OpenAI images, ComfyUI — no silent fake success |
| Tests | `node:test` unit/integration suites plus Playwright/axe browser suites |
| CI | `.github/workflows/qa.yml` (Linux + Windows: typecheck, tests, build, browser suites) |
| Deployment | Docker/Compose + Caddy; a static-only Vercel deployment cannot serve `/api` |

## Architecture map

```
React views (src/*.tsx)
  -> src/api.ts (same-origin /api or VITE_API_BASE_URL)
  -> src/modules/* (client helpers)
  -> Express route modules (server/*.js)
  -> security + validation + request context
  -> Store (JSON or PostgreSQL adapter)
  -> local/S3 files, AI providers, mail/jobs
```

Reader-specific path:

```
Reader.tsx / ReaderUniverse.tsx
  -> parseReaderCatalog / parseReaderDiscovery / parseReaderFollowing
  -> GET /api/reader, /api/reader/discover, /api/reader/following
  -> server/reader.js, server/reader-universe.js
  -> Store novels, publication visibility, public chapters, community/reading data
```

## PR #34 review

PR #34 added an unused `src/readerCatalog.ts` validator with the right intent:
a 2xx response with a malformed body must surface an error instead of being
rendered as an empty catalogue. It was not sufficient on its own:

- it was not imported anywhere, so the defect remained;
- it validated only `items`/`total`, not page/limit or item identity;
- it did not validate discovery, following, categories or authors;
- it had no tests.

The implementation in this branch retains the idea and replaces it with typed
runtime validation for the catalogue, discovery and following payloads, wired
into the actual page and covered by unit and browser tests. PR #34 itself was
not merged.

## Confirmed defects fixed in this pass

| ID | Severity | Feature | Root cause | Fix | Regression test |
|---|---|---|---|---|---|
| R-01 | P1 | Public Library | 2xx payloads with missing/malformed fields reached `.map`/`.slice`, producing a blank boundary or a misleading empty state | `parseReaderCatalog` validates items/total/page/limit before state updates | `tests/reader-catalog.test.js`; malformed-catalog UI check |
| R-02 | P1 | Discover Stories | discovery/following had no runtime schema guard | `parseReaderDiscovery` / `parseReaderFollowing`; contained error + retry | unit tests; malformed-discovery UI check |
| R-03 | P2 | Discover Stories | an unmounted/stale discovery request could still write state | incrementing request id + effect cleanup | browser suite (no page/console errors) |
| R-04 | P2 | Story cards | broken community cover URLs rendered as broken images | `onError` fallback to `/assets/cover.jpg` on list, discovery and detail covers | reader browser suite |
| R-05 | P2 | Story detail | `book.warnings.map` assumed the field always existed | safe array fallback | typecheck + detail journey |

The public-library state handling fixed previously (single error, retry,
debounce/abort, page clamping, server page size, dynamic genres, honest
empty/error separation) remains covered by `scripts/reader-library-ui.mjs`.

## Verification actually run

| Command | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm run build` | pass |
| `node --test --test-force-exit tests/reader-catalog.test.js` | 5/5 pass |
| `npm test` | 240 tests, 240 pass, 0 fail |
| `npm run test:ui` | pass (all suites, including 27 reader-library checks) |
| `npm run test:originals:ui` | 10 story details/final chapters; 5 axe scans; 0 browser errors |
| `npm run validate:originals` | 10 originals, 84,070 words |
| `npm run perf:audit` | pass; page errors `[]`; measurements recorded as software-GL smoke data |
| `npm run perf:db` | pass; PGlite migrations 10; 100-chapter save 199 ms; indexed query p95 7 ms |
| `npm audit --json` | 0 vulnerabilities (258 dependencies) |

The full UI suite passed in one run; an earlier run before these changes had a
one-off `publishing-ui.mjs` timeout that passed standalone and on the later
full run. No test was modified to hide that failure.

## Security and data notes

- No authentication, authorization, public-read allowlist, rate limit or
  ownership check was weakened.
- No production data or Vercel project settings were changed.
- The validator only rejects unusable payloads; it does not fabricate stories
  or change publication visibility.
- The reader still excludes private/unlisted stories and public stories with
  no live chapter or manga.

## Deployment status (not deployed by this pass)

The repository's supported topology is the Node server serving `dist/` and
`/api` together (Docker/Compose). A static Vercel build has no API and will
show the intentional "server is not reachable" state. The Vercel connector
returned `Access denied` for the project listing, so deployment state could
not be verified through the connector; no deployment was attempted. Production
deployment still requires explicit authorization.

## Remaining verification limits

- Live PostgreSQL, S3/MinIO, SMTP and AI provider endpoints were not available;
  their local/PGlite equivalents and ownership/error tests passed.
- Docker is not installed in this sandbox, so the image build was not executed.
- Real-GPU FPS was not measured (software WebGL only).
- A static Vercel deployment remains non-functional without an API proxy or a
  separately hosted backend.
