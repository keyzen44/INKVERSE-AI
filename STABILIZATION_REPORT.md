# Stabilization Report — INKVERSE-AI

**Date:** 2026-12-24 · **Branch:** `arena/e82c0f40-inkverse-ai` · **Base:** PR #3 merged
into `main` (`fe616b7b`)

This report records the 7-phase stabilization pass that followed the platform
upgrade. Every status below is backed by the test evidence listed in
[Verification](#verification). Anything that could not be genuinely executed
in the sandbox (no Docker daemon, no live S3 endpoint, no live AI provider,
no SMTP server) is marked accordingly — never upgraded to look complete.

## Commits

| Phase | Commit | Summary |
|---|---|---|
| 1 | `2722c77` | Email verification, pen names, session management, HSTS |
| 2 | `46f849f` | Relational mirror sync, migration 003, backup/restore, readiness probe |
| 3 | `bef8dbb` | Local + S3-compatible storage with owner-private file API |
| 4 | `d8a4e08` | Moderation dashboard, notification management, author profiles, portraits |
| 4b | `09168ec` | Background jobs: credential pruning + scheduled-publishing notifications |
| 5 | `0cbccf5` | Streaming responses, retries, token/cost accounting, connection tests |
| 6 | `86ae45f` | Graph3D adaptive frame-time quality + double-click focus |
| 7 | this commit | Real-PostgreSQL engine tests, structured logging, deployment docs |

## Feature status

Legend: **PASS** implemented + verified by tests · **PARTIAL** implemented,
verification limited by sandbox (see notes) · **FAIL** broken/not working ·
**NOT STARTED** not attempted.

### Phase 1 — Audit & critical security fixes

| Item | Status | Evidence |
|---|---|---|
| Registration/login/logout/session audit | PASS | `tests/hardening.test.js`, `tests/security.test.js` |
| Secure cookies + HTTPS-ready production (HSTS on HTTPS) | PASS | `server/security.js`; login/session flows tested |
| Password hashing (scrypt) + reset workflow | PASS | Pre-existing, hardened; expiry pruning by jobs |
| Secure email verification (hashed, single-use, 24 h, resend) | PASS | Lifecycle test incl. replay-safe single use; dev token exposure gated to non-production + explicit opt-in |
| Optional verified-login gate (`INKVERSE_REQUIRE_VERIFIED`) | PASS | 403-before-verification test |
| Session list/revoke/logout-all | PASS | Endpoint tests |
| Pen names on accounts | PASS | API + Account UI |
| Input validation, IDOR/cross-user access, CSRF/XSS/SQLi surface | PASS | Security/validation routes; parameterized SQL everywhere; no `dangerouslySetInnerHTML` in `src/` |
| Secrets env-only, never shipped to frontend | PASS | Provider keys server-side; secret-echo guard in responses |

### Phase 2 — PostgreSQL

| Item | Status | Evidence |
|---|---|---|
| Migrations 001–003 implemented | PASS | `server/db/migrations/` |
| Migrations executed against a real SQL engine | PASS | `tests/postgres-engine.test.js` (PGlite — genuine PostgreSQL compiled to WASM; also runnable against `INKVERSE_PG_URL`) |
| Relational normalization (branches/chapters/characters/comments/notifications/files/reading progress) | PASS | Migration 003 + transactional mirror sync; engine test asserts row counts |
| Indexes + foreign keys (incl. cascade deletes) | PASS | Cascade verified by engine test |
| Transaction rollback on failure | PASS | Engine test: poisoned mirror write rolls back fully |
| Backup/restore (`db:backup` / `db:restore`, PG + JSON modes) | PASS | Engine test restores into a fresh database |
| `GET /api/health/ready` readiness probe | PASS | 2 s DB ping → 503 on failure |
| Server-class PostgreSQL via Docker Compose in this sandbox | PARTIAL | No Docker/PostgreSQL server binary available here; SQL, parser, FK and transaction semantics are verified on a genuine PostgreSQL build (PGlite). Run `docker compose up` once on a Docker host to close this |

### Phase 3 — Persistent file storage + account recovery completion

| Item | Status | Evidence |
|---|---|---|
| S3-compatible storage abstraction (local for dev) | PASS | `server/storage.js`; local round-trip + traversal tests |
| S3 request signing/client | PASS | SigV4 signing unit tests + fake-fetch round-trip |
| Live S3 endpoint round-trip | PARTIAL | No S3 endpoint reachable from sandbox; operator must verify once with real credentials |
| Type/size/permission validation; private-by-default files | PASS | Magic-byte MIME check, ≤ 4 MB, owner/admin only, sandbox CSP on download; HTTP privacy tests |
| Password recovery / email verification completion | PASS | Phase 1 |

### Phase 4 — Missing platform features

| Item | Status | Evidence |
|---|---|---|
| Author profile pages | PASS | `GET /api/reader/authors/:id` + Reader author view (pen name, bio, followers, more-from-author) |
| Moderation dashboard | PASS | `GET /api/reader/moderation` (admin/novel-owner) + Publishing queue UI with Hide/Restore; HTTP tests |
| Notification delivery + management | PASS | Unread filter, mark-all-read, per-item dismiss; HTTP tests + Reader UI |
| AI character portraits | PASS | `POST …/characters/:id/portrait` + Lab button; creates asset, sets avatar. Requires a configured image provider — honest 503 when none (tested) |
| Character reference-image management | PASS | Attach/list/detach with roles (portrait/reference/turnaround/expression-sheet), surfaced in character sheet API |
| Character consistency across manga panels | PASS | Per-character appearance locks in panel prompts + regen, `consistencyRefs`, trailing dialogue attribution, dialogue two-shots; unit tests |
| Scheduled publishing + background jobs | PASS | `publishAt` evaluated at read time; `server/jobs.js` sweeps due chapters and notifies followers exactly once; pruning unit-tested |

### Phase 5 — Manga studio + AI provider improvements

| Item | Status | Evidence |
|---|---|---|
| Chapter→scene analysis / storyboard | PASS | Existing pipeline + consistency upgrades |
| Provider config validation + clear errors | PASS | URL validation, size caps, secret-echo guard, honest 503s |
| Connection testing + model availability | PASS | `POST /api/providers/test`; Ollama/OpenAI/ComfyUI probes unit-tested |
| Streaming AI responses | PASS | SSE (OpenAI) + ndjson (Ollama) parsers; `POST /novels/:id/generate/stream`; Writing UI live preview with non-stream fallback. Final draft approval gating unchanged |
| Timeouts + bounded retries (`INKVERSE_AI_RETRIES`) | PASS | Retry tests incl. `=0` opt-out |
| Token usage + cost estimation, persisted | PASS | `parseTokenUsage` (OpenAI + Ollama shapes), `INKVERSE_AI_*_COST_PER_1K`, sink persists to store `aiUsage`, shown in provider status |
| Image generation with a real configured provider | PARTIAL | ComfyUI/OpenAI adapters implemented and fake-tested; **no live image provider exists in the sandbox, so generation was not end-to-end verified and is never claimed as working without one** |

### Phase 6 — 3D UI/UX

| Item | Status | Evidence |
|---|---|---|
| Three.js preserved (no static/CSS replacement), lazy-loaded chunks | PASS | Build analysis + smoke `Hero WebGL: 1` |
| Adaptive quality under load (frame-time EMA → pixel-ratio tiers, dust/particles shed first, auto-recover) | PASS | `scripts/interactions.mjs` + code inspection; render loop untouched otherwise |
| Double-click node focus | PASS | Interaction test: node recentres 235 px, neighbour stays in frame |
| Resource disposal, render-on-demand, low-end handling, reduced motion, 2D fallback | PASS | Pre-existing mechanisms verified by smoke/design-qa (no page errors, axe clean) |

### Phase 7 — Testing & deployment readiness

| Item | Status | Evidence |
|---|---|---|
| TypeScript typecheck | PASS | `npm run typecheck` |
| Unit + integration tests | PASS | `npm test` — **71/71** (incl. 18 hardening + 4 real-engine PostgreSQL) |
| Playwright smoke + design QA + axe | PASS | `npm run test:ui` — smoke ✓, **120 axe scans clean**, interactions **6/6** |
| Desktop + mobile layouts, auth/permissions flows | PASS | Smoke suite covers both viewports |
| Production build | PASS | `npm run build` |
| Structured logging (opt-in JSON lines, secret-safe) | PASS | `server/log.js`; probed live — query strings never logged |
| Docker/Compose + PostgreSQL service + health checks | PARTIAL | Files complete and inspected (`compose.yaml` wires PG, volumes, health-gated startup; Dockerfile has HEALTHCHECK). **Image build/boot not executed here (no Docker)** — first operator step on a Docker host |
| Migration + backup documentation | PASS | `docs/MIGRATIONS.md`, `docs/DEPLOYMENT.md`, `.env.example`, `compose.yaml` env pass-through |

No feature is marked **FAIL**. Items not started in this environment are the
three PARTIAL live-service verifications above (server-class PG via Compose,
live S3 endpoint, live email/image providers) — each is a one-time operator
check with real credentials, documented in `docs/DEPLOYMENT.md`.

## Verification

```bash
npm ci
npm run typecheck        # ✓ clean
npm test                 # ✓ 71/71 (hardening 18, postgres-engine 4, platform/api/engine/security/start/upgrade…)
npm run build            # ✓ production bundle (Three.js lazy chunk)
npm run test:ui          # ✓ smoke + design-qa/axe (120 scans) + interactions (6/6)
npm run db:backup        # smoke-tested (PG and JSON modes)
```

## Operator checklist (production)

1. `docker compose up --build` (or Node directly) — confirm `/api/health/ready` is green.
2. Set `INKVERSE_COOKIE_SECURE=true` behind HTTPS; set a real `POSTGRES_PASSWORD`.
3. Configure SMTP (`SMTP_*`) before enabling `INKVERSE_REQUIRE_VERIFIED=true`.
4. Either keep local storage on the persistent volume or configure `INKVERSE_S3_*`; back up `data/` (incl. `uploads/`) and take a `db:backup` regularly — and test a restore.
5. Configure an AI provider (`OPENAI_API_KEY` or Ollama/ComfyUI) and use **Providers → Test connection** in-app; set `INKVERSE_AI_*_COST_PER_1K` for cost estimates.
6. Keep `INKVERSE_DEV_VERIFY` / `INKVERSE_DEV_RECOVERY` off.
