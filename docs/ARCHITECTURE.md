# Architecture — Inkverse AI (as built)

Status: **as-built reference**. Phase 0 audit snapshot at `40f8e3a`; updated for the Phase 1 application foundation (dashboard, domain modules, migration 007) — see [`docs/PHASE1_FOUNDATION.md`](./PHASE1_FOUNDATION.md). Read with
[`docs/PROJECT_AUDIT.md`](./PROJECT_AUDIT.md) (what is wrong) and
[`docs/DEVELOPMENT_ROADMAP.md`](./DEVELOPMENT_ROADMAP.md) (what comes next).

> **Duplicate-document notice.** A shorter runtime overview already lives at the repository
> root in [`ARCHITECTURE.md`](../ARCHITECTURE.md) (192 lines, valid and accurate). This
> document supersedes it as the canonical reference because it covers the data model, the
> AI pipeline, the manga pipeline, module boundaries and extension points. Phase 1 should
> move the root file's diagram into this document and leave a one-line pointer behind — do
> not maintain two architecture files.

---

## 1. Shape of the system

One Node process serves both the JSON API and the built SPA. There is no second service,
no queue, no worker: background work is an interval job (`server/jobs.js`).

```
                    ┌──────────────────────────── Browser ────────────────────────────┐
                    │ React 19 SPA (src/) · 26 views · lazy 3D/pdf/draco chunks       │
                    │ cookie session · fetch /api/* · EventSource /api/rooms/:id/events│
                    └───────────────┬──────────────────────────────┬──────────────────┘
                                    │ HTTPS (reverse proxy)        │ SSE
┌───────────────────────────────────▼──────────────────────────────▼──────────────────┐
│ Express app (server/index.js)                                                       │
│  requestLogger → securityMiddleware → CSP(prod) → body guard(415/3MB) → routes      │
│                                                                                     │
│  17 route modules                         domain engines                            │
│  ─ accounts, foundation (dashboard/       ─ engine.js    (analyse/retrieve/plan/    │
│    profile/preferences/activity),          draft/check)  · memory.js (7 layers)     │
│    studio, journal,
│    reader, manga, intelligence,             draft/check)  · memory.js (7 layers)     │
│    studio3d, consistency-lock,            ─ consistency.js, knowledge.js (redaction)│
│    animatic, rooms, companion,            ─ manga.js, visuals.js, branches.js       │
│    community, storage, characters,        ─ providers.js (openai|ollama|comfyui|    │
│    monetization (+ index.js core)           local) · animatic.js · jobs.js          │
│                                                                                     │
│  Store (single in-memory document, debounced 250 ms)  ──►  PostgreSQL               │
│    store.data = { novels[], journals[], users[], … }        inkverse_store.data jsonb│
│                                                              + 23 mirror tables      │
│                                                             ──► S3 files (optional) │
│                                                             ──► ./data JSON (dev)   │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

Characteristics that shape every future change:

1. **The document is the truth.** `Store` holds the whole workspace in memory; every route
   reads and mutates it synchronously; persistence is a debounced full-document upsert plus
   derived relational rows. This is why the app is fast and why collaboration is hard.
2. **The local engine never fails.** If no provider is configured or the provider errors,
   `engine.js` still returns a labelled deterministic draft. AI is additive, not required.
3. **Every route is guarded at one choke point.** `securityMiddleware` owns auth, CSRF,
   project scoping and the reader-write block; modules do not repeat that logic.

## 2. Request lifecycle

```
req
 ├─ requestLogger()                        structured log, request id
 ├─ securityMiddleware(config, store)      headers, HSTS, CORS, CSRF, auth resolution,
 │                                         role gate, project gate
 ├─ CSP header                             production only
 ├─ body guard                             415 unless JSON (except /design/model, /assets3d/model)
 ├─ express.json({limit:'3mb'})
 ├─ domain module (route(fn))               sync mutation + store.save()
 ├─ validation.js validateRequest          shape/type limits per endpoint
 └─ error handler (safeError)              scrubbed message, no stack in production
```

Auth resolution produces `req.inkverseAuth = { admin, projects[], identity, user }`.
Writer/Reader/Both is a stored **preference** and is deliberately absent from this
middleware's decisions — authorisation is ownership plus the project scoping above. Module
handlers then narrow with their own ownership predicates (`visible()` in `reader.js`,
`requireOwner()`/`findOwned()` in `journal.js`, `owner(req)` for drafts). Public surface is exactly:
`/api/health*`, `/api/options`, `/api/account/{status,register,login,recover,reset,verify}`
and **all `GET /api/reader/*`**.

## 3. Server module map

Counts are `app.<method>` route registrations in each module (aliases included).
The totals below are stable at Phase 9 and include account, journal and
creative-intelligence surfaces.

| Module | Routes | Responsibility |
|---|---:|---|
| `index.js` | 50 | Core story CRUD, chapters, branches, generation, exports, publishing, assets, provider status/test, health |
| `studio3d.js` | 40 | 3D worlds, scenes, terrain/city generation, props, weather, characters/models, timeline 3D |
| `creative-intelligence.js` | 29 | Phase 9 twists, what-ifs, endings, foreshadowing, emotion, simulation, dialogue, critic, context/memory optimization, branch planning |
| `image-studio.js` | 26 | Phase 5 images, jobs, editing, storage, character locks, providers |
| `world-builder.js` | 25 | Phase 4 world entities, maps, continuity and world analysis |
| `reader-universe.js` | 24 | Phase 7 discovery, reading history/lists, shares, follows, publishing workflow |
| `intelligence.js` | 23 | Memory, consistency, plot versions, analysis, suggestions |
| `reader.js` | 21 | Public discovery, novel + manga reading, progress, preview tokens |
| `rooms.js` | 19 | Collaboration rooms, membership, comments, suggestions, SSE presence |
| `writing-studio.js` | 19 | Phase 2 streaming tools, structure, history, versions, runtime model settings |
| `companion.js` | 16 | AI companion/assistant threads and persona state |
| `accounts.js` | 14 | Registration, login, sessions, reset/verify, account update/deletion |
| `manga-studio.js` | 13 | Phase 6 analysis → panels → illustration → publication |
| `character-lab.js` | 12 | Phase 3 character design/chat/consistency lab |
| `journal.js` | 12 | Phase 8 private journal, encrypted payloads, export, consent-gated AI |
| `manga.js` | 10 | Legacy storyboard, bubbles, page composition and publication |
| `community.js` | 9 | Likes, follows, ratings, reviews, author profiles |
| `foundation.js` | 8 | Phase 1 foundation/account bootstrap routes |
| `studio.js` | 8 | Export renderers (MD/DOCX/EPUB/PDF/TXT), studio operations |
| `consistency-lock.js` | 7 | Appearance locks, reference sheets, drift checks |
| `characters.js` | 6 | Character CRUD, relationships, state snapshots |
| `monetization.js` | 4 | Disabled-by-design payment surface |
| `storage.js` | 4 | Uploads (local/S3), MIME sniffing, signed access |
| `animatic.js` | 3 | Panel timing plan for the animatic player |

**402 routes, zero duplicate method+path pairs.** API versioning does not exist;
treat `/api/*` as the stable contract and add new endpoints rather than
reshaping old ones. Phase 9 added 29 registrations and no new route parameter
shape outside the existing `/novels/:id/...` ownership gate.

## 4. Data model

### 4.1 Document store (authoritative)

`store.data` is one JSON object per workspace:

```
{ novels: [ { id, title, genre, …, branches: [{ id, data: {
      chapters: [{ id, number, content, versions[] }],
      characters: [{ …, psychology{}, physical{}, secrets }],
      entities:   [{ type: Location|Object|Organization|Historical|… }],
      relationships: [], events: [], timeline: [], memory: [], plotVersions: [],
      conflicts: [], scenes3d: [], mangaProjects: [{ panels: [{ bubbles: [] }] }],
      worldScenes: [], assets: [], rules: [], publications: {} } }] } ],
  journals: [{ id, ownerId, privacy: 'private', payloadEnc, clientCipherEnc?, date, aiConsent, … }],
  users: [{ id, email, role, … }], sessions: [], rooms: [], companion: {}, … }
```

### 4.2 PostgreSQL

Enabled with `SERVER_STORE=postgres` (the Compose default). `server/postgres.js` owns the
pool, a 250 ms debounced `scheduleSave(data)` and `flush()`. The document is upserted into
`inkverse_store.data jsonb`; **23 mirror tables** are projected from it for query-ability
(`novels`, `chapters`, `characters`, `character_designs`, `character_locks`, `world_scenes`,
`scenes3d`, `plot_versions`, `consistency_issues`, `ai_memories`, `companion_data`,
`comments`, `collections`, `collaboration_rooms`, `journal_entries`, `notifications`,
`reading_progress`, `files`, `users`, `sessions`, `password_resets`, `branches`), plus
`inkverse_migrations` and index migrations in `002_indexes.sql`.

Seven forward-only migrations (`001_core` … `007_foundation`), applied either at boot
(`schemaVersion` 1→3 in-process steps) or by `npm run db:migrate`. Rules: never edit an
applied migration, always add the next number, and keep the mirror projection in step
(`docs/MIGRATIONS.md`).

Known limits (audit A1/E): last-write-wins on the whole document, no row leasing or ETag,
derived tables can lag, unbounded document growth, **no vector column / pgvector**.

### 4.3 Identity, profiles and activity (Phase 1)

`users`, `sessions` and `journal_entries` existed since migration 001 but were never
populated; migration `007_foundation` adds `profiles`, `user_preferences`,
`activity_events`, `story_scenes`, `worlds` and `story_assets`, and the mirror now writes
all of them in one transaction (identity first, because the rest carry FKs to `users`).
JSON store schema **v8** adds the `activity` array that powers "continue writing".

Dashboard reads are scoped by ownership: in accounts mode a payload only ever contains
the caller's stories; reading history is limited to public or owned stories. Roles
(`writer|reader|both`) are preferences and appear nowhere in an authorisation decision.

### 4.4 Files

`server/storage.js` supports local disk (`INKVERSE_UPLOAD_DIR`) or S3
(`INKVERSE_STORAGE_PROVIDER=s3`, hand-rolled SigV4). Keys are constrained to a safe regex,
`..` is rejected, and the resolved path is confined to the upload root; MIME type is sniffed
from magic bytes and must match the declared type.

## 5. Frontend architecture

- `src/main.tsx` → `App.tsx` (shell, routing by `view` state, theme, modals, toasts,
  keyboard shortcuts). No router library; view state is explicit and deep-linkable via
  `#hash`.
- **Phase 1 domain modules** (`src/modules/**`): typed API clients per domain plus
  `registry.ts`, which is the single source of the sidebar navigation, domain metadata
  and the dashboard's cross-links. `src/Dashboard.tsx` is a standalone home page
  (`#dashboard`) rendered outside the story shell so it also works for an account with
  no stories.
- `src/context.tsx` provides the store snapshot, API helpers, modal opener and toasts;
  `src/ui.tsx` provides 14 primitives; six stylesheets (`styles.css` 61 KB,
  `workspace.css` 74 KB, `landing.css` 18 KB, `extensions.css` 10 KB, `reader.css` 7 KB,
  `originals.css` 3 KB) with a token-based dark/light system.
- Heavy surfaces are `React.lazy`-split: three.js renderer/core, `pdf-lib`, Draco decoder,
  plus per-view chunks (`CharacterStudio` 104 KB gzip, `WorldBuilder` 65 KB).
- State is server-truth: mutations go through `api()` and then replace the snapshot; local
  optimistic state is limited to forms.

**Debt (audit H1/H2):** eight views are single-line JSX (`Landing.tsx` longest line 13,245
characters) and six modules exceed 1,300 lines. New feature work should extract hooks and
sub-components *before* extending those files, otherwise reviewability and testability keep
degrading.

## 6. AI subsystem

```
POST /api/novels/:id/generate            (JSON, full draft)
POST /api/novels/:id/generate/stream     (SSE, token stream)
   │
   ├─ analyse      setting, pov, characters, tension, genre signals
   ├─ retrieve     memory.js layers: project · character · world · timeline · chapter · scene · preferences
   │               (token-budgeted; lexical ranking today — audit M1/G1)
   ├─ plan         beats for the requested mode
   ├─ draft        local deterministic draft (always produced, labelled)
   ├─ provider     if configured: system prompt with `Operation: <mode>`, style/controls,
   │               retrieved context; retries, timeout, per-user rate limit, dedupe
   ├─ guards       leakedSecrets + detectConflicts + secret redaction → reject candidate
   └─ check        quality score, warnings, suggested next steps
```

Providers (`server/providers.js`): `openai` (any OpenAI-compatible base URL/model),
`ollama`, `comfyui` (images), `local` (deterministic). Configuration is **environment
only**; `GET /api/providers/status` and `POST /api/providers/test` expose status/testing but
no client calls them yet (checklist 11.3).

Cost accounting: `setUsageSink` accumulates `aiUsage` per provider (requests, tokens,
estimated USD). Secrets are never sent to providers and are redacted from error payloads.

**Extension points**

| To add… | Touch |
|---|---|
| a new text provider | `providers.js`: add id, `configured()`, `chat()`, include in `providerStatus()` |
| a transformation mode | `src/Writing.tsx` mode list + `server/engine.js` branch (both, or the offline path degrades — M7) |
| a memory layer | `memory.js` builder + `writing-context` payload + prompt assembly |
| an embedding store | new migration + `memory.js` ranking + provider interface (roadmap P2) |
| an audio provider | new `providers.js` capability + routes + `INKVERSE_AUDIO_*` env + settings UI |

## 7. Manga pipeline

```
chapter text ─► buildStoryboard (manga.js) ─► panels[predicate, prompt, camera,
  expression, pose, background, appearanceLock] ─► image provider (ComfyUI/OpenAI)
  ─► bubble layout (type + slot) ─► composePage / composeWebtoon (VisualStudio)
  ─► export PNG (ZIP) · JPEG · PDF (pdf-lib) · webtoon strip
  ─► publication (privacy + per-project) ─► public reader (/api/reader/:id/manga*)
```

Consistency today is prompt-level: the approved appearance lock text is injected into every
panel prompt. There is no reference-image conditioning (ControlNet/IP-Adapter) and no
crop/bleed/drag layout (checklist 6.5–6.7).

## 8. 3D pipeline

`three.js` renderer loaded lazily. `figure3d.ts` builds a procedural humanoid rig with IK
and expression morphs; `Graph3D` renders the relationship/knowledge graph; `SceneComposer`
places props/cameras/weather in a world scene; `walk3d.ts` provides first-person traversal;
`perf3d.ts` + `PerfHud` report frame cost; 13 files honour `prefers-reduced-motion`.
GLB import/export uses Draco/meshopt decoders from `public/draco` (759 KB) — currently
fetched whenever a model loads, with no non-Draco fast path (audit F2).

## 9. Security architecture

See audit §7 for the full control matrix. Architecturally: one gate
(`securityMiddleware`) → per-module ownership predicates → projections that drop hidden
fields (`publicCharacters`, `publicEntry`, reader projections). Invariants worth preserving:

- Hidden character facts never enter a prompt the character does not know, and a candidate
  draft that leaks one is rejected, not sanitised.
- Publication acts on `branch.data.chapters` only; journal entries are a separate collection.
- `/api/reader/*` is public **by design** — anything mounted there must be safe for an
  anonymous caller. Journal routes are never mounted there; there is no public journal route.
- No API key, token or password ever reaches the client; `safeError` strips internals.

## 10. Build, run, deploy

| Concern | Implementation |
|---|---|
| Dev | `npm run dev` (Vite middleware + Express on one port), `npm run dev:api` for API only |
| Build | `npm run build` → `dist/`; manualChunks for three core/renderer; lazy pdf/draco |
| Prod | `npm start` (`server/start.js` → `server/index.js` serving `dist/`) |
| Container | multi-stage `node:22-alpine`, non-root `node`, `/app/data` volume, healthcheck `/api/health` |
| Compose | `db` (Postgres 16 + volume), app, optional S3/MinIO, SMTP, Ollama, ComfyUI env wiring |
| CI | GitHub Actions: typecheck, tests, build, browser suites on PRs and on `qa/**`, `arena/**` |
| Vercel | **not configured** — no `vercel.json`; server-side stateful design is a poor fit until storage is external (audit G4) |

## 11. Architectural invariants for all future work

1. No feature is "done" unless it persists through the API and survives a reload.
2. Route additions go in a domain module, not `index.js`, unless they are core story CRUD.
3. Public endpoints live under `/api/reader/*` and are safe for anonymous callers by
   construction.
4. Schema changes ship with a numbered migration and a mirror-projection update.
5. AI output is proposed, never auto-applied; the local engine must still work offline.
6. Preserve the 3D identity; extend it, never replace it with static imagery.
7. Every new interactive surface gets a browser check in `scripts/` and a unit test for its
   non-DOM logic.

## 12. Open architectural decisions (for Phase 1 sign-off)

| Decision | Options | Recommendation |
|---|---|---|
| Concurrency model | keep whole-document LWW · per-chapter rows · CRDT | Split the document at chapter boundary and add `If-Match` versioning before building real-time collaboration |
| Semantic memory | pgvector inside the existing Postgres · external vector DB | pgvector — no new service, fits the self-host story |
| Journal privacy | remove public option · keep with explicit consent flow | **Resolved in Phase 8**: private-only, encrypted at rest, optional client-side encryption |
| Vercel | drop from the docs · add a stateless deployment profile | Drop until storage is external; document Docker as the supported path |
