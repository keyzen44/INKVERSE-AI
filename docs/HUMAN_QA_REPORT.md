# Human user QA — browser pass, fault register and fixes

Date: 2026-12-26 (UTC)  
Branch: `arena/973128f2-inkverse-ai`  
Tester role: signed-in end user, not an API client  
Environment: production build (`dist/`), `http://0.0.0.0:5310`, accounts mode,
local text and image providers, store `/tmp/inkverse-human/store.json`.

## 1. What was done

I created an account, signed out, signed back in through the visible account
form, and then used the product as a writer, collaborator and reader:

- signed in with a wrong password (readable error), then the correct password;
- created a story and chapters, wrote prose, reloaded, checked autosave;
- generated a local AI scene, compared it, approved it, checked the target
  chapter and the saved revision;
- added a character, world content, a secret, a timeline event, a plot beat,
  project memory, a story branch and a writing room;
- ran consistency analysis, opened the branch comparison, exported all five
  manuscript formats, and opened image and manga studios;
- used the reader discovery, story detail, reading controls, library, like,
  rating and reading-list surfaces;
- visited all 31 workspace/3D views at desktop and reviewed the responsive
  layouts through the browser suite.

The human observations were followed by the automated gates so that a fix was
not accepted just because one click happened to work once.

## 2. Fault register

### Fixed in this pass

| ID | Severity | Fault observed | Root cause | Fix / evidence |
| --- | --- | --- | --- | --- |
| H-01 | High | Creating a second chapter from the writing studio saved the chapter but left the previous chapter's title and prose on screen. A writer could type into the old chapter by accident. | The chapter modal wrote a one-shot `sessionStorage` key while the mounted writing studio's effect dependencies did not change. | Chapter selection now travels through `AppContext.chapterRequest {id, nonce}`; the modal calls `openChapter()`, and the writing studio consumes each nonce once. Verified with `scripts/human-race.mjs` at T+0.5/1/5/8 s and a regression step in `scripts/smoke.mjs`. |
| H-02 | Medium | **AI studio → Compose → Add chapter** created a chapter but kept the old chapter active. The new empty chapter appeared only after a manual selection. | `addChapter()` refreshed the story but never set the new chapter ID. | The studio now selects the newly created chapter. Covered at the end of `scripts/studio-ui.mjs` (active chapter becomes `Chapter N`, API count increases). |
| H-03 | Medium | A signed-in reader could occasionally see “Sign in to rate…” and a 401 while the account request was still resolving. | `sessionReady` started as `false`; the UI treated “not checked yet” as “signed out”. | Added a separate `sessionChecked` state. Rating buttons are disabled and the panel says “Checking your account…” until the session check completes. Signed-in rating now returns “Rated 4 out of 5.” with no prompt. |
| H-04 | Medium | Manga fallback exposed developer text: “(The provider did not return storyboard JSON.)” and the raw engine value `local-fallback`. | The provider error message was copied into a user-facing note; the engine enum was rendered directly. | The fallback note now explains that the deterministic storyboard was used and should be reviewed; the UI maps the engine to “Local storyboard engine (fallback)”. Unit test updated in `tests/manga-studio.test.js`. |
| H-05 | Medium | In local mode the image studio returned generic silhouettes with no indication that no image model was configured, so the output looked like a failed prompt rather than offline placeholder art. | The only provider information was in the Engine tab. | The studio now shows a prominent note when the active provider is the built-in renderer: artwork is illustrative placeholder art, not prompt-accurate, and where to configure ComfyUI/OpenAI. Local is also shown as “built-in renderer” instead of `local`. |
| H-06 | Low | Room activity rendered doubled typographic quotes: `““Harbor Workshop””`. | The server detail already contained quotes and the activity row added another pair. | The activity row strips one surrounding quote pair before rendering. Verified: `Rin Testwriter created the room · “Harbor Workshop”`. |
| H-07 | Low | Local prose had grammatical/capitalisation faults: “In An unsettled place…”, “Mira thought of to understand…”, “a companion looked…”, and branch consequences beginning with “their companion…”. | Template fragments lower-cased proper nouns and interpolated a “to …” desire after “thought of”; a fallback companion was used at sentence start; the second character was interpolated at the start of a sentence without capitalisation. | Sentence-aware fixes in `server/engine.js`: lower-case the article after “In”, use “wanted to…” for infinitive desires, preserve the prompt's capitalisation, and capitalise sentence-initial companion names. Engine tests remain green. |
| H-08 | Low | Reader article text showed literal Markdown emphasis asterisks (for example `*If Tomas…*`) even though the intended rendering was italic prose. | Seed content uses inline emphasis; the reader rendered raw paragraph strings. | Reader paragraphs now render balanced `*…*` spans as `<em>` while leaving all other text untouched and escaped by React. |
| H-09 | Test defect | `npm run test:ui` failed at “Create chapter” with “element is not stable”; the suite stopped before later checks. | The new regression filled chapter number `2` on a seeded story that already had a chapter 2, so the create request returned 400. The invalid duplicate and the dialog's re-render made the test click unstable; this was a test-data collision, not a UI defect. | The regression now uses the modal's next available number. Full `npm run test:ui` passes. A separate diagnostic measured the dialog button stationary before the fix, confirming no UI jitter. |

### Investigated, not reproducible, or not a defect

| ID | Observation | Finding |
| --- | --- | --- |
| H-10 | “Every route takes 10–15 s.” | Warm navigation measured 61–937 ms for 30 of 31 views; the exception was the first cold 3D world-builder open at **6.1 s**, then 26–54 ms warm. No systematic 10–15 s route delay reproduced. The cold 3D first open is recorded as a performance limitation below. |
| H-11 | “Word counters disagree (20 vs ~200).” | The visible chapter footer/sidebar and the story-progress total are different scopes. A fresh check showed `Chapter 5 · 0 words`, story progress `768 words`; the two values were consistent with their labels. No counter bug reproduced. |
| H-12 | “World bible opens empty.” | Empty state is expected before world content is created; creation and persistence work and are covered by `scripts/world-ui.mjs` and `tests/world.test.js`. |
| H-13 | “Characters are created through a generic entity modal, while the character lab has a 16-field form.” | This is a deliberate quick-create versus deep-edit split: the entity modal creates the person, and Character lab edits identity, psychology and simulation. No data loss observed. |
| H-14 | “Landing-page sign-in appears inert.” | The sign-in button navigates to the inline account page rather than opening a dialog. Wrong credentials produce “Email or password is incorrect.”; correct credentials reach the dashboard. |
| H-15 | “Bare 429 with no message.” | The account limiter returns “Too many account attempts. Please try again in 15 minutes.”, which the account form renders. The browser console also logs the HTTP status, which can look like a bare 429 in DevTools. |
| H-16 | “Skeleton flash / blank frame between routes.” | Not reproduced in the warm browser pass; the large routes have loading states. The 3D world builder is the only route with a visible cold-start wait. |

## 3. Open limitations (not silently “fixed”)

These are product/provider constraints, not hidden faults. They are now labelled
in the UI where a user would otherwise be misled.

1. **AI writing tools need a server-side text provider.** With
   `INKVERSE_TEXT_PROVIDER=local`, the tools are correctly disabled, but there is
   no in-app credential form: the operator must set `OLLAMA_BASE_URL`/`OLLAMA_MODEL`
   or `OPENAI_BASE_URL`/`OPENAI_API_KEY` and restart. Manual writing, local scene
   generation, structure templates and rough-work analysis work without one.
2. **The built-in image renderer is placeholder art.** It produces valid PNGs and
   exercises the full job/queue/storage path, but it does not follow the prompt,
   characters or palette with model fidelity. The UI now says so and points to the
   Engine tab.
3. **Manga AI storyboard refinement needs a provider.** The deterministic
   storyboard remains available and is now labelled as a fallback rather than a
   provider failure.
4. **Local prose is a deterministic demonstration engine.** It is coherent enough
   to exercise compare/approve, but it is not a substitute for a language model;
   target word counts are approximate, as the field hint says.
5. **3D world builder cold start.** Approximately 6.1 s on first open in this
   headless environment, then tens of milliseconds warm. No loading regression was
   introduced; a future optimisation could preload the 3D chunk.
6. **Single-writer JSON store in this QA run.** PostgreSQL, Docker/TLS startup,
   live SMTP/S3, real Ollama/OpenAI/ComfyUI, physical devices, Firefox/Safari and
   a manual screen-reader audit remain untested here, as declared in the Phase 10
   report.

## 4. Checklist: features working excellently

Legend: **B** = I personally clicked the action in this pass, not merely opened the
route; **A** = the final automated browser/API gate exercised it. A feature with
only **A** is still working in the released build, but it is not claimed as a
manual click-through here.

### Account and workspace

- [x] **B/A** Sign-in with invalid credentials shows a readable error.
- [x] **B/A** Sign-in with valid credentials reaches the dashboard; session survives reload.
- [x] **A** Sign-out and sign-out-everywhere; account preferences and pen name.
- [x] **B** Dashboard story creation and workspace selection; **A** activity feed.
- [x] **B** Sidebar/hash navigation; **A** search, notifications, mobile drawer.
- [x] **A** Responsive layouts at 1366, 768 and 390 px without horizontal overflow.
- [x] **A** Accessible dialogs, keyboard focus, skip link and axe scans (128 scans, 0 violations).

### Writing and structure

- [x] **B/A** Create a story, create chapters, select the newly created chapter (H-01).
- [x] **B** Autosave and reload persistence; **A** revision snapshots and manual save.
- [x] **A** Rich-text formatting, scene breaks, dialogue, find-and-replace.
- [x] **B** Local AI scene generation, side-by-side draft view and approval; **A** discard and regenerate.
- [x] **B/A** Approve writes to the selected chapter and appends without silent overwrite.
- [x] **A** Scene plan, continuity checks and historical draft restore.
- [x] **A** Chapter reorder, delete, scene notes and writing goal.
- [x] **B/A** Export Markdown, TXT, PDF, DOCX and EPUB (real downloads: 3.4 KB–13.7 KB).
- [x] **B/A** AI studio Add chapter selects the new chapter (H-02).
- [x] **B** AI tool catalogue (11 tools) and its disabled/no-provider state; **A** side-by-side compare and generation history.

### Story intelligence

- [x] **B** Character created through the visible add-entity flow; **A** edit, search, filter, trust/confidence and talk-to-character.
- [x] **A** Character lab identity, psychology, vault, simulation and “Make Canon”.
- [x] **A** 3D character creator, presets, asset library, quality/profile controls.
- [x] **A** World builder and world bible: create world, locations, rules and save.
- [x] **A** Story knowledge graph: entities, relationships and add connection.
- [x] **B** Secret creation and matrix display; **A** per-character knowledge edits, filters and search.
- [x] **B** Timeline event creation with chapter, date and description; **A** connected entities and health checks.
- [x] **B** Plot version and beat creation; **A** linked chapter, ordering, linking and deletion.
- [x] **B** Project memory creation; **A** pin/edit/delete, context preview and manuscript suggestions.
- [x] **B** Consistency analysis run and issue display; **A** accept/resolve/ignore/reopen.
- [x] **B** Branch creation, consequences and comparison; **A** explore, merge selected ideas and promote.
- [x] **B** Character consistency lock and continuity watch routes render; **A** interactive checks.
- [x] **B** 3D relationship network, 3D timeline and scene composer load and render; **A** deeper interactions.

### Collaboration and community

- [x] **B** Writing-room creation, focus chapter, members, presence and activity log (H-06 fixed); **A** comments, suggestions and invites.
- [x] **A** Invite by email, role changes and activity history.
- [x] **B** Community catalog, chapter reach explanation, following feed and collections render; **A** collection editing.
- [x] **B** Reader discovery, story detail and chapter list; **A** genre/filter/search.
- [x] **B** Start/resume reading, library and like; **A** progress, bookmarks and follow author.
- [x] **A** Reading theme/font/typeface/spacing, focus mode, highlights, notes and comments.
- [x] **B** Signed-in rating (4/5 accepted) with no false sign-in prompt (H-03 fixed); **A** reading lists.
- [x] **A** Share story, author profile and notifications.

### Visual, manga, journal and publishing

- [x] **B** Cover concept generation and the saved image library; **A** character/scene art, queue, attempts, retries, history and storage.
- [x] **B/A** Offline renderer is clearly labelled, not passed off as prompt-accurate art (H-05 fixed).
- [x] **B** Manga studio analysis/fallback messaging; **A** panels, editing, style presets and reader mode.
- [x] **B** Animatic route, preview canvas and controls render. WebM export was not exercised in this pass and remains an operator check.
- [x] **B** Journal entry create, save and reload persistence; **A** encrypted-at-rest and separate AI consent.
- [x] **A** Publishing: per-chapter publish/schedule, warnings, reader visibility and unpublish.
- [x] **B** Assets and visuals route renders; **A** covers, derived edits and typography.

### Resilience

- [x] **A** Corrupt/absent API response shows a readable error with retry.
- [x] **A** Retry recovers without a reload.
- [x] **A** Empty library has an honest creation prompt and form.
- [x] **A** Mobile error state does not overflow.
- [x] **A** No uncaught page errors in the resilience flows.

## 5. Final gate results

| Gate | Result |
| --- | --- |
| `npm run typecheck` | Pass, no TypeScript errors |
| `npm test` | **234/234 tests**, 30 files, 0 failed, 0 skipped |
| `npm run build` | Pass (Vite production build) |
| `npm run test:ui` | **Pass** — 14 browser suites, 110/110 interaction checks, 128 axe scans with 0 violations, 8/8 resilience checks |
| `npm audit --omit=dev` | 0 vulnerabilities (info/low/moderate/high/critical all 0) |
| Human browser evidence | `artifacts/human/*.png`; the committed regression coverage is in `scripts/smoke.mjs` and `scripts/studio-ui.mjs` |

The one flaky test encountered during this pass was fixed at its data source
(H-09); no test was skipped, weakened or marked expected-to-fail to make the
suite green.

## 6. Recommendation

The browser-facing functional faults found in this pass are fixed and covered by
regression checks. The product is usable end to end with local providers, with
the open limitations in section 3 clearly surfaced to the user. Before calling a
production release with generated art or AI-assisted prose, run the same flows
against a configured image provider and text provider, and execute the declared
PostgreSQL/Docker/SMTP/S3/device/browser matrix that this sandbox cannot provide.
