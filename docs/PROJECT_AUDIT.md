# Project Audit — Inkverse AI

**Phase 0 deliverable. Read-only audit: no source file was modified, nothing was deleted
while producing this document.**
Branch: `arena/973128f2-inkverse-ai` · Audited commit: `40f8e3a` · Date: 2026-12-26.

> **Phase 1 delta (2026-12-26).** This audit is the Phase 0 snapshot. Phase 1
> then shipped the application foundation — dashboard, domain modules, profile
> and preferences API, session management, migration 007 — and removed the
> reader-role write gate that §7 (M1/C1 context) and the old `platform` test
> referenced, because roles are preferences rather than permissions. Findings
> C1 (public journal route) and H4 (journal encryption) were **closed in Phase 8**;
> M1 remains open. See [`docs/PHASE1_FOUNDATION.md`](./PHASE1_FOUNDATION.md) and
> [`docs/PHASE8_PRIVATE_JOURNAL.md`](./PHASE8_PRIVATE_JOURNAL.md) for the deltas.

Companion documents:

- [`docs/FEATURE_CHECKLIST.md`](./FEATURE_CHECKLIST.md) — every feature classified.
- [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) — the as-built architecture.
- [`docs/DEVELOPMENT_ROADMAP.md`](./DEVELOPMENT_ROADMAP.md) — recommended order of work.
- [`docs/ACCEPTANCE_CHECKLIST.md`](./ACCEPTANCE_CHECKLIST.md) — blueprint §18, 42 criteria.
- [`docs/MASTER_PLAN.md`](./MASTER_PLAN.md) — the phase ladder this audit validates.

---

## 1. Method

The audit combined static inspection with the repository's own verification harnesses, so
every claim below is reproducible from the checked-out tree:

| Technique | What it answered |
|---|---|
| `npm run typecheck`, `npm test` (135 tests), `npm run build` | Baseline health; nothing is broken at rest |
| `node scripts/interactions.mjs` (104 checks), `scripts/design-qa.mjs` (120 axe scans, 112 layout reports), `scripts/smoke.mjs`, `scripts/manga-ui.mjs` | Runtime behaviour across 14 routes × 6 viewports × 3 themes |
| Import-graph resolution over all 87 `src/`+`server/` files | Orphan detection, chunk composition, dead code |
| Route enumeration from all 16 registering modules | API surface size, duplicate endpoint detection |
| `npm audit` | Dependency CVEs |
| Targeted reads of `security.js`, `accounts.js`, `journal.js`, `storage.js`, `postgres.js`, `providers.js`, `engine.js`, `memory.js`, `manga.js` | Security and AI correctness |
| `git ls-files`, `du`, per-file line/char counts | Repository weight, maintainability outliers |

Sandbox limits are listed in §13. Nothing in §7 (security) or §11 (performance) was
validated against a live PostgreSQL, S3, SMTP or AI endpoint — those are static-analysis
findings and are labelled as such.

## 2. Verified baseline

All green at the audited commit, on both CI runners (`linux` 4m40s, `windows` 4m42s):

```
typecheck   PASS
npm test    135/135 PASS (20 suites)
build       PASS  (index 216 KB raw / 68.6 KB gzip)
test:ui     104/104 interaction checks, 120 axe scans → 0 violations
design      no horizontal overflow, no clipped controls, no broken images
npm audit   0 vulnerabilities
```

This matters: the project is **not** a broken prototype. The gap to the blueprint is
depth and completeness, not stability.

## 3. Repository inventory

268 tracked files, ~29,700 lines of first-party code.

| Area | Files | Lines | Role |
|---|---:|---:|---|
| `src/` | 57 | 15,215 | React 19 SPA, 26 views, 6 CSS files (173 KB) |
| `server/` | 42 | 7,100 | Express API, 32 modules, 242 routes |
| `tests/` | 20 | 3,987 | `node:test` suites, 135 tests |
| `scripts/` | 10 | 1,446 | QA harnesses (Playwright + axe + chromium) |
| `content/` | 30 | 1,826 | Seed originals: 10 stories, interludes, scenes |
| `docs/` | 11 md + 3 image dirs | — | Product/API/deploy documentation, 3.4 MB of UX screenshots |
| root `*.md` | 25 | 2,640 | Point-in-time reports (see §6C) |
| `public/` | — | 6.7 MB | Marketing imagery 5.6 MB, Draco 1.1 MB |

Dependencies are conservative: 14 runtime, 13 dev, all permissive licences, AGPL-3.0
project licence. No linter is configured (see §12, finding M5).

## 4. Frontend findings

- **26 routed views** in a single-page shell: landing, overview, graph, writing, lab,
  reader, journal, characters (+3D), world (+3D), timeline (+3D), assets (+3D), scenes 3D,
  network, animatic, consistency, plot, memory, branches, secrets, lock, account.
- **Design system exists and is reused**: 14 exports in `src/ui.tsx` (Button, IconButton,
  Modal, Field, Badge, Avatar, EmptyState, Progress, PageHeading, SectionHeading,
  TextLink, CheckLine, EntityIcon, `useMediaQuery`). 5 of the 26 views still hand-roll
  controls (audit finding M2).
- **Chunking is real, not aspirational**: `three-core` 384 KB, `three-renderer` 369 KB,
  `pdf-lib` 429 KB and the Draco decoder 702 KB are all in separate lazy chunks; the
  first-load bundle is `index` 216 KB raw / 68.6 KB gzip. No `modulepreload` of three.js
  on the landing page.
- **Maintainability outlier (H1)**: eight files are effectively minified single-line JSX —
  `Landing.tsx` 39 lines/20,231 chars (longest line 13,245), `Writing.tsx` 138/42,038
  (10,977), `Reader.tsx` 94/33,269 (5,247), `Modals.tsx` 107/23,368, `App.tsx` 122/22,612,
  `Overview.tsx` 20/8,227, `Journal.tsx` 16/6,718. Any diff to these files is
  unreviewable, which is exactly where the next features must land.
- **Oversized components (H2)**: `WorldBuilder.tsx` 1,954 lines, `CharacterStudio.tsx`
  1,861, `SceneComposer.tsx` 1,415, `figure3d.ts` 1,534, `Graph3D.tsx` 1,298,
  `server/studio3d.js` 950. These are the "modular, reusable" requirement's weakest point.

## 5. API surface

242 route registrations, **zero exact method+path duplicates** (verified), spread over 16
registering modules:

`index.js` 49 · `studio3d.js` 40 · `intelligence.js` 23 · `reader.js` 21 · `rooms.js` 19 ·
`companion.js` 16 · `accounts.js` 14 · `manga.js` 10 · `journal.js` 9 · `community.js` 9 ·
`studio.js` 8 · `consistency-lock.js` 7 · `characters.js` 6 · `storage.js` 4 ·
`monetization.js` 4 · `animatic.js` 3.

Public surface is intentionally narrow: `/api/health*`, `/api/options`,
`/api/account/{status,register,login,recover,reset,verify}` and **all `GET /api/reader/*`**
bypass authentication (`server/security.js:64`). Everything else is session- or
token-scoped, and `POST/PATCH/DELETE` are same-origin-only with an explicit
`sec-fetch-site` check.

Two problems follow from that rule and are recorded once here, then referenced later:

1. **Duplicated memory API (H3).** Two generations coexist:
   `/api/novels/:id/memory*` (`server/index.js:135–137`, operating on `novel.memories`)
   and `/api/novels/:id/memories*` + `/memory-context` + `/suggest`
   (`server/intelligence.js:101–168`, operating on `data.memory`). Two data shapes, two
   frontend call sites, one user concept.
2. **Public journal endpoint (C1, see §7).** `GET /api/reader/journals/:id`
   (`server/journal.js:37`) is inside the unauthenticated `/api/reader/*` prefix and
   returns title, content, date, tags, mood and author for any entry whose
   `privacy === 'public'`.

## 6. Data layer

PostgreSQL is the system of record (`SERVER_STORE` defaults to `postgres` in
`compose.yaml`), with a document-plus-mirror design:

- The editable story is one JSON document per novel, persisted through
  `inkverse_store.data jsonb` and written by a 250 ms-debounced `store.save()`.
- Six forward-only SQL migrations create **24 tables**: `users`, `sessions`,
  `password_resets`, `novels`, `chapters`, `branches`, `characters`,
  `character_designs`, `character_locks`, `world_scenes`, `scenes3d`, `plot_versions`,
  `consistency_issues`, `ai_memories`, `companion_data`, `comments`, `collections`,
  `collaboration_rooms`, `journal_entries`, `notifications`, `reading_progress`, `files`,
  `inkverse_store`, `inkverse_migrations`.
- `schemaVersion` migrations 1→3 run in-process at boot; `server/db/migrate.js` applies
  the SQL files; `server/db/backup.js` dumps/restores.
- All SQL is parameterised; no string interpolation into statements was found.

Structural constraints (audit finding M3):

- **Last-write-wins on the whole document.** Two writers (or two replicas) on the same
  novel overwrite each other's regions; there is no row-level leasing, no ETag/If-Match,
  and no per-chapter transaction. Collaboration (§5 of the blueprint) needs this fixed.
- **The mirror tables are derived, not authoritative**, so ad-hoc SQL reporting on
  `chapters`/`characters` can lag the JSON truth by up to the debounce window plus a write.
- **Unbounded growth**: one `jsonb` blob per novel, including every revision, memory and
  3D scene. No archival or history compaction policy exists.
- **No vector store**: `pgvector` is not enabled and no embedding column exists, so
  "semantic" retrieval is in fact lexical (see §8).

## 7. Security audit (with severity)

Mechanisms that are already correct:

| Control | Evidence |
|---|---|
| Password hashing | scrypt, 16-byte per-user salt, `timingSafeEqual`, dummy-hash equalisation for unknown emails (`server/accounts.js`) |
| Session tokens | 32-byte random, **hashed at rest**, 7-day expiry, httpOnly + SameSite=Lax + Secure behind TLS |
| Password reset / email verification | Single-use tokens, hashed at rest, constant-time compare, dev-only echo gated on `NODE_ENV !== 'production'` |
| Login throttling | 30 attempts / 15 min per IP |
| CSRF | Same-origin enforcement on all mutating verbs + `Sec-Fetch-Site: cross-site` rejection |
| Request hardening | Global 415 guard forcing JSON bodies (except model uploads), 3 MB JSON cap |
| SQL injection | Parameterised queries throughout |
| Path traversal | Upload key regex + `..` rejection + `path.resolve` confinement (`server/storage.js`) |
| Upload content | Magic-byte MIME sniffing, declared-type mismatch rejected |
| XSS | Single `dangerouslySetInnerHTML` path, sanitised by `sanitizeRich`; production CSP with `object-src 'none'`, `frame-ancestors 'self'`, `script-src 'self' 'wasm-unsafe-eval'` |
| Secret leakage to AI | `redactSecretText` / `leakedSecrets` guard before any draft is accepted; API keys redacted from prompts and from `safeError` payloads |
| Dependencies | `npm audit` → 0 vulnerabilities |

Findings:

| # | Severity | Finding | Evidence | Direction |
|---|---|---|---|---|
| C1 | **Critical (product/privacy) — closed Phase 8** | Journal entries can be published publicly: the entry form offers `privacy: private \| shared \| public`, and a public, **unauthenticated** route returns the content to anyone. Blueprint §G3 says public publishing must be *disabled* for journal entries. The route has no UI and no test, so it is a dormant promise-breaker. | `src/Journal.tsx` privacy `<select>`; `server/journal.js:37`; `server/security.js:64` | Remove the public option + route, or add an explicit, consented, irreversible "share as story" flow that copies content out of the journal collection. Recommendation: remove. |
| H4 | High — **closed Phase 8** | Journals are stored in plaintext at rest. Blueprint §G5 asks for encryption; `docs/ACCEPTANCE_CHECKLIST.md` 6.5 records this as "limits noted" rather than built. | no crypto in `server/journal.js`; DB column is text | Phase 6: at-rest encryption with a documented key-management story, plus a client-side option. |
| M1 | Medium | `INKVERSE_AUTH_MODE` defaults to the single-user local mode. Safe for self-host, dangerous if the Docker image is exposed without `compose.yaml`'s env. | `server/journal.js` `owner()` fallback `'local'`; `security.required` default | Already mitigated in `compose.yaml`; document loudly in `docs/DEPLOYMENT.md` and fail closed when `NODE_ENV=production` and auth mode is unset. |
| M6 | Medium | `docs/ACCEPTANCE_CHECKLIST.md` 6.1 states journals have "no publication path". That is no longer true (C1). | doc vs code | Fix the doc in the same change as C1. |
| L1 | Low | Destructive actions use native `confirm()` in 10+ components rather than the design system's `Modal`. | grep `confirm(` | Phase 1 polish; also fixes focus handling. |
| L2 | Low | `.env.example` documents only `OPENAI_*`/`PORT` and omits `OLLAMA_*`, `COMFYUI_*`, `INKVERSE_S3_*`, `INKVERSE_STORAGE_PROVIDER`, `INKVERSE_UPLOAD_DIR`, `SMTP_*`, pgvector. | file read | Phase 1 documentation fix. |

## 8. AI subsystem

- **Providers** (`server/providers.js`): OpenAI-compatible chat (configurable base URL and
  model), Ollama, ComfyUI for images, `local` deterministic engine as the always-available
  fallback. Retries with timeout, per-user rate limit (20/min), concurrency cap, in-flight
  request de-duplication. `GET /api/providers/status` and `POST /api/providers/test` exist
  **server-side only** — no client calls them, so the blueprint's "AI settings page with
  connectivity test" is API-complete and UI-missing (finding M8).
- **Text quality path**: `analyze` → `retrieve` (memory) → `plan` → `draft` → `checks` →
  `quality`, then provider refinement with secret-leak and contradiction guards.
  Streaming via SSE with token callbacks.
- **Modes**: the UI exposes **18** transformation modes; `server/engine.js` branches on 19
  mode strings but only 15 of the 18 UI modes have a dedicated *local fallback* branch
  (`Rough Notes to Story`, `Narration Generation`, `Story Continuation` fall through to
  generic text). With a provider configured, all 18 are dispatched correctly because the
  mode is interpolated into the system prompt (`Operation: ${mode}`). **Finding M7**: make
  the local fallback cover all 18 so offline output is not misleadingly bland.
- **Memory**: seven layers (project, character, world, timeline, chapter, scene,
  preferences) are assembled as a prompt context with token budgeting, but retrieval is
  **lexical scoring**, not embeddings. Blueprint §"layered AI memory with vector retrieval"
  is therefore **Partial**. There is no `pgvector`, no embedding provider, no re-ranking.
  This is the single largest AI gap.
- **Not implemented at all**: embeddings, TTS/audiobook, speech-to-text dictation,
  translation/transcreation, AI voice profiles enforced in prose (the `communicationStyle`
  field only shapes the offline character-interview fallback), illustration styles beyond
  ComfyUI presets, AI cover typography placement from model output.
- **Guardrail worth preserving**: generated text is never written directly into the
  chapter — it lands in a draft pane with accept/reject/merge and a revision history, and
  a candidate that leaks a hidden secret or contradicts the knowledge timeline is rejected
  automatically.

## 9. Manga / image pipeline

`novel → script → storyboard → panels → page composer → export` is real:
storyboard builder, panel-level prompt/camera/expression/pose/background editing, bubble
type + slot editing, reorder, regenerate, character appearance locks for consistency,
cover designer with composited typography, and export to PNG (ZIP), JPEG, PDF (`pdf-lib`),
webtoon strip. Public manga reading shipped this cycle with progress tracking.

Gaps versus blueprint §E: no direct-manipulation canvas (drag/resize/rotate — positions are
grid presets plus bubble slots), no crop/letterbox controls, no built-in panel drawing
tools beyond image upload/regenerate, no undo/redo in the composer (the 3D studio has it),
no multi-chapter batch export, no per-page bleed/margin controls, no ComfyUI ControlNet /
IP-Adapter wiring for reference-image conditioning (references are prompt-level only).

## 10. 3D / immersive stack

`three.js` with lazy-loaded renderer, `figure3d.ts` 1,534 lines of procedural character
rig + IK, GLB import/export, Draco + meshopt decoding, a perf HUD, and 13 files honouring
`prefers-reduced-motion`. This is the product's visual identity and **must not be
replaced**. It is also the largest unbudgeted risk on low-end mobile GPUs: no quality
auto-degradation by device tier was found, only user-facing quality settings.

## 11. QA infrastructure

Real, and unusually good for a self-hosted product: 20 `node:test` suites (135 tests,
including auth, isolation, hardening, manga reader, streaming), a smoke suite, a manga UI
suite, a design suite (14 routes × 6 viewports × 2 themes, axe WCAG A/AA), and a 104-check
interaction suite that drives a real browser. One flaky check was found and fixed this
cycle (fixed-wait canvas sampling → poll).

Gaps: **no coverage measurement**, **no linter**, and the suites are not wired to a
coverage gate, so regressions in untouched-but-reachable code are invisible.

## 12. Technical audit summary

Severity scale: **C**ritical / **H**igh / **M**edium / **L**ow.

### A. Architecture problems

| # | Sev | Problem | Evidence |
|---|---|---|---|
| A1 | H | Single-document, whole-blob persistence: no concurrency control, no transactions, no partial reads. Caps multi-user collaboration and creates a scale ceiling. | `store.save()` debounce, `inkverse_store.data` upsert |
| A2 | H | Two competing memory subsystems with different data shapes (H3). |
| A3 | M | 242 routes in 16 modules with mixed generations of design (`studio3d.js` alone holds 40); no versioned API prefix. | route enumeration |
| A4 | M | Business logic concentrated in oversized files (WorldBuilder 1,954, CharacterStudio 1,861, studio3d 950) — hard to test in isolation. | line counts |
| A5 | M | `src/` state is largely `App.tsx`-owned, so views are coupled through props rather than domain hooks; the app shell is a 22 KB single-line file. | `App.tsx` structure |
| A6 | L | Docs drift: root `ARCHITECTURE.md` and `docs/ARCHITECTURE.md` will describe the same system; 25 root reports duplicate `docs/`. | file inventory |

### B. Duplicate / overlapping components

| # | Sev | Duplication | Note |
|---|---|---|---|
| B1 | M | `characters` / `characters3d`, `world` / `worlds3d`, `assets` / `assets3d`, `timeline` / `timeline3d`, `graph` / `network` | Intentional 2D↔3D pairing, but navigation never explains the relationship; two entry points to the same domain object invite divergent behaviour. |
| B2 | M | Legacy `/memory` vs `/memories` API generations | Same as A2; delete one surface. |
| B3 | L | `src/VisualStudio.tsx` cover mode vs `src/AssetLibrary.tsx` cover/illustration surfaces | Overlapping "make an image" flows. |
| B4 | L | 5 views bypass `ui.tsx` primitives with ad-hoc buttons/fields | Consistency drift. |

### C. Unused files

An import-graph resolution over all 87 first-party modules found **exactly two files with
no code importer**: `server/db/backup.js` and `server/db/migrate.js`. Both are entry points
referenced from `package.json` (`db:backup`, `db:restore`, `db:migrate`) and are therefore
**not dead**. Every other module has a live importer; all `public/assets` images are
referenced by code or content.

Genuinely *safe to remove* (redundant, regenerable, or superseded) — **listed for
approval, not deleted**:

| Candidate | Evidence | Recommendation |
|---|---|---|
| 25 root `*.md` point-in-time reports (2,640 lines: `FIX_REPORT.md`, `BUG_REPORT.md`, `FINAL_PROJECT_STATUS.md`, `HUMAN_UX_AUDIT.md`, …) | Superseded by `docs/` (`ACCEPTANCE_CHECKLIST`, `API`, `DEPLOYMENT`, `MIGRATIONS`, this audit) | Archival: move to `docs/history/` rather than delete — they are the project's decision record. |
| `docs/ux-before/`, `docs/ux-after/`, `docs/realism/` (3.4 MB of PNG screenshots) | Regenerable via `npm run test:design`; binary weight in Git | Move to an ignored `artifacts/` path with a README pointer. Requires approval because they are design evidence. |
| `docs/FEATURE_GAP_REPORT.md` / `FEATURE_STATUS.md` / `FINAL_PROJECT_STATUS.md` (root) | Duplicate `docs/ACCEPTANCE_CHECKLIST.md` and this audit | Same archival move. |
| `server/start.js` (2 lines) | Used by `npm start` | **Keep.** |

No source file, migration, test, script or asset is proven unnecessary.

### D. Security

Covered in §7. Net: strong implementation. The Phase 0 privacy contradiction (C1)
and missing journal encryption (H4) were closed in Phase 8.

### E. Database

Covered in §6. Net: schema and migrations are sound; concurrency and history compaction
are the risks; no vector capability yet.

### F. Performance

| # | Sev | Issue | Evidence |
|---|---|---|---|
| F1 | M | 5.6 MB of raw marketing imagery with no responsive derivatives; `landing-manga-2.jpg` 437 KB, `cover.jpg` 338 KB. | `du public/assets` |
| F2 | M | Draco decoder + wasm wrapper 759 KB fetched from `/public/draco/` whenever a GLB is loaded; no fallback for non-Draco GLB, so the cost is paid even when unnecessary. | `dist/assets`, `public/draco` |
| F3 | L | First paint is 68.6 KB gzip JS — healthy; no action needed. Recorded to stop future regressions. | build output |
| F4 | L | No list virtualisation on journal/assets/reader lists; unbounded arrays render fully. | component reads |

### G. Incomplete API / AI integrations

| # | Sev | Gap |
|---|---|---|
| G1 | H | No embeddings / vector retrieval; memory is lexical only. |
| G2 | M | No TTS or STT provider; `INKVERSE_TEXT_PROVIDER`/`INKVERSE_IMAGE_PROVIDER` exist, no audio equivalent. |
| G3 | M | ComfyUI integration sends prompt + presets but not reference-image conditioning (no ControlNet/IP-Adapter/LoRA selection), so character consistency is prompt-level. |
| G4 | M | No Vercel configuration in the repository, although the blueprint's deployment section implies it; only Docker/Compose is real. |
| G5 | L | Monetization endpoints exist but are disabled by design (no payment provider configured) — must stay visibly "not configured", never fake success. |
| G6 | L | `.env.example` omits Ollama/ComfyUI/S3/SMTP/pgvector keys. |

### H. Broken frontend interactions

None found. All 104 interaction checks pass, no `onClick={() => {}}`, no `href="#"`, no
TODO/FIXME markers, no duplicate route handlers, no render-time crashes in 14 routes ×
6 viewports. The three *behavioural* shortcomings found are design limits, not breakage:

1. Manga composer has no undo/redo and no drag manipulation.
2. `confirm()`-based destructive flows bypass the design system (L1).
3. Three of 18 writing modes degrade to generic text **offline only** (M7).

### I. Responsive

Design QA reports 112 layout checks with **no horizontal page overflow, no clipped
controls, no broken images**. Decoratively overflowing elements are intentional (hero
orbits, WebGL canvas) and clipped. Two real nits:

| # | Sev | Issue |
|---|---|---|
| R1 | M | `.knowledge-table` (Secrets view) is wider than the viewport at 1024/768/390/360 px, forcing horizontal scroll inside its container. |
| R2 | L | Overview 3D graph labels (`g.graph-3d-node`) overflow at 360 px. |

### J. Accessibility

120 axe scans across 14 routes, 6 viewports and 2 themes report **0 WCAG A/AA
violations**. Supporting evidence: 4 `aria-live` regions, 30 `role="status|alert"`
usages, 3 skip links, visible `:focus-visible` styling in 3 stylesheets, `lang="en"`, and
13 files honouring `prefers-reduced-motion`.

Remaining, non-axe-detectable concerns: `confirm()` loses focus context (L1); the 3D
views are pointer-first with keyboard support limited to orbit controls; no formal screen
reader pass has been done on the 3D studio (do not claim it).

## 13. What could not be verified here

- Live PostgreSQL, pgvector, S3/MinIO, SMTP and real AI providers: the sandbox has no
  Docker daemon and no network access to those services. Container build, migration run
  against a real database and S3 round-trip are **unverified**, not "passing".
- GPU rendering and low-end mobile 3D performance.
- Vercel deployment (no config, no project).
- Physical-device responsive testing (emulated viewports only).

## 14. Verdict

A stable, unusually well-tested single-tenant-capable creative platform with a genuine
novel→manga→reader pipeline and a 3D identity worth protecting. Its distance from the
blueprint is concentrated in four places: **semantic memory**, **authoring depth
(translation/TTS/voice)**, **manga direct manipulation**, and **multi-user data integrity**;
Phase 8 closed the journal privacy + encryption gap. None of them requires a rewrite; all of them require
sequenced work with tests. That sequence is in
[`docs/DEVELOPMENT_ROADMAP.md`](./DEVELOPMENT_ROADMAP.md).
