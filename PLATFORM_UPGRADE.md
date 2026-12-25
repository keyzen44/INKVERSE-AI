# Inkverse AI — platform upgrade report

Branch: `arena/e82c0f40-inkverse-ai` · Base: `main` @ `e372651`
This report covers the phased upgrade of INKVERSE-AI into a production-oriented
multi-user storytelling platform, building on the earlier audits
(`MASTER_AUDIT.md`, `QA_REPORT.md`, `UI_UX_AUDIT.md`). The earlier 3D-graph
work on this branch is PR #3; this upgrade adds further commits to the same PR.

## 1. Initial repository audit (baseline before changes)

| Command | Result (baseline) |
| --- | --- |
| `npm ci` | installed, 0 audit vulnerabilities |
| `npm run typecheck` | passed |
| `npm test` | 35/35 passed |
| `npm run build` | passed (Three.js lazy chunks) |
| `npm run test:ui` | passed (smoke + design-qa, 120 axe scans clean) |

Mobile/tablet/desktop layouts, existing smoke selectors, and the 2D graph
fallback were re-verified after every phase below.

## 2. Features already present (preserved, not rewritten)

- Novel/chapter management with revision conflicts, 30-version history,
  scenes, reorder, autosave + session recovery.
- Writing Studio: 15 AI modes + custom direction, 8 style controls,
  perspective/tone/genre/language/model/target-word controls, scene plans,
  continuity checks, generation history, writer-approval workflow
  (AI text is never canonical until approved).
- Character Lab (5 roleplay modes), psychological parameters, chapter state
  snapshots/history, knowledge boundaries (`server/knowledge.js` redaction).
- Secret Vault: knowledge matrix (Knows/Suspects/Misunderstands/Does not know),
  planned/actual revelations, consequences.
- Story graph (now also 3D), suggestions requiring approval, branches with
  fork/compare/merge/promote, timeline, conflicts detection, World Bible.
- Opt-in accounts (`INKVERSE_AUTH_MODE=accounts`): scrypt password hashing,
  hashed sessions/recovery tokens, roles Writer/Reader/Both, per-user
  ownership, rate limiting, SMTP recovery, account deletion.
- Private journal (private/shared/public, per-entry AI consent, calendar,
  tags, search, mood, export).
- Reader/publishing: private/unlisted/public visibility, scheduled chapters,
  discovery/search/genre pagination, bookmarks/progress/library, comments,
  reviews, ratings, likes, follows, notifications, reporting/moderation.
- Manuscript export PDF/DOCX/EPUB/Markdown/TXT; image assets with
  MIME/magic/size validation; Docker/Compose, CI, docs.

## 3. Features added in this upgrade

### Phase 1 — Persistence & multi-user hardening
- **PostgreSQL backend** (`server/postgres.js`, `pg` dependency): when
  `DATABASE_URL`/`INKVERSE_DATABASE_URL` is set, the store document persists
  in PostgreSQL with debounced upserts and flush-on-shutdown; the JSON file
  remains a local mirror/backup. Loaded on boot, seeded from the JSON store
  on first run (non-destructive migration path).
- **Numbered SQL migrations** (`server/db/migrations/001_core.sql`,
  `002_indexes.sql`, runner `server/db/migrate.js`, `npm run db:migrate`):
  `inkverse_migrations`, `inkverse_store`, and relational `users`, `sessions`,
  `password_resets`, `novels`, `journal_entries`, `reading_progress` with
  foreign keys and indexes. Store schema bumped to v3 (adds per-branch
  `mangaProjects`) with the existing `.bak` backup before destructive ops.
- `compose.yaml` gains a health-checked `postgres:16-alpine` service and
  wires `DATABASE_URL` to it; JSON-only local development is unchanged.

### Phase 2 — Writing Studio completion
- New modes **Chapter Summary** (extractive local summary), **Alternative
  Ending**, **Character Thoughts** (internal monologue from psychology),
  joining the existing 15 modes; **past/present tense** control wired to the
  provider prompt and request validation. Existing approve/reject/regenerate/
  edit-original-vs-AI compare flow preserved.

### Phase 3 — Character Lab & Secret Vault depth
- `GET /novels/:id/characters/:characterId/reference-sheet` — profile,
  psychology, state + chapter evolution history, approved relationships, and
  only secrets the character **knows** at the latest chapter (unknown secrets
  are counted, never described). Downloadable from the Character Lab UI.
- `GET /novels/:id/family-tree` — character nodes + approved
  Parent/Child/Sibling/Spouse links (downloadable JSON from the Lab).
- Storyboard/reference outputs redact secret text a mentioned character does
  not know (same `redactSecretText` rule as narration/roleplay).

### Phase 4 — Manga Studio & Cover Studio
- **Storyboard backend** (`server/manga.js`): `POST /manga/storyboard`
  converts a chapter or scene into persisted panels with description,
  prompt, camera, expression, pose, background, and **separate editable
  speech-bubble data** (dialogue is never sent to image models as text).
  Styles: Japanese manga, Anime, Manhwa, Webtoon, Western comics, Black and
  white, Grayscale, Full colour. Layouts: page + vertical webtoon.
- Panel edit (`PATCH`), deterministic regeneration rotating
  camera/expression/pose (`POST .../regenerate`, clears stale image),
  reorder with full-permutation validation, delete panel/project.
- UI: chapter picker, storyboard builder, panel selection, speech editing,
  save/regenerate/reorder actions, webtoon + page PNG export.
- **Cover Studio**: front cover or full **front + spine + back** wrap export
  (2048px canvas, spine typography, back-cover blurb + barcode block),
  genre-based palettes, editable title/subtitle/author typography.
- Image generation is provider-pluggable (see Phase 6): OpenAI-compatible
  or ComfyUI; provider responses are size- and PNG-validated as before.

### Phase 5 — Reader & publishing completion
- `GET /api/reader/authors/:authorId` — public author profile (pen name,
  bio, follower count, published novels only; email never exposed; 404
  unless the author has public work).

### Phase 6 — AI provider architecture, journal stats, 3D, QA
- **Modular provider adapter** (`server/providers.js`): text providers
  OpenAI-compatible / Ollama-compatible (`/api/chat`) / built-in local;
  image providers OpenAI-compatible / ComfyUI (real `/prompt` → `/history`
  → `/view` workflow client). Config via `INKVERSE_TEXT_PROVIDER`,
  `INKVERSE_IMAGE_PROVIDER`, `OLLAMA_*`, `COMFYUI_*`; HTTPS-or-loopback URL
  validation, timeouts, response-size caps, secret-echo guards, and
  per-provider usage counters. `GET /api/providers/status` (signed-in
  operator view, no credentials). Engine, journal reflection, and visuals
  now delegate to the adapter; local fallback and writer-approval unchanged.
- **Journal statistics**: `GET /api/journal/stats` (current/longest writing
  streak, this-week count, mood/tag counts for the owner's entries) plus a
  streak line in the Journal UI. Privacy rules unchanged (private by
  default; AI only with saved consent + explicit request).
- **3D**: the existing lazy Three.js implementation (graph + landing hero)
  is retained; React Three Fiber/Drei were evaluated in the previous phase
  and deliberately not adopted (heavier, no functional gain for the current
  imperative scenes). Reduced-motion, WebGL fallback, and mobile quality
  scaling remain in place.

## 4. Bugs fixed during the upgrade

- Storyboard paragraph chunking collapsed short chapters into a single
  panel (fixed: one panel per paragraph, capped, overflow appended).
- `VisualStudio` treated ComfyUI-configured servers as "unavailable"
  (health check now accepts any configured image provider).
- Journal reflection duplicated a raw OpenAI fetch; now uses the provider
  adapter with identical consent gating (503 remains the failure mode).

## 5. Database schema & migrations

- App store schema v3 (additive; v1→v2→v3 in `Store.migrateData`, `.bak`
  backup before destructive writes). New per-branch collection:
  `mangaProjects[]` (storyboard projects with panels/speech).
- PostgreSQL migrations (idempotent, transaction-per-migration):
  `001_core` — `inkverse_migrations`, `inkverse_store` (id=1 jsonb
  document), `users`, `sessions` (FK→users), `password_resets` (FK→users),
  `novels`, `journal_entries`, `reading_progress` (FK→novels);
  `002_indexes` — lookup/expiry/owner/visibility indexes.
- Design note (transparent limitation): the branch-scoped story model is
  persisted as a single jsonb document in PostgreSQL so the existing API
  and data remain intact; identity/reading tables are fully relational.
  Normalizing novels/branches into per-entity tables is future work — the
  API surface already isolates users correctly either way.

## 6. API documentation

See `docs/API.md` (manga, characters, providers, journal stats, author
profiles) and `docs/DEPLOYMENT.md` (PostgreSQL + provider configuration).

## 7. Security changes

- Provider URLs validated (https or loopback http, no embedded credentials);
  credentials are server-side only and echoed-secret responses are dropped.
- New routes inherit the existing middleware: account sessions, bearer
  tokens, novel-ownership 404s, Reader-role write blocking, CSRF/origin
  checks, and JSON field validation where the index router applies.
- Storyboard prompts and reference sheets redact secrets unknown to the
  relevant characters; author profiles expose no email or private data.
- Journal stats are owner-only; provider status requires sign-in/admin.

## 8. Test results (final, this branch)

| Suite | Result |
| --- | --- |
| `npm run typecheck` | passed |
| `npm test` | **49/49 passed** (35 pre-existing + 14 new in `tests/upgrade.test.js`) |
| `npm run build` | passed |
| `npm run test:ui` | passed — smoke clean, design-qa layout [], 120 axe scans clean |

New tests cover: provider selection and OpenAI/Ollama wire formats (injected
fetch), secret-echo guard, URL validation, ComfyUI workflow + mocked
end-to-end image flow, migration idempotency with a fake pool, storyboard
speech separation + secret redaction, family tree, reference-sheet knowledge
boundaries, journal streak math, the three new writing modes, and HTTP
integration for the manga lifecycle, character endpoints, journal stats,
provider status, and public author profiles (incl. cross-user 404s).
Browser verification: storyboard built from Chapter 1 in the real UI
(7 panels, dialogue extracted as editable speech).

## 9. Build & deployment

```bash
npm ci
npm run build
npm start            # JSON store (default) or set DATABASE_URL for PostgreSQL
npm run db:migrate   # apply SQL migrations manually (also auto-applied on boot)
docker compose up --build   # app + health-checked PostgreSQL
```

## 10. Environment variables (new/changed)

See `.env.example`: `INKVERSE_TEXT_PROVIDER`, `OLLAMA_BASE_URL`,
`OLLAMA_MODEL`, `OLLAMA_API_KEY`, `INKVERSE_IMAGE_PROVIDER`,
`COMFYUI_BASE_URL`, `COMFYUI_CHECKPOINT`, `DATABASE_URL`,
`INKVERSE_DATABASE_URL`, `INKVERSE_PG_POOL_MAX`, `POSTGRES_PASSWORD`
(compose only). All previously documented variables remain valid.

## 11. Remaining limitations (transparent)

- **Live PostgreSQL not exercised in this sandbox** (no database server
  available); the backend is verified with a fake pool + migration tests,
  and Docker Compose provides the real service. First boot against an
  existing JSON store uploads it to PostgreSQL without data loss.
- Ollama and ComfyUI are implemented against their public HTTP APIs and
  unit-tested with injected fetches; no live local model server was
  available here, so model quality/licensing remains the operator's choice
  (document your model's licence before redistributing outputs).
- OpenAI/SMTP live delivery still require operator credentials.
- Storyboard conversion is deterministic template/heuristic based (no LLM
  call); panel art still requires a configured image provider or uploads.
- The PostgreSQL document model (see §5) is a stepping stone: fully
  relational per-entity tables, pgvector context retrieval, object storage
  for uploads, and multi-replica operation are not implemented.
- Author profile *pages* in the reader UI and a moderation dashboard UI are
  not built; the APIs exist and are tested, and community moderation by
  story owners already works through existing endpoints.

## 12. Updated repository structure (changed/added files)

- Backend added: `server/providers.js`, `server/postgres.js`,
  `server/db/migrations/001_core.sql`, `server/db/migrations/002_indexes.sql`,
  `server/db/migrate.js`, `server/manga.js`, `server/characters.js`.
- Backend changed: `server/index.js` (wiring, health/provider status,
  Postgres init + graceful shutdown), `server/store.js` (schema v3,
  Postgres attach), `server/engine.js` (provider delegation, new modes,
  tense), `server/visuals.js` (adapter delegation), `server/journal.js`
  (stats + provider-based reflection), `server/reader.js` (author profile),
  `server/validation.js` (`tense` field).
- Frontend changed: `src/VisualStudio.tsx` (storyboard UI, webtoon, cover
  wrap), `src/Writing.tsx` (new modes, tense), `src/Journal.tsx` (streak
  line), `src/Lab.tsx` (reference-sheet/family-tree downloads),
  `src/extensions.css` (webtoon layout).
- Tests/config/docs: `tests/upgrade.test.js`, `package.json` (`db:migrate`,
  `pg` dependency) + lockfile, `.env.example`, `compose.yaml`, `README.md`,
  `docs/API.md`, `docs/DEPLOYMENT.md`, this report.

## 13. Phase checklist

- [x] Phase 1 — PostgreSQL backend + migrations + store v3 (live-DB run pending operator env)
- [x] Phase 2 — Writing modes (summary/alternative ending/thoughts/tense); journal stats
- [x] Phase 3 — Reference sheets, family tree, knowledge-boundary enforcement in new outputs
- [x] Phase 4 — Manga storyboard backend+UI, panel regeneration/reorder, webtoon export, cover wrap
- [x] Phase 5 — Public author profiles (API + tests)
- [x] Phase 6 — Provider adapter (OpenAI/Ollama/ComfyUI) + usage status; 3D retained; full QA green
