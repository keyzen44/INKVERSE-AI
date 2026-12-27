# INKVERSE-AI — master development plan

Inspection date: 2026-12-26 · branch `arena/973128f2-inkverse-ai` · baseline
commit after restore: `e3870b2` (+ revert commit).

This document is the reference plan for the phased development program.
It records what exists **as measured**, what is missing **as measured**,
and the order in which the remaining blueprint work will be delivered.
Each phase ends with its own completion report and requires explicit
authorization before the next one starts.

---

## 1. Repository inspection (facts, not claims)

### 1.1 Shape

| Area | Files | Lines |
|---|---|---|
| `src/` (React 18 + TypeScript SPA, Vite) | 57 | 15,215 |
| `server/` (Express 4, ESM, 32 modules) | 42 | 7,100 |
| `tests/` (node:test, 20 suites) | 20 | 3,987 |
| `scripts/` (Playwright QA harnesses) | 10 | 1,446 |
| `content/originals` (10 original stories) | 30 | 1,826 |
| `docs/` + root reports | 44 + 25 | ~740 + reports |
| `public/` (brand + original art, no binaries policy respected elsewhere) | 28 | — |

- **API surface:** 242 route registrations across 32 server modules.
- **Persistence:** atomic JSON document store (`data/store.json`) with an
  optional PostgreSQL document + relational mirror; additive, idempotent
  migrations in code (`Store.migrateData`, schema v7) plus six SQL
  migrations (`001_core` … `006_phase3`).
- **Tests:** 20 suites, **135 passing**; six Playwright harnesses
  (smoke, design/axe, interactions, originals, manga reader/studio, perf).
- **Dependencies:** 14 runtime, 13 dev. No linter is configured.
- **Tooling gaps in this environment:** no Docker daemon, no live
  PostgreSQL/S3/SMTP/AI endpoint, software OpenGL only, no Vercel project.

### 1.2 Verified working systems (spot-checked against routes, UI and tests)

Accounts/roles/sessions · novel + chapter + branch CRUD with revision
history · rich-text editor with autosave · AI generation with 16 styles,
8 controls, compare/accept/reject, labelled local fallback · layered
project memory (lexical) · character studio (profile/psychology/hidden/
development) · knowledge + secrets + continuity checks · relationship
network + family tree · world bible + 3D world builder · scene composer,
animatic, 3D timeline · manga storyboards, panels, bubbles, publishing and
public manga reader · cover designer · reader platform (discovery,
typography, spoiler-safe companion, library, comments/reviews/follows) ·
private journal with consent-gated AI · publishing (private/unlisted/
public/scheduled) · exports (md/txt/pdf/docx/epub + manga PNG/JPEG/PDF/
webtoon) · moderation, notifications, collections · AI provider manager
(OpenAI-compatible, Ollama, ComfyUI, local) · Docker/compose config ·
CI on Linux + Windows.

### 1.3 Measured gaps against the blueprint

| Blueprint requirement | Measured state |
|---|---|
| §10.3 Layer-3 memory: vector/semantic retrieval (pgvector + embedding model) | **Missing.** `server/memory.js` ranks by token overlap + importance only; no embeddings provider, no vector index, no migration for one. The blueprint calls this the core of long-novel consistency. |
| §10.1/§13 embedding + speech models; AI voice narration | **Missing.** No embeddings or TTS provider in `server/providers.js`; no audiobook surface. |
| §13 Story translation | **Partial.** Generation accepts a language field; no dedicated translate-chapter workflow or glossary/name-preservation rules. |
| §13 Character voice profiles | **Partial.** Speaking style lives in psychology text; not enforced per character during dialogue generation. |
| §13 Lore dependency tracker | **Missing.** |
| §13 Interactive story mode (reader-facing) | **Missing.** Branches exist for authors only. |
| §E3 Advanced manga editor (drag/resize panels, bubble placement) | **Partial.** Grid presets + bubble slot/kind exist; no free panel geometry or undo/redo in the composer. |
| §I3 Writing statistics / streaks | **Partial.** Word goal + autosave exist; no streak/statistics history. |
| §Collaboration (multi-author) | **Partial.** Rooms with SSE presence, comments, suggestions; no concurrent text editing or CRDT/OT. |
| §G3 Optional client-side encryption for journal | **Done (Phase 8)** — passphrase-derived AES-GCM in `src/journalCrypto.ts`; server stores only sealed ciphertext. |
| Testing/quality tooling | **Missing linter**; no coverage measurement; no dependency/secret scan gate in CI. |
| Deployment verification | Docker build, live PG/S3/SMTP/AI, real-GPU FPS and Vercel remain operator-blocked. |

---

## 2. Delivery phases

Ordering rule: each phase must make a *user-visible* capability real
(server + persistence + UI + tests + docs), never a mockup. Phases are
sized so one phase is verifiable in a single working session and leaves
the product shippable.

### Phase 1 — Long-term story memory (semantic retrieval)
- Embedding provider abstraction: OpenAI-compatible `/embeddings`,
  Ollama, and a deterministic local hashing embedder so the app still
  works with no model server (labelled honestly).
- Vector index: PostgreSQL + pgvector when the extension exists, JSON
  vector column fallback otherwise; additive migration with guard.
- Hybrid ranking (lexical overlap + cosine) with configurable weights,
  recency/importance priors and a token budget for context assembly.
- Re-index on memory/chapter change (background job), index status
  endpoint, and retrieval explain endpoint used by the writing studio.
- Tests: unit ranking, migration guard, API contract, regression that
  generation context stays within budget. Benchmark script with a
  fixed query set.

### Phase 2 — AI authoring depth
Chapter translation workflow (glossary + name protection + side-by-side
diff), character voice profiles enforced in dialogue modes, AI writing
critic report (pacing/plot/prose with scores and cited passages), multiple
ending generator surface, and audiobook narration (TTS provider
abstraction: OpenAI-compatible + Piper HTTP + browser fallback) with
chapter audio persistence and an export.

### Phase 3 — Manga and comic studio depth
Free panel geometry (drag/resize) with grid snapping, bubble drag
placement, motion lines/effects, undo/redo history, per-page download,
and cross-chapter webtoon compilation. Character reference reuse stays
mandatory for every generated panel.

### Phase 4 — Reader platform depth
Author-defined decision points + reader-facing interactive branch choice
(spoiler-safe), reading statistics and streaks, manga reader quality
selection, and richer library shelves.

### Phase 5 — Collaboration
Rooms evolve from comments/suggestions to suggestion-based co-editing
with section locks, presence cursors and a full audit trail; evaluate
CRDT (Yjs) versus operational transforms before implementing.

### Phase 6 — Privacy and security
Optional client-side encryption for journal entries (WebCrypto, wrapped
per-user key, explicit unlock), AI-processing consent ledger, CSP
report-only rollout data, and CI gates for dependency/secret scanning.

### Phase 7 — Scale and performance
Retrieval and generation benchmarks, bundle budgets enforced in CI,
image caching/derivatives, load tests for reader routes, and a
measured decision on WebGPU/DOF for the 3D tier.

### Phase 8 — Open-source release readiness
Lint + format tooling, coverage reporting, docs site, provider plugin
guide, release automation, multi-arch Docker verification (operator),
and a published security/deployment checklist.

---

## 3. Definition of done (every phase)

1. `npm run typecheck`, `npm test`, `npm run build` green.
2. New behaviour covered by server tests **and** a Playwright check when
   it is user-facing.
3. Loading / empty / error / success states implemented.
4. Responsive at 390–1440 px, axe WCAG A/AA clean on touched routes.
5. Migrations additive and idempotent; backup taken before destructive
   operations.
6. Documentation updated (`docs/`, CHANGELOG) and a completion report
   delivered with files created/modified, DB changes, endpoints, test
   results, known issues and remaining work.
7. No feature claimed without the test that proves it.

## 4. Environment constraints (unchanged, must stay honest)

No Docker daemon, no live PostgreSQL/S3/SMTP/AI endpoints, software GL
only, no Vercel project in the connected account. Phases must therefore
prove behaviour with: PGlite for SQL, in-process servers for HTTP,
Playwright for UI, and clearly labelled local fallbacks for AI. Anything
that needs a real endpoint is reported as operator-blocked, never as
“verified”.
