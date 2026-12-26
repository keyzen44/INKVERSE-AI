# DEPLOYMENT_REPORT — INKVERSE-AI (2026-12-26)

## Verified locally

| Item | Result | Evidence |
|---|---|---|
| Production build | ✅ PASS | `npm run build` exit 0; `dist/` 9.9 MB, initial JS 67.8 kB gzip |
| Server boot (production) | ✅ PASS | `server/start.js` → ready log; `/api/health` returns `{ok:true,...}` |
| Health endpoints | ✅ PASS | `/api/health`, `/api/health/ready` (PG ping with 2 s timeout when enabled) |
| Typecheck | ✅ PASS | `tsc --noEmit` clean |
| Env documentation | ✅ PASS | `.env.example` covers auth, AI, storage, SMTP, PG, jobs, logging; trust-proxy added this audit |
| Secrets handling | ✅ PASS | Env-only; none committed (`.env*` gitignored except example); Docker CMD doesn't bake secrets |

## Verified in CI

GitHub Actions (`qa.yml`) on Linux + Windows: typecheck, unit tests,
build, Playwright UI (smoke + axe + interactions). Latest PR run green
(PR #21: both jobs pass, 3m20s/3m27s). CI does not assert FPS by design.

## Docker

Configuration inspected: multi-stage `node:22-alpine`, `npm ci`,
non-root `node` user, `/app/data` volume, `HEALTHCHECK` against
`/api/health`, compose defaults to `INKVERSE_AUTH_MODE=accounts`.
**`docker build` NOT RUN — BLOCKED:** no Docker daemon in the audit
sandbox. The Dockerfile is structurally sound but unexecuted here;
first real build should be treated as the verification.

## Vercel

**NOT VERIFIED — BLOCKED:** no Vercel credentials/dashboard access in
this environment, and the repo carries no `vercel.json`. Recent merges
reached `main` with Vercel enabled per repo settings, but build/deploy
status could not be confirmed via API (same caveat as
REMAINING_ISSUES #14). Confirm in the Vercel dashboard; nothing in the
codebase blocks a static+serverless deployment shape, but the Express
server entry expects a long-lived Node process (or `server/start.js`
equivalent) — verify the project's Vercel framework preset matches.

## Live services (operator-dependent PARTIALs)

PostgreSQL server, S3/MinIO endpoint, SMTP delivery, AI image provider:
**NOT RUN** against live endpoints (no credentials/network scope in
sandbox). Local equivalents are tested: PGlite-backed PG suite,
local-storage file API, mail-gated flows under dev flags, local engine
fallback. These remain operator-verification items, unchanged from
REMAINING_ISSUES #13.

## Reproducibility

`npm ci` from lockfile; Node 22 (CI + Dockerfile agree); no
postinstall codegen. Data directory is the only mutable state besides
optional PG/S3 mirrors.

---

## 2026-12-26 re-verification pass addendum

- **Vercel (verified via connected account): NOT CONFIGURED for
  Inkverse AI.** The connected Vercel account contains a single
  project, `genesis` (vite, READY production deployment), which is an
  unrelated creative-studio marketing site — its production alias was
  fetched and inspected; it is not this application. No Inkverse
  project, deployment, or domain exists in the account. This replaces
  the earlier “not verified” status with a verified negative.
- Architectural note: Inkverse requires the Express API + persistent
  store/storage, so deploying the static `dist` build alone would
  leave the client without a backend. Supported production paths
  remain the Docker/self-hosted server (`Dockerfile`, compose) until
  an API-backed hosting arrangement is adopted deliberately.
- This pass added a production Content-Security-Policy (see
  SECURITY_AUDIT addendum); no deployment-config changes were needed.
