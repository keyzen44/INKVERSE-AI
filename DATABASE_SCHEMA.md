# INKVERSE-AI — Database schema

INKVERSE-AI runs in one of two storage modes with the same domain model:

1. **Embedded JSON document store (default).** A single JSON file
   (`INKVERSE_DATA_FILE`, default under the project/data dir) holds the whole
   dataset. `server/store.js` loads it at boot, applies in-place migrations,
   and rewrites it on every `save()`. Current document `schemaVersion` is
   **11**. This is the mode exercised by the test suites.
2. **PostgreSQL mirror (opt-in).** With `DATABASE_URL` configured, the server
   mirrors the document store into relational tables defined by
   `server/db/migrations/001–010`. The JSON document remains the runtime
   source of truth for the API; Postgres provides querying, backups and
   operational tooling. See `docs/MIGRATIONS.md` for rollout/rollback notes.

## Document store shape (schema v11)

```jsonc
{
  "schemaVersion": 11,
  "users/accounts": [ /* accounts, sessions, verifications, resets */ ],
  "novels": [
    {
      "id": "…", "title": "…", "genre": "…", "ownerId": "…",
      "mainBranchId": "…", "activeBranchId": "…",
      "branches": [
        { "id": "…", "name": "Main", "data": {
            "chapters":    [ { "id", "number", "title", "content", "status", "revision", "scenes" } ],
            "entities":    [ { "id", "name", "type", "description", "role", "profile", "psychology", "state" } ],
            "relationships": [ { "id", "from", "to", "label", "strength" } ],
            "secrets":     [ { "id", "title", "knowledge", "knowledgeMap" } ],
            "events":      [ { "id", "title", "chapter", "entityIds" } ],
            "memories":    [ { "id", "kind", "title", "body", "importance" } ],
            "assets":      [ { "id", "name", "type", "url", "entityId" } ],
            "plot":        { "versions": [ { "id", "nodes" } ] },
            "manga":       [ { "id", "title", "panels" } ],
            "dismissedConflicts": []
        } }
      ],
      "worlds3d":   [ { "id", "name", "settings", "objects", "states" } ],
      "scenes3d":   [ { "id", "name", "objects", "transition" } ],
      "characterDesigns": [ { "entityId", "design" } ],
      "characterLocks":   [ { "entityId", "snapshot", "history", "verifications" } ],
      "rooms":            [ { "id", "name", "members", "invites", "comments", "suggestions", "activity" } ],
      "publication":      { "visibility", "chapters": { "<chapterId>": { "published", "publishAt" } }, "warnings", "previewToken" },
      "imageAssets":      [ { "id", "kind", "provider", "fileId", "width", "height" } ]
    }
  ],
  "community": [ /* ratings, reviews, likes, follows across novels */ ],
  "reading":   [ /* per-user reading progress / library records */ ],
  "readingHistory": [ /* private per-reader chapter events, newest 500 per reader */ ],
  "storyShares":    [ /* aggregate share counters per story */ ],
  "mangaReading":   [ /* per-user manga reading progress */ ],
  "collections": [ /* user story collections */ ],
  "notifications": [], "journals": [ /* encrypted journal records; see below */ ], "files": [], "activity": [], "trash": [],
  "imageSettings": {}, "imageJobs": [], "aiSettings": {}, "aiUsage": {}, "companion": {}
}
```

Room members carry ranked roles (`owner > admin > editor > contributor >
viewer`); invitations store only a SHA-256 token hash plus expiry/status.
Character-lock snapshots freeze appearance text, 3D design parameters and
reference-image roles at lock time.

### Journal records (Phase 8)

Journal entries are deliberately **not** stored as plaintext in either the JSON
document or `journal_entries.data jsonb`:

```json
{ "id", "ownerId", "date", "privacy": "private", "aiConsent", "clientEncrypted",
  "payloadEnc": "jenc:1:<iv>:<tag>:<ciphertext>",
  "clientCipherEnc": "jenc:1:…", "createdAt", "updatedAt" }
```

`payloadEnc` is AES-256-GCM over `{title, content, notes, tags, mood,
attachments[]}`; `clientCipherEnc` is an additional server-key seal around the
browser's passphrase-derived cipher object. Title, content, notes, mood, tags
and image data URLs never appear in the document. Deleting an entry removes the
envelope, saves the document, and purges the same id from the pre-change `.bak`.
Legacy plaintext records are encrypted on boot (and the pre-migration backup is
scrubbed). No schema version bump is needed because the change is in the
document payload, not the collection shape.

In-place migrations run at load (`store.js`): each `schema < N` step upgrades
the document forward and the result is saved. Older files therefore open
unchanged in current builds; keep a backup before first boot on a new major
(see `docs/DEPLOYMENT.md`).

## PostgreSQL mirror

| Migration | Tables |
| --- | --- |
| `001_core.sql` | `inkverse_migrations`, `inkverse_store`, `users`, `sessions`, `password_resets`, `novels`, `branches`, `chapters`, `characters` |
| `002_indexes.sql` | indexes for the core tables |
| `003_normalize.sql` | `comments`, `notifications`, `files`, `journal_entries`, `reading_progress`, `ai_memories` |
| `004_intelligence.sql` | `consistency_issues`, `plot_versions`, `scenes3d` |
| `005_phase2.sql` | `world_scenes`, `character_designs` (plus Phase 2 support columns) |
| `006_phase3.sql` | `character_locks`, `collaboration_rooms`, `companion_data`, `collections` |
| `007_foundation.sql` | dashboard activity and Phase 1 identity/preferences columns |
| `008_writing_studio.sql` | AI studio generation history, trash and writing usage |
| `009_world_intelligence.sql` | `context_embeddings` (created only where pgvector is available) |
| `010_image_studio.sql` | `image_assets`, `image_jobs` |

The mirror is written through the same `store.save()` path as the JSON file,
so switching modes does not change API behaviour. Embedded-PGlite is used in
tests to validate migration SQL locally; a server-class PostgreSQL instance
(RDS/Cloud SQL/self-hosted) still requires operator verification before being
declared production-ready.
