# INKVERSE AI — Vercel Hobby deployment / debugging report

Status: **deployment build READY; live runtime acceptance BLOCKED by Vercel Deployment Protection.**
Branch: `arena/973128f2-inkverse-ai` · Head: `3885e3a` (demo code `61861ec`) · PR: [#35](https://github.com/keyzen44/INKVERSE-AI/pull/35)
Budget: **₹0 / Vercel Hobby only.** No paid service, separate backend, subscription or
Pro upgrade was added.

## 1. Executive summary

The deployment failure was **configuration, not a broken frontend build**:

- `api/index.js` was a valid single Vercel Function, and the Vite build succeeded.
- At runtime, `server/vercel.js` rejected every `/api/*` request with
  **HTTP 503 `deployment_unconfigured`** because the project had no
  `DATABASE_URL`, auth mode/token, `INKVERSE_JOURNAL_KEY` or durable storage.
- The frontend therefore could not obtain `/api/health`, `/api/account`,
  `/api/novels`, or the reader catalogue. The site appeared “broken” even though
  Vercel had deployed it.

This change keeps the strict 503 for real, configured deployments, but treats a
Hobby deployment with **no database and no auth configuration** as an explicitly
labelled, zero-cost demo. The demo serves the seeded INKVERSE Originals from the
temporary Function and keeps a browser-local story snapshot. It never claims
cloud persistence and does not expose accounts, journals, sessions, uploads or
tokens.

## 2. The 14 requested implementation steps

| # | Step | Result | Evidence / limitation |
| --- | --- | --- | --- |
| 1 | Audit existing Vercel configuration | **PASS** | `vercel.json`: Vite framework, `npm ci`, `npm run build`, `dist`, one Function `api/index.js`, `/api/:path*` rewrite, SPA fallback, security headers, cron. |
| 2 | Identify the exact configuration failure | **PASS** | 503 `deployment_unconfigured`; `missing[]` names the database, auth, journal key and storage. Locally reproduced with an empty env. |
| 3 | Configure React + Vite for Vercel Hobby | **PASS** | Existing `vercel.json` is Hobby-compatible; no paid build/host. Build succeeds locally and on Vercel. |
| 4 | Adapt backend endpoints to Vercel Serverless Functions | **PASS** | One Function re-exports the existing Express app (`api/index.js`); `server/vercel.js` restores `/api/*` paths. No route rewrite of business logic. |
| 5 | Remove dependencies on a persistent Node process | **PASS** | Serverless mode does not listen; `INKVERSE_JOBS=off`; persistence adapter uses request-scoped Function execution. The Vercel daily cron returns 503 until `CRON_SECRET` is configured; no job state is claimed. |
| 6 | Implement clearly labelled browser-local demo mode | **PASS** | `server/demo.js`, `src/demo.ts`, `src/DemoBanner.tsx`; permanent banner **“HOBBY DEMO · BROWSER COPY, NOT CLOUD STORAGE”**; only public `novels` are snapshotted. |
| 7 | Preserve existing project data | **PASS (scoped)** | No database, files, user data or repository seed files are deleted or overwritten. Demo starts from the seeded Originals; the snapshot contains stories only. This does not make demo data durable. |
| 8 | Enable the existing local AI engine where compatible | **PASS (local)** | Demo `/api/health` reports `provider:"local"`; built-in local text generation remains available through the existing API. Remote OpenAI/Ollama/ComfyUI was not configured and is **not** claimed. |
| 9 | API health checks | **PASS** | `/api/health` and `/api/health/ready` return 200 with `mode:"demo"`; durable deployments report configured/unavailable states; opt-out returns the actionable 503. |
| 10 | Frontend → backend communication | **PASS (local / build)** | Same-origin `/api`; no CORS, `VITE_API_BASE_URL`, or separate backend needed. Demo bootstrap calls `/api/health`, `/api/demo/export`, `/api/demo/import` and then normal APIs. |
| 11 | Application routing | **PASS (local)** | Vercel SPA fallback + existing hash routes; smoke/UI suite walks landing, reader, workspace, deep hash routes, mobile 390px. |
| 12 | Production build and tests | **PASS** | `npm test` 254/254; `npm run typecheck`; `npm run build`; `npm run test:ui` full suite. See §4. |
| 13 | Test the deployed Vercel website | **BLOCKED** | Vercel reports the commit deployment **completed/READY**, but the preview is behind **Vercel Authentication**. `/api/health` returns Vercel's login HTML, so live JSON/runtime cannot be verified from this sandbox. Not reported as a live pass. |
| 14 | Debug individual features only after architecture works | **PARTIAL / BLOCKED** | Architecture and all local UI suites pass. Deployed feature-by-feature testing cannot start until Deployment Protection is disabled for the preview or an owner runs it signed in. |

## 3. Root cause and fix

### Root cause

`server/vercel.js` calls `deploymentChecks()` before importing the Express app.
The old check required all of:

1. a database URL (`DATABASE_URL` / `POSTGRES_URL`, or explicit ephemeral allow);
2. auth (`INKVERSE_AUTH_MODE=accounts`, workspace token, or project tokens);
3. `INKVERSE_JOURNAL_KEY`;
4. storage (Postgres, S3, or explicit ephemeral storage).

The Hobby project has none, so the Function returned:

```json
{
  "error": "Inkverse AI is not configured for this deployment. Add the missing Vercel environment variables and redeploy.",
  "code": "deployment_unconfigured",
  "missing": [
    "DATABASE_URL (or POSTGRES_URL)",
    "INKVERSE_AUTH_MODE=accounts (or INKVERSE_API_TOKEN)",
    "INKVERSE_JOURNAL_KEY",
    "INKVERSE_STORAGE_PROVIDER=postgres, an S3 bucket, or INKVERSE_ALLOW_EPHEMERAL_STORAGE=true"
  ]
}
```

### Fix

- `server/demo.js` detects a Hobby deployment with **no** database and **no**
  auth configuration. Explicit database/auth always wins; `INKVERSE_DEMO_MODE=false`
  restores the strict 503. `INKVERSE_PUBLIC` / `INKVERSE_REQUIRE_AUTH` also
  prevent automatic demo so an owner’s policy is not bypassed.
- `prepareVercelEnvironment()` enables ephemeral `/tmp`, local demo storage and
  disables jobs **only** in that mode.
- `/api/demo/export` returns `{mode, savedAt, novels}`. `/api/demo/import` accepts
  the same bounded, validated `novels` document; chapter rich text is normalised
  with the existing server sanitiser. No account/session/journal/file data is
  exported or accepted.
- The frontend restores a newer browser snapshot after a cold start and refreshes
  it after successful mutations. The banner explains the reset/shared-instance
  risk permanently.
- A deployment with a database/auth but a missing required value still returns
  the same actionable 503 with variable **names**, never values.

## 4. Verification ledger

All results are from this working tree / commit `61861ec` unless marked otherwise.

| Check | Result |
| --- | --- |
| `npm test` | **254/254 pass** (includes new demo contract tests) |
| `npm run typecheck` | **pass** |
| `npm run build` | **pass** (Vite production build) |
| `npm run test:ui` | **full pass** in 546 s; 15/15 resilience; 110/110 interaction checks; publishing 2 a11y scans; journal/reader/dashboard/studio suites |
| Demo browser smoke (simulated Vercel handler, no env) | landing + workspace pass; **0 browser errors, 0 warnings**; overview counts rendered |
| Browser snapshot restore | chapter “Browser backup proof” saved → fresh demo Function restarted → snapshot restored; chapter visible in the UI |
| Demo snapshot size | ~712 KB for the public story document (fits browser storage; not durable cloud data) |
| Hobby demo 503 opt-out | `INKVERSE_DEMO_MODE=false` + no env → 503 `deployment_unconfigured`; demo does not bypass the gate |
| Vercel deployment | head commit → **Deployment has completed** (Vercel check on PR) |
| Live preview `/api/health` | **BLOCKED**: Vercel login page (Protected Deployment), not JSON |
| GitHub Actions linux / windows | **pass** on the verified code/docs commits (Windows required a rerun); final banner-only commit is re-running |

### What “demo mode” does and does not mean

- It **does** let a browser load the seeded public stories, read them, and use the
  local engine without a database or paid service.
- It **does not** provide cloud persistence or privacy. The Function’s `/tmp` store is
  temporary and shared by visitors; browser `localStorage` is only a per-browser copy.
- It **does not** provide accounts, email verification/recovery, durable journal
  encryption keys, durable uploads, scheduled jobs, or multi-user isolation.
- The demo is **public and shared**; two browsers can overwrite the same temporary
  instance. The banner and docs say so.
- It is **not** an authentication bypass: demo is disabled whenever a database,
  auth token, account mode, `INKVERSE_REQUIRE_AUTH`, or `INKVERSE_PUBLIC` is set.

## 5. Deployment instructions

### A. Zero-config Hobby demo (₹0, no env vars)

1. Deploy/merge the PR to the Vercel Hobby project as usual. No database,
   Marketplace integration, AI key or other paid service is needed.
2. `vercel.json` builds `dist/` and routes `/api/*` to `api/index.js`.
3. Confirm `/api/health` returns `{"ok":true,"mode":"demo",...}` and the UI shows
   the **HOBBY DEMO · NO CLOUD STORAGE** banner.
4. To inspect the preview externally, an owner must disable Vercel Deployment
   Protection for that preview (or sign in to Vercel). This sandbox has no project
   access and cannot do it.

Demo data is deliberately temporary. Do not use it for real or private writing.

### B. Durable mode (optional, owner-approved zero-cost PostgreSQL)

Only if the owner wants cloud accounts/journals/uploads, add an approved
Marketplace PostgreSQL (e.g. Neon free plan) and set in Vercel:

```
DATABASE_URL=...                  # or POSTGRES_URL from the integration
INKVERSE_AUTH_MODE=accounts
INKVERSE_JOURNAL_KEY=<openssl rand -hex 32>
INKVERSE_COOKIE_SECURE=true
INKVERSE_APP_URL=https://<project>.vercel.app
CRON_SECRET=<random>
INKVERSE_STORAGE_PROVIDER=postgres
```

Then redeploy and verify `/api/health` reports the configured database/storage,
`/api/health/ready` is 200, registration/login work, and data survives a cold
start. Demo mode turns off automatically when a database/auth is present.
Never commit these values or expose them as `VITE_*` variables.

## 6. The earlier 12-phase debugging frame

| Phase | Result | Notes |
| --- | --- | --- |
| 1. Repository / deployment audit | **PASS** | Single-origin Vite + Express Function; correct rewrite; no separate backend. |
| 2. Root-cause analysis | **PASS** | Owner-only missing configuration, not a frontend crash or build failure. |
| 3. Backend debugging | **PASS (local)** | Express routes, path restoration, persistence and health work locally and under the Vercel handler. |
| 4. Frontend debugging | **PASS** | Same-origin API client, error rendering, demo bootstrap/banner, all local UI suites. |
| 5. Database / persistence | **BLOCKED** | No database is configured. Demo is explicitly ephemeral; no cloud persistence claimed. |
| 6. AI engine | **PARTIAL** | Local engine works; external providers unconfigured/unverified. |
| 7. Security | **PASS (scoped)** | Auth gate remains; demo only activates with no auth/database; same-origin CSRF; snapshot excludes private data; imported rich text sanitised. |
| 8. Performance | **PARTIAL** | Existing UI/performance checks pass; no paid load test or production concurrency proof. |
| 9. Critical journeys | **PASS (local) / BLOCKED (live)** | Landing, reader, workspace, writing, journal, dashboard and mobile tested locally. |
| 10. Built-in tests | **PASS** | 254 unit/integration; full Playwright UI suite. |
| 11. Vercel repair | **PASS (build) / BLOCKED (runtime)** | Deployment READY; preview authentication prevents live API verification. |
| 12. Final report | **PASS** | This document. No merge or production promotion was performed. |

## 7. Remaining limitations / owner-only blockers

1. **Vercel Deployment Protection** is still enabled. This is the only reason the
   deployed site cannot be verified from this workspace. Owner action: disable it
   for the preview (or use an owner session).
2. **No cloud persistence** in demo. Browser snapshots are not a database; the
   banner and docs state this. Real accounts/journals/uploads require a database
   and storage decision by the owner.
3. **Demo is shared and ephemeral.** Function instances can reset; concurrent
   browsers can overwrite demo stories.
4. **No production promotion** was attempted. Merging and promoting remain owner
   decisions.
5. **Configuration-dependent demo activation:** if the Vercel project has a
   database or auth mode set but is missing another required value, demo stays
   off and the strict 503 remains by design. Check the project environment.
6. **External AI/image/email integrations** are not verified and are not required
   for the zero-cost demo.
7. **Existing last-write-wins concurrency limitation** applies to durable JSON
   document UPDATEs; it is not solved by this deployment fix.
