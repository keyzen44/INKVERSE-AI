# Deploying the frontend on Vercel

## Short answer

**A static Vercel deployment can serve the landing page, but it cannot run the
Inkverse workspace.** `npm run build` produces a static `dist/` directory; the
accounts, stories, reader, journal, 3D asset uploads, AI generation and export
APIs all live in the Node/Express server in `server/`. If Vercel only publishes
`dist/`, every `/api/*` request is answered by the host's 404 page, not by
Inkverse — and the browser correctly reports that the server is unreachable.

The production-supported topology is still the single-origin Node deployment
described in [`DEPLOYMENT.md`](DEPLOYMENT.md) and
[`PRODUCTION_DEPLOYMENT.md`](PRODUCTION_DEPLOYMENT.md): one process serves both
`dist/` and `/api` on the same origin. Docker Compose, Caddy, a VPS, Railway,
Render, Fly.io or any Node host can run it.

## Option A — recommended: one origin

Deploy the repository as a Node app (not as a static Vite site):

```bash
npm ci
npm run build
INKVERSE_AUTH_MODE=accounts npm start
```

Set a persistent data volume (or `DATABASE_URL` for PostgreSQL) and put TLS in
front of the process. The browser calls `/api/*` on the same origin, so account
cookies, SSE generation streams and uploads work without CORS configuration.

## Option B — Vercel frontend plus a separately hosted API

If the frontend must stay on Vercel, proxy `/api` to the Node API from the same
Vercel origin. Cookies then remain first-party and Vercel forwards the request.
Create a `vercel.json` like this **with your real API host**:

```json
{
  "buildCommand": "npm run build",
  "outputDirectory": "dist",
  "rewrites": [
    {
      "source": "/api/:path*",
      "destination": "https://api.your-domain.example/api/:path*"
    }
  ]
}
```

The API host must be running `server/index.js` with persistent storage, and it
must accept the `Host`/`X-Forwarded-*` headers from the proxy. Verify the result
from the public internet:

```bash
curl -i https://your-site.example/api/health
# HTTP/2 200 and {"ok":true,...} — not an HTML 404 page
```

Do **not** point the rewrite at a Vercel static deployment; that recreates the
current failure.

### Direct cross-origin API (no proxy)

The frontend also accepts a build-time API origin:

```bash
VITE_API_BASE_URL=https://api.your-domain.example npm run build
```

`VITE_API_BASE_URL` is read by Vite at build time, not at server runtime; rebuild
after changing it. On the API server, add the frontend origin to
`INKVERSE_ALLOWED_ORIGINS`.

Be aware of the cookie boundary: account sessions use an `HttpOnly`,
`SameSite=Lax` cookie. A browser will not send that cookie on a cross-site
request, so direct cross-origin API mode is suitable for workspace-token access
but not for cookie-based accounts. Use Option A or B for accounts. The proxy in
Option B keeps everything same-origin and is the safer choice.

## What the UI does when the API is missing

As of this fix, `src/api.ts` rejects non-JSON responses (including a host's
HTML 404 page) with an explicit message instead of the old generic
"Something went wrong. Please try again." The account page also distinguishes
"the account server is unreachable" from "accounts are disabled on this
server", so a static-only deployment no longer looks like a deliberate
local-only mode. The resilience UI suite covers both cases; see
`scripts/resilience-ui.mjs`.

## Deployment checklist

- [ ] `GET /api/health` on the public URL returns JSON `200`, not HTML.
- [ ] `GET /api/account/status` returns JSON and matches the intended auth mode.
- [ ] Registration and login work in a private browser window; the session
      survives a reload.
- [ ] A story can be created, edited, reloaded and exported.
- [ ] Uploaded 3D models and images survive a server restart (persistent volume
      or S3/PostgreSQL).
- [ ] `/api/health/ready` returns `200` and the database migration has run.
- [ ] HTTPS is enabled and `INKVERSE_COOKIE_SECURE=true` is set in production.
- [ ] `INKVERSE_ALLOWED_ORIGINS` is empty unless a trusted cross-origin frontend
      actually exists.
