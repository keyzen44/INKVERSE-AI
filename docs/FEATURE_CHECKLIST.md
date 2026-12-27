# Feature Checklist — Inkverse AI vs. the product blueprint

**Phase 0 deliverable.** Every feature in the blueprint, classified against the code at
commit `40f8e3a`. No source files were changed to produce this document.

Status legend — evidence is a file, route, test or QA harness, never a promise:

> **Phase 7 refresh.** Rows 9.1–9.9 and 10.3a were re-evidenced when the
> reader universe and publishing studio shipped. The historical F/P/M totals
> below describe the Phase 0/1 audit baseline; see
> [`PHASE7_READER_UNIVERSE.md`](./PHASE7_READER_UNIVERSE.md) for the current
> reader and publishing status.

| Code | Meaning |
|---|---|
| **F** Fully implemented | Ships, persists to the backend, has a test or QA check |
| **P** Partially implemented | Real and usable, but a documented part of the requirement is absent |
| **B** Broken | Present but does not work correctly — *none found* |
| **M** Missing | Not built |
| **R** Redundant | Two or more implementations of one concept |

Totals across the 122 feature rows below (recounted in Phase 1 — the Phase 0 summary was a rougher estimate):
**F 81 · P 22 · B 0 · M 18 · R 1**. Phase 8 closed the journal privacy gap (rows 8.3–8.9, 8.11) and the audit's only **B**. Phase 9 adds section 15 (12 rows) without changing the historical baseline counts. Verification: typecheck PASS, 234/234 server tests, build PASS, 128 axe scans/0 violations, 110/110 interactions, 8/8 resilience checks — see
[`docs/PROJECT_AUDIT.md`](./PROJECT_AUDIT.md) §2 and [`docs/PHASE8_PRIVATE_JOURNAL.md`](./PHASE8_PRIVATE_JOURNAL.md).

The blueprint's own §18 acceptance table (42 criteria) is mapped separately in
[`docs/ACCEPTANCE_CHECKLIST.md`](./ACCEPTANCE_CHECKLIST.md). §9 below records where that
table needs correcting in light of this audit.

---

## 1. Platform, accounts, shell

| # | Feature | Status | Evidence |
|---|---|---|---|
| 1.1 | Register / log in / logout, session cookies | F | `server/accounts.js`, `src/Account.tsx`, `tests/phase3.test.js` |
| 1.2 | Roles: Writer / Reader / Both, chosen at signup | F | role select at signup; validated server-side |
| 1.3 | Role switch later (preference, never a permission) | F | `PATCH /api/account`; the role gate was **removed** in Phase 1 — ownership decides access (`tests/foundation.test.js`) |
| 1.4 | Role-aware navigation and dashboards | F | `src/App.tsx`, `src/Overview.tsx`, `src/Reader.tsx` |
| 1.5 | Password reset + email verification flows | F | `recover`/`reset`/`verify` routes, hashed single-use tokens |
| 1.6 | Dark-default theme with light mode | F | `theme` persisted, toggle in the top bar |
| 1.7 | Global ⌘K search across the workspace | F | `Modals.tsx` search modal, indexed entities |
| 1.8 | Toast feedback + continuity badge | F | `App.tsx` toast, conflict bell opens the conflicts modal |
| 1.9 | Notification inbox for reader-side events | P | Phase 1 surfaces unread counts + the latest four on the dashboard with mark-all-read (`GET /api/dashboard`, `PATCH /api/notifications/read-all`); no dedicated notification centre page yet, and the workspace bell still opens continuity conflicts |
| 1.10 | Responsive layouts at 6 viewports | F (with 2 nits) | 112 layout checks; `.knowledge-table` overflow and 360px 3D labels—see audit R1/R2 |
| 1.11 | Accessibility (WCAG A/AA) | F | 120 axe scans, 0 violations; skip links, `aria-live`, reduced-motion |
| 1.12 | Mobile-native app | M | Web only; blueprint never asked for native |

## 2. Module A — AI Novel Studio

| # | Feature | Status | Evidence |
|---|---|---|---|
| 2.1 | Chapter editor with autosave | F | debounced `store.save()`, `src/Writing.tsx`, `RichEditor.tsx` |
| 2.2 | 18 transformation modes | **P** | UI exposes 18 (`Writing.tsx` mode list); `server/engine.js` has dedicated **local-fallback** branches for 15 — `Rough Notes to Story`, `Narration Generation`, `Story Continuation` fall back to generic text **offline**; with a provider configured all 18 dispatch via `Operation: <mode>` |
| 2.3 | Style & narration controls | F | 16 styles, perspective, tense, tone, 8 numeric sliders (`server/seed.js` `STYLES`) |
| 2.4 | Draft compare, edit-before-accept, accept/reject | F | side-by-side panes; original never overwritten |
| 2.5 | Three-way prose merge | M | `merge` exists for **branches** and memory ideas, not inside a draft |
| 2.6 | Revision history + restore | F | chapter versions + `POST …/restore`, `src/StateHistory.tsx` |
| 2.7 | Streaming generation (SSE, token by token) | F | `providerChatStream`, `hooks.onToken` |
| 2.8 | Offline deterministic fallback, clearly labelled | F | `local` provider; badge in the UI |
| 2.9 | Secret-leak and contradiction guards on generated text | F | `leakedSecrets`, `detectConflicts` gate acceptance |
| 2.10 | Chapter-level translation / transcreation | M | no translation mode or provider |
| 2.11 | Writer's-block / continuation prompts from memory | P | `Story Continuation` exists but has no dedicated offline branch and no dedicated "block" assistant |
| 2.12 | Voice/TTS read-back of drafts | M | no audio provider |

## 3. Module B — Story Development Engine

| # | Feature | Status | Evidence |
|---|---|---|---|
| 3.1 | Idea generator / spark prompts | F | `src/Lab.tsx`, idea routes |
| 3.2 | Plot tools: threads, twists, pacing, structure | F | `src/PlotStudio.tsx`, `Plot Twist Suggestions`, `Pacing Improvement` |
| 3.3 | Consistency checker with issue list | F | `detectConflicts`, `consistency_issues`, `src/Consistency.tsx` |
| 3.4 | Plot-hole detection | F | `Plot Hole Detection` mode + rules |
| 3.5 | Branching timelines + branch merge | F | `branches` table, `POST …/branches/:id/merge` |
| 3.6 | Alternative endings / timelines | F | `Alternative Ending`, `Alternative Timeline` |
| 3.7 | Plot version history | F | `plot_versions` table, `src/StateHistory.tsx` |
| 3.8 | Chapter planning board / beat sheet export | P | planning data exists (`plan` stage) but no dedicated board or export |

## 4. Module C — Character Studio

| # | Feature | Status | Evidence |
|---|---|---|---|
| 4.1 | Basic / physical / psychological / history profile facets | F | `src/CharacterStudio.tsx`, `src/Characters.tsx` |
| 4.2 | Hidden details with knowledge scopes | F | secrets + `knowledge` map; `publicCharacters` projection, `tests/hardening.test.js` |
| 4.3 | Development tracker (state per chapter) | F | `POST …/characters/:id/state`, arcs |
| 4.4 | Relationship map / network | F | `src/RelationshipNet.tsx`, relationship CRUD |
| 4.5 | AI character assistant (interview, psychology, relationship simulation) | F | `characterReply` modes; provider path with secret guards |
| 4.6 | Per-character **voice profile enforced in prose** | **P** | `communicationStyle` shapes only the offline interview fallback; it is not injected into generation prompts, so prose voice drifts |
| 4.7 | Appearance consistency locks + reference sheets | F | `server/consistency-lock.js`, `src/ConsistencyLock.tsx`, reference sheet PDF |
| 4.8 | 3D character preview, GLB import/export, IK rig | F | `src/CharacterStudio.tsx` (1,861 lines), `figure3d.ts` (1,534) |
| 4.9 | Character-sheet / model export | F | PNG sheet, GLB export |
| 4.10 | Voice casting audio samples | M | no TTS |

## 5. Module D — World-Building Studio

| # | Feature | Status | Evidence |
|---|---|---|---|
| 5.1 | Per-novel world database | F | world entities scoped to the novel document + mirror tables |
| 5.2 | Lore / location / organization / historical / object entries | F | seed + entity CRUD (`src/WorldPage.tsx`) |
| 5.3 | Magic / power / species databases as first-class typed records | **P** | generic entity types (`Location`, `Object`, `Organization`, `Historical`, `Plot thread`) plus custom fields; no dedicated magic/species schema |
| 5.4 | Rules engine (hard rules the AI must obey) | **P** | `retrieved.rules` are injected into prompts and checked, but there is no rule authoring/validation UI with conflict detection |
| 5.5 | 3D world builder: terrain, props, weather, city generation | F | `src/WorldBuilder.tsx` (1,954), `server/studio3d.js` (950) |
| 5.6 | 3D scene composer + first-person walkthrough | F | `src/SceneComposer.tsx` (1,415), `src/walk3d.ts` |
| 5.7 | 2D cartography (maps with regions, travel routes, kingdom borders) | **M** | the "map" is a 3D scene; no 2D map authoring |
| 5.8 | Timeline events, linked to chapters and branches | F | `/novels/:id/events`, `src/Timeline.tsx`, 3D timeline |
| 5.9 | Lore dependency tracker ("what breaks if this changes") | **M** | consistency checks cover contradictions, not dependency graphs |
| 5.10 | World data isolation between novels | F | document isolation + `visible()` gates, `tests/platform.test.js` |

## 6. Module E — Manga / Comic Creator

| # | Feature | Status | Evidence |
|---|---|---|---|
| 6.1 | Novel → script/storyboard | F | `server/manga-studio.js` chapter/scene/paragraph analysis; `src/MangaStudio.tsx`; legacy `buildStoryboard` retained |
| 6.2 | Panel prompt/camera/expression/pose/background editing | F | Phase 6 panel editor + `PATCH …/manga-studio/…/panels/:id`; prompt recomposed from fields |
| 6.3 | Dialogue bubbles: type, text, position | F | speech / thought / narration / SFX with speaker and bubble slots, edited per panel and exported by `drawBubbles` |
| 6.4 | Reorder, delete, regenerate panel art | F | drag-and-drop + move buttons, add-after, delete, per-panel regenerate-and-illustrate |
| 6.5 | Character-consistent panels | F | Phase 5 image locks and reference images are resolved at illustration time and recorded in `panel.consistency`; ComfyUI workflows can load the reference |
| 6.6 | Page composer | F | drag/reorder, width/height resize, auto flow and 1/2/3/4/6/9 presets, live page preview, bubble slots; rotation/crop/bleed are still out of scope |
| 6.7 | Undo/redo in the composer | **M** | the 3D studio has undo/redo; `VisualStudio.tsx` does not |
| 6.8 | Export PNG pages (ZIP), JPEG pages, chapter PDF, webtoon strip | F | Phase 6 exporter with 1×/1.5×/2× quality, verified by `scripts/manga-studio-ui.mjs` |
| 6.9 | Multi-chapter / whole-series export | M | per-project export only |
| 6.10 | Animatic timing preview (bonus, beyond blueprint) | P | `server/animatic.js` + player: staged stills with camera moves, **no video file** |
| 6.11 | Manga publication + public reading | F | `POST …/manga-studio/…/publish`, panel file visibility, existing `src/MangaReader.tsx` and `/api/reader/:id/manga*` |

## 7. Module F — Cover / Illustration generator

| # | Feature | Status | Evidence |
|---|---|---|---|
| 7.1 | Cover artwork generation from a brief | F | `VisualStudio` cover mode → image provider |
| 7.2 | Typography composited separately from artwork | F | title/author compositing on canvas layers |
| 7.3 | Front cover + full wrap, saved as story cover | F | cover save route, asset library |
| 7.4 | Versioned covers / gallery | P | versions kept in the asset library; no dedicated cover version browser or rollback |
| 7.5 | Illustration gallery per character/story | F | `src/AssetLibrary.tsx` |
| 7.6 | AI-chosen typography/placement | M | placement is deterministic presets |

## 8. Module G — Private Journal

| # | Feature | Status | Evidence |
|---|---|---|---|
| 8.1 | Private-by-default entries with mood/tags, calendar, search, notes and image attachments | F | `server/journal.js`, `src/Journal.tsx`, `src/journal.css`; `tests/journal.test.js`, `scripts/journal-ui.mjs` |
| 8.2 | Owner-only access enforced in the backend | F | `requireOwner()`/`findOwned()` on every `/api/journal/*` route; cross-account `404`; `tests/platform.test.js`, `tests/journal.test.js` |
| 8.3 | Selective sharing with named users by email | F | **Intentionally removed** — every entry is private-only; `shares`/shared/public fields return `400` |
| 8.4 | **Public publishing disabled for journal entries** | F | no `public` option, no `/api/reader/journals/:id`; `tests/platform.test.js` asserts anonymous `404` |
| 8.5 | No accidental leak into novel publication | F | publication acts only on `branch.data.chapters`; journal is a separate encrypted collection |
| 8.6 | Opt-in AI reflection and assistance with explicit consent | F | per-entry `aiConsent` + request `consent`, `POST /api/journal/:id/reflect|assist`, monthly assistant; `tests/journal.test.js` |
| 8.7 | Export + secure delete (incl. account deletion purge and backup scrub) | F | JSON/Markdown/TXT export; `DELETE /api/journal/:id`; `store.purgeJournalBackup`; `tests/platform.test.js` |
| 8.8 | Encryption at rest | F | AES-256-GCM per entry (`server/journal-crypto.js`), key from `INKVERSE_JOURNAL_KEY` or `data/.journal-key`; raw-store tests |
| 8.9 | Client-side / end-to-end encryption option | F | passphrase-derived AES-GCM in `src/journalCrypto.ts`; server stores only a sealed client cipher |
| 8.10 | Streaks, mood and tag statistics | F | `computeJournalStats` + dashboard/UI |
| 8.11 | Privacy separation audit trail (journal vs. private novel vs. hidden character facts) | F | journal records never enter story branches; `tests/journal.test.js` and `tests/foundation.test.js` assert cross-account isolation |

## 9. Module H — Reader Platform

| # | Feature | Status | Evidence |
|---|---|---|---|
| 9.1 | Discovery: search, genre, category, sort, pagination, format filter | F | `GET /api/reader`, `GET /api/reader/catalog`, `src/ReaderUniverse.tsx` |
| 9.2 | Novel reading interface with typography preferences | F | `src/Reader.tsx`: font size, line height, typeface, dark/light/sepia theme |
| 9.3 | Manga reader (page / continuous, zoom, RTL/LTR/vertical, keyboard, fullscreen) | F | `src/MangaReader.tsx`, `tests/manga-reader.test.js` (10 tests) |
| 9.4 | Reading progress and private reading history | F | `POST /api/reader/:id/progress`, `GET /api/reader/history`, `reading_progress` mirror |
| 9.5 | Personal library, bookmarks and named reading lists | F | `POST /api/reader/:id/library`, `/api/reading-lists`; `src/ReaderUniverse.tsx` |
| 9.6 | Follow authors, ratings, reviews, comments, notifications | F | `community.js`, `reader-universe.js`, `Community.tsx`, Reader detail rating/review UI |
| 9.7 | Trending, categories, popular authors, personalised recommendations | F | `/api/reader/discover`, `/trending`, `/categories`, `/popular-authors`, `/recommendations` |
| 9.8 | Story sharing (native share / copy link, token-safe) | F | `POST /api/reader/:id/share`, detail “Share story” |
| 9.9 | Distraction-free reading mode | F | `src/Reader.tsx` + `src/reader.css` focus mode; Escape exits |
| 9.10 | Writer–reader interaction (reply to reviews) | P | comments and reviews are readable/writable; no author reply thread |
| 9.11 | Reader-controlled image quality / data-saver | M | zoom only; no quality selector |
| 9.12 | Offline reading / downloads | M | not in blueprint's MVP, still absent |
| 9.13 | Interactive branching reader | M | branches are authoring-side only |

## 10. Module I — Writer workspace & publishing

| # | Feature | Status | Evidence |
|---|---|---|---|
| 10.1 | Dashboard with project hierarchy (novel → branch → chapter → scene) | F | `src/Overview.tsx`, `src/App.tsx` tree |
| 10.2 | Productivity stats (word counts, goals) | P | word goal + per-chapter counts; no writing streak for novels (streaks exist for journal only) |
| 10.3 | Publish scopes: private / unlisted / public / scheduled / serialized | F | `PATCH /novels/:id/publication`, `POST /api/publishing/stories/:id/publish|unpublish`, per-chapter publish/schedule, preview tokens; `jobs.js` publishes due chapters and notifies followers |
| 10.3a | Explicit draft saving and updating published content | F | `GET /api/publishing/studio`, publishing modal revision editor, existing chapter version history |
| 10.4 | Export DOCX / PDF / EPUB / MD / TXT | F | `server/studio.js` (pdf-lib, docx, epub, markdown, text/plain) |
| 10.5 | Export with metadata/cover embedded in EPUB | P | EPUB is generated; cover/metadata embedding is minimal |
| 10.6 | Real-time collaboration (rooms, presence, suggestions) | P | `server/rooms.js` (19 routes) + SSE + `src/Rooms.tsx`; no CRDT/OT, and A1's last-write-wins storage caps this |
| 10.7 | Monetization | P (intentionally disabled) | `monetization.js` refuses without a configured payment provider — correct behaviour, must remain visibly "not configured" |

## 11. AI platform & architecture requirements

| # | Feature | Status | Evidence |
|---|---|---|---|
| 11.1 | Interchangeable providers: OpenAI-compatible, Ollama, ComfyUI, local | F | `server/providers.js`: ids `openai`, `ollama`, `comfyui`, `local` |
| 11.2 | Connectivity test for providers | **P** | `GET /api/providers/status`, `POST /api/providers/test` exist; **no client calls them** |
| 11.3 | In-app AI settings page (choose provider/model/endpoint) | **M** | configuration is env-only; `Account.tsx` shows provider status read-only |
| 11.4 | Layered memory: project / character / world / timeline / chapter / scene / preferences | F | `server/memory.js`, `GET /novels/:id/writing-context` |
| 11.5 | **Vector/semantic retrieval (pgvector)** | **M** | lexical scoring only; no embeddings, no vector column |
| 11.6 | Memory retrieval explainability (why this context) | P | context is returned but not attributed per item in the UI |
| 11.7 | One memory API | **R** | legacy `/memory*` on `novel.memories` vs `/memories*` + `/memory-context` on `data.memory` |
| 11.8 | Secrets never sent to providers | F | `redactSecretText`, key redaction, `leakedSecrets` guard |
| 11.9 | AI usage limits / cost visibility | F | per-user rate limit, concurrency cap, `aiUsage` per user |
| 11.10 | Prompt library / custom instructions per project | P | styles + rules, no saved custom instruction set |

## 12. Cross-cutting technical requirements

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 12.1 | Real backend + DB persistence (no mock data) | F | Express + PostgreSQL document store + 24 tables |
| 12.2 | Migrations for every schema change | F | `server/db/migrations/001…007` (007 = Phase 1 foundation), `docs/MIGRATIONS.md`, verified through PGlite |
| 12.3 | AuthZ + per-user data isolation with tests | F | `tests/platform.test.js`, `tests/security.test.js`, `tests/hardening.test.js` |
| 12.4 | Automated tests for new functionality | F | 135 tests + 4 browser harnesses |
| 12.5 | Coverage measurement / gate | **M** | no coverage tooling |
| 12.6 | Linter | **M** | none configured (tsc is the only static gate) |
| 12.7 | Docker self-host + Compose (Postgres, S3, SMTP, Ollama) | F (config) / unverified (runtime) | `Dockerfile` non-root, `/app/data` volume, healthcheck; compose wires all services. No Docker daemon in this sandbox — see audit §13 |
| 12.8 | Vercel deployment target | **M** | no `vercel.json`/`.vercel`; blueprint's deployment section is unsupported by the repo |
| 12.9 | Open-source stack + AGPL-3.0 + no API-key exposure | F | 14 runtime deps all permissive; AGPL-3.0 `LICENSE`; keys env-only, never returned to the client |
| 12.10 | Documentation for every major implementation | P | `docs/` is strong but drifted: 25 root reports duplicate it, `.env.example` omits half the env surface |
| 12.11 | Modular, reusable code | P (improving) | Phase 1 adds `src/modules/*` domain modules + `registry.ts` driving navigation; 8 single-line JSX files and 6 four-figure components remain (audit H1/H2) |
| 12.12 | 3D identity preserved | F | three.js lazy chunks, `figure3d` rig, perf HUD |
| 12.13 | Loading / empty / error / success states | F | `EmptyState`, skeleton CSS, `ErrorBoundary`, toasts, per-route error copy |
| 12.14 | No fake or non-functional buttons | F | no empty handlers, no `href="#"`; disabled/absence explained in copy |
| 12.15 | Performance budget | **P** | first paint 68.6 KB gzip (good), but 5.6 MB source imagery and an eager 759 KB Draco fetch (audit F1/F2) |

---

## 13. Corrections this audit makes to `docs/ACCEPTANCE_CHECKLIST.md`

| Criterion | Current claim | Correction |
|---|---|---|
| 6.1 | "Journal entries … no publication path" | **Resolved in Phase 8** — private-only storage and no public route. |
| 6.5 | "Sensitive data is protected (limits noted)" | **Resolved in Phase 8** — AES-256-GCM at rest plus optional client-side encryption; key rotation/loss recovery remains an operator responsibility. |
| 4.3 | "Users can edit panels and dialogues — Done" | Editing is property-level (prompt/camera/bubble/position/order). Direct manipulation and crop are absent; keep "Done" for the criterion but record the limit. |
| 2.1/2.4 | Mode coverage implied complete | 18 modes are shipped; 3 lack an offline fallback branch. |
| 1.5 / mobile | "Works on desktop, tablet, mobile (emulated)" | Correct; add the two layout nits (R1, R2) so the claim is precise. |
| — | Acceptance table has no row for AI settings page, vector memory, encryption, or Vercel | Those are blueprint requirements outside the 42; they are tracked in this checklist (11.2, 11.3, 11.5, 8.8, 12.8). |

## 14. The five gaps that actually matter

1. **Semantic memory (11.5)** — the blueprint's differentiator; today's "memory" is keyword scoring.
2. ~~**Journal privacy contradiction (8.4) + no encryption (8.8)**~~ — **closed in Phase 8** (private-only, encrypted at rest, optional client-side encryption).
3. **Authoring depth (2.10, 2.12, 4.6, 11.3)** — translation, TTS, enforced character voice, and a real AI settings page.
4. **Manga direct manipulation (6.5–6.7)** — prompt-level consistency and grid-only layout.
5. **Multi-user data integrity (10.6, A1)** — last-write-wins whole-document storage blocks real collaboration.

Everything else is polish that can ship incrementally without blocking the above.

## 15. Module J — Advanced AI intelligence (Phase 9)

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 15.1 | Plot twist alternatives grounded in existing canon | F | `POST /api/novels/:id/creative/twists`; local + provider, canon filter, saved draft history |
| 15.2 | What-if exploration without changing the original story | F | `POST …/creative/what-if`; `originalStoryUnchanged`, no branch writes |
| 15.3 | Multiple endings as separate versions | F | `POST …/creative/endings/generate`, select/delete; version records only |
| 15.4 | Foreshadowing / clue / mystery tracking | F | derived secrets, plot threads and timeline events plus manual clues; due/open/revealed summary |
| 15.5 | Emotional development graph | F | per-chapter valence, intensity, tension and dominant emotion; character-state points |
| 15.6 | Character simulation from profile, motivation, history and knowledge | F | local deterministic simulation and provider mode; hidden secrets excluded |
| 15.7 | Dialogue consistency and naturalness flags | F | attribution + fingerprints; issues are questions, with an AI caveat |
| 15.8 | Subjective AI critic across plot, pacing, character, dialogue, narration, originality and readability | F | indicators, evidence, confidence and questions; explicit no-grades framing |
| 15.9 | Alternative scenes and branch planning | F | plan endpoint; explicit copy-to-branch action; original branch unchanged |
| 15.10 | Context retrieval, summarization, relevance scoring and memory updates | F | context preview with per-item scores/reasons, extractive summaries, reversible optimize/apply |
| 15.11 | Different models for different tasks | F | nine task profiles with inheritance and persistence; drafting stream uses the drafting profile |
| 15.12 | Each module tested independently and canon-respecting AI verified | F | `tests/creative-intelligence.test.js` (13 tests, including stub-provider canon rejection) |

Phase 9 does **not** close the older gap at 11.5 (no pgvector index / no vector
column); it adds explainable weighted lexical + embedding scoring and
memory-housekeeping actions, not a new vector database. Semantic retrieval
remains a later upgrade.
