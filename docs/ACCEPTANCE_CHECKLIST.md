# Blueprint acceptance checklist — 48 criteria, evidence-bound

This maps §18 of the product blueprint (“Final Product Acceptance
Checklist”) onto the code that implements each item, the test that
proves it, and the honest status. Statuses are **Done**, **Partial**
(ships, with a documented limit) or **Not built**. Section 8 is the Phase 9
extension for advanced AI intelligence (the original 48 criteria are unchanged).

Last verified: 2026-12-27, branch `arena/973128f2-inkverse-ai` (Phase 10).
Gates re-run for this table: `npm run typecheck`, `npm run build`, `npm test`
(234/234), `npm run test:ui` (128 axe scans across 15 routes, 0 violations,
110/110 interactions, 8/8 resilience checks), and `npm audit --omit=dev`
(0 vulnerabilities). See [`PHASE10_RELEASE_REPORT.md`](./PHASE10_RELEASE_REPORT.md)
for the full evidence and the explicitly untested items.

---

## 1. Platform and accounts — 5/5 Done (Phase 1 reworked 1.3/1.4: roles are preferences, the dashboard is personalised)

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1.1 | User can register and log in | Done | `server/accounts.js`, `src/Account.tsx`; `tests/phase3.test.js`, `tests/security.test.js` |
| 1.2 | User can choose Writer, Reader or Both | Done | `roles` selector at signup (`src/Account.tsx`), defaulted and validated server-side in `server/accounts.js` |
| 1.3 | User can switch roles later | Done (Phase 1 rework) | `PATCH /api/account` updates `role` any time. Roles are **preferences, not permissions**: the former 403 gate in `server/security.js` was removed, and access is decided by ownership (404 for another account's story). Covered by `tests/foundation.test.js` and `tests/platform.test.js`. |
| 1.4 | Dashboard shows relevant features for each role | Done (Phase 1) | `src/Dashboard.tsx` + `GET /api/dashboard` show the workspace, continue-writing, characters, worlds, reading, saved stories, journal and notifications for every account; the preference is displayed and only changes emphasis, never access. UI-verified by `scripts/dashboard-ui.mjs`. |
| 1.5 | Website works on desktop, tablet and mobile | Done (emulated viewports) | `npm run test:design` captures 15 routes at 1440/1280/1024/768/390/360 px, dark + light, asserting no horizontal overflow, no clipped controls, no broken images and axe WCAG A/AA clean (128 scans). No physical-device pass is claimed. |

## 2. AI writing — 7/7 Done

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 2.1 | Rough notes convert into readable narration | Done | `src/Writing.tsx` → `POST /api/novels/:id/generate` (`Rough Notes to Story`); local deterministic fallback is labelled, provider output is used when configured |
| 2.2 | AI generates natural dialogue | Done | `Dialogue Generation` mode in `server/engine.js`; mode list surfaces in the writing studio |
| 2.3 | AI can expand scenes without losing original meaning | Done | `Scene Expansion`, `Environmental Description`, `Emotional Detail Enhancement`, `Pacing Improvement` modes; original text is preserved next to the draft |
| 2.4 | AI can continue a chapter using story context | Done | `Continue Story` / `Chapter Generation` with layered memory retrieval (`server/memory.js`, `/memory-context`, `/writing-context`) |
| 2.5 | Original and generated text can be compared | Done | Side-by-side “Original / AI suggestion · editable” panes, with the draft editable before approval (`src/Writing.tsx`) |
| 2.6 | Users can undo and restore edits | Done | Chapter revision history + restore (`GET /novels/:id/chapters/:chapterId` versions, `POST …/restore`), `src/StateHistory.tsx` |
| 2.7 | Different writing styles are supported | Done | 16 styles (`server/seed.js` `STYLES`) plus perspective/tense/tone and eight numeric controls |

## 3. Characters and world — 6/6 Done

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 3.1 | Detailed character profiles | Done | `src/CharacterStudio.tsx`, `server/characters.js` (identity, physical, psychology, history, development, custom fields) |
| 3.2 | Hidden information has access restrictions | Done | `character_secrets`-style records + `server/knowledge.js` redaction; hidden fields are excluded from reader projections by construction (`publicCharacters`) and covered by `tests/hardening.test.js` |
| 3.3 | Character relationships can be tracked | Done | `POST/PATCH /novels/:id/relationships`, relationship network view (`src/RelationshipNet.tsx`), family tree route |
| 3.4 | Character development can be tracked | Done | Chapter-linked state snapshots (`POST …/characters/:characterId/state`) and arcs in the profile |
| 3.5 | World lore and timeline are stored | Done | World bible + 3D world builder (`src/WorldBuilder.tsx`, `server/studio3d.js`), timeline events (`/novels/:id/events`), 3D timeline view |
| 3.6 | AI can retrieve relevant character and world details | Done | Layered project/character/world/timeline/chapter memory (`server/memory.js`, `GET /novels/:id/writing-context`), used by generation prompts |

## 4. Manga and images — 6/6 Done (this cycle closed the export + reading gap)

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 4.1 | Novel scenes can be converted to storyboards | Done | `server/manga-studio.js` adapts a whole chapter, one scene or selected paragraphs with analysis preview; legacy `POST /novels/:id/manga/storyboard` remains |
| 4.2 | Character reference images can be reused | Done | Character reference sheets/outfit locks (`server/consistency-lock.js`, `src/ConsistencyLock.tsx`); panel prompts carry the approved appearance lock and drift is verifiable |
| 4.3 | Users can edit panels and dialogues | Done | Phase 6 panel editor (`src/MangaStudio.tsx`): visual/action/camera/expression/pose/background, speech/thought/narration/SFX with speaker and bubble placement, width/height, character references, drag reorder, add/delete, individual regenerate |
| 4.4 | Cover generation works | Done | Cover designer (`src/VisualStudio.tsx` cover mode) with composited typography, front + full wrap, saved as the story cover |
| 4.5 | Images can be downloaded | Done | Cover PNG/wrap export, panel PNGs, page sheets, webtoon strip |
| 4.6 | Manga can be exported as a complete chapter | Done (new) | Phase 6 exporter composes 1024×1536 pages at 1×/1.5×/2× quality: **PNG pages (ZIP when >1)**, **JPEG pages**, **chapter PDF** (`pdf-lib`), **webtoon strip**; verified in `scripts/manga-studio-ui.mjs` and `scripts/manga-ui.mjs` |

## 5. Reader and publishing — 12/12 Done (Phase 7 completed the reader universe)

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 5.1 | Public novels are discoverable | Done | `GET /api/reader` (search, genre, sort, pagination, **new `format=manga|novel` filter**) |
| 5.2 | Private novels cannot be accessed by other users | Done | `visible()` gate in `server/reader.js`; private/unlisted are 404 without the preview token; `tests/platform.test.js`, `tests/manga-reader.test.js` |
| 5.3 | Readers can bookmark and follow authors | Done | `POST /api/reader/:id/community` (`like`/`follow`/`rating`/`review`/`comment`), `POST /api/reader/:id/library` bookmarks, author profiles |
| 5.4 | Reading progress is saved | Done | Text: `POST /api/reader/:id/library`; **manga (new)**: `POST /api/reader/:id/manga/:projectId/progress`, surfaced in Reader Dashboard → “Continue manga” (`GET /api/reader-manga-library`) |
| 5.5 | Writers can publish individual chapters | Done | `PATCH /novels/:id/publication` (private/unlisted/public, per-chapter `published`, scheduled `publishAt`, preview token) |
| 5.6 | Readers can access manga and novels | Done (new) | Manga publishing (`PATCH /novels/:id/manga/:projectId/publication`), public routes `GET /api/reader/:id/manga[/:projectId]`, and `src/MangaReader.tsx`: page-by-page or continuous scroll, zoom, RTL/LTR/vertical, keyboard paging, fullscreen, bubbles rendered as text. Manga-only stories (no published prose) are readable. |
| 5.7 | Readers can discover trending, categories, popular authors and recommendations | Done | `GET /api/reader/discover`, `/trending`, `/categories`, `/popular-authors`, `/recommendations`; `src/ReaderUniverse.tsx` discovery sections, category chips and clear-category control |
| 5.8 | Readers can view and resume their own reading history | Done | `POST /api/reader/:id/progress`, `GET /api/reader/history`; Reader Dashboard history and Resume; history is private and drops unpublished chapters |
| 5.9 | Readers can organise saved stories into named reading lists | Done | `GET/POST /api/reading-lists`, `PATCH/DELETE /api/reading-lists/:id`, add/remove story; owner-scoped, public stories only, verified in `scripts/reader-universe-ui.mjs` |
| 5.10 | Readers can follow authors and share stories | Done | `GET/POST /api/reader/authors/:authorId/follow`, `GET /api/reader/following`, `POST /api/reader/:id/share`; public shares never include a preview token |
| 5.11 | Novels can be read without distractions and with accessible contrast | Done | Focus mode (`documentElement.dataset.readerFocus`) hides public shell; dark/light/sepia terms pass axe scans at 1440 px and 390 px |
| 5.12 | Writers can publish, schedule, update and unpublish explicitly | Done | Publishing studio (`src/Publishing.tsx`) calls `POST /api/publishing/stories/:id/publish|unpublish` and per-chapter publish/schedule; “Update published content” edits the visible revision; verified in `scripts/publishing-ui.mjs` |

## 6. Journal and security — 6/6 Done

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 6.1 | Journal entries are private by default | Done | Private-only journal collection; `privacy` can only be `private`; no public/shared route |
| 6.2 | Journal access is checked on the backend | Done | `requireOwner()`/`findOwned()` on every route; another account gets `404`; `tests/platform.test.js`, `tests/journal.test.js` |
| 6.3 | AI journal processing is optional | Done | Per-entry `aiConsent` plus request `consent` for reflect/assist/monthly; client-encrypted entries cannot be sent (`tests/journal.test.js`) |
| 6.4 | Users can export and delete journal entries | Done | JSON/Markdown/TXT export; secure delete removes ciphertext and backup copies; account deletion purges entries |
| 6.5 | Sensitive data is protected | Done | HTTPS assumed at the edge, `Cache-Control: no-store, private`, AES-256-GCM at rest, optional passphrase-derived client-side encryption, timing-safe tokens; key loss/rotation is an operator responsibility |
| 6.6 | Public publishing never includes journal entries automatically | Done | Publication acts only on `branch.data.chapters`; journal and drafts are separate records |

## 7. Open-source and reliability — 6/6 Done

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 7.1 | Application can be installed using Docker | Done (config static-parsed; image build not run in this sandbox) | `Dockerfile`, `compose.yaml`, `deploy/compose.production.yaml`, `deploy/Caddyfile`; guide in `docs/PRODUCTION_DEPLOYMENT.md`. Docker was unavailable here, so the first build/TLS issuance remains an operator step. |
| 7.2 | AI providers can be changed | Done | `server/providers.js` (OpenAI-compatible / Ollama / ComfyUI / local engine), `POST /api/providers/test`, provider manager UI |
| 7.3 | Application works without proprietary AI APIs | Done | Local deterministic engine + deterministic storyboard/cover composition; `tests/intelligence.test.js`, `tests/upgrade.test.js` |
| 7.4 | Database backups and migrations work | Done | `npm run db:migrate|db:backup|db:restore`, additive `migrateData()` guards, `docs/MIGRATIONS.md`, PostgreSQL document + mirror |
| 7.5 | Automated tests cover important features | Done | 234 server/integration tests (30 files), 14 browser suites, 128 axe scans/0 violations, 110/110 interactions, 8/8 resilience checks; CI runs on Linux and Windows |
| 7.6 | Documentation explains installation and configuration | Done | `README.md`, `docs/INSTALLATION.md`, `docs/DEPLOYMENT.md`, `docs/PRODUCTION_DEPLOYMENT.md`, `docs/LOCAL_AI.md`, `docs/BACKUP_RECOVERY.md`, `docs/API.md`, `AI_PROVIDERS.md`, `ARCHITECTURE.md`, `DATABASE_SCHEMA.md` |

---


## 8. Advanced AI intelligence — 11/11 Done (Phase 9)

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 8.1 | Alternative plot developments from the existing storyline | Done | `POST /api/novels/:id/creative/twists`, `generateTwists`, `src/Intelligence.tsx`; saved as speculative drafts with canon basis and no manuscript write |
| 8.2 | Explore alternative decisions without modifying the original storyline | Done | `POST …/creative/what-if`; response and record carry `originalStoryUnchanged: true`; test compares chapters byte-for-byte before/after |
| 8.3 | Generate alternate endings preserved as separate versions | Done | `POST …/creative/endings/generate`, `PATCH/DELETE …/endings/:id`; one selected preference per branch, chapters never rewritten |
| 8.4 | Track clues, hints, mysteries and future revelations | Done | `GET/POST/PATCH/DELETE …/creative/foreshadowing`; derives secrets, threads, timelines and mysteries, merges manual clues, and marks derived clues read-only |
| 8.5 | Visualise emotional development across chapters | Done | `GET …/creative/emotional-graph`; per-chapter valence/intensity/tension with lexical evidence and character-state points; UI SVG plus accessible text description |
| 8.6 | Simulate character behaviour from personality, motivations, history and knowledge | Done | `POST …/creative/simulations`; `safeCharacter` + chapter state + known secrets + bounded history; provider output redacted, local record deep-redacted |
| 8.7 | Flag inconsistent character voices and unnatural dialogue | Done | `POST …/creative/dialogue-analysis`; speaker attribution and voice fingerprints; every flag is a question with a “not proof” caveat |
| 8.8 | Critic evaluates plot, pacing, character development, dialogue, narration, originality indicators and readability | Done | `POST …/creative/critic`; findings, descriptive indicators, metrics and questions; no grades and no objective claims |
| 8.9 | Alternative scenes and branching plotlines | Done | `POST …/creative/branch-plan`; plan first, then `createBranch: true` forks a separate branch and leaves the original/active line untouched |
| 8.10 | AI memory optimization: context retrieval, summarization, relevance scoring and updates | Done | `GET …/creative/context` exposes scores/reasons; `POST …/memory/optimize|apply|summarize`; applied changes are reversible and previewed |
| 8.11 | Different models for different tasks | Done | Nine `ai-tasks.js` profiles; request → task → identity → default resolution; `GET/PUT /api/ai/runtime` persists and survives restart |

Phase 9 tests are in `tests/creative-intelligence.test.js` (13/13), including a
real stub provider whose leaked future secret is discarded. See
[`PHASE9_ADVANCED_AI_INTELLIGENCE.md`](./PHASE9_ADVANCED_AI_INTELLIGENCE.md).

## What is still honestly absent (not part of the 48, tracked as backlog)

- **Audiobook / TTS narration** — no speech provider wired (blueprint §13 “AI Voice Narration”, Medium priority).
- **Story translation** — generation language can be set per request, but there is no dedicated translate-a-chapter workflow.
- **Interactive (choose-your-path) reader mode** — alternate story *branches* exist for authors; readers cannot pick a branch yet.
- **Real-time multiplayer editing** — Writer Rooms cover comments/suggestions with presence, not concurrent text CRDT.
- **WebGPU renderer**, **skinned/cloth character rigs**, **DOF/FBX retargeting** — see `REMAINING_ISSUES.md` for the full honest list and rationale. Phase 8 added optional client-side journal encryption.
- **Operator-blocked verifications** — first `docker build`, live PostgreSQL/S3/SMTP/AI endpoints, real-GPU frame rates and Vercel deployment (no project exists in the connected account).
