# Deployment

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
for compatibility with the branch-scoped model, while identity tables
(`users`, `sessions`, `password_resets`, `novels`, `journal_entries`,
`reading_progress`) are relational with foreign keys. See
`PLATFORM_UPGRADE.md` for the schema rationale and remaining limitations.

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
