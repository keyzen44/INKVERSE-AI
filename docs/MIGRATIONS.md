# Data migrations

Inkverse uses an atomic JSON store at `data/store.json` by default. Set `INKVERSE_DATA_FILE` to use another path. The store is intentionally single-process; do not point multiple replicas at the same file.

## Version 2

On startup, `server/store.js` performs an additive migration from legacy data:

- Creates `accounts`, `sessions`, `passwordResets`, `journals`, `reading`, `community`, and `notifications` arrays when absent.
- Adds `publication: { visibility: 'private', chapters: {}, warnings: [] }` to existing novels.
- Adds `revision: 1`, `versions: []`, and `scenes: []` to legacy chapters.
- Preserves existing story content and graph positions; position defaults are initialized only when absent.
- Backs up the previous store to `<INKVERSE_DATA_FILE>.bak` before writing migration changes.

No SQL database or breaking schema changes were introduced. Future multi-tenant database work should add explicit migrations and preserve import/export compatibility.
