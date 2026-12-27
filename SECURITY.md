# Security policy

## Reporting a vulnerability

Use GitHub’s private vulnerability reporting if available. Otherwise contact the repository maintainers privately. Do not open a public issue containing credentials, private writing, exploit payloads, or user data.

Include affected versions or commits, a minimal reproduction, impact, and suggested mitigations. Please allow maintainers time to investigate and release a fix before public disclosure.

## Supported configuration

- Use `INKVERSE_AUTH_MODE=accounts` for multi-user deployments.
- Use HTTPS and `INKVERSE_COOKIE_SECURE=true` behind a trusted proxy.
- Configure `INKVERSE_ALLOWED_ORIGINS` for explicitly trusted frontend origins.
- Keep OpenAI and SMTP credentials server-side; never use a `VITE_` prefix for secrets.
- Keep `INKVERSE_DEV_RECOVERY` off in production.
- Back up the persistent data volume externally and restrict filesystem access.

## Production baseline

Use the hardened stack in [`deploy/compose.production.yaml`](deploy/compose.production.yaml)
and the checklist in [`docs/PRODUCTION_DEPLOYMENT.md`](docs/PRODUCTION_DEPLOYMENT.md):
Caddy TLS at the edge, app and PostgreSQL on a private network, a read-only app
container, secure HttpOnly cookies, trusted-proxy hop count, account mode and
off-host encrypted backups. The journal key is a separate secret; losing it
makes encrypted entries unrecoverable.

## Automated security coverage

`npm test` includes authentication/authorization, cross-account IDOR, CSRF
(Origin and `Sec-Fetch-Site`), XSS through chapter create/patch/reader/export,
SQL injection against real PostgreSQL semantics (PGlite), upload validation,
private reader projections, prompt-injection secret exfiltration, generic error
handling, secret non-disclosure and rate limits. `docs/PHASE10_RELEASE_REPORT.md`
records the exact result and the remaining untested integrations (live SMTP,
S3, model providers, a real PostgreSQL server, Docker/TLS).

## Scope and limitations

The application uses an atomic single-process JSON store, not a distributed multi-tenant database. Account passwords use salted scrypt; session and recovery tokens are hashed. Public reader projections exclude unpublished chapters and private story data. Secret and prompt-injection filtering is conservative and heuristic, not a guarantee against arbitrary model paraphrases. General API rate limiting beyond the AI/account paths is expected to be provided by the reverse proxy or WAF.
