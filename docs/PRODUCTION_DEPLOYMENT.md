# Production deployment

This guide describes the supported single-host production topology:

```text
Internet :80/:443
        |
      Caddy  (TLS, HTTP->HTTPS, compression, request-body cap)
        |
  app:5173  (Node 22, NODE_ENV=production, read-only container)
        |
  db:5432   (PostgreSQL 16, private Docker network)
```

The stack is defined in [`deploy/compose.production.yaml`](../deploy/compose.production.yaml)
and [`deploy/Caddyfile`](../deploy/Caddyfile). It is deliberately single-replica:
the JSON document store is process-local, and PostgreSQL is used as the durable
document backend plus relational mirror. Do not run two app replicas against one
data volume.

## 1. Prerequisites

- A Linux host with Docker Engine 24+ and Docker Compose v2 (`docker compose version`).
- A DNS `A`/`AAAA` record for your domain pointing at the host.
- Ports 80 and 443 reachable from the internet (Caddy needs them for ACME).
- 2 GB RAM and 10 GB free disk for the app, database and first backups. Image
  generation and local models need substantially more.
- Optionally SMTP credentials for verification and password recovery.

## 2. Configure

```bash
cp deploy/.env.production.example deploy/.env.production
chmod 600 deploy/.env.production
```

Edit every `CHANGE_ME` value:

| Variable | Purpose |
| --- | --- |
| `INKVERSE_DOMAIN` | Public DNS name; Caddy obtains its certificate automatically. |
| `POSTGRES_PASSWORD` | Long random alphanumeric database password. |
| `INKVERSE_JOURNAL_KEY` | 64 hex characters (`openssl rand -hex 32`). Back it up separately from the data. |
| `SMTP_*` | Required when `INKVERSE_REQUIRE_VERIFIED=true`. |
| `OPENAI_API_KEY` / `OLLAMA_BASE_URL` | Optional text provider. Leave `INKVERSE_TEXT_PROVIDER=local` for a no-key install. |
| `COMFYUI_BASE_URL` / image provider | Optional image generation. Uploads and layout editing work without it. |

`deploy/.env.production` is git-ignored. Never commit credentials, the journal
key, or the data volume.

The app service sets `INKVERSE_TRUST_PROXY=1`, `INKVERSE_COOKIE_SECURE=true`,
and derives `INKVERSE_APP_URL`/`INKVERSE_ALLOWED_ORIGINS` from
`INKVERSE_DOMAIN`. If you add another proxy hop, update `INKVERSE_TRUST_PROXY`
to the real number of trusted hops; otherwise client IP-based rate limits can
be spoofed or collapse onto the proxy address.

## 3. Start

```bash
docker compose -f deploy/compose.production.yaml --env-file deploy/.env.production up -d --build
docker compose -f deploy/compose.production.yaml --env-file deploy/.env.production ps
curl -fsS https://$INKVERSE_DOMAIN/api/health/ready
```

The first start runs all SQL migrations (`001`-`010`), creates the document row
and starts the app. Caddy may take up to a minute to obtain a certificate. Watch
it with:

```bash
docker compose -f deploy/compose.production.yaml logs -f caddy
docker compose -f deploy/compose.production.yaml logs -f app
```

Only Caddy publishes host ports. The app is reachable as `app:5173` on the
private network; PostgreSQL is never published. The app container runs as the
non-root `node` user with a read-only root filesystem, a tmpfs `/tmp`, dropped
capabilities, and `no-new-privileges`.

## 4. Persistent data

| Data | Location | Back up? |
| --- | --- | --- |
| PostgreSQL document, relational mirror, accounts, sessions | `inkverse-postgres` volume | Yes, through `db/backup.js` |
| JSON mirror | `inkverse-data` volume, `/app/data/store.json` (+ `.bak`) | Yes, included in the app backup |
| Uploads | `inkverse-data` volume, `/app/data/uploads` | Yes, copy the volume or use S3 |
| Journal encryption key | `INKVERSE_JOURNAL_KEY` in `deploy/.env.production` | Yes, separately |
| TLS certificates | `caddy-data` volume | No; Caddy reissues them |

The JSON mirror is written even when PostgreSQL is enabled. It is useful for
local recovery and inspection but is not a substitute for a database backup.

If uploads live on S3 (`INKVERSE_STORAGE_PROVIDER=s3`), configure the S3
variables and back up the bucket separately. The database stores file metadata,
not the object bytes.

## 5. Migrations

Migrations are idempotent and run automatically on app startup. To run them
manually before rolling out app code:

```bash
docker compose -f deploy/compose.production.yaml --env-file deploy/.env.production \
  run --rm --no-deps app node server/db/migrate.js
```

`--no-deps` avoids starting the database container accidentally. When a migration
changes data, take a backup first. See [`MIGRATIONS.md`](MIGRATIONS.md).

## 6. Backup and recovery

Take a backup before upgrades and on a daily schedule:

```bash
./deploy/backup.sh
```

The script writes `deploy/backups/inkverse-<UTC timestamp>.json` and a SHA-256
checksum. It reads from the running app, so it is a point-in-time logical
backup. Copy backups and the journal key to separate storage with restricted
access. Test restoration on a staging host at least quarterly.

Restore during a maintenance window:

```bash
./deploy/restore.sh deploy/backups/inkverse-20261227T020000Z.json --yes
```

The script verifies the checksum, stops Caddy and the app so the live process
cannot overwrite the restored document, restores through the one-off `tools`
container, then restarts the app and edge. It does not delete the backup.

If you need to restore the whole volume (for example, lost PostgreSQL volume
and lost JSON mirror), stop the stack, restore the Docker volume from host
snapshots, then start again:

```bash
docker compose -f deploy/compose.production.yaml --env-file deploy/.env.production down
# restore inkverse-data and inkverse-postgres from your host snapshot
docker compose -f deploy/compose.production.yaml --env-file deploy/.env.production up -d
```

See [`BACKUP_RECOVERY.md`](BACKUP_RECOVERY.md) for the full runbook.

## 7. HTTPS and headers

Caddy obtains and renews certificates, redirects HTTP to HTTPS, sends HSTS, and
proxies to the app. The app sets CSP in production (`NODE_ENV=production`),
`X-Content-Type-Options`, `Referrer-Policy`, and `Cache-Control: no-store` on
API responses. Caddy adds `X-Forwarded-Proto` so the app emits HSTS itself when
behind TLS. Do not set a permissive `INKVERSE_ALLOWED_ORIGINS`; the compose
stack derives it from the single public domain.

The app compresses JS/CSS/JSON with Brotli/gzip and marks hashed build assets
immutable for one year; Caddy also compresses fallback responses. The SPA shell
is `no-cache`, so a deploy is visible on the next request.

## 8. Logging and monitoring

- `GET /api/health` is liveness plus provider/storage/database summary.
- `GET /api/health/ready` is readiness; it returns 503 when PostgreSQL cannot
  be pinged within 2 seconds. Use it for the Caddy/LB probe.
- Set `INKVERSE_LOG_FORMAT=json` for one JSON object per line and
  `INKVERSE_LOG_REQUESTS=true` for method/path/status/duration. Query strings,
  bodies, cookies and credentials are never logged.
- Caddy logs JSON access logs to stdout.
- Minimum alerts: readiness failing for 2 minutes, HTTP 5xx rate above 1% for
  5 minutes, disk above 85%, PostgreSQL volume above 80%, backup age above 26
  hours, and certificate expiry within 14 days.
- The app does not ship a metrics endpoint. Scrape Caddy/proxy logs and host
  metrics, or add an external uptime check on `/api/health/ready`. Do not expose
  provider keys or full request logs to the monitoring system.

## 9. Upgrade and rollback

```bash
docker compose -f deploy/compose.production.yaml --env-file deploy/.env.production build app
./deploy/backup.sh
docker compose -f deploy/compose.production.yaml --env-file deploy/.env.production up -d app
```

Health-check after the rollout. To roll back application code, check out the
previous release tag, rebuild, and start again. Database migrations are
forward-only; restore the pre-upgrade backup if a migration is incompatible.
Never run an older image against a schema it does not understand without a
verified restore.

## 10. Security checklist

- [ ] `INKVERSE_AUTH_MODE=accounts` or a long workspace token is configured.
- [ ] `INKVERSE_COOKIE_SECURE=true` and the app is only reachable over HTTPS.
- [ ] `INKVERSE_DEV_RECOVERY`/`INKVERSE_DEV_VERIFY` are off.
- [ ] `INKVERSE_ALLOWED_ORIGINS` lists only the public origin.
- [ ] SMTP uses TLS and a dedicated account.
- [ ] `INKVERSE_JOURNAL_KEY` is backed up outside the host.
- [ ] Backups are encrypted at rest and access-controlled.
- [ ] Docker daemon and host OS receive security updates.
- [ ] Provider keys are server-side only; no secret is baked into an image.

## 11. Known operational limits

- Single process / single replica; no horizontal session sharing.
- No built-in metrics endpoint or alert delivery.
- In-process background jobs stop while the container is down; chapter
  visibility is still evaluated at read time, so no published chapter is lost.
- Provider availability, rate limits and image generation quality are operator
  responsibilities.
- The `deploy/` scripts target Linux utilities (`sha256sum`); adapt them for
  macOS/Windows if you deploy from those hosts.
