# Data migrations & backups

Inkverse has two persistence layers:

1. **JSON document store** (default) — `data/store.json` (or `INKVERSE_DATA_FILE`).
   The whole application state is one document with a `schemaVersion`.
2. **PostgreSQL** (optional, `DATABASE_URL`) — the same document in
   `inkverse_store.data` (jsonb) **plus** a relational mirror (below) for
   queryable, FK-checked tables. The document remains the source of truth;
   the mirror is rebuilt inside a single transaction on every save.

## JSON store schema migrations

On startup, `server/store.js` migrates older documents additively (never
destructively) and backs up the previous file to `<INKVERSE_DATA_FILE>.bak`:

- **v2** — creates `accounts`, `sessions`, `passwordResets`, `journals`,
  `reading`, `community`, `notifications`; adds `publication` to novels and
  `revision`/`versions`/`scenes` to chapters.
- **v3** — platform-upgrade fields (see `DATABASE_SCHEMA.md`).
- **v4** — adds `emailVerifications` (hashed, single-use email verification
  tokens) and `files` (upload metadata), plus `aiUsage` totals and
  `jobState` defaults.

- **v8** (Phase 1) — adds the `activity` array (dashboard "recently opened"
  feed). Additive; older documents backfill an empty array on boot.
- **v9** (AI writer studio) — adds `trash` (soft-deleted novels with
  `trashedAt`/`trashedBy`, newest 50), `aiSettings` (provider, base URL,
  model, temperature, max tokens) and a per-novel `aiHistory` array
  (newest 40 generations). Additive; older documents backfill empty values on
  boot and the previous file is copied to `<INKVERSE_DATA_FILE>.bak`.

- **v9 unchanged** (world builder and story intelligence) — Phase 4 adds no
  top-level store keys either. The world document (`data.world`), the twelve
  world fields, historical periods (`data.periods`), alternate timelines
  (`data.timelines`) and the extended timeline event fields (order,
  dependencies, periods, flashbacks, timeline tags) all live inside
  `branches.data`, and locations stay `Location` entities with added
  `locationKind`/`parentId`/`secret`/`revealChapter` fields. Existing documents
  are normalised on read (`ensureWorldData`), so nothing needs backfilling.

- **v9 unchanged** (character lab) — Phase 3 adds no top-level store keys. The
  character lab writes into existing documents: character `profile` and
  `psychology` maps, `lab.visual` / `lab.simulations` on the character, and the
  story's `secrets` and `relationships` arrays (both already inside
  `branches.data`). No SQL migration is required: characters are mirrored as a
  whole jsonb row, so the new fields persist through PostgreSQL automatically.

## SQL migrations (`server/db/migrations/`)

Applied idempotently on boot (tracked in `inkverse_migrations`), each in its
own transaction. Run manually with `npm run db:migrate`.

- **001_core** — `inkverse_store` (document), `users`, `sessions`,
  `password_resets` (FK → users, cascade), `novels`, `journal_entries`,
  `reading_progress` (PK user+novel, FK → novels).
- **002_indexes** — lookup indexes (sessions by user/expiry, novels by
  owner/visibility, journals, reading progress, case-insensitive user email).
- **003_normalize** — relational mirror tables `branches`, `chapters`,
  `characters`, `comments`, `notifications`, `files` with composite primary
  keys, foreign keys to `novels(id) ON DELETE CASCADE`, and indexes for
  chapter lists, character search, comment feeds and unread counts.

The branch-scoped story model stays in `branches.data` (jsonb) where it
provides genuine benefit; hot entities are additionally indexed relationally.

- **004_intelligence** — Phase 1 mirrors: `ai_memories` (project memory),
  `consistency_issues` (analyzer findings with lifecycle), `plot_versions`
  (plot-architect versions with nodes as jsonb), all FK-cascading from
  `novels` with status/severity indexes. The JSON store schema moved to
  **v5** (novels gain `memories`, `consistencyIssues`, `plotVersions`
  arrays — additive, defaults backfilled on boot).

- **005_phase2** — Phase 2 mirrors: `world_scenes` (3D world scenes with
  objects/states in jsonb), `character_designs` (per-character design +
  versions + outfits in jsonb), `scenes3d` (cinematic scenes, with a
  `chapter_id` column for chapter lookups), all FK-cascading from
  `novels` with indexes. The JSON store schema moved to **v6** (novels
  gain `worlds3d`, `scenes3d`, `characterDesigns` arrays — additive,
  defaults backfilled on boot).

- **007_foundation** — Phase 1 (application foundation): `profiles` and
  `user_preferences` (both `user_id` FK → `users` cascade), `activity_events`
  (kind check-constrained, `user_id` FK, `(user_id, created_at DESC)` index),
  `story_scenes` (per-chapter scenes), `worlds` (world-builder documents) and
  `story_assets` (per-story assets), each FK-cascading from `novels`, plus
  reading/journal lookup indexes. The mirror now also populates `users`,
  `sessions` and `journal_entries`, which existed since 001 but were never
  written — so profiles/preferences/activity have real FK targets. JSON store
  schema moved to **v8**.

- **008_writing_studio** — AI generation history (`ai_generations`: tool,
  provider, model, chapter, `status` check-constrained to
  streaming/suggested/accepted/rejected/dismissed/cancelled/error, input/output
  char counts, latency, error text, payload jsonb), FK-cascading from `novels`
  with `(novel_id, created_at DESC)` and `(tool, status)` indexes. The JSON
  store schema moved to **v9**. Suggestion text lives in the document; the
  mirror exists for auditing and analytics, never to apply edits.

- **006_phase3** — Phase 3 mirrors: `character_locks` (per-character
  identity snapshots + verifications in jsonb), `collaboration_rooms`
  (rooms with members/comments/suggestions in jsonb), `companion_data`
  (per-reader companion state keyed by user+novel), `collections`
  (community collections in jsonb). The JSON store schema moved to
  **v7** (novels gain `characterLocks`, `rooms`; the store gains
  `companion` and `collections` — additive, backfilled on boot).

- **010_image_studio** — Phase 5: metadata mirrors for the image studio.
  `image_assets` (`novel_id`, `id`, kind, provider, model, file_id, width,
  height, bytes, starred, full image jsonb, created_at, `(novel_id, kind)`
  index) and `image_jobs` (status, kind, provider, attempts, full job jsonb,
  status index). Binary artwork stays in the configured storage backend and is
  served through `/api/files/:id`. The JSON store schema moved to **v10**
  (novels gain `imageAssets`; the store gains `imageSettings` and `imageJobs` —
  additive, backfilled on boot).

- **Phase 6 — no migration.** Manga studio projects are stored in
  `branch.data.mangaProjects`, the same additive array used by earlier manga
  storyboards. No new Postgres mirror or JSON schema version is required;
  panel image files use the existing `files`/image-asset storage and quota.
  The migration list was **001–010** at that point.

- **Phase 7 — JSON v11, no SQL migration.** Reader history
  (`data.readingHistory`, newest 500 events per reader) and aggregate story
  shares (`data.storyShares`) are additive document arrays. They live in the
  `inkverse_store.data` jsonb document and do not need a relational mirror, so
  the migration list was **001–010** at that point. Older documents are backfilled with
  empty arrays on boot; reading records gain optional progress timestamps when
  the reader next reads a chapter.

- **Phase 8 journal encryption (no SQL migration)** — journal payloads move
  from plaintext fields to `payloadEnc` (AES-256-GCM) and optional
  `clientCipherEnc`; `journal_entries.data` now holds only those envelopes.
  The JSON store schema stays at **v11**. On boot, legacy plaintext entries are
  encrypted in memory, the document is saved, and the pre-migration `.bak` is
  scrubbed so plaintext is not left behind. Set `INKVERSE_JOURNAL_KEY` (32-byte
  hex/base64 or a strong passphrase) or keep `data/.journal-key` with the data
  file. Back up the key separately from the data; without it, entries are
  intentionally unrecoverable. Restoring a backup generated by an older build
  triggers the same encryption migration.

- **009_world_intelligence** — Phase 4: opt-in vector storage for persistent
  story memory. Creates `context_embeddings` (`novel_id`, `item_id`, `kind`,
  `body`, `embedding vector(256)`, `updated`) and a cosine index **only when the
  `vector` extension is available**; every step is guarded so the migration
  succeeds on databases without pgvector. Retrieval keeps working in process
  and `POST /api/context/vector/setup` can retry later. The JSON store schema
  stays at **v9** because all world data lives inside `branches.data`.

- **011_file_objects** — Vercel/PostgreSQL object storage. Adds the additive
  `inkverse_file_objects` table (`key`, `bytes` bytea, `size`, timestamps).
  It is used only when `INKVERSE_STORAGE_PROVIDER=postgres` (or auto on Vercel
  with a database and no S3 bucket); existing local/S3 deployments are
  unaffected. The table is safe for older application versions to ignore.

## Backup & restore

For the supported production Compose stack, use the checksummed scripts and
maintenance-window procedure in [`BACKUP_RECOVERY.md`](BACKUP_RECOVERY.md).
The lower-level commands are:

```bash
npm run db:backup -- ./backups/inkverse-2026-12-24.json   # [path optional]
npm run db:restore -- ./backups/inkverse-2026-12-24.json
```

Backups are JSON manifests (`kind: "inkverse-backup"`, `version: 1`)
containing the full store document. The CLI works in both modes:

- **PostgreSQL mode**: exports/imports the `inkverse_store` document and
  rebuilds the relational mirror after restore.
- **JSON mode**: copies the store document file (with schema version check
  on restore).

Operational notes:

- Stop the server (or restart it immediately after) when restoring into
  PostgreSQL — a running instance holds its own in-memory copy and a
  debounced save could overwrite the restored document.
- Test restores on staging before relying on them in production.
- The JSON store is single-process: never point multiple replicas at the
  same file. Use external volume backups for `data/` (including `uploads/`).

## Verification

`tests/postgres-engine.test.js` runs all migrations (001–011), the mirror sync
(including FK cascades), transaction rollback on failure, and backup/restore
against real PostgreSQL semantics — via PGlite (PostgreSQL compiled to WASM)
by default, or a real server when `INKVERSE_PG_URL` is set:

```bash
npm test                                   # includes the engine tests
INKVERSE_PG_URL=postgres://user:pass@host/db npm test
```
