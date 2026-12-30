# Changelog

All notable changes to INKVERSE-AI. Dates use the project timeline (UTC).
The platform has shipped in successive phases on top of the original writing
studio; each phase landed behind the full test suite (server tests, typecheck,
production build, Playwright UI checks).

## 2026-12-26 — 3D studios: readable labels and cameras that frame the story

The five Three.js studios (character, world, scene, timeline, network) were
reviewed with screenshots at every route plus a frame-rate probe. Labels and
camera framing were the weakest parts of all of them, and both came from the
same two problems, so both were fixed in shared code.

- **Sprite labels were a stretched 512×128 canvas on a fixed quad.** Text
  squashed, lost its tail at 26 characters, had no backdrop, and was ignored by
  `texture.colorSpace`. `makeLabel` (`src/figure3d.ts`) now measures the text,
  allocates a matching power-of-two canvas, draws a dark pill with a hairline
  border, marks the texture `SRGBColorSpace`, keeps the sprite aspect-correct,
  and reports its world size as `userData.labelWorld`. Long names ellipsise only
  when they genuinely exceed `maxChars`.
- **Labels shrank to nothing when you zoomed out, and piled up when you zoomed
  in.** A new `createLabelManager` (`src/sceneMetrics.ts`) rescales every label
  to a fixed on-screen height each frame, then hides labels whose screen boxes
  collide — highest priority wins, nearest breaks ties — and forgets sprites
  that left the scene. All five studios now render through it, so a label stays
  legible at any distance and never covers a more important one.
- **Cameras framed bounding boxes instead of content.** The story timeline
  opened from a fixed `(10, 9, 14)` camera that foreshortened the whole
  chronology into a thin band, and the relationship network's fixed camera left
  small casts as a speck and large casts overflowing the panel. `fitCameraToPoints`
  / `fitCameraToBounds` solve the distance by projecting the real content and
  iterating until it fills ~86–94% of the viewport, and run again when the cast,
  lanes or canvas size change. The timeline's Front/Side/Top/Overview presets now
  keep that fitted distance instead of guessing absolute positions.
- Smaller fixes: relationship-net nodes scale with the ring and the lens was
  narrowed to 40° so near and far nodes read at similar sizes; scene-composer
  figure/prop labels sit in the managed set; the graph minimap is translucent
  until hovered so it stops hiding nodes underneath it.

Verified with a headless-Chromium pass over all eight 3D routes (0 page errors),
before/after screenshots of each, and new unit tests for the projection maths and
the label manager (`tests/scene-metrics.test.js`, 11 cases). Frame rates in the
software-rendered probe (SwiftShader, 2 cores) are 25–61 fps for scenes, timeline,
network, graph, assets and animatic; the character studio's heavy first paint
(warm visits ~10 fps against a real GPU) is unchanged.

## 2026-12-26 — Review pass 2: calendar-day correctness and a graceful port takeover

A second, deeper review pass (server modules, client data flow, 3D resource
lifecycle, API edge cases) found two defects worth fixing; everything else
checked out and is documented below the fixes.

- **Calendar days followed UTC, not the reader's time zone.** The journal's
  "today" (`src/Journal.tsx`), the dashboard's daily-goal ring and the journal
  streak/`thisWeek` window (`server/foundation.js`, `server/journal.js`) all
  derived the current day from `new Date().toISOString().slice(0, 10)`. In Tokyo
  (UTC+9) an entry written at 08:00 was dated to the previous day and the daily
  goal still read "0 of 800 words"; in the Americas an evening entry moved to
  tomorrow. The browser now sends its own calendar day (`localDate()` →
  `?today=YYYY-MM-DD`) and the server validates it (`clientToday`, falling back
  to UTC for missing or impossible dates such as `2026-02-31`). `relativeDate`
  and `dateLabel` also treat `YYYY-MM-DD` values as calendar days, so "today"
  no longer reads as "Yesterday".
- **Startup failed instantly when the port was briefly still bound.** A restart
  that overlaps with the instance it replaces (systemd/Caddy reload, or two test
  files handed the same ephemeral port) exited with `EADDRINUSE`. The server now
  retries for up to 10s and logs the port it actually bound.

Verified without change: chapter save concurrency (two `PATCH`es with the same
`expectedRevision` → one 200, one 409), chapter switching with unsaved drafts
(keep-in-session + prompt), WebGL context hygiene (14 route switches, no lost
contexts, heap flat at 30 MB), request validation (strict unknown-field
rejection, integer/number guards), the server-side rich-text allowlist, storage
key/path safety, parameterised SQL, and role-gated room access.

## 2026-12-26 — Post-release review pass: narrow-viewport layout and test hardening

Repository-wide review after Phase 10. Server security, storage, auth and API
robustness were re-checked and needed no changes; three layout defects and two
test-stability problems surfaced at narrow widths and were fixed.

- **Topbar overflow on small phones**: `.topbar-right` was a shrinkable flex item,
  so the avatar button was squeezed past the viewport edge (13px of horizontal
  scroll on every route at 320px). `.topbar-left` now flexes (`flex: 1 1 auto;
  min-width: 0`) and `.topbar-right` keeps its intrinsic width (`flex: 0 0 auto`).
- **Project memory preview row**: the "Preview context" input could not shrink,
  pushing the row wider than its card below 420px. The row wraps and the input
  uses `flex: 1 1 200px; min-width: 0`.
- **Side-panel badges**: sentence-length `<Badge>` notes in the 3D studio panels
  (`Asset library`, `Consistency lock`) stayed on one line and overflowed the
  card by up to 44px. They now wrap (`white-space: normal; max-width: 100%`).
- **New regression check**: `scripts/interactions.mjs` asserts that six workspace
  views stay within the viewport at 320px, so this class of defect fails the UI
  suite instead of shipping.
- **Flaky `Create chapter` click** (`scripts/smoke.mjs`): Playwright's default 10s
  click budget could expire on the dialog's stability retries under load. The
  dialog is now awaited and clicked with a longer budget.
- **Docs**: `.env.example` documents `CRON_SECRET`, `INKVERSE_IMAGE_CONCURRENCY`,
  `INKVERSE_IMAGE_UPLOAD_LIMIT`, `INKVERSE_SHARE_RATE_LIMIT` and `OLLAMA_API_KEY`.

## 2026-12-27 — Phase 10: Professional QA and production release

Release hardening, security coverage, measured performance and an operator-ready
deployment kit. No user-facing feature was removed.

- **Security tests** (`tests/release-qa.test.js`, `tests/postgres-engine.test.js`):
  XSS payloads driven through chapter create/patch/reader/export; cross-account
  IDOR across story, chapter, journal and file resources; CSRF via `Origin`,
  `null` origin and `Sec-Fetch-Site`; private reader projection; prompt-injection
  secret exfiltration against a loopback stub provider; API abuse bursts; and
  SQL injection against PGlite's real PostgreSQL parser. All 234 server tests
  pass.
- **Rich-text fix**: `looksLikeHtml` now treats any tag-like sequence as markup,
  so an `<img onerror>` payload can no longer bypass the server-side allowlist
  rebuild. The reader/export still receive only rebuilt markup.
- **Production performance**: Brotli/gzip compression for text responses, one-year
  immutable caching for hashed build assets, and `no-cache` for the SPA shell.
  On the same host, the overview route transfer fell from 2.84 MB to 1.89 MB
  (writing 1.56 MB to 1.21 MB); 3D graph rendered at 60.5 FPS in headless
  Chromium.
- **Deployment kit** (`deploy/`): Caddy TLS/reverse-proxy config, production
  Compose stack with a read-only app container and private PostgreSQL, hardened
  env example, backup/restore scripts, and installation/production/backup/local-AI
  guides.
- **UI resilience** (`scripts/resilience-ui.mjs`): loading, API error/retry,
  empty-library and mobile error-state checks (8/8), added to `npm run test:ui`.
- **Verification**: typecheck PASS, build PASS, 234/234 server tests, 128 axe
  scans/0 violations, 110/110 interactions, 8/8 resilience, `npm audit` 0
  vulnerabilities. Docker build/TLS issuance and live provider/SMTP/S3 tests
  remain explicitly untested in this sandbox.
- Full report: [`docs/PHASE10_RELEASE_REPORT.md`](docs/PHASE10_RELEASE_REPORT.md).

## 2026-12-26 — Phase 9: Advanced AI intelligence

A creative-intelligence workspace that tests possibilities without silently
changing the story, with an explicit canon guard and subjective AI clearly
labelled.

- **Twists, what-ifs and endings** (`server/creative-intelligence.js`): plot
  twist generation, consequence exploration and alternate ending versions.
  What-ifs and ending selection never rewrite the manuscript; endings are
  stored as separate versions with one selected preference per branch.
- **Foreshadowing tracker**: derives secrets, plot threads, timeline events and
  mysteries, merges manual clues, reports planted/scheduled/due/revealed state
  and keeps derived clues read-only.
- **Emotional graph and character simulation**: per-chapter valence, intensity
  and tension, plus character-state points; simulation grounds predictions in
  profile, motivations, chapter state, known secrets and bounded history.
- **Dialogue analyzer and AI critic**: speaker attribution and voice
  fingerprints surfaced as questions; structured critique with countable
  metrics, interpretive indicators, confidence and caveats. The critic never
  assigns grades or claims objective quality.
- **Story branching**: plan first; `createBranch: true` forks the current branch
  into a separate timeline, initializes positions/knowledge and leaves the
  original/active branch untouched.
- **Memory and models** (`server/ai-tasks.js`): explainable context preview,
  reversible memory optimization/apply, extractive summaries and nine per-task
  model/temperature profiles with request → task → identity → default
  inheritance.
- **Canon guard**: hidden secrets are excluded from prompts; provider output
  mentioning an unrevealed secret is discarded and reported via
  `filteredForCanon`. A stub-provider test proves the leak never reaches the
  response or the store.
- **UI** (`src/Intelligence.tsx`, `src/intelligence.css`): ten-tab workspace at
  `#intelligence` with explicit speculative/measured/author-action framing.
- **Tests**: `tests/creative-intelligence.test.js` (13 tests), 227/227 total
  server tests, 128 axe scans and 110/110 interaction checks.

## 2026-12-26 — Phase 8: Private journal

A personal journal that is genuinely separate from the writing and reader
platform, private by default, encrypted at rest, and never silently shared.

- **Private-only by construction**: no shared/public option and no
  `/api/reader/journals/:id` route. Every route requires the owner; another
  account receives `404`. `privacy`/`shares` changes are rejected with `400`.
- **Encryption at rest** (`server/journal-crypto.js`): AES-256-GCM per entry
  with authenticated envelopes, keyed by `INKVERSE_JOURNAL_KEY` or a generated
  `data/.journal-key` (mode 0600). Legacy plaintext entries and their
  pre-migration backup are encrypted on boot.
- **Optional client-side encryption** (`src/journalCrypto.ts`): passphrase
  PBKDF2-SHA256 → AES-GCM in the browser; the server stores only a sealed
  cipher object. Locked entries are never searchable or sent to AI.
- **Journal workspace** (`src/Journal.tsx`, `src/journal.css`): daily entries,
  month calendar, search, mood tags, personal notes, up to three encrypted
  image attachments, browser voice-to-text, JSON/Markdown/TXT export, and
  secure delete (payload + backup copy).
- **Consent-gated assistant**: grammar, summary, reflection, prompts, writing
  assistance and themes, plus monthly summaries and themes. Each request
  requires saved per-entry `aiConsent` and explicit request consent; results
  are never persisted and never enter story memory, characters, public search
  or recommendations.
- **Dashboard** continues to show only count/streak/latest metadata through
  `journalSummary`, with no content or ciphertext.
- **Tests**: `tests/journal.test.js` covers search/calendar/attachments,
  cross-account access, client ciphertext, export, deletion, encrypted
  backups and legacy migration; `scripts/journal-ui.mjs` exercises the real
  UI through a reload/unlock/delete flow.

## 2026-12-26 — Phase 7: Reader universe and publishing

The reader becomes a complete public platform, and writers get explicit
control over every publication change.

- **Discovery** (`server/reader-universe.js`, `src/ReaderUniverse.tsx`):
  trending from honest public engagement, recently published chapters,
  category/genre facets, popular authors, personalised recommendations for
  signed-in readers and a following feed. Public projections reuse the existing
  `visible()` and `publicChapters()` gates, so drafts never leak.
- **Reading history and lists**: `POST /api/reader/:id/progress` records a
  private history; `GET /api/reader/history` resumes and drops chapters that
  are no longer public. Named reading lists (`/api/reading-lists`) are
  owner-scoped and accept only public stories.
- **Following and sharing**: author follow is a notification-producing action;
  `POST /api/reader/:id/share` returns canonical, token-safe links with a
  native-share/copy fallback.
- **Reading experience**: focus mode, dark/light/sepia contrast-tested themes,
  typeface and spacing controls, aggregate rating display, a rating control and
  add-to-reading-list on the story page.
- **Publishing studio** (`src/Publishing.tsx`): explicit publish/unpublish,
  visibility and content warnings, per-chapter publish/schedule/unpublish,
  publication summary with public/scheduled/draft counts, preview links, an
  explicit “Update published content” revision editor, manga chapter
  publication and the reader moderation queue. Unpublishing preserves
  chapters, lists and history while returning the story to private draft.
- **Data**: JSON store **v11** adds additive `readingHistory` and `storyShares`
  arrays; no SQL migration is required (migrations 001–010 unchanged).
- **Tests**: `tests/reader-universe.test.js` (5 tests), full suite **212/212**,
  typecheck, production build, all Playwright suites plus
  `scripts/reader-universe-ui.mjs` and `scripts/publishing-ui.mjs` (4 and 2
  axe scans respectively, 0 errors/warnings).

## 2026-12-26 — Phase 6: Manga studio

Prose becomes an editable manga in one workspace, with every step under the
author's control.

- **Story-to-manga conversion** (`server/manga-studio.js`): adapt an entire
  chapter, an individual scene or selected paragraph ranges; preview the
  analysis before creating a project; derive scene summary, mood, setting,
  cast, panel visuals, character positions, expressions, poses, camera angles,
  backgrounds, action beats, dialogue, narration and SFX; redact secrets the
  panel cast does not know.
- **Provider analysis with safe fallback**: `auto` asks the configured text
  provider, validates and merges its panels field-by-field, and falls back to
  the deterministic analyser with a visible note if the provider is unavailable.
- **Storyboard editor** (`#mangaStudio`): 20–100% panel widths, 120–1200 px
  heights, drag-and-drop and keyboard reordering, add-after, delete, live page
  composition, auto or 1/2/3/4/6/9 page layouts, reading direction, page
  background, and six art styles — black-and-white manga, full-colour manga,
  anime, webtoon, graphic novel and chibi.
- **Image-engine integration**: panel illustration and individual regeneration
  use the Phase 5 provider resolution (ComfyUI, OpenAI-compatible or built-in
  renderer), resolve current character image locks at illustration time, pass
  reference images, record a consistency hash, and keep text out of the art.
  Black-and-white manga is post-processed to grayscale locally.
- **Bubbles and SFX**: speech, thought, narration and sound effects are edited
  as structured data and drawn by the page exporter, never baked into artwork.
- **Export**: multi-page PDF, PNG/JPEG pages (single file or ZIP), and a
  continuous vertical webtoon strip at 1×, 1.5× or 2× quality; export tests
  assert PNG dimensions and JPEG/PDF signatures.
- **Persistence and publishing**: projects live in `branch.data.mangaProjects`,
  survive restarts, are owner/branch scoped, and publish through the existing
  reader once the story is public and at least one panel is illustrated.
  Public files are readable anonymously; private files stay owner-only.
- **Tests**: `tests/manga-studio.test.js` (19 tests) and
  `scripts/manga-studio-ui.mjs`; full suite **207/207**, typecheck, production
  build, and all Playwright UI suites green. No migration is required (JSON
  store remains v10, migrations 001–010).

## 2026-12-26 — Phase 5: AI image generation studio

Every visual surface for a story, generated through a provider the author
chooses and stored with the story.

- **Provider-agnostic engine** (`server/image-providers.js`): ComfyUI with
  editable workflow templates and model/step/cfg settings, an optional
  OpenAI-compatible image endpoint, and a built-in offline renderer that is
  always available. No provider is hardcoded; selecting an unconfigured
  provider falls back to the renderer instead of dead-ending a job.
- **Cover generator**: title, author, genre, synopsis, main character,
  environment, art style, colour palette and mood feed the prompt, and each
  request generates 1–4 distinct concepts. Title/author typography is stored
  separately from the artwork and can be re-edited at any time.
- **Character art**: portraits, full-body art, character sheets, expression
  sheets, clothing variations and pose studies. Canonical descriptions, locked
  attributes and reference images are merged into every render and recorded on
  each image (`consistency.locked`, references, prompt hash).
- **Scene illustrations** from a chapter's text, with the characters present
  and location added to the prompt.
- **Editing**: regeneration, variations, background changes, uploads
  (magic-byte validated), server-side cropping and resizing, starring, tagging,
  deletion, applying covers and linking assets. Derived images keep parent and
  root ids so originals are never overwritten.
- **Jobs and processing**: queued generation with progress, automatic retries,
  cancellation (including aborting the provider request and ComfyUI
  `/interrupt`), restart recovery, per-account storage quotas, pruning and a
  storage report.
- **Persistence**: images live in `novel.imageAssets`, jobs in
  `data.imageJobs`, provider settings in `data.imageSettings`; JSON schema v10
  and migration `010_image_studio.sql` mirror the metadata into PostgreSQL.
- **Verification**: `tests/image-studio.test.js` (12 tests, including a fake
  ComfyUI for failure/cancellation) and `scripts/image-ui.mjs` (Playwright +
  axe at 1440 px and 390 px).

## 2026-12-26 — Phase 4: world builder and story intelligence

A connected fictional universe on top of the story graph, plus the memory and
continuity machinery that keeps generated prose inside it.

- **World document** (`src/WorldBible.tsx`, `server/world-builder.js`, sidebar
  **World bible** → `#world`): twelve editable fields — name, description,
  genre, historical background, geography, civilizations, cultures, languages,
  political systems, technology, magic systems and species — with completeness
  tracking and partial saves that never wipe other fields.
- **Locations**: the nine requested kinds (continent, country, city, village,
  building, forest, mountain, ocean, secret), a cycle-free parent hierarchy,
  secret flags and reveal chapters, and author-facing warnings for missing
  parents and loops. Locations stay graph entities, so every existing surface
  reads them.
- **World bible**: one aggregated repository of world rules (world/magic/lore
  with forbidden phrases), character facts, locations, relationships, timeline
  and historical events, objects and lore, searchable by keyword.
- **Timeline management**: chronological ordering by position, event
  dependencies with loop rejection, character participation, location links,
  historical periods, flashbacks anchored to periods, and alternate timelines
  with per-branch boards and warnings for order conflicts.
- **Continuity guardian**: eight new detectors inside the existing analyzer —
  contradictory ages, a character in two places at once, timeline cycles and
  inverted dependencies, forgotten abilities, overlapping relationship kinds,
  world-rule violations and contradictory rules, secrets on the page before
  their reveal chapter, and repeated/conflicting events. Each issue names the
  chapter, entities, evidence and a suggested resolution.
- **Persistent AI memory**: retrieval now ranks characters, world facts, rules,
  locations, events, chapter-gated secrets, unresolved plot threads and
  approved memory before every AI tool, with deterministic 256-dimension local
  embeddings, per-item scores and human reasons, and a
  `POST /novels/:id/context/preview` endpoint plus an **AI context** tab that
  shows exactly what the model will be told.
- **pgvector, optional**: `GET /api/context/vector/status` and admin
  `POST /api/context/vector/setup` create `context_embeddings` when the
  database supports vectors; otherwise retrieval stays in process and the JSON
  store remains the source of truth (schema **v9** unchanged, migration
  `009_world_intelligence.sql`).
- **Tests**: `tests/world.test.js` (8 tests: world data, locations, bible,
  timeline, seeded contradictions, timeline ordering, retrieval accuracy and
  gating, cross-account isolation) and `scripts/world-ui.mjs` (Playwright + axe
  at 1440 px and 390 px). `npm test` 176/176; the full UI suite passes.

## 2026-12-26 — Phase 3: character lab

An advanced character creation and management system. Manual work needs no
model; AI generation and simulation are optional and everything generated stays
editable.

- **Character creation** (`src/CharacterLab.tsx`, `server/character-lab.js`,
  sidebar **Character lab**): name plus age, species, gender, occupation,
  physical appearance, personality, background, family, skills, abilities,
  weaknesses, goals, motivations, beliefs, habits and speech patterns, written
  to the character's profile so every existing surface reads the same data.
- **Psychological profile**: local deterministic generation from the identity
  fields, or a provider answering strict JSON that is validated and merged with
  the draft; unreadable JSON is rejected instead of partially applied. All nine
  fields (analysis, fears, desires, insecurities, emotional triggers, moral
  boundaries, decision-making, internal conflicts, development) are editable and
  mirrored onto the legacy psychology keys.
- **Secret vault**: nine secret types with description, reveal conditions,
  planned and actual reveal chapters, related timeline events, and a per-character
  knowledge matrix that yields knowers, suspects, evidence, misinformed and
  unaware lists. CRUD under `/vault`; author-only on the server.
- **Simulation**: asks what a character would do and answers from their
  established material with explicit reasoning and grounding, offline or through
  a provider; the newest 20 predictions are kept per character. The
  in-character interview moved into the same tab and keeps Save to Character
  Notes and Make Canon.
- **Relationship graph**: seven kinds (family, friendship, rivalry, romantic,
  alliance, betrayal, secret), an SVG graph with a chapter selector, node focus
  and keyboard access, plus an evolve endpoint that records changes from a
  chapter onward while earlier chapters keep the original connection.
- **Visual identity**: portrait uploads (validated PNG/JPEG/WebP/GIF ≤ 2 MB), AI
  portraits, clothing, hairstyles, expressions, body proportions, and a
  reference prompt rebuilt from identity + visuals for consistent future image
  generation; the JSON reference sheet still works.
- **Security**: vault and lab routes require an identity and story ownership
  (404 for another account, 401 anonymous); `publicCharacter()` strips
  everything but name, role, description and avatar, and the public reader
  payload is asserted to contain no secret titles, descriptions or psychology.
- **Tests**: `tests/character-lab.test.js` (9) — identity, psychology local/AI/
  broken JSON, simulation local + provider prompts, vault metadata and
  permissions, public-reader redaction, relationship evolution at two chapters,
  visual reference prompt, restart persistence. New `scripts/character-ui.mjs`
  drives the whole lab in a browser, scans axe and checks all tabs at 390 px.
  Suite total 168/168; `npm run test:ui` and `npm run test:character` include it.
- **Docs**: `docs/PHASE3_CHARACTER_LAB.md`; API, migrations, README and this
  changelog updated. No SQL migration is needed (characters persist as jsonb).

## 2026-12-26 — Phase 2: advanced AI writer studio

A professional, model-agnostic writing environment on top of the studio. AI is
optional throughout: the editor, structure templates, rough-work analysis,
version history and trash all work with no provider configured, and no
suggestion is ever applied automatically.

- **AI writer studio** (`src/AiStudio.tsx`, `src/aistudio.css`, `#aiStudio`,
  sidebar **AI studio**): tabbed surface for compose, tools, structure, rough
  work, stories and AI settings, with a chapter rail and inline editor.
- **Rich text editor** (`src/RichEditor.tsx`): headings, paragraphs,
  blockquotes, bold/italic/underline, dialogue spans, scene breaks, lists,
  find & replace, word count, undo/redo, 1.5 s autosave with
  unsaved/saving/saved states and `Ctrl/⌘+S`. The selection is captured on
  `selectionchange` and formatting collapses to the range end, so toolbar
  clicks and scene breaks no longer swallow the author's text. `b`/`i` are
  normalised to `strong`/`em` by both sanitisers, so formatting round-trips
  through save/load unchanged.
- **Rough work analyser** (`server/rough-work.js`): deterministic, offline
  extraction of characters, locations, events, conflict, emotions, progression
  and missing details from notes, fragment sentences and bullets, plus an SSE
  transform into prose that preserves every fact.
- **Twelve streaming AI tools** (`POST /novels/:id/ai/tools/:tool`): grammar,
  narration, dialogue, description, emotional depth, pacing, suspense,
  rewrite-selection, continue-story, alternative versions, summary→scenes and
  chapter titles. Suggestions stream into a two-pane comparison with accept,
  reject, regenerate and undo-previous-apply; accepting writes through the
  normal editor save path and records a new chapter version.
- **Structure generator** (`server/writing-studio.js`): editable premise,
  synopsis, themes, subplots and acts → chapters → scenes, generated by AI
  (validated JSON) or a deterministic template, then materialised into chapters
  and scenes idempotently.
- **Recoverable deletion**: `DELETE /novels/:id` moves the story to the trash
  with its chapters, `POST /trash/:id/restore` brings it back, and
  `DELETE /trash/:id` demands `confirm: true` plus the typed title.
- **Providers** (`server/providers.js`): Ollama and OpenAI-compatible chat
  streaming with `AbortSignal` cancellation, model discovery, temperature and
  token limits, `GET/PUT /ai/runtime` and a real `POST /ai/runtime/test`.
  Errors always carry a lowercase code (`provider_unconfigured`,
  `provider_invalid_json`, `provider_error`, `cancelled`, `validation`).
- **Database**: migration `008_writing_studio.sql` adds `ai_generations`
  (FK-cascading, status-checked, indexed). JSON store schema → **v9** (`trash`,
  `aiSettings`, per-novel `aiHistory`).
- **Tests**: `tests/writing-studio.test.js` (14) covering tools, streaming,
  cancellation, structure, rough work, trash and versions; the PostgreSQL
  engine test now covers the `ai_generations` mirror and cascade; new
  `scripts/studio-ui.mjs` drives the full browser journey against a real server
  and a fake streaming provider (editor formatting, find/replace, accept,
  reject, structure, trash/restore, connection test, axe 0, 390 px). Suite
  total 159/159; `npm run test:ui` and `npm run test:studio` include it.
- **Docs**: `docs/PHASE2_AI_STUDIO.md`; API, migrations and README updated.

## 2026-12-26 — Phase 1: application foundation

Multi-user foundation on top of the existing studio, without replacing any
working surface (all earlier suites still pass).

- **Personalised dashboard** (`src/Dashboard.tsx`, `src/dashboard.css`,
  `GET /api/dashboard`): greeting, workspace totals, daily-goal ring, continue
  writing, recently opened stories, character and world projects, reading
  history, saved stories, private-journal streak, notifications with
  mark-all-read, four quick creation actions, loading/empty/error/guest states.
  Reachable at `#dashboard`, after sign-in, and from the sidebar.
- **Domain modules** (`src/modules/**` + `registry.ts`): typed API clients for
  auth, profile, home, reader, writer, characters, world, manga, AI, journal,
  publishing and notifications; the shell navigation is now derived from the
  registry instead of an inline list.
- **Roles are preferences, not permissions**: removed the reader-role write
  gate in `server/security.js`; access is ownership-based (404 for another
  account's story). New tests assert a Reader can write their own story and
  still cannot touch someone else's.
- **Profile + preferences API**: `GET/PATCH /api/profile` (pen name, bio,
  pronouns, website, avatar) and `GET/PATCH /api/preferences` (theme, reading,
  writing goal/autosave, seven dashboard toggles) with strict validation,
  persisted server-side and mirrored into the reader's local keys once per
  change.
- **Sessions**: active-session list with per-device revoke
  (`src/modules/auth/SessionsPanel.tsx`), alongside the existing logout-all and
  password-reset invalidation.
- **Activity feed**: `GET/POST/DELETE /api/activity` powers "continue writing"
  and "recently opened", with ownership checks, five-minute de-duplication and a
  120-event cap.
- **Database**: migration `007_foundation.sql` adds `profiles`,
  `user_preferences`, `activity_events`, `story_scenes`, `worlds` and
  `story_assets` with FK cascades and indexes; the mirror now also populates
  `users`, `sessions` and `journal_entries`. JSON store schema → **v8**
  (`activity`). Verified against real PostgreSQL semantics (PGlite), including
  cascades.
- **Tests**: `tests/foundation.test.js` (9), a PostgreSQL mirror test, and
  `scripts/dashboard-ui.mjs` (browser: create story, continue writing, role
  switch, preferences persistence, responsive 390/768, axe 0 violations).
  Suite total 145/145; `npm run test:ui` includes the dashboard suite.
- **Docs**: `docs/PHASE1_FOUNDATION.md`; API, migrations, acceptance checklist,
  feature checklist and the Phase 0 audit updated to match the new contract.

Still open from the Phase 0 audit: the journal `public` option and
`GET /api/reader/journals/:id` (privacy decision), journal encryption, semantic
memory, AI settings page, coverage/linter.

## 2026-12-26 — Manga publishing, public manga reader, chapter exports

Closes the largest remaining blueprint gap (modules E5/H3 and acceptance
criteria “Manga can be exported as a complete chapter” and “Readers can
access manga and novels”) — manga existed only as an authoring surface.

- **Manga publishing** (`server/manga.js`): projects carry
  `publication { published, publishedAt, synopsis }` and a
  `readingDirection`; `PATCH /api/novels/:id/manga/:projectId/publication`
  refuses to publish without generated artwork or before the story itself
  is public/unlisted, and unpublishing keeps the studio copy.
  `PATCH …/manga/:projectId` edits title/style/layout/direction/synopsis.
- **Public manga API** (`server/reader.js`): `GET /api/reader/:id/manga`
  and `/…/manga/:projectId` return a reader projection that omits image
  prompts, chapter source prose and character appearance locks; progress
  and bookmarks live per reader (`POST …/manga/:projectId/progress`,
  `GET /api/reader-manga-library`). Manga-only stories (no published
  prose) are now readable, and discovery accepts `format=manga|novel`.
- **Manga reader** (`src/MangaReader.tsx`, `src/reader.css`): page-by-page
  and continuous-scroll modes, zoom (80–200 %), RTL/LTR/vertical
  direction with direction-aware keyboard paging, fullscreen, live
  progress, bookmarking, and speech/thought/narration/SFX bubbles drawn
  as text over the artwork. Reachable from the story page, Discover
  (Manga badge/filter) and Reader Dashboard → “Continue manga”.
- **Chapter exports** (`src/VisualStudio.tsx`): the studio now composes
  every panel into 1024×1536 pages with 1/2/3/4/6/9-panel grids (or a
  webtoon strip) and exports PNG pages (ZIP when multi-page), JPEG pages,
  a chapter **PDF** via `pdf-lib`, or a single webtoon PNG. Bubble type,
  bubble position and panel emphasis are stored per panel and rendered
  during composition, so exported text never inherits image spelling.
- **Reader typography**: typeface (serif/sans/mono/system) and line
  spacing controls alongside the existing font size and theme, persisted
  locally.
- **Discover**: format filter, “Manga available” badge, chapter-count
  pluralisation fix.
- **Store/migrations**: `mangaReading` collection plus additive
  `publication`/`readingDirection` defaults for older manga projects.
- **Tests**: `tests/manga-reader.test.js` (10 checks: publish guards,
  ownership, leak-free projections, progress/bookmark validation,
  unpublish, private-story isolation, manga-only stories) and
  `scripts/manga-ui.mjs` (real-browser discovery → reader → dashboard →
  studio publish/export flow, wired into `npm run test:ui`).
  Suite 125 → 135 server tests; typecheck, build, smoke, design/axe
  (120 scans) and 104 interaction checks all green.
- **Docs**: new `docs/ACCEPTANCE_CHECKLIST.md` maps all 42 blueprint
  acceptance criteria to code, tests and honest status.
- **Hardening after the first CI run**: reading position is now flushed
  on unmount (not only after the debounce), so leaving the reader never
  loses the page; the QA workflow surfaces a failed browser suite as
  readable check annotations. Linux and Windows CI both pass.

## 2026-12-25 — Realism upgrade for the Character Creator

- **Realistic figure builder** (`docs/realism-upgrade-plan.md`; before/after
  shots in `docs/realism/`): ~7.5-head proportions, neck + trapezius,
  lathe-profile torso (waist/chest/shoulder slope), two-segment arms and
  legs with elbow/knee joint volumes, hands with five curled fingers,
  layered eyes (eyeball, limbal ring, iris, pupil, catchlight), pivoting
  eyelids, sculpted nose, full lips, detailed ears, cheekbones.
  Contrapposto `relaxed` pose is the new default stance.
- **Spiky hair:** vertex-lifted swept-back cap with tousled spike clumps
  (the signature black spiky style), plus realistic variants for
  buzz/mohawk/ponytail/twintails/braid/bun/long/layered/bob/curly.
- **PBR clothing & accessories:** sleeveless top, pants with knee wrinkle
  rings + hems, leather belt with metal buckle + loops, hip pouches with
  flaps/straps, chunky sneakers (rounded soles, toe caps, laces, tongue),
  padded headphones (glossy band, foam cushions, yokes). Every piece stays
  a separate colour slot so existing customization keeps working.
- **Procedural materials** (`src/materialTextures.ts`): canvas-generated
  weave/skin-pore/leather-grain bump maps + seven PBR factories (skin
  sheen SSS approximation, fabric, leather, hair sheen, clearcoat
  plastic, metal, rubber). No binary assets.
- **Figure style toggle:** Realistic (new default) / Blocky legacy
  builder (untouched). Existing saves load unchanged — `figureStyle` is
  an additive schema field defaulting to realistic.
- **Studio scene polish:** purple radial-gradient backdrop + CSS
  vignette, soft fading studio floor, RoomEnvironment image-based
  lighting, magenta rim light, 34° lens with distance-compensated camera
  presets, and a multisampled EffectComposer with subtle bloom on
  High/Ultra profiles only (captures always render direct).
- **Render quality select** wired to the existing perf3d profiles
  (Auto/Low/Medium/High/Ultra): pixel-ratio cap, shadows, post chain.
- **Motion:** idle gains breathing, weight-shift sway and head drift;
  blinking drives the new eyelid pivots; walk/run/sit bend the knees.

## 2026-12-25 — Topology pipeline + reference sheets for the Character Creator

- **Parametric base mesh:** head construction selector (sphere lat/long
  cranium vs spherified box-subdivision cranium — identical face layout,
  different quad flow, visible in wireframe), mouth/nose topology
  presets a–d (soft / defined / stylized-minimal / anime-simple) composed
  with the expression system, build types (neutral/lean/athletic/curvy/
  heavy), hip width, and an age field. New A-pose/T-pose presets.
- **Topology inspector:** Shaded / Wireframe / Shaded + wire / Edge-flow
  view modes, feature-loop highlighting (eye patch, mouth, brow, jaw,
  nose, ears + joint pivots), subdivision preview levels 0–3
  (tessellation, labelled as such), shader styles (Flat / Toon + outline
  / Soft realistic), and live mesh statistics computed from the actual
  geometry (welded verts, triangles, detected quads, quad ratio,
  ungrouped triangles, warnings).
- **Turnaround renderer:** orthographic Front/Side/Back/¾ captures with
  an A/T-pose shoot that restores your pose, light or transparent
  backgrounds, optional ground shadow, per-view PNGs and a strip.
- **Reference Sheet generator:** one click composes Portrait-tall or
  Landscape sheets (templates are layout data) from live captures — hero
  pose, face studies (front/¾/looking-up/alternate expression), eye
  detail crop, outfit callouts, turnaround strip, specification panel
  (name, age, height cm + ft/in, build, notes) and a palette extracted
  from the outfit slots. Exports PNG (1×/2×/4×), A4 PDF (pdf-lib) and
  the versioned spec JSON.
- **Data model v2:** additive design fields (construction, topologies,
  buildType, hipScale, age, styleShader/outline, subdivisionLevel) with
  a migration path — `cleanDesignParams` accepts the nested v2 spec
  ({version, meta, head, body, outfit[], hair, eyes, style, palette})
  and flattens it onto the existing flat keys; older saves gain defaults.
- **AI:** suggester understands age, build types, topology, swept-back/
  bob hair and raglan/joggers; a reference image contributes locally
  extracted dominant colours (labelled colour matching — no vision model
  is connected). GLB export excludes outline/inspector layers.
- Plan: `docs/topology-feature-plan.md`. Verified: typecheck clean,
  production build OK, unit tests incl. new topology schema/migration
  tests, interaction checks incl. inspector/turnaround/sheet contracts,
  axe scans clean.

## 2026-12-25 — Character Creator v2: expressive procedural figures + professional studio UI

- **Real-time viewport:** 360° orbit/zoom/pan, Front/Profile/Back/Face
  close-up/¾/Top camera presets with smooth tweens (instant under
  reduced-motion), reset, fullscreen, turntable, studio platform with
  soft shadows + rim light, and backdrop swatches (or follow lighting).
- **Face & body:** jaw/chin/cheeks/eye size, spacing and shape, brow
  thickness, lip fullness, nose/ears, skin/eye colours; height, build,
  muscle, breadth, head/arm/leg/hand proportions; material finish,
  roughness/metalness. All adjustable geometry on the live figure.
- **Hair & wardrobe as geometry:** 10 hairstyles (layered fringe, long,
  ponytail, twintails, braid, bun, mohawk…) with length, bangs and
  highlight colour; 8 tops × 8 bottoms × 5 footwear styles with
  independent colours, plus headphones/earrings/gloves/belt/bracelet.
  Garments follow the figure's pose and procedural animation.
- **Expressions & animation:** 10 expressions blended by an intensity
  slider; procedural idle/wave/walk/run/sit/talk/think/look/turn/
  celebrate with blinking; imported-rig clip transport unchanged.
- **Preset library & history:** 8 editable starter characters (Gothic
  Streetwear reference look, Fantasy Warrior, Cyberpunk, Modern
  Student, Royal Fantasy, Sci-Fi Explorer, Anime Protagonist,
  Mysterious Villain) alongside per-story user presets; undo/redo.
- **AI generator (honest text-to-parameters):** a description maps to
  supported design parameters for preview→apply, and drafts a name,
  personality traits, backstory and appearance that can be written to
  the character profile. No text-to-3D model generation is claimed.
- **Persistence & export:** designs stay linked to their character
  (unique id, saved versions, outfits) and feed every 3D scene;
  duplicate character, PNG preview / GLB (posed meshes; animation not
  baked in) / design-JSON export and JSON import.
- Verified: typecheck clean, production build OK, 114/114 tests,
  88/88 interaction checks, 120 axe scans clean.

## 2026-12-25 — 3D experience Phase C: writing workspace, timeline modes, landing resilience

- **Writing studio:** resizable tools-panel split (drag or arrow keys,
  persisted, hidden when panels stack), Ctrl/⌘+S immediate save,
  Ctrl/⌘+Shift+F focus-mode toggle (Esc exits), last-saved time in the
  status line, shortcuts documented in Help. Autosave and the lazy,
  optional 3D Context tab unchanged — writing never waits on WebGL.
- **3D Story Timeline:** persisted 2D-list/3D-ribbon toggle; 2D mode
  unmounts WebGL entirely; unavailable WebGL forces 2D automatically.
- **Landing:** hero verified with WebGL forcibly unavailable — fallback
  image shows and every CTA/navigation path works; with WebGL the 3D
  book hero renders as before.
- Verified: typecheck clean, 104/104 tests, production build OK,
  `test:ui` green (smoke + 120 axe scans + 49/49 interactions incl.
  autosave/shortcut/focus/resize, timeline mode switching, and the
  no-WebGL landing flow).

## 2026-12-25 — 3D experience Phase B: persistent models + studio upgrades

- **Character model library:** GLB/glTF uploads persist per character
  (validated raw-byte upload → object storage → novel-scoped download;
  25 MB cap, magic-byte + glTF 2.0 header checks, external references
  rejected, storage keys never exposed). Character Studio auto-loads the
  saved model, adds Draco decoding, camera view presets and a clip picker.
- **World Builder:** duplicate objects from the inspector, 0.5 m snap for
  dragging, export/import layout JSON (validated PUT layout, settings
  included), plus a null-colour save fix.
- **Relationship Network:** search, status filters and a label toggle on
  top of the existing chapter history scrubber.
- **Scene Composer:** hide/show cast and props (persisted), prop rotation
  sliders, duplicate scene.
- Verified: typecheck clean, 104/104 tests (new `tests/phaseB.test.js`),
  production build OK, `test:ui` green (smoke + axe + 37/37 interactions —
  real GLB upload persisted server-side, world duplicate, relationship
  search driven in Chromium).

## 2026-12-25 — 3D experience Phase A: performance architecture

- **Shared 3D performance layer (`src/perf3d.ts`):** real WebGL2/WebGL1
  capability probe (texture limits, software-renderer detection, cores/RAM,
  mobile signals), WebGPU detected-and-reported (renderer remains WebGL2 for
  compatibility), and LOW/MEDIUM/HIGH budgets (pixel-ratio caps 1/1.5/2,
  shadow policy, hero particles) with hardware auto-detect. Account settings
  gains a persistent "3D rendering quality" selector with live capability
  chips; every 3D scene caps its pixel ratio from the active profile.
- **Context-loss handling everywhere:** Graph3D keeps its 2D-fallback path;
  hero, character studio, world builder, scene composer, relationship net
  and 3D timeline show a calm "graphics context lost" overlay and resume on
  restore instead of a black canvas.
- **Story graph:** click-to-focus minimap of saved node positions and a
  browser-fullscreen mode (the 3D scene resizes with the card).
- **World builder:** camera presets (top/ground/default) ease over 650 ms
  instead of snapping; instant under reduced-motion.
- **Character studio:** import real GLB/glTF models for preview (lazy
  GLTFLoader chunk, Meshopt decoder, 25 MB cap, auto-fit to stage, first
  animation clip plays). Session-only for now — library persistence is
  Phase B; Draco-compressed models are not yet supported (honest error).
- Verified: typecheck clean, 102/102 tests, production build OK, `test:ui`
  green (smoke + axe + 31/31 interactions incl. quality selector, graph
  fullscreen enter/exit, minimap).

## 2026-12-25 — Phase 3: production, collaboration, community (PR #6)

- **Character consistency lock:** snapshot a character's appearance text, 3D
  design and reference images; verify chapters, manga panels and 3D scenes for
  drift with evidence-first findings; active-alerts inbox; reference packages
  (distinguishing features, per-role references, prompt block) for image
  conditioning. Advisory only — never auto-edits, never claims pixel proof.
- **Animatic:** manga storyboard timed from dialogue speech, camera moves,
  linked-scene transitions, music planning slots — now with **client-side
  WebM video export** (canvas + MediaRecorder, real-time render with progress
  and cancel).
- **Writing rooms:** ranked roles (owner > administrator > editor >
  contributor > viewer), expiring one-time token invitations tied to the
  invited email (hash-only storage), token-only join for invitees, presence
  via SSE + polling, comments, suggestions (contributors propose, editors+
  accept; acceptance snapshots the chapter and is revision-checked), and a
  full activity log.
- **Reader companion:** spoiler-safe Q&A strictly bounded by the reader's
  published-chapter progress, bookmarks/highlights/notes, a new
  **assistance-off** level, boundary-filtered **characters-so-far**, and
  same-genre **related stories**.
- **Community:** star ratings with summaries, reviews, likes, author follows,
  following feed, personal collections, and a **creator dashboard**
  (audience totals + per-story/per-chapter reach from reading records).
- **Monetisation guardrails:** reader support stays disabled until a payment
  provider and legal/tax confirmation exist; sandbox intents for testing;
  raw card fields rejected outright.

## 2026-12-25 — Phase 2: 3D studio (in PR #5)

- 3D world builder with draggable objects, canvas scene sync, saved layouts
  with safety snapshots, and a whole-layout replace endpoint backing
  **undo/redo** plus a **top-down 2D plan** view sharing the same coordinates.
- Character creator (3D design parameters, outfits, reference roles),
  relationship network, scene composer with templates, 3D timeline.
- `prefers-reduced-motion` honoured in every continuous Three.js loop
  (render-on-demand instead of animation).

## 2026-12-25 — Phase 1: story intelligence (in PR #5)

- Consistency engine (cross-chapter entity/prose drift), project memory
  (Saga-style memory kinds with retrieval), co-author studio actions, plot
  architect board with node graph, streaming generation with retries and
  token/cost accounting, provider connection tests.

## 2026-12-25 — Platform foundations

- Accounts with email verification, pen names, session management, HSTS.
- PostgreSQL mirror with migrations 001–003, backup/restore, readiness probe.
- Local + S3-compatible file storage behind an owner-private file API.
- Moderation dashboard, notifications, author profiles, generated portraits.
- Background jobs (pruning, scheduled-publishing notifications), structured
  logging, real-PostgreSQL engine tests (embedded PGlite locally).
- Cinematic interactive 3D story knowledge graph with adaptive quality.

## 2026-12-24 — Original studio (PR #2)

- Core writing workspace: novels/branches/chapters, entities, relationships,
  secrets with knowledge tracking, events timeline, manga studio, character
  sheets, reader/library experience, publishing controls.


## 2026-12-25 — Phase D: hardening pass (profiling, compatibility, security)

- **Performance profiling harness**: `scripts/perf-profile.mjs` measures canvas-ready latency and sustained FPS per 3D surface plus writing-autosave settle time in the real UI. Sandbox numbers are SwiftShader-relative floors: hero ~61 fps, graph ~47 fps, studio/world/timeline 30–49 fps; all lazily-loaded surfaces ready in well under 1 s after the shell.
- **Visibility-gated render loops**: Character Studio, Scene Composer, Relationship Network, Timeline 3D and World Builder now pause WebGL rendering while their canvas is off-screen (IntersectionObserver), resuming immediately on return — no more burning GPU on invisible scenes.
- **Compatibility proofs**: with WebGL unavailable, the knowledge graph falls back to its interactive 2D SVG, the timeline forces 2D list mode (3D option disabled), and the landing page uses the static hero image with working CTAs. Mobile viewport (390×844): landing menu opens, no horizontal overflow, writing studio loads. Reduced-motion: landing shows the static image by design; timeline renders demand-driven.
- **Security suite** (`tests/phaseD.test.js`): anonymous 401s, cross-user 404s without existence leakage, script/token malware uploads rejected, path-traversal filenames sanitised to basenames, sandboxed/private model downloads, JSON-only API guard intact.
- Full regression green: 106/106 unit/integration tests, 58/58 browser interactions with accessibility scans, clean typecheck.


## 2026-12-25 — Advanced 3D Evolution (Phases 1–6)

- **Phase 1 audit** published (`3D_EVOLUTION_AUDIT.md`) with a requirement-by-requirement gap matrix — no code changed in that step.
- **Phase 2 — Terrain & environment**: sculptable 33×33 heightfield terrain with five brushes (raise/lower/smooth/flatten/paint), brush size/strength, undo integration, reset, five biome presets, time-of-day sun + animated day/night cycle, rain/snow weather, wind, clouds and weather-aware fog — all budget-gated by the existing 3D quality profiles. Terrain persists server-side in quantised form and old worlds load flat.
- **Phase 3 — Character rig & animation**: head/breadth proportions, material finishes, named joint pivots, per-joint pose overrides, two-bone IK arm target, rig validation report, full clip transport (pause/speed/loop/scrub/crossfade), procedural idle/wave/walk motions, and shared cross-character presets. Nothing existing is discarded: old designs gain defaults.
- **Phase 4 — Cinematic composer**: orthographic/first-person/third-person/cinematic camera modes beside orbit, FOV control, a keyframed multi-shot timeline with playback and scrubbing, and a per-scene lighting rig (key/fill/rim/spot, exposure, colour grades).
- **Phase 5 — Interaction**: transform gizmos in World Builder and Scene Composer props, selection outlines, multi-select with batch operations, hierarchy lists, keyboard delete/nudge, camera focus tweens, and touch-safe pointer dragging.
- **Phase 6 — Asset library**: categorised per-story 3D assets (character/world/prop/effect models + material presets) with validated uploads, live previews with automatic thumbnails, apply-to-character reuse, and hardened downloads/deletion.
- **Honest status notes**: depth-of-field and full post-processing were not implemented (preview remains direct rendering; the prompt allows “where practical”); IK is implemented for the procedural figure's arm (two-bone, frontal plane) — arbitrary imported rigs get FK clip playback, not IK solving; shot transitions are stored for animatic planning while preview playback interpolates smoothly. SwiftShader sandbox FPS numbers from Phase D remain relative floors, not device claims.

## 2026-12-25 (later) — Advanced 3D Evolution: procedural worlds, rigs+faces, cinematic tracks, integration, assistants

Full reports: `DEBUG_AUDIT.md`, `IMPLEMENTATION_PLAN.md`, `FEATURE_STATUS.md`, `FIX_REPORT.md`, `TEST_REPORT.md`, `PERFORMANCE_REPORT.md`, `REMAINING_ISSUES.md`.

- **Phase 0**: repository audit, implementation plan and feature-status reports (gap matrix vs the new master prompt; baseline `main` @ PR #14).
- **World Builder**: seeded procedural terrain generation (mountains/valleys/islands/desert/plains + height/slope auto-paint), thermal erosion, instanced vegetation scatter (seeded, budgeted), animated water level, click-to-focus minimap, per-world camera bookmarks, WASD fly navigation, terrain-aligned character placement from saved designs, seeded city-grid blockout generator, world prefabs (save/insert via the asset library).
- **Character Creator**: facial proportion sliders (nose/ears/jaw/chin/eyes), arm/leg length + muscle, roughness/metalness tuning, skeleton FK editor for imported rigs (saved `skeletonPose`, reapplied on load), OBJ import alongside GLB/glTF.
- **Scene Composer**: prop animation tracks (keyframe at shot time, interpolated during play/scrub), particles (rain/snow/sparks/dust), world-to-scene import (terrain/objects/sky), saved character models rendered in scenes with first-clip playback, prop locking, PNG screenshot + WebM video recording, session audio, scene JSON export/import.
- **Platform**: asset search + tags + prefab surfacing; PerfHud diagnostics (FPS/ms/draw calls/tris from `renderer.info`) and an Ultra quality profile; AI world/character/scene assistants that map descriptions to supported parameters with preview→apply (never overwriting work silently); 3D shortcuts in the help modal.
- **Honest status**: FBX, weight painting, morph targets, retargeting, physics engine, visual node editor, and DOF/bloom remain unimplemented (see `REMAINING_ISSUES.md`) — nothing was simulated or faked. Verification: `npm test` 114/114, `test:ui` green (88/88 interactions + axe), typecheck/build clean.

## 2026-12-25 (later) — Human-perspective UX pass

- **Landing Worlds showcase is now real 3D:** the CSS-tilt-on-a-photograph
  slider was replaced with an interactive seeded-terrain island
  (`src/IslandScene.tsx` — drag-orbit, wheel zoom, location camera moves,
  animated water, instanced pines, castle). Painted artwork remains the
  reduced-motion/no-WebGL poster. Hero WebGL now renders visible golden dust
  over the painting instead of a hidden box-book.
- **Sidebar regrouped by job:** STORY / PEOPLE & WORLD / 3D STUDIOS / PERSONAL
  (was WORKSPACE 9 / CREATE 13 / PERSONAL 4); duplicate icons resolved
  (KeyRound, ShieldCheck, Waypoints, Boxes). All 26 routes preserved.
- **Studio usability:** world-builder toolbar group labels (Camera · View &
  history · Gizmo); scene-composer broken giant checkboxes fixed (`.field
  input` width leak), readable empty-scene placeholder + viewport hint,
  capitalised camera-preset chips; character creator tighter default framing;
  mobile studios get scrollable tool strips and a capped viewport height.
- **Design tokens:** `--radius-sm/md/lg` and `--shadow-card` documented in
  `:root` (see `DESIGN_IMPROVEMENTS.md`). Distinct second manga panel artwork.
- Evidence: `HUMAN_UX_AUDIT.md`, `VISUAL_ISSUES.md`, `FIX_REPORT.md`,
  `RESPONSIVE_TEST_REPORT.md`, before/after screenshots in `docs/ux-before|after/`.
  Verification: tsc 0, build 0, `npm test` 114/114, `test:ui` 88/88,
  `test:design` axe clean.

## 2026-12-25 (later) — Repository cleanup

- Removed superseded point-in-time documents whose content is absorbed by
  `CHANGELOG.md` and the current reports: `DEBUG_AUDIT.md`,
  `IMPLEMENTATION_PLAN.md`, `UI_UX_AUDIT.md` (superseded by
  `HUMAN_UX_AUDIT.md`), `MASTER_AUDIT.md`, `QA_REPORT.md`,
  `STABILIZATION_REPORT.md`, `PLATFORM_UPGRADE.md`, `3D_EVOLUTION_AUDIT.md`,
  and the stale generated route inventory `API_DOCUMENTATION.md`
  (`docs/API.md` is the canonical API overview). References in `README.md`,
  `ARCHITECTURE.md`, `REMAINING_ISSUES.md`, and `docs/MIGRATIONS.md` repointed
  to current docs. Deleted files remain recoverable from git history.
- Removed one-off `scripts/originals-covers.mjs` (its input artifacts are
  gitignored/absent; the generated covers are committed and served via
  `server/originals/catalog.js`).
- Verified non-deletions by reachability/reference checks: all `src/` modules
  reachable from `main.tsx`; Draco decoder assets runtime-loaded; originals
  cover art served from the catalog; `server/db/*` CLI entrypoints wired via
  `package.json`. `npm test` 114/114, build clean.
