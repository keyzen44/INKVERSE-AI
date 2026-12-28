# PostgreSQL multi-instance write audit (task 12)

Status: **confirmed defect; fix not implemented (needs a product/persistence
decision).**

## Finding

`PostgresBackend` stores the whole store document as one `jsonb` row
(`inkverse_store` id = 1). `init()` reads that row once, `scheduleSave()` keeps
the last in-memory document, and `saveNow()` writes it back with an
`ON CONFLICT ... DO UPDATE` upsert. There is no version column, ETag,
compare-and-swap, advisory lock or delta/merge step. `syncRelationalMirror()`
then reconciles every relational table to that snapshot, including deleting
rows absent from it.

Consequently two app instances that both load the same row will overwrite one
another: the last save wins and the loser's novel/chapter edits disappear. The
mirror can likewise remove the loser's rows.

Reproduction:
`tests/postgres-engine.test.js` →
`two app instances using the same PostgreSQL document can overwrite each other (last-write-wins)`.
It runs against real PostgreSQL semantics through PGlite, loads two replicas,
saves A, then saves stale B, and asserts B's document replaces A's. The test
passes, which is the proof that the unsafe overwrite is the current behaviour.

## Why it matters

The JSON-file deployment is explicitly single-process. The PostgreSQL adapter
is described as supporting replicas/restarts, so an operator may run more than
one instance (rolling deploy, serverless concurrency, horizontal scale) and
reasonably expect edits not to vanish. Vercel/serverless is the most likely
place to hit this.

## Options (not implemented)

1. **Single-writer mode (smallest safe change).** Document and enforce one app
   writer per database using a PostgreSQL advisory lock; refuse to start or
   serve writes on a second writer. This is honest but blocks horizontal
   scale.
2. **Optimistic concurrency.** Add a monotonically increasing revision or
   `updated_at`/ETag to `inkverse_store`; `upsertStoreDocument` uses
   `WHERE revision = $expected` and returns a conflict when zero rows change.
   The store then reloads and either retries against the new document or asks
   the client to refresh. This requires an API conflict path and a merge policy
   for simultaneous edits.
3. **Per-novel/row persistence.** Move away from one whole-workspace document
   to novel/chapter rows (the mirror already has most of this shape), so
   independent stories do not contend. This is the durable architecture but
   needs migrations and a fallback for relational-only data.
4. **Event log + projection.** Append mutations with instance IDs and compact;
   allows recovery and conflict detection but adds the most complexity.

Until one is chosen, the operator-facing documentation should state that the
PostgreSQL backend is last-write-wins and that only one write-serving instance
is safe. No deployment/merge action is part of this task.

## Verification limits

PGlite is a genuine PostgreSQL build, but this sandbox did not have a live
PostgreSQL server. The test exercises the actual backend SQL and transaction
semantics against PGlite. Network partitions, transaction isolation timing and
connection-pool behaviour under a real server remain unverified.
