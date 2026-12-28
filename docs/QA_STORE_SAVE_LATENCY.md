# Store.save() latency audit (task 11)

Status: **investigated; not implemented.** `Store.save()` is synchronous by
design (`JSON.stringify` + `fs.writeFileSync` + atomic rename) and rewrites the
entire document on every mutation. The measurement below is reproducible with
`node scripts/store-save-benchmark.mjs --runs 5` (temporary directory only; no
repository or configured database data is touched).

## Measurements

Environment: Node 22.22.3, linux x64, this sandbox, `--runs 5`, synthetic
UTF-8 filler document.

| Document | Mean | Min | Max |
| --- | ---: | ---: | ---: |
| 1 MB | 11.4 ms | 10.0 ms | 12.7 ms |
| 10 MB | 59.2 ms | 53.4 ms | 75.1 ms |
| 50 MB | 348.5 ms | 340.3 ms | 363.2 ms |

These figures exclude PostgreSQL mirror work (`syncRelationalMirror` runs
after the file write and is awaited by the debounced backend). At 50 MB the
event loop is blocked for roughly a third of a second per save, so a burst of
autosaves serializes request latency and can delay SSE keep-alives. The cost
scales roughly linearly with document size.

## Proposed plan (not implemented)

1. **Write-behind queue, coalescing.** Keep the in-memory document canonical;
   schedule one asynchronous `fs.promises.writeFile(tmp)` + `rename` per dirty
   interval, coalescing multiple mutations into one snapshot. Return from the
   request after the in-memory mutation, expose a flush hook for graceful
   shutdown and for the account-deletion path. This removes the event-loop
   stall without changing the on-disk format.
2. **Bounded backpressure + explicit durability.** Cap the queue to one
   in-flight write and one pending snapshot; add an opt-in `fsync`/directory
   sync mode for operators who need power-loss durability, and log rejected
   saves instead of silently losing them.
3. **Delta/journal format.** Append small mutation records (novel id + changed
   paths) and compact periodically, or move the durable store to the existing
   PostgreSQL document with row-level updates. This is the only way to make
   save cost proportional to the changed story rather than the whole workspace.
4. **Retire the synchronous fallback carefully.** Keep the atomic temp+rename
   path for small deployments, with a size threshold and a documented
   single-process assumption; the current server already assumes one writer per
   store file.

No new dependency is required for steps 1–2. Steps 3–4 are schema/persistence
work and need a separate decision (and a migration plan) before implementation.

## Remaining risk

The benchmark uses synthetic filler, not a real workspace with many small
objects; JSON object count and string escaping can change absolute timings. The
measurement does not include competing HTTP traffic, slow disks, antivirus on
Windows, or PostgreSQL mirror latency. A production-size capture should be
taken before choosing a threshold.
