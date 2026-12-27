# Phase 4 — World Builder and Story Intelligence

A fictional universe that stays connected to the story: one world document,
typed and hierarchical locations, a searchable world bible, a timeline with
dependencies, periods, flashbacks and alternate timelines, a continuity
guardian that checks the manuscript against all of it, and persistent story
memory that decides what the AI is allowed to know before it writes.

Everything is additive. The JSON document store stays the source of truth and
every screen is manually editable; nothing here rewrites prose.

- UI: `src/WorldBible.tsx` + `src/worldbible.css`, reachable from the sidebar's
  **World bible** item (`#world`). Five connected tabs: World, Locations,
  World bible, Timeline, AI context.
- Server: `server/world-builder.js`, `server/retrieval.js`,
  `server/embeddings.js`, `server/world-consistency.js`.
- Tests: `tests/world.test.js` (8 tests) and `scripts/world-ui.mjs`
  (Playwright + axe at 1440 px and 390 px).

## 1. World document

`GET/PUT /api/novels/:id/world` stores twelve editable fields:

| Field | Kind |
| --- | --- |
| `name`, `genre` | text |
| `description`, `history`, `geography`, `politics`, `technology`, `magic` | long text |
| `civilizations`, `cultures`, `languages`, `species` | lists (comma separated in the UI) |

`GET` also returns `fields` (label/max/kind metadata) and
`completeness { filled, total, percent }` so the UI can show what is still
missing. `PUT` is a partial update: omitted fields keep their value, so a
single field can be edited without resending the document. Unknown fields are
rejected by `server/validation.js` (400).

## 2. Locations

Locations are real `Location` entities, so the graph, world bible, exports and
consistency engine already understand them. Phase 4 adds:

- `locationKind`: `continent`, `country`, `city`, `village`, `building`,
  `forest`, `mountain`, `ocean`, `secret`.
- `parentId` — a cycle-free hierarchy (`GET /locations` returns both a flat
  list and a nested `tree`).
- `secret` (automatic for `secret` kind) and an optional `revealChapter` gate.
- `warnings[]` for missing parents and loops; author writes that would create a
  loop or a self-parent are refused with 400, and deleting a parent reparents
  its children instead of orphaning them.

## 3. World bible

`GET /api/novels/:id/world-bible?q=` aggregates the whole knowledge repository
with one shape:

- world rules (`ruleKind`: `world` | `magic` | `lore`) with a `forbidden[]`
  list the guardian enforces,
- character facts (occupation, goals, weaknesses, fears),
- locations, approved relationships, important objects,
- historical events and timeline events.

Entries are graph entities (`World rule`, `Object`, `Historical event`) created
through `POST /api/novels/:id/world-bible/entries`
`{ kind: rule|magic|lore|object|history, title, summary, forbidden?, detail?, chapterId? }`
and edited/deleted by id. `q` filters across titles, summaries and forbidden
phrases. Characters, relationships and timeline events are read-only here —
they keep their own editors.

## 4. Timeline

Events stay in `data.timeline` and gain: `order`, `dependsOn[]`,
`periodId`, `flashback`, `timelineId`, `locationId`, `importance`. Historical
periods live in `data.periods`, alternate timelines in `data.timelines` (a
`main` timeline always exists).

- `GET /api/novels/:id/timeline-board?timeline=main|all|:id` returns events
  sorted by `order` then chapter, character participation, period/location/
  timeline names, periods and timelines with event counts, and `warnings[]`:
  dependency cycles, missing dependencies, dependencies that happen later,
  flashbacks without a period, unknown periods or timelines.
- `POST/PATCH/DELETE …/timeline/events[/:eventId]`,
  `POST …/timeline/events/:eventId/dependencies { dependsOn[] }`.
  Dependency loops are rejected at write time (400) and validated on a
  projected copy, so a refused request never half-applies.
- `GET/POST/PATCH/DELETE …/timeline/periods[/:periodId]` — deleting a period
  clears it from events.
- `GET/POST/PATCH/DELETE …/timeline/timelines[/:timelineId]` — `main` cannot be
  renamed or removed; deleting an alternate timeline removes only its events.
- Flashbacks (`type: Flashback` or `flashback: true`) are anchored to a period
  so the reader knows how far back the story moved.

## 5. Story continuity guardian

`analyzeConsistency` now runs eight Phase 4 detectors
(`server/world-consistency.js`) in addition to the original ten. Every issue
carries `kind`, `severity` (`critical` | `warning` | `suggestion`), the
`chapter`/`chapterId` it concerns, `entityIds`, `evidence[]` (quotes and
numbers) and a `suggestion`; author decisions (`resolved`/`ignored` + notes)
survive re-analysis through `mergeIssues`.

| Detector kind | Finds |
| --- | --- |
| `age-inconsistency` | the same character at different ages for one chapter |
| `location-conflict` | a character in two locations in one chapter (critical when one is secret) |
| `timeline-cycle`, `timeline-order`, `timeline-missing-dependency`, `timeline-unknown-period`, `timeline-unknown-branch`, `flashback-without-period` | broken chronology |
| `forgotten-ability` | abilities on the sheet that dropped out of the chapter snapshots |
| `relationship-conflict` | two approved relationship kinds overlapping the same chapter window |
| `world-rule-violation`, `world-rule-conflict` | a chapter containing a rule's forbidden phrase, or two rules that contradict each other |
| `secret-known-early` | enough of a secret's language on the page before its planned reveal chapter |
| `duplicate-event` | repeated events, or two versions of one event that disagree about location |

The existing **Story consistency** page lists these with chapter, evidence and
resolution controls; nothing is changed without author approval.

## 6. Persistent AI memory (retrieval)

`server/retrieval.js` builds the context before writing:

```
score = lexical × 3 + semantic × 2 + kindWeight + chapterProximity + pin
```

- Lexical: Jaccard over `server/memory.js` tokens.
- Semantic: cosine over a deterministic 256-dimension hashing embedding
  (`local-hash-256`, `server/embeddings.js`) — no model, key or network needed,
  and identical text always produces identical vectors.
- Candidates: characters, world document, locations, world/magic/lore rules,
  objects, timeline events, secrets, unresolved plot threads and approved
  project memories.
- Secrets are gated: an item appears only when `actualChapter || plannedChapter`
  is at or before the chapter being written. The author-only preview can pass
  `includeHidden: true` to inspect hidden material without exposing it to
  generation.
- Every item returns `score`, `lexical`, `semantic` and a human `reason`
  ("matches “salt”, “oath” · chapter 2").

`buildStoryContext` uses retrieval for every AI tool, and
`POST /api/novels/:id/context/preview { chapterId?, query?, limit?, includeHidden? }`
returns the same ranking, the prompt lines, and the chapter it was scoped to.
The **AI context** tab shows that list, the reasons, and the prompt lines.

### pgvector is optional

- `GET /api/context/vector/status` — `{ available, storage: in-process|pgvector, reason, model, dimensions }`.
  Never throws: JSON store → `json-store`, missing extension →
  `extension-missing`, database errors reported as text.
- `POST /api/context/vector/setup` (admin only) — creates the extension and
  `context_embeddings` table; responds 409 `pgvector_unavailable` when the
  database cannot support it, and authoring continues in process.
- Preview persists embeddings best-effort when pgvector is present; a failing
  row never fails a request.

## 7. Seed and data model

The demo story now has a world document, three historical periods, three
locations plus a nested secret chamber, two timelines, seven timeline events
(with a flashback and dependencies), two open plot threads, and magic-rule
metadata. Existing seed counts changed: `The Last Ember` now has **17** graph
entities (was 12).

No new top-level store keys were added: the world document, periods and
timelines live inside `branches.data`, so the JSON store schema stays at **v9**
and PostgreSQL persists them through `branches.data` (jsonb). Migration
`009_world_intelligence.sql` only prepares the optional `context_embeddings`
table and succeeds even without pgvector.

## 8. Tests and commands

```bash
npm test              # 176 tests (tests/world.test.js runs 8)
npm run test:world    # Playwright + axe for the world builder
npm run test:ui       # full browser suite, now includes the world builder
npm run typecheck
npm run build
```

`tests/world.test.js` covers the world document, location hierarchy and loop
rejection, world bible aggregation/search, timeline ordering/dependencies/
periods/flashbacks/alternate timelines, seeded contradictions for every
detector family, retrieval accuracy and chapter-gated secrets, vector status
degradation, and cross-account isolation.

## 9. Deliberate limits

- Retrieval is deterministic and local; there is no hosted embedding model to
  configure or leak story text to.
- The guardian is rule-based and inspectable; it reports evidence, never
  "fixes" prose on its own.
- Alternate timelines are story-planning constructs tagged onto events. They
  do not fork branches; use story branches for narrative forks.
- Locations are graph entities, not a GIS: coordinates and 3D scenes remain the
  separate world-builder/3D features.
