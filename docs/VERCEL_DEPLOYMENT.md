# Deploying INKVERSE AI on Vercel

Vercel now hosts **both** the Vite frontend and the Express API. The previous
static-only setup (where `/api/*` returned Vercel's HTML 404) is replaced by a
single Node Function at `api/index.js`; it imports the same Express application
used by `npm start`, so no routes or middleware were rewritten.

```
Browser
  ├── /, /#dashboard, static assets ──────────────► Vercel CDN (dist/)
  └── /api/* ── rewrite ─► api/index.js (Node Function)
                           └─ server/vercel.js restores /api path
                              └─ server/index.js Express app
                                 ├─ PostgreSQL document + relational mirror
                                 └─ PostgreSQL or S3 object storage
```

## Zero-config Hobby demo (no paid services)

On Vercel Hobby with **no** `DATABASE_URL`/`POSTGRES_URL` and no auth token or
`INKVERSE_AUTH_MODE=accounts`, `server/vercel.js` classifies the deployment as
an explicitly labelled **demo** instead of returning a 503. The site then loads
with the seeded INKVERSE Originals and the built-in local text engine.

- `/api/health` returns `{"ok":true,"mode":"demo","demo":true,...}`.
- `/api/account/status` reports accounts disabled. There is no cloud login,
  email, recovery, journal-at-rest key, or durable object storage.
- The browser keeps a snapshot of the public story document in `localStorage`
  (`inkverse.demo.snapshot.v1`) and restores it after a function cold start.
  The visible banner says **“Hobby demo · browser copy, not cloud storage”** and
  warns that the temporary instance is shared and may be visible to other
  visitors; this is not cloud persistence and must not be presented as such.
- The snapshot contains only `novels`; it never contains accounts, sessions,
  journals, files, or tokens. `/api/demo/export` and `/api/demo/import` are
  available only in demo mode, are same-origin, and validate the story shape.
- The demo is a **shared temporary instance**: two browsers can overwrite the
  same demo instance, and its `/tmp` data can reset when Vercel sleeps, scales,
  or serves a new instance. Browser snapshots recover the last saved copy, but
  they do not make the deployment multi-user or durable.
- Set `INKVERSE_DEMO_MODE=false` to opt out and return to the strict 503
  configuration check. A real database or configured auth always disables demo
  mode; demo mode is not an authentication bypass.

This mode is the zero-cost answer to “the site must load on Hobby”. For durable
accounts, journals, and uploads, use the configured path below with an approved
PostgreSQL integration.

## Why a database is required for lasting data

Vercel Functions have an ephemeral filesystem (`/tmp`). Accounts, stories,
sessions, journals, uploads and AI job state must not live there. With
`DATABASE_URL` (or the Marketplace-provided `POSTGRES_URL`) set:

- the complete store document is persisted in `inkverse_store.data` (jsonb);
- the relational mirror tables are updated on save;
- uploaded file bytes are stored in `inkverse_file_objects` when
  `INKVERSE_STORAGE_PROVIDER=postgres`, or in the existing S3-compatible
  bucket when configured;
- 3D models over 3 MB are uploaded in chunks so each request stays below
  Vercel's 4.5 MB body limit.

Without a database the adapter starts the labelled browser-backed demo described
above rather than pretending that `/tmp` is cloud persistence. If demo mode is
opted out with `INKVERSE_DEMO_MODE=false`, or if auth/database are configured
but another required value is missing, `/api/health` / `/api/health/ready` and
all `/api/*` responses return a **503 JSON** deployment-configuration error with
the missing variable **names**. The server never silently treats ephemeral
storage as production persistence.


## Concurrency boundary

The application's source of truth is still one JSON document
(`inkverse_store.data`) with a relational mirror. On a long-running Node
server that document has a single writer. Vercel may run several Function
instances concurrently, so two simultaneous write requests can both load the
document and the later flush wins (last-write-wins). PostgreSQL keeps every
acknowledged write durable, but it does not provide row-level optimistic
locking for the document in this upgrade.

For a low-traffic, single-workspace deployment this is usually invisible; it
is **not** a substitute for a multi-writer production database design. If the
deployment will serve concurrent authors, put the API behind the single-host
Compose topology or add document-level locking/versioning before promotion.
This limitation is called out here rather than hidden behind the Vercel
deployment.

## Marketplace approval and cost

PostgreSQL is required. The recommended source on Vercel is a Vercel
Marketplace PostgreSQL integration (Neon or Vercel Postgres). Provisioning a
database or enabling Blob/other paid services is **usage-billed** by Vercel/the
integration and may require a plan upgrade. That is an account-owner decision:
this repository does **not** create, upgrade or bill any Vercel resource.
Obtain explicit approval for the database plan and the expected storage/egress
before connecting it.

No Railway, Render, Heroku or other backend host is used. The API runs only as
a Vercel Function.

## Environment variables for durable mode

Demo mode needs **no environment variables**. Set the following in **Project →
Settings → Environment Variables** for Production and Preview only when you
want durable accounts, journals, uploads and stories (names only; never commit
values):

| Name | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` or `POSTGRES_URL` | durable mode | PostgreSQL connection string. Pooled URLs are recommended for Functions. Without it the labelled Hobby demo starts. |
| `INKVERSE_AUTH_MODE` | durable mode | Set to `accounts` so registration, login, sessions and owner checks are enforced. Without a database this disables demo mode and returns the configuration error. |
| `INKVERSE_JOURNAL_KEY` | durable mode | 32-byte key (64 hex chars) for journal encryption at rest. Generate once and back it up separately. Losing it makes existing journals unreadable. |
| `INKVERSE_COOKIE_SECURE` | yes | Set to `true` behind HTTPS. The code also checks `X-Forwarded-Proto`. |
| `INKVERSE_APP_URL` | yes | Public origin, e.g. `https://inkverse-ai.vercel.app`; used by recovery/verification links. |
| `CRON_SECRET` | yes | Random secret for the daily Vercel Cron request to `/api/cron/jobs`. |
| `INKVERSE_STORAGE_PROVIDER` | recommended | `postgres` (no extra storage service) or `s3`. With a database and no value, PostgreSQL is selected automatically. |
| `INKVERSE_S3_*` / `AWS_*` | only for S3 | Existing S3-compatible object storage configuration. |
| `INKVERSE_DEMO_MODE` | no | Hobby demo is automatic when no database/auth exists. Set `false` to require the strict configuration check. |
| `INKVERSE_ALLOW_EPHEMERAL` | no | Emergency/demo only. `true` allows boot without a database; data is lost when the function instance ends. Demo mode sets this automatically. |
| `INKVERSE_ALLOW_EPHEMERAL_STORAGE` | no | Demo only. `true` allows local `/tmp` uploads; they are lost on redeploy. |
| `OPENAI_API_KEY`, `INKVERSE_TEXT_PROVIDER`, `OLLAMA_BASE_URL`, `COMFYUI_BASE_URL`, `OPENAI_IMAGE_MODEL` | optional | Existing AI provider selection. Without keys the built-in local text engine remains available. |
| `SMTP_*`, `INKVERSE_REQUIRE_VERIFIED` | optional | Email verification/recovery. Without SMTP, recovery email is not sent. |
| `INKVERSE_API_TOKEN` / `INKVERSE_PROJECT_TOKENS` | optional alternative | Workspace-token auth; prefer accounts for public use. |
| `INKVERSE_ALLOWED_ORIGINS` | optional | Only for an explicitly trusted separate frontend; leave empty for same-origin Vercel. |

`INKVERSE_LOG_FORMAT=json` is set automatically by the Vercel adapter, as is
`INKVERSE_JOBS=off` (there is no long-lived process for the old interval
runner). The daily Vercel Cron invokes the same `runDueJobs` logic through
`GET /api/cron/jobs` and requires `Authorization: Bearer $CRON_SECRET`.


When a required variable is absent and demo mode is not applicable, the
Function returns HTTP 503 with `code: "deployment_unconfigured"` and a `missing`
array. The workspace error screen displays those **variable names** (never
values) so an operator can repair the project without searching function logs.
The configured API remains gated until the configuration is complete; demo mode
is a separate, visibly labelled public sandbox, not a bypass of an owner's auth.

## Provision the database and run migrations

1. With owner approval, add a PostgreSQL integration to the Vercel project and
   link it to Production and Preview. Copy its pooled connection string into
   `DATABASE_URL` if the integration does not expose `POSTGRES_URL`.
2. Apply migrations either automatically on the first API request (the app runs
   them idempotently) or explicitly from a trusted machine:

   ```bash
   DATABASE_URL='postgres://…' npm run db:migrate
   ```

   Migration `011_file_objects` is additive; it creates only a new table.
3. Generate a journal key once and store it only in Vercel/SMTP-grade secret
   storage and a password manager:

   ```bash
   openssl rand -hex 32
   ```

## Build and deploy

The repository contains `vercel.json`:

- framework: Vite
- build: `npm run build` → `dist/`
- one Node Function: `api/index.js`, 60 s max duration, 1024 MB
- included function files: `content/**` (Originals manuscripts) and
  `server/db/migrations/**`
- `/api/:path*` → `/api?__path=:path*` (path restored strictly in
  `server/vercel.js`; traversal and non-`/api` escapes return 400)
- SPA fallback for extensionless, non-`/api` paths
- security headers for static and API responses
- daily cron `0 3 * * *`

Deploy a **preview** first:

```bash
npx vercel deploy          # preview; requires an authenticated Vercel account
```

Do not promote or deploy to production until the checks below pass.

## Verification after a deployment

Run against the preview URL:

```bash
curl -i https://<preview>/api/health
# 200 {"ok":true,...,"database":"postgres","storage":"postgres"}
curl -i https://<preview>/api/health/ready
# 200 {"ok":true,...}
curl -i https://<preview>/api/reader
# 200 JSON catalogue (not an HTML 404)
curl -i https://<preview>/api/options
# 200 JSON
curl -i -X POST https://<preview>/api/account/register \
  -H 'Content-Type: application/json' \
  --data '{"name":"Preview QA","email":"qa+preview@example.com","password":"a-secure-preview-password","role":"both"}'
# 201 and Set-Cookie inkverse_session with HttpOnly; Secure
```

Then verify in a private browser window:

- homepage and a deep hash route refresh without 404;
- register, logout and log in; the session survives reload;
- logout, then a protected API request returns 401;
- create a story, write a chapter, reload and confirm it is still present;
- upload a small image/3D model, reload and confirm it is still served;
- `/api/reader` lists the ten Originals and a community-published story appears
  only after publishing;
- no credentials, tokens or stack traces appear in responses;
- `GET /api/cron/jobs` without `Authorization` returns 401.

The automated suite includes `tests/vercel.test.js` (routing, configuration,
path-traversal rejection, handler startup, PostgreSQL object storage and
pre-response persistence flush) and `tests/studio3d.test.js` (25 MB chunked
model upload). Run it before any deploy:

```bash
npm test
npm run typecheck
npm run build
```

## Upload and execution limits

- Vercel Functions cap request bodies at 4.5 MB. Image Studio compresses large
  images in the browser before upload; journal images are already compressed.
  The generic `/api/files` limit is 3 MB (base64 expands by ~33%).
- 3D models up to 25 MB use the chunk endpoints. Chunk bytes live in the
  configured persistent storage and survive a cold start; incomplete upload
  metadata expires after one hour.
- AI image jobs are kept alive after the `202` response with Vercel
  `waitUntil`, and the job is flushed to PostgreSQL before the invocation ends.
  Generation still has to fit within the function's `maxDuration`.
- Unencrypted journal entries with several attachments are checked in the
  browser against the same 4.5 MB Function limit; the entry rejects the save
  with an actionable message instead of letting Vercel return a generic 413.
  Device-encrypted entries have their own 2.8 MB cipher guard.
- Long-lived SSE (collaboration room heartbeat, AI streaming) is bounded by the
  60-second function limit; the clients already reconnect/fall back. A future
  streaming-specific configuration can raise `maxDuration` on a paid plan.
- Configured readiness requires the database, account auth, journal key and
  storage. Missing configuration produces a clear 503; it is not disguised as
  a successful deployment. The zero-cost Hobby demo is the only mode that runs
  without those services, and it is labelled in the UI as browser-local.

## Rollback

The code change is reversible without data loss:

1. In Vercel, open **Deployments** and promote the previous READY deployment
   (Instant Rollback). This restores the previous frontend and API.
2. Keep the database. Migration `011_file_objects` is additive and safe for
   older code; do not drop tables or restore an older backup unless a backup
   was taken and the data loss is understood.
3. For a data-level rollback, take a logical backup first:

   ```bash
   DATABASE_URL='postgres://…' npm run db:backup
   # restore only after explicit approval:
   DATABASE_URL='postgres://…' npm run db:restore
   ```

   The backup does not include external S3/PostgreSQL object bytes, so back
   those up by provider policy as well.

## What was not verified here

The repository changes and local/CI tests can be verified without Vercel
credentials. Vercel's GitHub integration created a **preview build** for the
pull request and it reached READY, which validates the `vercel.json` schema,
the Vite build and the Node Function bundle. That preview is protected by
Vercel Authentication, so its API could not be called from this workspace.

No **production** deployment was promoted. A production promotion still
requires:

- Vercel project access for an owner (the connected token cannot list projects
  or manage the project);
- an approved PostgreSQL integration and its connection string;
- `INKVERSE_JOURNAL_KEY`, `CRON_SECRET`, `INKVERSE_COOKIE_SECURE` and
  `INKVERSE_APP_URL` in the project environment;
- a concurrency review for the expected number of simultaneous writers (see
  the boundary above).

Until those exist, the app is technically prepared for Vercel but the live
site should not be reported as upgraded or production-ready.
