# Phase 10 - Professional QA and production release

Release candidate report for `arena/973128f2-inkverse-ai`.

Verified on 2026-12-27 in a Linux sandbox: Node `v22.22.3`, 2 CPUs, 4.1 GB RAM,
headless Chromium, temporary JSON stores. No production credentials, provider
keys, Docker daemon, or live SMTP/PostgreSQL/S3 services were available. Those
items are called out as **untested**, not inferred.

## 1. Executive summary

Phase 10 adds no product surface. It closes the remaining security-test gaps,
fixes two issues found while testing, measures the real code, and supplies an
operator deployment kit.

| Area | Result |
| --- | --- |
| Functional regression | **234/234 server tests pass**, 0 skipped |
| Browser/UI | **14 suites pass**; 128 axe scans, 0 violations; 110/110 interactions; 8/8 resilience |
| Security | All 12 required checks now have an executed test; **0 critical/high findings**; 2 issues fixed |
| Performance | Measured on this host; compression cut overview transfer from 2.84 MB to 1.89 MB; 3D graph 60.5 FPS headless |
| Deployment | Production Compose + Caddy + hardened env + backup/restore scripts; **not executed here** (no Docker) |
| Documentation | Installation, production, backup/recovery and local-AI guides added; canonical report is this file |
| Release decision | **Release candidate approved for operator deployment** with the limitations in section 9 |

## 2. Method and environment

Commands that produced the evidence:

```bash
npm run typecheck
npm test
npm run build
npm run test:ui
npm run perf:audit
npm run perf:db
npm audit --omit=dev
```

`npm run test:ui` is the aggregate browser gate: smoke, manga, design/axe,
interactions, dashboard, writing studio, character, world, image, manga studio,
reader universe, publishing, journal and the new resilience suite.

Every server test uses a fresh `INKVERSE_DATA_FILE`; tests that need production
headers spawn with `NODE_ENV=production`. No real endpoint was mocked in the
release QA tests. The one loopback stub is an OpenAI-compatible provider used to
inspect what the server sends to a model provider during a prompt-injection
attempt.

## 3. Functional testing

Every major feature has an executed API and/or browser test. The table maps the
groups to evidence; a pass means the automated path passed in this run, not that
every possible input was exhausted.

| Feature group | What was exercised | Evidence | Result |
| --- | --- | --- | --- |
| Accounts, login, verification, sessions, reset | register/login/logout, hashed sessions, verification, revoke, logout-all, recovery single-use, account delete + blobs | `tests/foundation.test.js`, `tests/platform.test.js`, `tests/hardening.test.js`, `tests/security.test.js`; dashboard/account UI | PASS |
| Dashboard, roles/preferences, activity, profile | role changes as preferences, personalised dashboard, private profile, reading history, journal streak | `tests/foundation.test.js`; `scripts/dashboard-ui.mjs` | PASS |
| Stories, chapters, versions, trash, export | create/update/reorder, revision history/restore, recoverable deletion, PDF/DOCX/EPUB/Markdown/TXT export | `tests/api.test.js`, `tests/writing-studio.test.js`, `tests/platform.test.js`; `scripts/studio-ui.mjs` | PASS |
| Story graph, secrets, timeline, conflicts | entities/relationships, unapproved suggestions, knowledge matrix, events, conflict detection, graph persistence | `tests/api.test.js`, `tests/engine.test.js`; `scripts/interactions.mjs` | PASS |
| Branches | isolated fork, compare, merge selected ideas, archive/restore, promote with backup | `tests/api.test.js`, `tests/engine.test.js` | PASS |
| AI generation, chat, co-author, streaming, providers | local engine, stub provider, streaming SSE, retries, timeouts, usage, provider status, co-author suggestions never auto-applied | `tests/security.test.js`, `tests/upgrade.test.js`, `tests/writing-studio.test.js`, `tests/intelligence.test.js`, `tests/hardening.test.js` | PASS |
| Character lab | identity fields, generated/editable psychology, secret vault, simulation, relationship evolution, visual identity | `tests/character-lab.test.js`; `scripts/character-ui.mjs` | PASS |
| World builder | twelve-field document, location hierarchy, bible, timeline board, continuity guardian, retrieval | `tests/world.test.js`; `scripts/world-ui.mjs` | PASS |
| Writing studio | rich text, autosave/shortcuts, find/replace, scene planning, twelve AI tools, structure generation, history | `tests/writing-studio.test.js`, `tests/release-qa.test.js`; `scripts/studio-ui.mjs`, `scripts/interactions.mjs` | PASS |
| Creative intelligence | twists/what-ifs/endings, foreshadowing, emotional graph, character simulation, dialogue analyzer, critic, context/memory, per-task models, canon guard | `tests/creative-intelligence.test.js`; intelligence checks in `scripts/interactions.mjs` | PASS |
| Image studio and files | offline renderer, workflows, covers, characters, scenes, variations, crops, quotas, retries, uploads, owner privacy | `tests/image-studio.test.js`, `tests/hardening.test.js`, `tests/release-qa.test.js`; `scripts/image-ui.mjs` | PASS |
| Manga studio, manga reader, animatic | analysis, storyboard, panel edits, reorder, illustration, publication, reading, exports, animatic timing | `tests/manga-studio.test.js`, `tests/manga-reader.test.js`, `tests/phase3.test.js`; `scripts/manga-ui.mjs`, `scripts/manga-studio-ui.mjs` | PASS |
| 3D studio, assets, topology | worlds, designs, outfits, scenes, timeline, asset upload/thumbnails, topology, quality profiles, WebGL fallbacks | `tests/studio3d.test.js`, `tests/evolution.test.js`, `tests/evolution2.test.js`, `tests/phaseB.test.js`, `tests/topology.test.js`, `tests/perf3d.test.js`; world/character/scene checks | PASS |
| Reader, publishing, community, notifications | discovery, scheduling, preview tokens, public projections, progress/history/lists, follows, comments, reports, moderation | `tests/reader-universe.test.js`, `tests/originals.test.js`, `tests/platform.test.js`, `tests/hardening.test.js`, `tests/release-qa.test.js`; reader/publishing UI | PASS |
| Journal | private-only access, encryption at rest, client cipher, search/calendar, attachments, consent, export/delete | `tests/journal.test.js`, `tests/platform.test.js`; `scripts/journal-ui.mjs` | PASS |
| Rooms, companion, monetization | invite/accept, roles, companion boundaries, disabled-by-design monetization + sandbox | `tests/completion.test.js`, `tests/phase3.test.js`; room/community checks | PASS |
| Jobs, health, migrations, backup | scheduled publish/prune, readiness, migrations 001-010, mirror transactions, backup/restore round-trip | `tests/hardening.test.js`, `tests/postgres-engine.test.js`; `npm run perf:db` | PASS |

Exact gate results:

- `npm test`: **234 tests, 234 pass, 0 fail, 0 skipped**, 163.2 s (final run).
- `npm run typecheck`: pass.
- `npm run build`: pass, 7.68 s, `dist/` 11.48 MB (final run).
- `npm audit --omit=dev`: **0 vulnerabilities**.
- Route inventory remains **402 unique method+path registrations**, 0 duplicates.

## 4. Security testing

New tests are in `tests/release-qa.test.js`; SQL injection was added to
`tests/postgres-engine.test.js`, which runs the real PostgreSQL parser via
PGlite.

| Required check | Test / evidence | Result |
| --- | --- | --- |
| Authentication vulnerabilities | project-token isolation, unknown/wrong tokens, 401s, account sessions, verification, recovery, logout-all; `tests/security.test.js`, `tests/hardening.test.js` | PASS |
| Authorization failures | cross-account story/entity/chapter/chat/generation/branch writes return 404; role is a preference; `tests/release-qa.test.js`, `tests/security.test.js`, `tests/phaseD.test.js` | PASS |
| IDOR | Alice/Bob matrix across novel, export, publication, chapter, branches, journal and private file; delete denied; Alice's data unchanged; `tests/release-qa.test.js` | PASS |
| SQL injection | hostile title/chapter/entity/comment values stored as literals in real PGlite; `novels`, `chapters`, `comments` still exist with expected counts; `tests/postgres-engine.test.js` | PASS |
| XSS | 12 attack payloads rebuilt from the allowlist; `<img onerror>`/SVG/iframe/math/style/template/`javascript:`/event attributes removed; create, patch, reader chapter and export checked; `tests/release-qa.test.js` | PASS |
| CSRF | `Sec-Fetch-Site: cross-site`, `Origin: null`, attacker `Origin` all 403; allowlisted origin receives CORS headers; OPTIONS 204; SameSite Lax cookies; `tests/release-qa.test.js` | PASS |
| File upload | SVG/base64 traversal/oversize rejection, magic-byte checks, owner-private files, path traversal, S3 signing; `tests/hardening.test.js`, `tests/phaseD.test.js`, `tests/image-studio.test.js` | PASS |
| API abuse | 40-request missing-story burst stays 404; encoded SQL/XSS/traversal/null-byte paths return 400/404 with no stack/path; server still healthy; `tests/release-qa.test.js` | PASS |
| Private data leakage | public reader exposes one published chapter, no unpublished content, secrets, ownerId, email, password or journal data; `tests/release-qa.test.js`, `tests/platform.test.js`, `tests/reader-universe.test.js` | PASS |
| AI prompt injection | injected system-override prose is sent only as untrusted content; provider key/workspace token absent from provider body, response and logs; no chapter/entity write; `tests/release-qa.test.js`; unknown-secret withholding in `tests/security.test.js`, `tests/creative-intelligence.test.js` | PASS |
| Secret leakage | provider key never returned/logged; unknown secrets excluded from character prompts; provider output mentioning a hidden secret discarded; tracked-file secret scan clean; `tests/security.test.js`, `tests/upgrade.test.js`, `tests/creative-intelligence.test.js` | PASS |
| Rate limiting | AI per-identity limit + concurrency + duplicate protection; account login 30/15 min including trust-proxy XFF; provider test 10/min; `tests/security.test.js`, `tests/hardening.test.js` | PASS |
| Headers/transport | CSP, nosniff, Referrer-Policy, HSTS behind HTTPS, API `no-store`, CORS allowlist; `tests/release-qa.test.js`, `tests/security.test.js` | PASS |

### Findings

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| F-01 | Low (defense-in-depth) | `looksLikeHtml` only recognised allowlisted tags, so a payload consisting only of `<img onerror>` bypassed the server-side rebuild. Current React text rendering escaped it, but any future HTML sink would have made it XSS. | **Fixed**: standard tags and attribute-bearing tag-like sequences are normalised while prose such as `<OPEN>` stays text; unit + create/patch/reader/export regression test added. |
| F-02 | Low (performance) | Text responses were uncompressed and hashed assets were revalidated on every load. | **Fixed**: Brotli/gzip compression, one-year immutable caching for hashed assets, `no-cache` SPA shell. |
| F-03 | Medium (operational) | There is no general-purpose API rate limiter outside AI, login and provider-test paths; a reverse proxy/WAF is expected to absorb volumetric abuse. | **Residual**, documented in production guide. |
| F-04 | Low (performance debt) | A 120,000-character chapter save returns a 970,351-byte snapshot because revisions are included; at 30 revisions this can grow toward multi-MB responses. | **Open technical debt**; measured, no API shape change in Phase 10. |
| F-05 | Medium (architecture) | The JSON store and document-backed PostgreSQL model are single-writer; the stack is single-replica. | **Accepted limitation**; production guide forbids multiple app replicas on one volume. |
| F-06 | Low (test infrastructure) | The first Windows CI browser run reported an axe `color-contrast` failure on the 390 px publishing dialog; the same commit passed the Linux run and a Windows rerun. Not reproduced locally. | **Open flake**; do not treat a single Windows contrast failure as a product regression, but investigate if it recurs. No check was skipped or weakened. |

No critical or high-severity issue was found. No test was disabled, skipped, or
replaced with mock application behaviour.

## 5. Performance testing

Artifact: `artifacts/performance/phase10.json` (git-ignored), generated by
`npm run perf:audit`. One run per row; these are local comparative numbers, not
SLOs.

| Measurement | Result |
| --- | --- |
| Server ready | 557 ms |
| `GET /api/health`, n=20 | p50 1.5 ms, p95 8.31 ms, max 41.54 ms |
| 120k-char chapter save, n=8 | p50 24.11 ms, p95 35.93 ms |
| Story snapshot read, n=10 | p50 17.52 ms, p95 20.58 ms |
| Local engine generation, n=6 | p50 2.69 ms, p95 30.89 ms |
| Local creative critic, n=5 | p50 50.93 ms, p95 54.65 ms |
| Readiness endpoint | 1.26 ms |
| Static image 448 KB / 346 KB | 7.2 ms / 3.45 ms over loopback |
| Overview load (fresh browser context, 1440x900) | 1,823.7 ms wall, 1,893,365 encoded bytes, 34 resources |
| Writing studio load | 764.5 ms wall, 1,214,311 encoded bytes, 28 resources |
| Intelligence load | 761.7 ms wall, 1,212,966 encoded bytes, 28 resources |
| 3D story graph | 60.5 FPS (122 frames / 2,016 ms), 2 canvases, headless software GL |
| Build output | 11.48 MB `dist/`; largest raw chunks `draco_decoder` 719 KB (only fetched for compressed models), `es` 440 KB, three core/renderer 394/379 KB |

Compression effect, same host and route definitions, one run before and after:

| Route | Before | After | Change |
| --- | --- | --- | --- |
| Overview | 2,840,197 B | 1,893,365 B | -33.3% |
| Writing studio | 1,561,969 B | 1,214,311 B | -22.3% |
| Intelligence | 1,574,845 B | 1,212,966 B | -23.0% |

The main JS entry went from 230,874 B to 71,415 B with Brotli. Hashed assets
now return `Cache-Control: public, max-age=31536000, immutable`; the SPA shell
returns `no-cache`; API responses keep `no-store`.

Database probe (`npm run perf:db`, PGlite/PostgreSQL WASM in-process, **not a
network PostgreSQL server**):

| Measurement | Result |
| --- | --- |
| Apply migrations 001-010 | 2,570.91 ms (one-time) |
| Save document with 100 chapters + 100 entities | 123.3 ms |
| Load document | 2.88 ms |
| Indexed chapter query, n=50 | p50 0.55 ms, p95 2.87 ms, max 3.38 ms |
| Mirrored chapters | 100 |

Not measured: live server PostgreSQL latency/connection pooling, real OpenAI /
Ollama / ComfyUI latency, real GPU frame rate, sustained concurrent load, soak
testing, and CDN/geographic latency. F-04 is the reason the editor can become
slow on a very large chapter history; it is a real, measured debt, not a
speculative one.

## 6. UI/UX testing

`npm run test:ui` passed all 14 suites. The design suite produced **120 layout
reports** across 15 routes (dark: 1440, 1280, 1024, 768, 390, 360; light: 1440,
390), **128 axe scans**, **0 violations**, **0 browser errors**, **0 warnings**,
and **0 overflow/clipping/broken-image issues**. It also scans the character
identity/state dialogs and the mobile navigation/branch switcher.

- Desktop/tablet/mobile: 1440, 1280, 1024, 768, 390, 360 px, dark and light.
- Navigation and views: landing, dashboard/overview, graph, characters, secrets,
  timeline, branches, writing, lab, intelligence, world, assets, journal, reader,
  account.
- Accessibility: axe WCAG 2.0/2.1 A/AA automated scans; keyboard checks in
  interactions (focus mode, Ctrl+S, fullscreen, tab navigation); reduced-motion
  and no-WebGL fallbacks verified.
- Empty states: relationship search, asset search, dashboard, and the new
  empty-library creation prompt.
- Loading/error/retry: new `scripts/resilience-ui.mjs`, 8/8 checks, including a
  390 px error state with no horizontal overflow and recovery through Retry.
- 3D render: graph, world, character, scene and timeline canvases render;
  WebGL-disabled and reduced-motion fallbacks work; measured graph 60.5 FPS.
- Physical devices, Safari/Firefox, and a manual screen-reader audit were not
  performed and are not claimed.

## 7. Deployment kit

Added under `deploy/`:

- `compose.production.yaml` - Caddy + app + PostgreSQL + one-off tools service;
  app is non-root, read-only, capabilities dropped, no published app/database
  ports; only Caddy publishes 80/443.
- `Caddyfile` - automatic TLS, HTTP-to-HTTPS redirect, compression, HSTS,
  request-body cap, health-checked reverse proxy, JSON access logs.
- `.env.production.example` - required secrets and safe defaults, including
  `INKVERSE_TRUST_PROXY=1`, secure cookies and account mode.
- `backup.sh` / `restore.sh` - checksummed logical backup, maintenance-window
  restore that stops the writers before restoring, then restarts the edge.
- `docs/PRODUCTION_DEPLOYMENT.md`, `docs/BACKUP_RECOVERY.md`,
  `docs/INSTALLATION.md`, `docs/LOCAL_AI.md`.

Existing `Dockerfile`, `compose.yaml`, `.env.example`, migrations 001-010,
backup CLI and health/readiness endpoints were preserved and documented.

What was actually validated here:

- Compose files parse as YAML; shell scripts pass `sh -n`; route/health and
  production headers/compression were exercised by running the Node server.
- **Not executed**: `docker build`, `docker compose up`, Caddy startup/ACME,
  DNS, live PostgreSQL container, restore from a real Docker volume. Docker is
  not installed in this sandbox. These remain operator acceptance steps.

## 8. Documentation and open-source readiness

Present and audited: `README.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`,
`LICENSE` (MIT), `SECURITY.md`, `docs/API.md`, `ARCHITECTURE.md`,
`DATABASE_SCHEMA.md`, `AI_PROVIDERS.md`, `docs/DEPLOYMENT.md`,
`docs/MIGRATIONS.md`, phase reports.

Added: installation guide, production deployment guide, backup/recovery
runbook, local AI setup, this report, deployment scripts and a resilience test.

`SECURITY.md` still accurately says prompt-injection filtering is heuristic and
the application is a single-process deployment; both remain true. Historical
root-level reports (`TEST_REPORT.md`, `SECURITY_AUDIT.md`, etc.) predate this
phase and are not authoritative; this report and the current docs supersede
their numbers.

## 9. Known limitations and untested items

These are explicitly **not** marked complete:

1. **Docker/Compose image build and runtime** - no Docker daemon here.
2. **Caddy TLS/ACME/DNS/HTTP-2** - configuration is static and unexecuted.
3. **Live PostgreSQL server** - PGlite validates parser/FK/transaction
   semantics; production connection pooling, failover and latency are untested.
4. **Real external providers** - OpenAI, Ollama, ComfyUI and image generation
   were exercised through a loopback stub or the deterministic local engine, not
   against a GPU/model installation.
5. **SMTP** - verification and recovery mail delivery, bounce handling and
   deliverability are untested.
6. **S3-compatible storage** - signing is unit-tested; a live bucket was not.
7. **Physical mobile/tablet and cross-browser** - Chromium only, emulated
   viewports; no Safari, Firefox, iOS/Android hardware or manual screen reader.
8. **Sustained load/soak/concurrency** - no multi-user load test; per-process
   rate limits are not distributed.
9. **Backup/restore via `deploy/*.sh`** - scripts are syntax-checked but were
   not run against a Docker volume or a live database.
10. **Manual accessibility audit and real-GPU frame rate** - automated only.
11. **Payment provider** - monetization remains disabled-by-design/sandbox, as in
    the existing tests.
12. **Large-chapter response size** - F-04 remains open; no API change was made.

## 10. Remaining technical debt

- Investigate the intermittent Windows Chromium axe contrast report on
  `publishing-390` if it recurs (F-06). The first Phase 10 run failed there;
  the rerun passed with identical code.
- Split or paginate chapter revision payloads in save responses (F-04); the
  editor currently receives the whole snapshot after each save.
- Add a general API rate limiter or rely explicitly on the edge WAF; document
  the boundary rather than implying the app throttles everything.
- Add a metrics/alerting exporter; today monitoring is health checks + JSON logs.
- Run the production Compose/Caddy stack in CI or a staging environment and
  exercise a real restore.
- Add an automated manual-accessibility checklist and a physical-device matrix.
- Consider MFA/step-up authentication and an administrative audit log for
  moderation actions.
- Consolidate or archive the stale root-level phase reports so readers do not
  mistake historical counts for current evidence.

## 11. Acceptance

**Phase 10 acceptance: PASS for the tested scope, with the open items above.**

The repository is a releasable candidate: all previous tests remain green, the
new security tests pass on real code paths, the build and browser suites pass,
and the production deployment path is documented and packaged. Final production
sign-off requires the operator to run the Docker/Caddy stack and the live
provider/SMTP/S3 checks that this sandbox could not run. No untested item is
labelled complete.
