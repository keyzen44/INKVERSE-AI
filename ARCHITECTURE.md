# INKVERSE-AI — Architecture

A single-process creative-writing platform: an Express API server (`server/`)
serves both the JSON API and the built React client (`src/` → `dist/`). There
is no separate frontend server in production; Vite is only the dev/build tool.

```
Browser (React SPA, code-split pages)
  │  fetch /api/* (cookie session or API token)          EventSource /api/rooms/:id/events (SSE)
  ▼                                                      ▼
Express app ── security gate ── route() wrapper ── validateRequest ── domain handler ── store.save()
     │                │                │
     │                │                └─ server/validation.js (strict per-route schemas)
     │                └─ server/security.js (identity, owner gates, rate limits)
     └─ server/store.js (JSON document store, schema v7) · optional Postgres mirror (server/db/)
```

## Repository layout

| Path | Contents |
| --- | --- |
| `src/` | React + TypeScript client. One lazy page module per feature area (`Writing.tsx`, `WorldBuilder.tsx`, `Rooms.tsx`, …), shared shell in `App.tsx`/`context.tsx`, API client in `api.ts`, design system in `ui.tsx` + `styles.css`/`workspace.css`/`extensions.css`. Three.js scenes: `Graph3D.tsx`, `HeroScene.tsx`, `Timeline3D.tsx`, `figure3d.ts`. |
| `server/` | Express server. `index.js` wires everything; domain modules attach route groups (`attachX(app, store)` pattern): `intelligence.js`, `studio3d.js`, `consistency-lock.js`, `animatic.js`, `rooms.js`, `companion.js`, `community.js`, `monetization.js`, `accounts.js`, `reader.js`, `manga.js`, `memory.js`, `branches.js`, `characters.js`, `visuals.js`, `journal.js`, `graph.js`, `consistency.js`, `jobs.js`. Cross-cutting: `security.js`, `validation.js`, `providers.js`, `engine.js` (local story engine), `storage.js`, `store.js`, `postgres.js`. |
| `server/db/migrations/` | PostgreSQL migrations 001–006 (see `DATABASE_SCHEMA.md`). |
| `tests/` | `node:test` suites that boot the real server on ephemeral ports against temp data files. |
| `scripts/` | `browser.mjs` (Playwright launcher), `interactions.mjs` (UI interaction checks), `smoke.mjs`. |

## Request lifecycle

1. **Security gate** (`server/security.js`): resolves identity (session cookie
   in accounts mode, `INKVERSE_API_TOKEN`, or per-project tokens), rate-limits,
   and owner-gates `/api/novels/:id/*` to the novel's owner (404 for outsiders,
   so existence is not leaked). Public reader routes are available to guests.
2. **`route()` wrapper** (per module): calls `validateRequest` then the handler;
   errors become `{ error }` JSON with the right status.
3. **Validation** (`server/validation.js`): every mutating route has a schema.
   Unknown fields are rejected, strings are length/control-char checked,
   numbers range-checked, cross-references (entities, chapters, branches)
   resolved before the handler runs. `branchId` handling is centralised here.
4. **Handler**: reads/mutates the in-memory document store, then
   `touch(novel)` + `store.save()` persists. Mutations go through the store so
   the optional Postgres mirror stays in sync.

## Data model in one paragraph

The store is a single JSON document (`{ schemaVersion: 7, novels, accounts,
sessions, … }`). Each novel owns branches; each branch owns a `data` object
with chapters, entities, relationships, secrets, events, memories, assets, a
plot board, manga projects, etc. Novel-level (branch-independent) collections
hold worlds3d, scenes3d, character designs, rooms, character locks and
publication settings. See `DATABASE_SCHEMA.md` for the full picture and the
Postgres mirror tables. File uploads go through `storage.js` (local disk or
S3-compatible) behind an owner-private file API.

## Realtime

Writing-room presence and room events stream over **SSE**
(`GET /api/rooms/:roomId/events`) with a polling fallback in the client — no
WebSocket dependency. Presence is a 45-second TTL heartbeat map.

## AI providers

All generation goes through `server/providers.js` (text: OpenAI-compatible,
Ollama, or the built-in deterministic local engine; images: OpenAI-compatible
or ComfyUI). Credentials stay server-side; `"auto"` prefers an explicitly
configured remote provider and falls back to local-only providers, so the app
always runs offline. See `AI_PROVIDERS.md`.

## Frontend notes

- Pages are code-split by route; the 3D graph and studio pages load Three.js
  chunks on demand.
- `prefers-reduced-motion` is honoured globally (CSS kills animation/
  transition) and in every continuous Three.js loop (Graph3D, HeroScene,
  Timeline3D, WorldBuilder render on demand instead of animating).
- The animatic player renders video export **client-side** (canvas +
  MediaRecorder → WebM); there is no server render farm.

## Testing

- `npm test` — server suites (phase 1–3 features, engine, upgrade/migration,
  hardening) against temp stores; embedded PGlite covers the Postgres mirror
  schema locally.
- `npm run test:ui` — Playwright smoke + accessibility + scripted interaction
  checks (`scripts/interactions.mjs`) against the production build.
- `npm run typecheck` / `npm run build` — `tsc` and Vite production build.

## Known operational limits (honest PARTIALs)

Server-class PostgreSQL, live S3 and live SMTP are operator-provided; the
sandbox-verified paths are the JSON store, local/PGlite storage, and the local
AI providers. Monetisation is disabled by design until a payment provider and
legal/tax confirmation are configured (sandbox intents only for testing).
