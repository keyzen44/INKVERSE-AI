# Development Roadmap — Inkverse AI

**Phase 0 deliverable.** The recommended order of work after the audit at commit `40f8e3a`.
Inputs: [`docs/PROJECT_AUDIT.md`](./PROJECT_AUDIT.md),
[`docs/FEATURE_CHECKLIST.md`](./FEATURE_CHECKLIST.md),
[`docs/ACCEPTANCE_CHECKLIST.md`](./ACCEPTANCE_CHECKLIST.md), and the phase ladder in
[`docs/MASTER_PLAN.md`](./MASTER_PLAN.md).

## How this ladder differs from `MASTER_PLAN.md`

One change, and it is deliberate: **journal privacy and the small correctness fixes move
from P6 to P1.** The audit found shipped behaviour that contradicts a stated blueprint
promise — a journal entry can be marked public and is then served anonymously
(`docs/PROJECT_AUDIT.md` C1). Leaving a known privacy contradiction in place for five
phases is not defensible, and the fix is small, isolated and testable. Everything else keeps
the MASTER_PLAN numbering so existing references stay valid.

Estimates are engineer-days for one senior full-stack engineer, including tests and docs.
They are planning ranges, not commitments.

---

## P0 — Audit and plan (this phase)

**Goal:** establish truth before touching code. **Status: delivered.**

- Read-only audit of 268 files, 242 routes, 24 tables; security, data, AI, frontend,
  responsive, accessibility and performance reviewed.
- Four documents: audit, feature checklist, architecture, roadmap.
- No source change, no deletion. Awaiting authorization for P1.

**Exit criteria met:** every claim is evidence-bound; baseline gates green
(typecheck · 135/135 tests · build · 104/104 interactions · 120 axe scans 0 violations ·
`npm audit` 0).

---

## P1 — Privacy, correctness, and the ground truth of the docs

**Why first:** one privacy promise is broken, three writing modes degrade offline, two
memory APIs coexist, and the documentation contradicts the code. All are small, all are
risk-reducing, and all make later phases cheaper.

| Work | Detail | Files |
|---|---|---|
| 1.1 Journal privacy ✅ Phase 8 | Remove the `public` privacy option and the unauthenticated `GET /api/reader/journals/:id`; migrate any existing `privacy: 'public'` rows to `private` with a one-line audit note. Add a test that asserts the route is gone and journals are unreachable anonymously. | `src/Journal.tsx`, `server/journal.js`, `tests/platform.test.js`, migration `007` |
| 1.2 Mode parity | Give `Rough Notes to Story`, `Narration Generation`, `Story Continuation` real offline branches in `engine.js`, and add a unit test that every UI mode resolves to a non-generic draft. | `server/engine.js`, `src/Writing.tsx`, new `tests/engine-modes.test.js` |
| 1.3 One memory API | Choose `data.memory` as canonical; keep `/memories*` and `/memory-context`, delete the legacy `/memory*` surface and its UI call sites, migrate `novel.memories` content once. | `server/index.js`, `server/intelligence.js`, `src/Memory.tsx` |
| 1.4 Environment truth | Complete `.env.example` (Ollama, ComfyUI, S3, storage provider, upload dir, SMTP, pgvector, trust proxy, auth mode) with a "safe self-host" comment block; fail closed if `NODE_ENV=production` and auth mode is unset. | `.env.example`, `server/security.js`, `docs/DEPLOYMENT.md` |
| 1.5 Docs consolidation | Merge root `ARCHITECTURE.md` into `docs/ARCHITECTURE.md` (pointer left behind); move the 25 root report files to `docs/history/`; correct `docs/ACCEPTANCE_CHECKLIST.md` rows 6.1, 6.5, 4.3 (see checklist §13). No deletions without approval. | `*.md`, `docs/` |
| 1.6 Destructive-action UX | Replace `confirm()` with the design system's `Modal` (10+ call sites) so focus is trapped and Esc/Enter behave consistently. | `src/*.tsx`, `src/styles.css` |
| 1.7 Layout nits | `.knowledge-table` responsive container at ≤1024; 3D label overflow at 360 px. | `src/workspace.css`, `src/Overview.tsx` |
| 1.8 Static gates | Add ESLint (flat config, `typescript-eslint` + `react-hooks`) and `c8` coverage reporting; wire both into CI as **report-only** this phase, blocking from P2. | `package.json`, `eslint.config.js`, `.github/workflows/qa.yml` |

**Exit criteria:** `npm test` includes the new privacy + mode-parity tests; an anonymous
`GET /api/reader/journals/:id` returns 404; `npm run test:ui` still 104+/104; docs are
consistent with code; no user-visible regression in the 14-route design suite.

**Risk:** the memory-API removal touches the writing path — do it behind a test that
compares retrieval context before and after.

---

## P2 — Semantic story memory (the differentiator)

**Why:** the blueprint's layered memory is the feature that makes long-form AI writing
usable; today retrieval is lexical (checklist 11.5).

| Work | Detail |
|---|---|
| 2.1 Embeddings provider | Add an embeddings capability to `providers.js`: OpenAI-compatible `/embeddings`, Ollama `nomic-embed-text`, and a deterministic local hashing embedder so offline still works. Configurable model + dimensions. |
| 2.2 pgvector | Migration `008`: `CREATE EXTENSION vector`, `memory_embeddings(id, novel_id, branch_id, scope, ref_id, content, embedding vector(N))`, HNSW index. Behind a flag for SQLite/JSON-only installs. |
| 2.3 Write path | On chapter save / character / world / timeline mutation, chunk + embed (queued, batched, idempotent by content hash). Never block the save. |
| 2.4 Read path | Hybrid retrieval in `memory.js`: lexical + vector with reciprocal-rank fusion, token budget unchanged, scene/chapter recency weighting. |
| 2.5 Explainability | `GET /novels/:id/memory-context` returns per-item attribution (layer, score, reason) and the writing studio shows "why this context". |
| 2.6 Evaluation harness | A deterministic fixture set (10 seeded stories) measuring retrieval hit-rate at fixed budgets, so quality changes are measurable rather than argued. |

**Exit criteria:** vector search returns relevant context for all 10 seeded originals;
hybrid beats lexical on the fixture harness; offline installs still generate; embedding
failures never break saving; new tests for chunking, idempotency and fusion ranking.

**Estimate:** 8–12 days. **Dependency:** none beyond P1.

---

## P3 — AI authoring depth

**Why:** closes the remaining "AI novel studio" gaps and makes the writer's experience feel
finished rather than capable.

| Work | Detail |
|---|---|
| 3.1 Character voice profiles | Style card per character (vocabulary, rhythm, verbal tics, forbidden words) injected into every prose and dialogue prompt; drift check against the card. Fixes checklist 4.6. |
| 3.2 Translation / transcreation | Target-language + register controls, chapter-scoped translation with glossary of names/terms, side-by-side review, never overwrite the source. |
| 3.3 TTS read-back | Audio provider abstraction (Ollama-adjacent local engines and OpenAI-compatible `/audio/speech`), per-character voice casting, chapter playback with sentence highlighting, cache per chapter/voice. |
| 3.4 AI settings page | Real settings surface: provider choice, endpoint, model, connectivity test (`/api/providers/status|test`), embedding model, image backend, audio backend — keys stay env-only and are never entered in the browser. Fixes 11.2/11.3. |
| 3.5 Critic mode | Structured critique (pacing, stakes, voice, clarity) with per-issue anchors into the text and one-click "apply suggestion" through the existing draft/accept flow. |
| 3.6 Three-way merge | Merge a draft with the current chapter using a diff view (accept hunks), completing 2.5. |
| 3.7 Prompt presets | Saveable custom instruction sets per project. |

**Exit criteria:** each item has a unit test for its pure logic and a browser check for its
UI; generated audio plays and caches; translation never mutates the source chapter; the
settings page never transmits or stores a key.

**Estimate:** 12–16 days. **Dependency:** P2 for critic/voice retrieval quality.

---

## P4 — Manga studio depth

**Why:** the pipeline exists end-to-end; the craft layer does not.

| Work | Detail |
|---|---|
| 4.1 Direct manipulation | Drag/resize/rotate panels on the page canvas, snap guides, z-order, with undo/redo (shared command stack pattern already proven in `CharacterStudio`). |
| 4.2 Layout toolkit | Crop/letterbox, bleed and margin presets, gutter control, page templates, spread view. |
| 4.3 Reference conditioning | Send the character's approved reference image to the image backend (IP-Adapter/ControlNet where available), with graceful degradation to prompt-only and a visible indicator of which mode produced the panel. |
| 4.4 Bubble typography | Font family/size/alignment per bubble, tail direction, auto-fit, RTL support. |
| 4.5 Batch operations | Multi-chapter export, batch regenerate with progress and cancel, per-batch cost estimate. |
| 4.6 Consistency review | Side-by-side reference vs. panel drift score with "regenerate this panel" action. |

**Exit criteria:** undo/redo covers every panel mutation; exports remain byte-identical in
structure (PNG/JPEG/PDF/webtoon) after layout changes; the manga UI harness covers drag,
undo and batch export; no panel operation requires a page reload.

**Estimate:** 14–18 days. **Dependency:** P3.3 only if audio is wanted in animatics.

---

## P5 — Reader depth and publishing quality

| Work | Detail |
|---|---|
| 5.1 Reading preferences | Font family, justified/ragged, column width, sepia/high-contrast, image quality (data saver), persisted per user. |
| 5.2 Author replies | Threaded replies on reviews/comments, author badges, moderation (hide/delete own). |
| 5.3 Notification centre | Surface the notifications `jobs.js` already creates (scheduled publish, replies, follows) with read state. |
| 5.4 Interactive branches | Reader-side branch choice on published stories, with progress per path. |
| 5.5 Offline reading | Service-worker cache of the current chapter/page set, explicit "save for offline". |
| 5.6 Series model | Multi-volume/series grouping, "next chapter" auto-advance, reading lists/collections beyond bookmarks. |
| 5.7 Publishing metadata | EPUB with cover + metadata, per-chapter scheduled release calendar, draft preview links for beta readers. |

**Exit criteria:** reader-only accounts can complete every flow without a writer surface;
notification inbox matches server-side events; axe stays at 0 violations on the new
surfaces.

**Estimate:** 12–15 days.

---

## P6 — Collaboration and data integrity

**Why:** real-time collaboration cannot be honest on last-write-wins whole-document storage
(audit A1).

| Work | Detail |
|---|---|
| 6.1 Storage split | Move chapters to their own rows with `version` + `If-Match`; keep the document for the rest. Migration + backfill + dual-read window. |
| 6.2 Conflict-safe edits | Optimistic concurrency on chapter save, server-side 409 with the winning version, client diff/rebase prompt. |
| 6.3 Room roles and permissions | Owner/editor/commenter/beta-reader, per-chapter locks, audit trail per room. |
| 6.4 Suggestion workflow | Inline suggestions with accept/reject and attribution, replacing free-text comments where structure is needed. |
| 6.5 Presence polish | Live cursors in the editor (SSE already exists), typing indicators, reconnect handling. |

**Exit criteria:** two concurrent editors never silently lose a paragraph (proven by a
concurrency test); rooms enforce roles server-side; SSE reconnects without duplicate events.

**Estimate:** 15–20 days. **Dependency:** P1.3, P2.3 (embedding on chapter write).

---

## P7 — Performance, scale, and privacy hardening

| Work | Detail |
|---|---|
| 7.1 Image pipeline | Responsive derivatives (AVIF/WebP + srcset) for landing/cover art; lazy hero; target <1.5 MB initial imagery. |
| 7.2 Draco fast path | Only load the decoder for Draco-compressed GLBs; ship a preflight check. |
| 7.3 Encryption at rest | Journal (and optionally drafts) encrypted with per-user envelope keys; documented key management; migration for existing rows; explicit "encrypted" indicator. |
| 7.4 History compaction | Revision retention policy with export-before-prune; document size ceilings with alerts. |
| 7.5 Caching & pagination | ETag/304 on read endpoints, cursor pagination for all list endpoints, virtualised long lists. |
| 7.6 Load validation | Seeded 50-novel / 5,000-chapter fixture to measure save latency, memory context build time and reader response. |
| 7.7 Auth-mode fail-closed test | Production boot without auth configuration must refuse to start. |

**Exit criteria:** p95 chapter save < 300 ms at 50 novels; initial landing transfer under
1.5 MB; journal rows unreadable without the key; regression gate on bundle size.

**Estimate:** 10–14 days.

---

## P8 — Release readiness

| Work | Detail |
|---|---|
| 8.1 Self-host validation | Real Docker build + Compose up (Postgres, S3, SMTP, Ollama) on a clean host; migration from a P1 database; documented in `docs/DEPLOYMENT.md` with timings. |
| 8.2 Operational surface | `/api/health/ready` checks DB + storage; structured log fields; optional metrics endpoint; backup/restore rehearsal (`db:backup`/`db:restore`). |
| 8.3 Accessibility audit | Manual screen-reader pass (VoiceOver/NVDA) on writing, reading, journal, manga; fix keyboard gaps in 3D controls; documented conformance statement. |
| 8.4 Security review | Dependency re-audit, CSP review (drop `unsafe-inline` for styles), secrets scan of history, upload fuzzing, rate-limit coverage. |
| 8.5 Documentation set | README quickstart (<10 min to running), feature guide with screenshots, API reference regenerated from `docs/API.md`, contributor guide, AGPL notice and third-party licence inventory. |
| 8.6 Vercel decision | Either document Docker-only as the supported path or build a stateless profile; do not leave the blueprint's claim unsupported. |
| 8.7 Release | CHANGELOG, version tag, release notes, upgrade notes, known-limits section that mirrors this audit honestly. |

**Exit criteria:** a new user reaches a generated chapter and a readable manga from a clean
checkout in under 10 minutes; every §18 criterion has fresh evidence; the known-limits
section is accurate.

**Estimate:** 8–12 days.

---

## P9 — Advanced AI intelligence (delivered)

**Status: delivered** as Phase 9 on branch `arena/973128f2-inkverse-ai`.

- `server/creative-intelligence.js` (29 routes), `server/creative-analysis.js`,
  `server/creative-generators.js` and `server/ai-tasks.js`.
- A ten-tab `#intelligence` workspace for twists, what-ifs, ending versions,
  foreshadowing, emotion, character simulation, dialogue, subjective critique,
  context preview, memory housekeeping and per-task models.
- Canon guard: hidden secrets are excluded from prompts and provider output that
  mentions them is discarded. What-ifs, endings and summaries never rewrite the
  manuscript; only an explicit branch creation adds structure.
- Verification: 13/13 Phase 9 tests, 227/227 total server tests, 128 axe scans,
  110/110 interactions, typecheck and build.
- Full report: [`PHASE9_ADVANCED_AI_INTELLIGENCE.md`](./PHASE9_ADVANCED_AI_INTELLIGENCE.md).

## P10 — Professional QA and production release (delivered)

**Status: delivered** as Phase 10 on the same branch.

- Security gaps closed with real-path tests: XSS end-to-end through the rich
  text boundary, cross-account IDOR, CSRF (`Origin` and `Sec-Fetch-Site`),
  private reader projection, prompt-injection secret exfiltration, API abuse,
  and SQL injection against real PostgreSQL semantics (PGlite).
- Rich-text detection now treats every tag-like sequence as markup, closing the
  `<img onerror>` allowlist bypass.
- Production response compression (Brotli/gzip) and immutable hashed-asset
  caching added; measured overview transfer fell from 2.84 MB to 1.89 MB.
- Deployment kit: `deploy/compose.production.yaml`, `deploy/Caddyfile`,
  hardened env example, backup/restore scripts, installation, production,
  backup and local-AI guides.
- Verification: 234/234 server tests, typecheck, build, 14 browser suites,
  128 axe scans/0 violations, 110/110 interactions, 8/8 resilience checks.
- Full report: [`PHASE10_RELEASE_REPORT.md`](./PHASE10_RELEASE_REPORT.md).

## Sequencing and dependencies

```
P0 (done)
 └─► P1 privacy/correctness/docs
      ├─► P2 semantic memory ──┬─► P3 authoring depth ──► P4 manga depth
      │                        └─► P6 collaboration (needs 2.3)
      ├─► P5 reader depth  (independent after P1)
      └─► P7 performance  (independent after P1; encryption needs P1.1)
                                   P8 release gates on all of the above
```

P5 and P7 can run in parallel with P2–P4 if more than one engineer is available; P6 must not
start before 6.1's storage split is understood, because it changes how chapters are written
everywhere.

## Definition of done (every phase)

1. Feature persists through the API and survives reload — no client-only state.
2. Unit tests for pure logic; browser check for the new UI; both in CI.
3. Loading, empty, error and success states implemented and visible.
4. Keyboard reachable, labelled, axe-clean; reduced-motion respected.
5. Docs updated in the same change (`docs/`, `.env.example`, migration notes).
6. No new dependency unless justified in the PR; no key ever crosses to the client.
7. Phase report: what shipped, what is verified, what is simulated, what is deferred.

## Risk register

| Risk | Impact | Mitigation |
|---|---|---|
| Whole-document storage hits a wall mid-roadmap | Blocks collaboration, slows saves | P6.1 storage split scheduled before collaboration; P7.6 load fixture proves the limit early |
| Vector memory silently degrades prose quality | User trust | Fixture harness with hit-rate + human review of 10 seeded stories before shipping the default |
| Image/audio provider costs | Runaway spend in self-host | Usage accounting already exists; add per-user budgets and visible cost before enabling TTS by default |
| Manga canvas work destabilises exports | Data loss, broken PDFs | Export regression tests on fixtures; command stack isolated from renderer |
| Large single-line files make every change risky | Bugs, slow review | Refactor opportunistically in the phase that touches the file; never a big-bang rewrite |
| 3D regressions from unrelated work | Loses product identity | Keep 3D suites in CI; no phase may reduce 3D test coverage |
| Docs drift again | False "done" claims | P1.5 consolidation + the acceptance table is regenerated at every phase exit |

## Explicitly out of scope (unchanged from the blueprint)

Native mobile apps, a payment provider integration beyond the disabled-by-design surface,
full video animation (the animatic is staged stills), and real-time multiplayer 3D.
