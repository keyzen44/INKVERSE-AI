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
