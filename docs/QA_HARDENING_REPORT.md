# QA hardening report

**Branch:** `arena/973128f2-inkverse-ai` (this session's fixed branch)
**Base:** `49e2633`
**PR:** [#35](https://github.com/keyzen44/INKVERSE-AI/pull/35) — open, not merged, not deployed by this task
**Final head before this report:** `0ac7616`

The brief asked for a `fix/qa-hardening` branch. This session is pinned to
`arena/973128f2-inkverse-ai`, so the work is committed there instead; no branch
named `main` was touched.

## Verification

| Check | Result |
| --- | --- |
| `npm ci` | clean |
| `npm run typecheck` | clean |
| `npm test` | **268 / 268 pass**, 0 fail, 0 skip (~222 s) |
| `npm run build` | clean |
| CI push run [52319938007](https://github.com/keyzen44/INKVERSE-AI/actions/runs/52319938007) | **success** — linux, windows and docker jobs |
| CI pull-request run 52319949185 | **success** |

The brief's baseline says 240/240 at `337e023`. The current base `49e2633`
already contained 254 tests and passed 254/254. This branch adds 14 net new
tests, which is where 268 comes from. The 240/240 figure is stale.

## Per-task result

| # | Priority | Result | Commit | Proof |
| --- | --- | --- | --- | --- |
| 1 | P0 | **Fixed.** Runtime image now copies `content/` (manuscript files) and CI proves the image boots from an empty volume, reports healthy, and answers `/api/health`. | `968358b` | CI `docker` job: build, empty-volume boot, healthcheck and `/api/health` poll |
| 2 | P0 | **Fixed.** Recoverable deletion is capped **per owner**; one writer can no longer evict another writer's trash. | `b267a3d` | `trash retention is capped per owner, so one writer cannot evict another's recoverable story` |
| 3 | P0 | **Fixed.** Every provider-calling route is gated by the AI guard; aborted requests release concurrency slots. Local-only module iterations are neither deduplicated nor charged. | `5c022cd` | `the AI gate covers every provider-calling route`; `an aborted AI request releases its concurrency slot immediately`; full suite regression after the local-mode correction |
| 4 | P1 | **Fixed.** Account deletion now purges trash, shares, comments, rooms, reading progress, sessions, files, backups and PostgreSQL mirror rows. | `2c3e34a` | `removeAccountData purges owned ...`, `deleting an account also clears its trash`, `account deletion is reflected in PostgreSQL relational rows after mirror reconciliation` (PGlite) |
| 5 | P1 | **Fixed.** Legacy ownerless stories transfer only after the email address is verified; an unrelated verified account never claims them. | `25dcb8a` | `registering the legacy owner address does not transfer stories until the email is verified`; `a different verified account never claims ownerless stories` |
| 6 | P1 | **Fixed.** Failed logins are limited per IP **and** per email; successful sign-ins never consume either failure budget. A looser per-IP account ceiling remains. | `107bd1a` | `successful sign-ins never consume the account throttling budget`; `failed logins are limited per email and per IP without punishing other accounts`; trust-proxy test |
| 7 | P1 | **Fixed.** Streaming generation aborts the provider on client disconnect or server abort and emits sanitized SSE errors; the raw provider message is never sent. | `d63f1fe` | `stream generation cancels the provider on disconnect and never sends raw error text`; existing writing-studio stream tests |
| 8 | P2 | **Fixed.** 500 responses log request id, method, route, status, error name/code and stack frames, with env secrets, bearer tokens and story text redacted; the client still sees a generic error. | `a0a07bf` | `500 diagnostics log request metadata and a stack without secrets or story text` |
| 9 | P2 | **Fixed.** Public story-share writes are throttled per client (30 / 15 min by default, `INKVERSE_SHARE_RATE_LIMIT` 1–10000), return 429 + `Retry-After`, and do not write a counter on rejection. | `ad4ffb5` | `public share writes are throttled per client instead of being unbounded` |
| 10 | P2 | **Fixed.** Workspace-wide AI usage (`persistedUsage`) is returned only to an authenticated administrator. | `917405e` | `workspace-wide AI usage is visible only to an administrator` |
| 11 | P2 | **Measured; not fixed.** The synchronous whole-document save is measured and a write-behind plan is documented. | `39d7dbd` | `scripts/store-save-benchmark.mjs`; `docs/QA_STORE_SAVE_LATENCY.md` |
| 12 | P2 | **Confirmed; not fixed.** Two app instances sharing one PostgreSQL document overwrite each other (last-write-wins), silently losing one instance's novel/chapter edits. A repro test and remediation options are documented. | `90f8811` | `two app instances using the same PostgreSQL document can overwrite each other (last-write-wins)`; `docs/QA_POSTGRES_CONCURRENCY.md` |
| 13 | P2 | **Fixed.** The QA workflow now also runs on pushes to `main`; README wording matches. | `0ac7616` | `.github/workflows/qa.yml` trigger inspection; CI green on this branch (which matches `arena/**`) |

Task 13 cannot be directly exercised by a push to `main` from this branch without
violating the "do not push to main" instruction. The trigger configuration and
the same workflow running successfully on `arena/**` are the available proof.

## Task 11 numbers

Node 22.22.3, linux x64, 5 runs, synthetic store (excludes the PostgreSQL mirror):

| Document size | Mean save |
| --- | --- |
| 1 MB | 11.4 ms |
| 10 MB | 59.2 ms |
| 50 MB | 348.5 ms |

The measurement harness is `scripts/store-save-benchmark.mjs`; it writes only to
a temporary directory and has no dependencies. The proposed fix is a coalesced
write-behind snapshot with one in-flight write and optional fsync, followed by a
delta/journal or per-novel rows if single-process latency is still insufficient.

## Task 12 reproduction

Two `Store`/`PostgresBackend` instances load the same document, each edits a
different novel, and each saves. The second save replaces the whole `jsonb`
document, so the first edit disappears. The repro is intentionally written to
assert the **current unsafe behaviour**, so it stays green until the concurrency
design is chosen. Remediation options in `docs/QA_POSTGRES_CONCURRENCY.md`:
single-writer advisory lock, optimistic revision/CAS, per-novel rows, or an
event log.

## Remaining risks / unverified items

- **Live infrastructure was not available.** There was no live PostgreSQL, S3,
  SMTP, or external AI provider in the sandbox. PostgreSQL behaviour is covered
  with PGlite; S3 and SMTP flows remain unverified end to end.
- **No local Docker.** Task 1 was verified in CI instead (build, empty-volume
  boot, healthcheck, `/api/health`). The CI run was green.
- **Vercel Deployment Protection** still blocks unauthenticated verification of
  the deployed preview. This task did not merge or deploy anything.
- **Windows browser suites** failed once on the first run and passed on the
  rerun; this is the known runner flake. No test was weakened or edited to make
  it pass.
- **Rate limiting is process-local.** Login, share and AI guards use in-memory
  maps; a restart resets them and multiple instances do not share budgets. The
  trust-proxy setting is required behind a reverse proxy.
- **Trash is capped per owner, not globally.** A workspace with many owners can
  still accumulate up to 50 stories per owner. This is deliberate isolation,
  but total storage is not bounded by the cap alone.
- **Account deletion retains shared-content history deliberately.** Other
  writers' content, AI history on surviving shared stories, and anonymous share
  counters remain; details are in `docs/QA_ACCOUNT_DELETION.md`.
- **The AI route allow-list can drift** when a new provider-calling route is
  added; the coverage test asserts current behaviour, so a new route still needs
  a test update.
- **Task 12 is unresolved by design.** Until a concurrency strategy is chosen,
  do not run two app instances against the same PostgreSQL document expecting
  independent writes.

## Files added by this work

- `docs/QA_ACCOUNT_DELETION.md` — what deletion removes and deliberately retains.
- `docs/QA_STORE_SAVE_LATENCY.md` — measurements and write-behind plan.
- `docs/QA_POSTGRES_CONCURRENCY.md` — cross-instance repro and options.
- `scripts/store-save-benchmark.mjs` — no-dependency save latency harness.
- `tests/account-deletion.test.js`, `tests/legacy-claim.test.js`,
  `tests/generation-stream.test.js` — new regression suites.
- `tests/security.test.js`, `tests/reader-universe.test.js`,
  `tests/postgres-engine.test.js`, `tests/writing-studio.test.js` — targeted
  additions.
