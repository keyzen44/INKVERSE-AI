# Deployment

> Vercel now serves the frontend and the Express API from one origin through
> `api/index.js` plus a PostgreSQL database. See
> [`VERCEL_DEPLOYMENT.md`](VERCEL_DEPLOYMENT.md) for the required environment,
> migrations, storage and verification. A static-only Vercel deployment (only
> `dist/`) still cannot run the API.

For a public installation use the hardened single-host stack:
[`PRODUCTION_DEPLOYMENT.md`](PRODUCTION_DEPLOYMENT.md) (Caddy TLS,
PostgreSQL, read-only app container, backups). The sections below document the
individual pieces and the development compose file.

## Node

```bash
npm ci
npm run build
npm start
```

Set `PORT` if needed. The server binds to `0.0.0.0` and serves the built frontend and API on the same origin.

## Docker

```bash
docker compose up --build -d
```

The compose file mounts `inkverse-data` at `/app/data`. It defaults to account mode; set `INKVERSE_COOKIE_SECURE=true` behind HTTPS. Configure SMTP and OpenAI variables through your deployment environment, not committed files.

## Public deployments

- Use HTTPS and set `INKVERSE_AUTH_MODE=accounts` or a workspace token.
- Set `INKVERSE_ALLOWED_ORIGINS` only for explicitly trusted cross-origin frontends.
- Keep `INKVERSE_DEV_RECOVERY` off.
- Use a persistent volume and external backups. The JSON store is single-process; do not run multiple replicas against the same file.
- Set `INKVERSE_JOURNAL_KEY` from a secret manager (or protect the generated `data/.journal-key` with OS permissions), and back the key up separately from the store. Losing it makes encrypted journal entries unrecoverable.
- Configure monitoring at the reverse proxy and periodically test restoration from backups.

## CI

GitHub Actions runs install, typecheck, Node tests, production build, and Playwright on Ubuntu and Windows. Browser tests use temporary data and never alter workspace stories.

## PostgreSQL (optional persistence backend)

Set `DATABASE_URL` (or `INKVERSE_DATABASE_URL`) to persist the store in
PostgreSQL instead of only the local `data/store.json` file. On startup the
server applies SQL migrations from `server/db/migrations/` (idempotent,
tracked in `inkverse_migrations`), loads the stored document, and writes
debounced upserts on every save. The JSON file is still written as a local
mirror/backup. Run migrations manually with:

```bash
npm run db:migrate
```

`compose.yaml` includes a `postgres:16-alpine` service (`db`) with a health
check and wires `DATABASE_URL` to it by default: `docker compose up --build`
starts PostgreSQL, applies migrations on boot, and persists data in the
`inkverse-postgres` volume. Override `POSTGRES_PASSWORD` in production.

Note: the story document is stored as one `jsonb` row (`inkverse_store`)
for compatibility with the branch-scoped model. Identity tables (`users`,
`sessions`, `password_resets`, `novels`, `journal_entries`,
`reading_progress`) are relational with foreign keys, and migration `003`
adds a transactional relational mirror (`branches`, `chapters`,
`characters`, `comments`, `notifications`, `files`) rebuilt on every save.
See `docs/MIGRATIONS.md` for the schema, backup/restore procedures, and
the real-engine test suite (`tests/postgres-engine.test.js`).

## AI providers

Text generation uses a modular adapter (`server/providers.js`):

- `INKVERSE_TEXT_PROVIDER=auto|openai|ollama|local` (default `auto`:
  OpenAI-compatible when `OPENAI_API_KEY` is set, otherwise the built-in
  local engine). Ollama needs no key: `OLLAMA_BASE_URL` (default
  `http://localhost:11434`) and `OLLAMA_MODEL` (default `llama3.1`).
- Images: `INKVERSE_IMAGE_PROVIDER=auto|openai|comfyui`. ComfyUI uses
  `COMFYUI_BASE_URL` (default `http://127.0.0.1:8188`) and
  `COMFYUI_CHECKPOINT`. Speech bubbles and cover lettering are rendered by
  the app, never by the image model.
- `GET /api/providers/status` (signed-in) shows provider/model and usage
  counters without exposing credentials.


## File storage (uploads)

User uploads (covers, character references, attachments) go through
`server/storage.js`, never the ephemeral app directory:

- `INKVERSE_STORAGE_PROVIDER=auto|local|s3` (default `auto`: S3 when bucket
  and credentials are configured, otherwise local disk).
- Local: files under `INKVERSE_UPLOAD_DIR` (default `./data/uploads`),
  written atomically (temp file + rename), traversal-safe.
- S3-compatible: `INKVERSE_S3_BUCKET`, `INKVERSE_S3_ENDPOINT`,
  `INKVERSE_S3_REGION`, `INKVERSE_S3_ACCESS_KEY_ID`,
  `INKVERSE_S3_SECRET_ACCESS_KEY`, `INKVERSE_S3_FORCE_PATH_STYLE`.
- API: `POST/GET /api/files`, `GET/DELETE /api/files/:id` (base64
  `contentBase64`/`dataUrl`, max 4 MB). Files are **private by default**,
  owner/admin-only, MIME type verified against magic bytes, and served with
  `Content-Security-Policy: default-src 'none'; sandbox`. Public access
  requires an explicit opt-in at upload time.

With Docker Compose, uploads live in the `inkverse-data` volume
(`/app/data/uploads`).

## Background jobs

An in-process runner (`server/jobs.js`) prunes expired sessions and
verification/reset tokens, and sweeps scheduled chapters: when a chapter's
`publishAt` passes on a public novel, followers are notified exactly once
(deduped in `jobState`). Disable with `INKVERSE_JOBS=off`; tune with
`INKVERSE_JOBS_INTERVAL_MS` (default 30000). Chapter visibility itself is
evaluated at read time, so publishing never depends on the sweep.
`GET /api/jobs/status` (signed-in) reports runner state.

## Health, logging & observability

- `GET /api/health` — liveness + provider/storage/DB summary.
- `GET /api/health/ready` — readiness: pings the database (2 s timeout),
  returns 503 when unavailable. Use it for load-balancer readiness probes.
- Logging is one line per event. `INKVERSE_LOG_FORMAT=json` switches to
  JSON lines (`ts`, `level`, `message`, metadata) for aggregators;
  `INKVERSE_LOG_REQUESTS=true` adds method/path/status/duration per request
  (query strings and bodies are never logged). Default mode stays
  human-readable.

## AI streaming, retries, usage accounting

- `POST /api/novels/:id/generate/stream` (SSE) streams generation tokens to
  the Writing Studio live preview; the final draft is still gated by the
  same approval flow, and the client falls back to the non-streaming
  endpoint on any stream failure.
- Transient provider failures retry `INKVERSE_AI_RETRIES` times (default 1,
  max 3).
- Token usage is captured from provider responses and cost-estimated via
  `INKVERSE_AI_INPUT_COST_PER_1K` / `INKVERSE_AI_OUTPUT_COST_PER_1K` (USD per
  1K tokens). Totals persist in the store (`aiUsage`) and surface in
  `GET /api/providers/status`.
- `POST /api/providers/test` (signed-in) probes the configured text/image
  endpoints and reports model availability — without exposing credentials.

Image generation still requires an operator-configured provider (ComfyUI or
OpenAI-compatible). When none is configured, visual endpoints return an
honest 503; nothing in the UI claims otherwise.

## Production operations

- [Caddy/TLS Compose stack](PRODUCTION_DEPLOYMENT.md)
- [Backup and recovery runbook](BACKUP_RECOVERY.md)
- [Local AI setup](LOCAL_AI.md)

The app now compresses text responses (Brotli/gzip), marks hashed build assets
immutable for one year, and serves the SPA shell with `Cache-Control: no-cache`.
Caddy is still recommended as the public edge for TLS, HTTP-to-HTTPS redirects
and a request-body cap.
