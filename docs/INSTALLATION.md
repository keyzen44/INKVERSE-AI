# Installation guide

## Local development (Node)

Requirements: Node.js 22+, npm 10+, Git. No API key is required.

```bash
git clone <your-fork-or-repository-url> inkverse-ai
cd inkverse-ai
npm ci
npm run dev
```

Open `http://localhost:5173`. The Express API and Vite dev server share the
port. Data goes to `data/store.json` by default; set `INKVERSE_DATA_FILE` to an
absolute path to isolate it. The data directory is git-ignored.

```bash
npm run typecheck
npm test
npm run build
npm start          # production server on PORT (default 5173)
```

`npm start` sets production mode in Node. On Windows PowerShell, use
`$env:PORT='5174'` rather than `PORT=5174 npm start`.

## Docker (local evaluation)

```bash
docker compose up --build -d
docker compose logs -f inkverse
curl -fsS http://localhost:5173/api/health/ready
```

This development compose file publishes port 5173 and uses a local PostgreSQL
container. It is not a hardened public deployment: `INKVERSE_COOKIE_SECURE=false`
by default and Caddy is not included. For a public installation, use
[`PRODUCTION_DEPLOYMENT.md`](PRODUCTION_DEPLOYMENT.md).

## Windows and macOS

- Install Node.js 22 LTS and run the same npm commands.
- Playwright is optional for application use; install Chromium once for UI tests:
  `npx playwright install chromium`.
- Linux CI uses the bundled headless Chromium. If a browser cannot start, set
  `INKVERSE_BROWSER_EXECUTABLE` to a local Chromium/Chrome path.

## Local AI

The built-in local engine needs no model or network. For model-generated prose,
run Ollama and optionally ComfyUI on the same host; see
[`LOCAL_AI.md`](LOCAL_AI.md). Provider URLs must be `https://` or loopback
`http://`; a remote HTTP endpoint is rejected by design.

## Verification

```bash
npm run typecheck
npm test
npm run build
npm run test:design
npm run test:interactions
```

The full browser suite is `npm run test:ui`. It starts its own temporary server
and store, so it does not alter your workspace data. Design QA requires a built
`dist/` directory (`npm run build` first).

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `EADDRINUSE` | Set `PORT` or stop the process using 5173. |
| Data disappears | Use an absolute `INKVERSE_DATA_FILE` outside a temp directory; check file permissions. |
| Login cookie not persisted | Behind HTTPS set `INKVERSE_COOKIE_SECURE=true` and `INKVERSE_TRUST_PROXY` to the real hop count. |
| 401 in account mode | Register/login; a workspace token is not a substitute for an account session. |
| AI falls back to Local engine | Check provider env and `GET /api/providers/status`; remote HTTP URLs are rejected unless loopback. |
| Image endpoints return 503 | No image provider is configured. Uploads/layout editing still work. |
| Fonts or artwork missing | Run `npm run build` and serve `dist/`; do not open `index.html` from the filesystem. |
