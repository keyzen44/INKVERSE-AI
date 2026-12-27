# API overview

All endpoints are under `/api`. JSON request bodies use `Content-Type: application/json`. Account sessions use an HttpOnly cookie; legacy workspace/project tokens use `Authorization: Bearer <token>`. Public reader routes return only explicitly published main-storyline chapters.

## Accounts

- `GET /account/status` — account mode and recovery availability.
- `GET /account` — current account or `null`.
- `POST /account/register` — `name`, `email`, `password`, `role` (`writer`, `reader`, `both`).
- `POST /account/login` — `email`, `password`.
- `POST /account/logout` — invalidate the current session.
- `PATCH /account` — `name`, `role`, `bio`; password changes require `currentPassword` and `password`.
- `DELETE /account` — requires `password`; deletes owned stories and journal entries (including encrypted payloads and backup copies).
- `POST /account/recover` — `email`; sends a recovery email when SMTP is configured.
- `POST /account/reset` — `token`, `password`.

## Dashboard, profile and preferences (Phase 1)

All of these require an identity: a session cookie in accounts mode, or the
single local workspace in local mode (401 otherwise).

- `GET /dashboard` — personalised payload: greeting, workspace totals,
  `continueWriting`, `recentStories`, `characters`, `worlds`, `reading`
  (history + saved), `journal` (count/streak/latest), `notifications` (unread +
  latest four), resolved `preferences`, `recentActivity` and `empty` flags.
  Only the caller's own stories are included; reading history is limited to
  stories that are public or owned.
- `GET /activity?limit=` / `POST /activity` / `DELETE /activity` — recent
  "opened" feed. `POST` takes `{kind: story|chapter|character|world|journal|reader|manga,
  refId, novelId?, chapterId?, label?}`, rejects a novel you do not own (404),
  collapses repeats of the same item within five minutes and keeps the newest
  120 events per user.
- `GET /profile` — `{user, profile, preferences}`.
- `PATCH /profile` — `name`, `penName`, `bio`, `pronouns`, `website`, `avatarUrl`;
  URLs must be `http(s)`. Unknown fields are rejected (400).
- `GET /preferences` — defaults merged with saved values.
- `PATCH /preferences` — partial update by group (`theme`, `reader`, `writing`,
  `dashboard`). Unknown groups/keys and out-of-range values are rejected.
- `GET /account/sessions` — `{sessions:[{hashPrefix, current, created, expires}]}`.
- `POST /account/sessions/revoke` — `{hashPrefix}`; 404 when it is not yours.
- `POST /account/logout-all` — revokes every session for the caller.

Roles (`writer` / `reader` / `both`) are **preferences**: they are accepted by
`POST /account/register` and `PATCH /account`, but no route grants or denies
access based on them. Story access is decided by ownership, which returns 404
for another account's story.

## Stories and writing

- `GET /novels`, `POST /novels`, `GET/PATCH/DELETE /novels/:id`.
- `GET /novels/:id/export` — complete private story JSON (authorized only).
- `POST/PATCH/DELETE /novels/:id/entities`, relationships, secrets, events, and assets retain their existing routes.
- `POST /novels/:id/chapters` and `PATCH/DELETE /novels/:id/chapters/:chapterId`.
- Chapter PATCH accepts `expectedRevision`; stale writes return `409`.
- `POST /novels/:id/chapters/reorder` — `ids` in final order.
- `POST /novels/:id/chapters/:chapterId/restore` — `versionId`.
- `POST/PATCH/DELETE /novels/:id/chapters/:chapterId/scenes[/:sceneId]`.
- `PATCH /novels/:id/studio` — `goal`, `notes`.
- `POST /novels/:id/studio/generations` — saved draft history; never canonical automatically.
- `GET /novels/:id/manuscript?format=md|txt|pdf|docx|epub`.
- `POST /novels/:id/memory`; `PATCH/DELETE /novels/:id/memory/:memoryId` — classifications `CANON`, `DRAFT`, `AI SUGGESTION`, `SECRET`, `RETCONNED`.

## Advanced AI writer studio (Phase 2 build-out)

Distinct from the earlier "Phase 2 — 3D world building" section below: this is
the writer studio shipped as `docs/PHASE2_AI_STUDIO.md`. Every route requires an
identity and an owned story (404 otherwise); every suggestion is a proposal.

- `GET/PUT /novels/:id/structure` — premise, synopsis, themes, subplots and
  `acts → chapters → scenes` (≤ 6 acts, ≤ 12 chapters/act, ≤ 8 scenes/chapter).
- `POST /novels/:id/structure/generate` — `{mode: "auto" | "ai" | "template",
  instructions?}`; `template` never calls a model.
- `POST /novels/:id/structure/chapters` — materialise the saved structure into
  chapters + scenes (idempotent).
- `POST /novels/:id/rough-work/analyze` — `{text}`; deterministic, no provider.
  Returns `characters`, `locations`, `events`, `conflict`, `emotions`,
  `progression`, `missing`.
- `POST /novels/:id/rough-work/transform` — `{text, instructions?}`; SSE prose.
- `POST /novels/:id/ai/tools/:tool` — `{selection?, instructions?, where?}`;
  SSE `start / token / done / error`. Tools: `improve-grammar`,
  `enhance-narration`, `generate-dialogue`, `expand-description`,
  `emotional-depth`, `improve-pacing`, `generate-suspense`,
  `rewrite-selection`, `continue-story`, `alternative-versions`,
  `summary-to-scenes`, `chapter-titles`. Never writes the chapter.
- `GET /novels/:id/ai/history` — newest 40 generations with
  `status ∈ streaming | suggested | accepted | rejected | dismissed |
  cancelled | error`.
- `POST /novels/:id/ai/history/:generationId/status` — `{status}` (author's
  decision) and `DELETE /novels/:id/ai/history` — clear the list.
- `GET /novels/:id/chapters/:chapterId/versions`,
  `POST /novels/:id/chapters/:chapterId/restore` — `{version}`; a restore keeps
  the replaced text as a new version.
- `PATCH /novels/:id/meta` — title, genre, category, status, series, tags
  (≤ 10), description. Validated against `STORY_CATEGORIES`.
- `DELETE /novels/:id` — soft delete into the trash; returns
  `{trashed: true, restore: "POST /api/trash/:id/restore"}`.
- `GET /trash`, `POST /trash/:id/restore`, `DELETE /trash/:id` — purge requires
  `{confirm: true}`. The trash keeps the newest 50 stories.
- `GET/PUT /ai/runtime` — provider, baseUrl, model, temperature (0–1.5),
  maxTokens; the response includes the discovered `runtime.models`.
- `POST /ai/runtime/test` — one real completion with the configured model.

Error bodies always carry a lowercase `code`: `provider_unconfigured` (503),
`provider_invalid_json`, `provider_error`, `cancelled`, `validation`.

SSE contract: `start {generationId, provider, model, temperature}`,
`token {delta}`, `done {generationId, text, provider, model, usage, latencyMs}`,
`error {message, code}`.

## Character lab (Phase 3 build-out)

Author-only; every route is scoped to the story's owner (another account gets
`404`) and vault access requires an identity (`401`).

- `GET /novels/:id/characters/:characterId/lab` — identity, psychology, visual
  fields, reference prompt, simulations and summary counts.
- `PUT …/lab/identity` — name, role and the sixteen profile fields (age, species,
  gender, occupation, appearance, personality, background, family, skills,
  abilities, weaknesses, goals, motivations, beliefs, habits, speech patterns).
- `POST …/lab/psychology/generate` — `{mode: "auto" | "ai" | "local"}`; generates
  and saves an editable profile. `503 provider_unconfigured` for `ai` without a
  provider, `502 provider_invalid_json` for unreadable model JSON.
- `PUT …/lab/psychology` — manual edits (personality analysis, fears, desires,
  insecurities, emotional triggers, moral boundaries, decision-making,
  internal conflicts, development). Legacy keys stay in sync.
- `POST …/lab/simulate` — `{question, mode?, chapter?, temperature?}`; returns
  `{simulation: {answer, reasoning, grounding, mode, provider, model, chapter},
  history}`. Keeps the newest 20 per character.
- `PUT …/lab/visual` — `{portrait?, clothing, hairstyle, expressions, proportions,
  notes}`; portraits are validated as PNG/JPEG/WebP/GIF under 2 MB. Returns the
  refreshed `referencePrompt`.
- `GET /novels/:id/vault` — secrets with kind, description, reveal conditions,
  planned/actual reveal chapter, related story events, and derived
  `knowers` / `suspects` / `unaware` / `evidence` / `misinformed` lists.
- `POST /novels/:id/vault` — `{title, kind, description, revealConditions,
  revealChapter, storyEvents?, knowledge?}`.
- `PATCH /novels/:id/vault/:secretId` — same fields plus `revealedChapter` and
  `notes`; `DELETE …/vault/:secretId`.
- `GET /novels/:id/relationship-graph?chapter=N` — nodes, edges (kind, label,
  strength, sinceChapter, secret, history), kinds and chapters.
- `POST /novels/:id/relationships/:relationshipId/evolve` — `{chapter, kind,
  label, note}`; later chapters keep the change, earlier chapters keep the
  original state.

Secret types: secret identity, hidden past, secret motivation, unknown ability,
family secret, hidden relationship, unrevealed information, false belief, future
revelation. Relationship kinds: family, friendship, rivalry, romantic, alliance,
betrayal, secret. Reader payloads never include vault, psychology, profile or
`lab` data.

## AI and visuals

- `POST /novels/:id/generate` — `prompt`, `style`, `controls`, optional `mode`, `creativity`, `perspective`, `tone`, `genre`, `language`, `targetWords`, `model`.
- `POST /novels/:id/chat` — `characterId`, `message`, `mode`.
- `POST /novels/:id/visuals/generate` — `kind` (`manga`, `cover`, `portrait`), `prompt`, optional `style`, `genre`, `size`. Returns a PNG data URL; it is not saved to the story automatically. Requires a configured image provider (OpenAI-compatible or ComfyUI).
- `POST /novels/:id/generate` accepts `tense` (`Past tense`/`Present tense`) and modes including `Chapter Summary`, `Alternative Ending`, and `Character Thoughts`. Generated text is always a draft until the writer approves it.
- `GET /providers/status` — signed-in operator view of configured text/image providers and usage counters (never secrets).

## Manga studio and characters

- `POST /novels/:id/manga/storyboard` — `{ chapterId | sceneId, style, layout }`; builds a persisted storyboard project. Styles: Japanese manga, Anime, Manhwa, Webtoon, Western comics, Black and white, Grayscale, Full colour. Layouts: `page`, `webtoon`. Panel speech is returned as editable data and is never part of image prompts; secret text unknown to mentioned characters is redacted.
- `GET /novels/:id/manga`, `GET /novels/:id/manga/:projectId`.
- `PATCH /novels/:id/manga/:projectId/panels/:panelId` — `description`, `prompt`, `expression`, `pose`, `camera`, `background`, `speech`, `image`.
- `POST /novels/:id/manga/:projectId/panels/:panelId/regenerate` — rotates camera/expression/pose deterministically and clears the panel image.
- `POST /novels/:id/manga/:projectId/reorder` — `{ panelIds }` containing every panel exactly once.
- `DELETE /novels/:id/manga/:projectId[/panels/:panelId]`.
- `GET /novels/:id/characters/:characterId/reference-sheet` — profile, psychology, state/history, relationships, and only secrets the character knows at the latest chapter.
- `GET /novels/:id/family-tree` — characters and approved Parent/Child/Sibling/Spouse links.

## Private journal (Phase 8)
Every journal route is owner-only. In accounts mode an unauthenticated request is `401` and another account receives `404` for an entry id (existence is not disclosed). There is no shared, public or `/reader/journals/:id` route.
- `GET /journal?q=` — the caller's entries (newest first); search covers title, content, notes, mood and tags. Client-encrypted entries remain locked and are not included in search results.
- `GET /journal/stats` — current/longest writing streak, entries this week, mood/tag counts and the number of client-encrypted entries for the caller.
- `GET /journal/calendar?month=YYYY-MM` — `{ month, days: [{ date, count }], entries }` for the caller's calendar view.
- `POST /journal` — `{ title, content, date?, mood?, tags?, notes?, attachments?, aiConsent? }`; private by default, always private in storage. Alternatively send `{ date?, clientEncrypted: true, clientCipher }` with a browser-encrypted payload.
- `GET/PATCH/DELETE /journal/:id` — owner-scoped. `privacy` may only be `private`; `shares` is rejected with `400`. Deleting removes the encrypted payload and scrubs the pre-change backup.
- `GET /journal/:id/export?format=txt|md|json` — owner export; client-encrypted entries return `409` until unlocked in the browser.
- `GET /journal/export?format=json|md|txt` — owner export of all entries. Client-encrypted entries are exported as locked envelopes with a notice, never as plaintext.
- `POST /journal/:id/reflect` — requires saved `aiConsent: true` and request `consent: true`; returns `403` without both consents, `409` for client-encrypted text, and `503` when no text provider is configured.
- `POST /journal/:id/assist { action, consent }` — `grammar|summarize|reflection|prompt|assist|themes`; the same dual-consent gate. Results are returned to the caller and are never persisted or added to story memory.
- `POST /journal/assistant { action: monthly-summary|themes-month, month, consent: true }` — processes only entries in that month that have saved AI consent and are readable by the server. The response is not saved automatically.

**Attachments** are inline encrypted images inside the journal payload (PNG/JPEG/WebP, up to 1.8 MB each, three per entry, 2 MB total). They are never written as separate public files. **AI providers** receive journal text only through the explicit consent gates above; journal text never enters story memory, character profiles, public search, reader recommendations or publication.

## Advanced AI intelligence (Phase 9)

All routes are owner-scoped and branch-scoped (`?branchId=` or `branchId` in the body). They are fully documented in [PHASE9_ADVANCED_AI_INTELLIGENCE.md](PHASE9_ADVANCED_AI_INTELLIGENCE.md).

- `GET /novels/:id/creative` — overview: saved counts, selected ending, canon snapshot, task configuration, provider status, capabilities and the speculative-draft caveat.
- `GET/POST /novels/:id/creative/twists` — list/generate twists. Generation body: `{ premise?, chapterId?, count? 1–5, save?, branchId? }`; response includes `provider`, `model`, `warning`, `canon`, `filteredForCanon`.
- `GET/POST /novels/:id/creative/what-if` — list/explore consequences. `{ decision | whatIf, chapterId?, count?, save? }`; always returns `originalStoryUnchanged: true`.
- `GET/POST /novels/:id/creative/endings[/generate]` — separate ending versions. Generation: `{ tone?, count? 2–4 }`. `PATCH …/endings/:endingId { selected?, title?, summary?, beats?, notes? }` selects exclusively per branch; `DELETE` removes a version. Chapters are never rewritten.
- `GET/POST /novels/:id/creative/foreshadowing` — derived secrets, threads, timelines and mysteries plus manual clues. `PATCH/DELETE …/foreshadowing/:clueId` edits/deletes manual clues only; derived clues point back to their source.
- `GET /novels/:id/creative/emotional-graph` — per-chapter valence/intensity/tension/dominant emotion with lexical evidence and character-state points.
- `GET/POST /novels/:id/creative/simulations` — character predictions. `{ characterId, situation, chapterId?, mode?: local|ai }`; prompt and saved record exclude secrets unknown to that character at the chapter.
- `POST /novels/:id/creative/dialogue-analysis` — `{ chapterId?, text?, ai? }`; voice fingerprints, attribution issues and questions, optional subjective AI review.
- `GET/POST /novels/:id/creative/critic` — structured subjective critique. `{ chapterId?, text?, focus?, ai? }`; indicators carry meanings and caveats, never grades.
- `GET /novels/:id/creative/context?query=&chapterId=&limit=` — explainable retrieval preview (`items[].reason`/`score`, `promptLines`) for the selected chapter.
- `POST /novels/:id/creative/memory/optimize|apply|summarize` — reversible memory suggestions, one-at-a-time application and extractive chapter summaries (`save: false` by default).
- `POST /novels/:id/creative/branch-plan` — plan `{ decision, name?, chapterId?, createBranch? }`. Planning changes nothing; `createBranch: true` copies the selected branch into a separate branch at its latest chapter and leaves the original/active branch untouched.
- `GET /novels/:id/creative/summary` — saved counts and canon snapshot.
- `GET/PUT /api/ai/runtime` — runtime settings now include nine `tasks`/`taskConfig` profiles (`drafting`, `twists`, `what-if`, `endings`, `dialogue`, `critic`, `simulation`, `memory`, `branching`). Resolution is request override → task setting → identity setting → task default; temperatures clamp to 0–1.5.

## Reader and publishing

- `GET /reader/authors/:authorId` — public author profile (pen name, bio, follower count, published novels only; no email).
- `GET/PATCH /novels/:id/publication` — owner-only settings; `visibility` is `private`, `unlisted`, or `public`; chapter settings contain `published` and optional ISO `publishAt`.
- `GET /reader?q=&genre=&category=&format=&page=&limit=&sort=recent|featured` — public discovery, paginated. `category` matches a collection or genre; private/unlisted work never appears.
- `GET /reader/:id` and `GET /reader/:id/chapters/:chapterId` — public or token-authorized unlisted content only. Chapter content is returned only for chapters that are published and due.
- `GET/POST /reader/:id/community` — comments, reviews, ratings, likes, and author follows.
- `POST /reader/:id/report` — report a community item.
- `PATCH /reader/:id/moderate/:itemId` — author moderation.
- `GET /reader-library`; `POST /reader/:id/library` — bookmarks and legacy reading progress.
- `GET /reader/:id/rating-summary` — average, count, distribution and the caller's rating (public).
- Reviews are returned by `GET /reader/:id/community`; hidden/reported items are excluded.

### Phase 7 — reader universe (`server/reader-universe.js`)

All discovery endpoints are public and use the same `visible()` + `publicChapters()` gate as the reader. Every summary is a public projection; manuscript text for hidden chapters, private notes, secrets and journals is never included.

- `GET /reader/discover` — `{ featured, trending, recent, categories, popularAuthors, recommendations, viewer, note }`. Trending is an honest engagement score from public chapters, likes, ratings, reviews and saved reading progress, not page views. Anonymous recommendations fall back to trending; signed-in recommendations use public reading records, ratings, likes and followed authors.
- `GET /reader/catalog?q=&genre=&category=&format=&sort=trending|popular|featured|recent&page=&limit=` — full public catalogue filters and facet counts.
- `GET /reader/trending?limit=`; `GET /reader/recent?limit=`; `GET /reader/categories`; `GET /reader/popular-authors?limit=`; `GET /reader/recommendations`.
- `POST /reader/:id/progress { chapterId, progress?: 0–100, token? }` — identity required; validates that the chapter is currently public, updates the caller's reading record, appends private history and returns `{ record, event }`. The final public chapter records 100%.
- `GET /reader/history?limit=` — identity required; private, newest first, only chapters that are still public. Unpublishing a story removes it from every reader's public history projection.
- `POST /reader/:id/share { channel?: copy|native|social, token? }` — accessible public/unlisted stories only; returns canonical URL (public shares never include a token, unlisted shares require the token), title, text and aggregate share count.
- `GET /reader/authors/:authorId/follow`; `POST /reader/authors/:authorId/follow` — follower state/toggle; following notifies the author.
- `GET /reader/following` — identity required; followed authors and their public stories/latest chapters.
- `GET /reading-lists`; `POST /reading-lists { name, description? }`; `PATCH/DELETE /reading-lists/:id`; `POST /reading-lists/:id/stories { novelId }`; `DELETE /reading-lists/:id/stories/:novelId` — private reading lists backed by the existing `collections` records; only public stories can be added.
- `POST /publishing/stories/:id/publish { visibility?: public|unlisted, warnings? }` — owner-only; publishes a story, sets `publishedAt` on first publication and notifies followers when public chapters are live.
- `POST /publishing/stories/:id/unpublish` — owner-only; returns the story to private draft while preserving chapters, lists and history.
- `POST /publishing/stories/:id/chapters/:chapterId/publish { publishAt?: ISO|null }` — owner-only; publish now or schedule a release. Scheduled chapters stay invisible until `publishAt`.
- `POST /publishing/stories/:id/chapters/:chapterId/unpublish` — owner-only; returns one chapter to draft.
- `GET /publishing/studio` — identity required; the caller's stories with visibility, public/scheduled/draft counts, per-chapter status, word counts and preview token. Draft text is visible to the owner only.

## Intelligence (Phase 1): memory, consistency, co-author, plot

Project-scoped (`/novels/:id`), same ownership/visibility rules as the rest of the workspace API. Validation is strict (unknown fields rejected).

### Project memory (`server/memory.js`, `server/intelligence.js`)

Memories live on the novel — one isolated collection per project, never shared. Statuses: `active` (used in AI context), `suggested` (mined from the manuscript, inert until accepted), `dismissed`.

- `GET /novels/:id/memories?q=&kind=&status=` — list (kinds: character, relationship, world, location, event, object, rule, style, fact).
- `POST /novels/:id/memories` — `{ kind, title, body, importance (1-5), pinned?, chapterId?, branchId? }`.
- `PATCH /novels/:id/memories/:memoryId` — edits push the previous value to `versions[]`; `status` activates/dismisses suggestions.
- `DELETE /novels/:id/memories/:memoryId`.
- `POST /novels/:id/memories/suggest` — mine recurring capitalized names/concepts from chapters as inactive suggestions.
- `GET /novels/:id/memory-context?text=&chapterId=` — ranked preview of exactly what generation would use (pinned first, then relevance/importance).

Retrieval also feeds story generation (`/generate`, `/generate/stream`) and the co-author, always project-local.

### Story consistency (`server/consistency.js`)

Deterministic detectors: duplicate/gap chapter numbering, timeline events beyond the manuscript or pointing at missing entities, contradictory/missing relationships, secrets known before their planned reveal or overdue, characters mentioned after a recorded death, age/ability drift across state snapshots, manga appearance drift vs. character profiles, duplicate/stale memories, plus the legacy world-rule heuristics.

- `POST /novels/:id/consistency/analyze` — run detectors and merge into stored issues (author decisions survive re-analysis; vanished issues auto-resolve with a history note).
- `GET /novels/:id/consistency?status=&severity=` — issues + summary counts (total/open/critical/warnings/suggestions/resolved/ignored). Each issue: id, kind, severity, title, description, source chapter, affected characters, evidence, suggested resolution, status (`open|ignored|resolved`), history.
- `PATCH /novels/:id/consistency/:issueId` — `{ status, suggestion?, note? }` (accept/reject/edit suggestion).
- `POST /novels/:id/consistency/:issueId/accept-fix` — applies the issue's mechanical fix **only** on this explicit author action (renumber a duplicate chapter; merge a duplicate memory). The analyzer never modifies the manuscript.

### AI co-author (`POST /novels/:id/coauthor`)

Actions: `continue`, `rewrite`, `improve-dialogue`, `fix-grammar`, `adjust-tone` (+`tone`), `expand`, `alternative-description`, `deepen-emotion`, `plot-suggestion`, `character-dialogue` (+`characterId`), `summarise`, `custom` (+`instruction`). Body: `{ action, text?, instruction?, tone?, characterId?, chapterId?, model? }` (text defaults to the chapter). Response: `{ action, provider, suggestion, contextUsed[] }` — suggestions are **never applied server-side**; the client applies accepted text through the normal chapter revision flow.

`fix-grammar` and character-state `age`/`abilities` snapshots are accepted in chapter state (`POST /novels/:id/characters/:characterId/state`), which the analyzer's drift checks use.

When no text provider is configured, `summarise` (extractive, algorithmic) and `fix-grammar` (mechanical rules, labelled `local-rules`) still work; other actions return an honest `503 provider_unconfigured`.

### Plot architect

- `GET/POST /novels/:id/plot`; `PATCH/DELETE /novels/:id/plot/:versionId` — multiple plot versions per project.
- `POST/PATCH/DELETE /novels/:id/plot/:versionId/nodes[/:nodeId]` — nodes `{ beat, title, summary, chapterId?, connectsTo[], order, x, y }`; beats: beginning, inciting, rising, conflict, twist, subplot, climax, cliffhanger, resolution, ending, custom.
- `POST …/nodes/:nodeId/connect|disconnect` — `{ targetNodeId }`.
- `POST …/plot/:versionId/derive` — build a beat skeleton from chapters + timeline (fills an empty version, otherwise creates a derived copy).
- `POST /novels/:id/plot/generate` — `{ premise?, name?, model? }`; AI outline when a provider is configured, otherwise the derived skeleton (`provider: "local-skeleton"`).
- `GET /novels/:id/plot-analysis` — pacing heuristics: per-chapter word counts, short/long chapter warnings, quiet stretches, ending-hook signal, flat character arcs.


## Phase 2 — 3D world building (`server/studio3d.js`)

All routes are token/session-authenticated, project-scoped, and validated (`server/validation.js`). The document store is the source of truth; PostgreSQL mirrors `world_scenes`, `character_designs`, and `scenes3d` (migration 005).

### 3D world scenes

- `GET/POST /novels/:id/worlds3d`; `GET/PATCH/DELETE /novels/:id/worlds3d/:worldId` — a world has `settings { sky: day|dusk|night|dawn, fog, grid, mountainCount 0–60, forestCount 0–80, waterLevel 0–100 }` (PATCH takes these flat), `objects[]`, and saved `states[]`.
- `POST /novels/:id/worlds3d/:worldId/objects`; `PATCH/DELETE …/objects/:objectId` — objects `{ kind: location|building|mountain|forest|river|ocean|landmark|custom, name, description, entityId?, chapterId?, x/z −40…40, rotY, scale 0.3–4, color?, connections[] }` (max 120/world; linked entity/chapter must exist in-branch).
- `POST …/objects/:objectId/connect|disconnect` — `{ targetObjectId }` creates/removes a plotted path between two objects.
- `POST …/states`; `POST …/states/:stateId/restore` — named layout snapshots (max 10 kept). Restoring first auto-saves a `Before restoring …` safety snapshot.

### 3D character creator

- `GET /novels/:id/characters/:characterId/design` → `{ design|null, defaults }`. Defaults derive from the entity profile (e.g. height `182 cm` or `5'9"` → metres).
- `PUT …/design` — validated params `{ height 1.1–2.4, build 1–5, skinTone, eyeColor, hairStyle: bald|buzz|short|long|ponytail|bun|mohawk, hairColor, outfitTop, outfitBottom, outfitColor, accentColor, pose: stand|heroic|relaxed|action|seated, expression: neutral|smile|serious|fierce|sad|surprised, accessories ⊆ glasses|hat|earring|necklace|cloak|sword, lighting }`. The first save sets the baseline; later saves snapshot the previous design into `versions[]` (last 20). Optional `label`.
- `POST …/design/outfits` `{ name, params }`; `POST …/outfits/:outfitId/apply` (snapshots current first); `DELETE …/outfits/:outfitId`.

### Relationship network

- `GET /novels/:id/relationship-network?chapter=` — characters + relationships active at that chapter (a relationship with `fromChapter`/`toChapter` only appears inside its range; no chapter = all). Relationships gained optional `strength` (0–100) and chapter-range fields on `POST/PATCH /novels/:id/relationships[/:relationshipId]`.

### Cinematic scene composer

- `GET /novels/:id/scenes3d` → `{ scenes, cameraPresets }`; `GET /novels/:id/scenes3d/templates` — four templates (`tavern-reunion`, `forest-ambush`, `throne-room`, `quiet-bedroom`) with default lighting/camera/objects/dialogue.
- `POST /novels/:id/scenes3d/from-template` `{ templateId, name?, characterIds[≤12], chapterId? }` — instantiates a scene: characters placed with pose/expression, dialogue lines assigned round-robin, objects placed.
- `POST /novels/:id/scenes3d`; `GET/PATCH/DELETE …/scenes3d/:sceneId` — `{ name, chapterId?, mangaProjectId?, panelId?, lighting: stage|warm|noir|daylight|moonlit|dusk, transition, camera { preset: wide|medium|close-up|extreme-close-up|over-the-shoulder|high-angle|low-angle|custom, azimuth, elevation, distance, focusIndex }, characters[] { entityId, x, z, rotY, pose, expression }, objects[] { kind, label, x, z, rotY, scale }, dialogue[] { characterId?, text, seconds } }`.

### Writing context & 3D timeline

- `GET /novels/:id/writing-context?chapterId=` — characters mentioned in the chapter (with latest state snapshot and secret-knowledge count), locations mentioned, events set in that chapter, open consistency issues (project + chapter-filtered), top-5 retrieved project memories for the chapter text, and world objects linked to the chapter. Powers the Writing Studio “3D Context” tab.
- `GET /novels/:id/timeline-3d` → `{ events (all branches, chapter-sorted), lanes (branches), conflicts, maxChapter }`. Conflicts flag events set beyond the current manuscript, negative chapters, and dangling entity references; Historical/Flashback events are exempt from the chapter bound.


## Phase 3 — consistency lock, animatic, rooms, companion, community, monetisation

### Character Consistency Lock (`server/consistency-lock.js`)

- `GET /novels/:id/character-locks/alerts` — latest-verification warnings/suggestions per locked character (register before `:entityId`).
- `GET /novels/:id/character-locks`; `GET …/character-locks/:entityId` → `{ lock|null, defaults }`. A lock snapshots profile appearance text (structured hair/eyes/clothing synthesized when no freeform text), 3D design params, reference images, and derived hair/eye colour words.
- `PUT …/character-locks/:entityId` `{ notes?, outfitLocked? }` — creates/updates the snapshot; previous snapshots kept in `history[]` (last 20).
- `DELETE …/character-locks/:entityId`.
- `POST …/character-locks/:entityId/verify` `{ chapterId?, mangaProjectId?, sceneId? }` — heuristic drift checks (design params, profile text, references, prose colour words with subject tracking, manga appearance variants, locked-outfit scene drift) returned as findings with evidence and stored in `verifications[]` (last 20). Advisory only: never edits material, never guarantees consistency.

### Animatic (`server/animatic.js`)

- `GET /novels/:id/animatic/:projectId` → playback plan: per panel `{ duration (from speech), motion {type, from, to} camera move, transitionIn, dialogue cues with timings }`, linked-scene transition inheritance, music slot note, and an explicit “not full animation” honesty field. No video is rendered.
- `GET/PATCH /novels/:id/animatic/settings` `{ defaultTransition: cut|fade|dissolve|wipe, musicLabel, speed 0.5–2 }`.

### Collaborative Writing Rooms (`server/rooms.js`)

Routes live under `/api/rooms` because `/api/novels/*` is owner-scoped by middleware; membership (owner/editor/viewer) is enforced in-handler with 404s for non-members.

- `POST /api/rooms` `{ novelId, branchId?, name, chapterId? }` (creator becomes owner); `GET /api/rooms?novelId=` (rooms I belong to); `GET/PATCH /api/rooms/:roomId`.
- Members: `POST …/members { email, role: editor|viewer }` (owner only; account must exist), `PATCH …/members/:userId { role }`, `DELETE …/members/:userId`.
- Presence: `POST/GET …/presence` (45s ephemeral window, in-memory); `GET …/events` — SSE stream of presence/comment/suggestion/member events.
- Comments: `POST …/comments`, `PATCH …/comments/:commentId { resolved?, text? }`, `DELETE …/comments/:commentId`.
- Suggestions: `POST …/suggestions { chapterId, originalText, suggestedText }` (editor/owner); `PATCH …/suggestions/:suggestionId { status: accepted|rejected }` — accept applies the exact replacement to the chapter with the standard version snapshot + revision bump, or 409s if the original text no longer matches verbatim; `DELETE` withdraws (author/owner). Viewers can read and comment only.

### Reading Companion (`server/companion.js`, spoiler-safe)

Identity required; novel must be publicly accessible. The boundary is the reader's reading-record chapter: only published chapters at or below it are ever consulted.

- `GET /reader/:id/companion` → boundary + level + marks/highlights/notes/questions.
- `PUT …/companion/progress { chapterId }` (published only), `PUT …/companion/level { simple|standard|detailed }`.
- Marks/highlights/notes CRUD under `…/companion/marks|highlights|notes[/:id]`.
- `POST …/companion/questions { text, chapterId? }` — extractive answers (top cited sentences from the allowed corpus; depth by level) stored with the boundary they were answered at. With no progress, answers are empty with an honest “read further first” note.

### Community additions (`server/community.js`)

Built on the existing reader community items (comments/reviews/ratings/likes/follows):

- `GET /reader/:id/rating-summary` (public) — average, count, distribution, caller's own rating.
- Collections: `GET/POST /api/collections`, `PATCH/DELETE /api/collections/:id`, `POST …/:id/items { novelId }` (public stories only), `DELETE …/:id/items/:novelId`.
- `GET /api/community/feed` — followed authors' public novels with latest chapter + recent reviews; suggestions when following nobody.

### Monetisation (`server/monetization.js`) — disabled by design

- `GET /api/monetization/status` — `{ provider, mode, configured, legalTaxConfirmed, ready, enabled, blockers }` (configuration booleans only; secrets never returned). Blockers: no provider (`INKVERSE_PAYMENTS_PROVIDER`), missing Stripe key, or legal/tax not acknowledged (`INKVERSE_LEGAL_TAX_CONFIRMED=1`).
- `GET /api/novels/:id/monetization`; `PATCH …/monetization/settings { supportIntent, message }` — enabling support is refused (400 + blockers) until ready.
- `POST …/monetization/checkout-intent { amountCents? }` — 403 when support is off, 503 `payments_disabled` when not ready, sandbox-mode intent (no charges) when the sandbox provider is ready, 503 `provider_not_wired` for live providers. The validated body accepts no card fields — raw card data cannot be submitted or stored.

## Phase 4 — world builder and story intelligence (`server/world-builder.js`)

All routes are branch-scoped (`?branchId=` or `branchId` in the body) and
owner-scoped like the rest of `/api/novels/*`.

### World document and locations

- `GET /novels/:id/world` → `{ world (12 fields), fields[], completeness, updated, locations, timeline }`.
- `PUT /novels/:id/world` — partial update of `name, description, genre, history, geography, civilizations[], cultures[], languages[], politics, technology, magic, species[]`. Omitted fields keep their value; unknown fields 400.
- `GET /novels/:id/locations` → `{ locations[], tree[], kinds[], warnings[], counts }`.
- `POST /novels/:id/locations` `{ name, kind: continent|country|city|village|building|forest|mountain|ocean|secret, description?, parentId?, secret?, revealChapter?, region? }`; `PATCH/DELETE …/locations/:locationId`. Loops and self-parents 400; unknown parents 404; deleting a parent reparents its children.

### World bible

- `GET /novels/:id/world-bible?q=` → `{ sections[], items[], counts, total }` across world rules (world/magic/lore), character facts, locations, approved relationships, timeline events, historical events and objects.
- `POST …/world-bible/entries` `{ kind: rule|magic|lore|object|history, title, summary?, detail?, forbidden[]?, chapterId? }`; `PATCH/DELETE …/entries/:entryId`.

### Timeline

- `GET /novels/:id/timeline-board?timeline=main|all|:timelineId` → ordered events with `dependsOnTitles`, characters, period/location/timeline names, `periods[]`, `timelines[]` and `warnings[]` (`dependency-cycle`, `dependency-after`, `missing-dependency`, `flashback-without-period`, `missing-period`).
- `POST/PATCH/DELETE …/timeline/events[/:eventId]` `{ title, chapter, date?, description?, type: Story event|Historical|Planned|Flashback|Future, order?, importance?, flashback?, periodId?, timelineId?, locationId?, characterIds[]?, entityIds[]?, dependsOn[]? }`. Dependency loops and self-dependencies are 400 and never half-applied.
- `POST …/timeline/events/:eventId/dependencies { dependsOn[] }`.
- `GET/POST/PATCH/DELETE …/timeline/periods[/:periodId]` `{ name, description?, start?, end? }`; deleting a period clears it from events.
- `GET/POST/PATCH/DELETE …/timeline/timelines[/:timelineId]` `{ name, description?, basedOn?, branchChapter? }`; `main` cannot be renamed or deleted, and deleting an alternate timeline removes its events only.

### Retrieval and vector storage

- `POST /novels/:id/context/preview` `{ chapterId?, query?, limit? 1–50, includeHidden? }` → ranked `items[]` (`score`, `lexical`, `semantic`, `reason`, `secret`, `hidden`), `counts`, `chapter`, `embedding`, `lines[]`, `vector { stored, storage }`. Secrets appear only when `actualChapter || plannedChapter <= chapter` unless `includeHidden` is true (author preview).
- `GET /api/context/vector/status` → `{ available, storage: in-process|pgvector, reason?, model: local-hash-256, dimensions: 256 }`; never throws.
- `POST /api/context/vector/setup` (admin) → creates the `vector` extension and `context_embeddings`; 400 `postgres_required` on the JSON store, 409 `pgvector_unavailable` when the database cannot support it.

### Continuity guardian

`GET /novels/:id/consistency` and `POST …/consistency/analyze` now include the
Phase 4 issue kinds documented in [PHASE4_WORLD_BUILDER.md](PHASE4_WORLD_BUILDER.md#5-story-continuity-guardian):
`age-inconsistency`, `location-conflict`, `timeline-cycle`, `timeline-order`,
`timeline-missing-dependency`, `timeline-unknown-period`,
`timeline-unknown-branch`, `flashback-without-period`, `forgotten-ability`,
`relationship-conflict`, `world-rule-violation`, `world-rule-conflict`,
`secret-known-early` and `duplicate-event`.

## Phase 5 — AI image generation studio (`server/image-studio.js`)

Full behaviour, workflow placeholders and provider configuration are documented
in [PHASE5_IMAGE_STUDIO.md](PHASE5_IMAGE_STUDIO.md). All story routes are
branch-scoped (`?branchId=` or `branchId` in the body) and owner-scoped.

### Provider configuration and storage

- `GET /images/providers` → `{ active, model, providers[], workflow, defaults, settings, storage, kinds, views, lockable, sizes }`. `active` is resolved from saved settings and environment; the built-in renderer is always configured.
- `PUT /images/settings` `{ provider?: auto|comfyui|openai|local, retries?: 0–3, comfyui?: { baseUrl, checkpoint, workflow, negative, steps, cfg, denoise }, openai?: { model, baseUrl } }` → status. Workflow JSON is validated immediately; API keys are never stored.
- `GET /images/providers/:provider/models` → `{ models[] }` from the provider (empty when it cannot enumerate).
- `GET /images/storage` → `{ images, files, bytes, limitBytes, remainingBytes, percent, provider }`.
- `POST /images/storage/prune { keepNewest?: 0–400 }` → `{ removed, freedBytes, storage }`; starred and derived images are never pruned.

### Generation (asynchronous)

All generation routes return `202 { job }`; poll `GET /novels/:id/images/jobs/:jobId` → `{ job, images[] }`.

- `POST /novels/:id/images/cover` `{ title?, author?, genre?, synopsis?, mainCharacter?, environment?, artStyle?, palette[]?, mood?, size?, count? 1–4, provider?, seed?, maxAttempts? }`.
- `POST /novels/:id/images/character` `{ characterId, view?: portrait|full-body|sheet|expressions|clothing|pose, outfit?, expression?, pose?, artStyle?, palette[]?, mood?, size?, count?, referenceAssetIds[]?, lockAttributes[]?, provider?, seed? }`. The character's saved visual lock is merged automatically.
- `POST /novels/:id/images/scene` `{ chapterId?, text?, locationId?, characterIds[]?, artStyle?, palette[]?, mood?, environment?, size?, count?, provider?, seed? }`; at least a chapter or scene text is required.
- `GET /novels/:id/images/jobs?branchId=` → `{ jobs[] }`.
- `POST /novels/:id/images/jobs/:jobId/cancel` → cancels queued or running work (provider request aborted, ComfyUI interrupted).
- `POST /novels/:id/images/jobs/:jobId/retry` → re-queues a failed or cancelled job (400 for succeeded jobs).

Job shape: `{ id, status: queued|running|succeeded|failed|cancelled, progress, count, imageIds[], provider, model, width, height, seed, attempts, maxAttempts, error { code, message } | null, editMode, createdAt, startedAt, finishedAt, durationMs }`.

### Images and editing

- `GET /novels/:id/images?kind=&entityId=` → `{ images[], storage, total }`; `GET …/images/:imageId` → `{ image }`.
- `POST …/images/upload { dataUrl, name?, referenceFor? }` → `201 { image, job, storage }`. PNG/JPEG/WebP only, magic-byte checked, ≤8 MB; the route accepts a larger JSON limit than the rest of the API.
- `POST …/images/:imageId/regenerate { prompt?, count?, seed?, provider? }`, `…/variations { count? 1–4, strength? }`, `…/background { background, palette[]?, mood?, seed? }` → `202 { job }`. Background changes are `img2img` for ComfyUI workflows that load an image, `regenerate` otherwise.
- `POST …/images/:imageId/crop { x, y, width, height }` → `201 { image, storage }`; the rectangle must fit inside the source PNG.
- `POST …/images/:imageId/resize { width 32–4096, height 32–4096, fit?: cover|contain }` → `201 { image, storage }`.
- `PATCH …/images/:imageId { name?, tags[]?, starred?, entityId?, typography?: { title, author, visible, font, position: top|center|bottom, colour } }` → `{ image }`.
- `DELETE …/images/:imageId` → `{ ok, id, storage }`; deletes the stored file and resets a story cover that pointed at it.
- `POST …/images/:imageId/apply-cover { title?, author? }` → `{ image, cover, typography }`; marks the file public, creates a Cover asset and sets `novel.cover`.
- `POST …/images/:imageId/apply-asset { entityId?, type?: Cover|Character portrait|Reference }` → `{ asset, image }`.

Image shape includes `id, fileId, url, name, kind: cover|character|scene|upload|derived, source, view, width, height, bytes, mime, provider, model, seed, prompt, negative, recipe, consistency { entityId, characterName, locked[], references[], promptHash } | null, referenceNames[], editMode, parentId, rootId, jobId, entityId, chapterId, tags[], starred, typography, public, created`.

### Visual consistency locks

- `GET /novels/:id/characters/:characterId/image-lock` → `{ lock, referenceAssets[], candidates[], lockable[] }`.
- `PUT /novels/:id/characters/:characterId/image-lock { attributes[] (face, hair, eyes, skin, build, age, outfit, scars, accessories, palette), referenceAssetIds[] (assets or image ids, ≤6), notes? }` → `{ lock, lockable }`. Unknown attributes are rejected (400); unknown references are 404.

## Phase 6 — Manga studio (`server/manga-studio.js`)

Full behaviour, analysis fields, styles and exports are documented in
[PHASE6_MANGA_STUDIO.md](PHASE6_MANGA_STUDIO.md). Routes are branch-scoped
(`?branchId=` or `branchId` in the body), owner-scoped, and add to the existing
`branch.data.mangaProjects` array. The legacy `/manga/*` routes remain.

### Sources and analysis

- `GET /novels/:id/manga-studio/sources?branchId=` → `{ chapters[{ id, number, title, paragraphs[{ index, preview }], scenes[{ id, title, paragraphCount, paragraphs[] }] }], styles[], layouts[], pageLayouts[], directions[], bubbleKinds[] }`.
- `POST /novels/:id/manga-studio/analyze { source?, chapterId?, sceneId?, selectedParagraphs[]?, paragraphStart?, paragraphEnd?, text?, style?, layout?, maxPanels? 1–24, mode?: auto|ai|local }` → `{ analysis, panels[], style, layout, consistencyRefs[], sources }`. Does **not** create a project.
- `POST /novels/:id/manga-studio/projects` — same body plus `title?` and `pageLayout?` → `201 { project }`.

Analysis shape: `{ scope, chapterId, chapterNumber, sceneId, sceneTitle, paragraphRange, totalParagraphs, words, panels, sceneSummary, setting, mood, characters[], locations[], actionBeats[], dialogueLines, engine: local|ai|local-fallback, notes[] }`.

Panel shape adds `order, sceneDescription, description, action, camera, expression, pose, background, characters[{ id, name, appearance, locked[], referenceAssetIds[], placement }], position, dialogue[{ speaker, text, kind: speech|thought|narration|sfx }], speech[], narration[], sfx[], size, width, height, bubbleSlot, prompt, image, imageId, seed, provider, model, imageWidth, imageHeight, monochrome, consistency, illustratedAt, regenCount, source`.

### Projects and panels

- `GET /novels/:id/manga-studio/projects` → `{ projects[] }` with `panelCount` and `illustrated`.
- `GET /novels/:id/manga-studio/projects/:projectId` → `{ project }`.
- `PATCH …/projects/:projectId { title?, style?, layout?, pageLayout?, readingDirection?, synopsis?, pageBackground? }` → `{ project }`; style changes recompose every panel prompt.
- `POST …/projects/:projectId/panels { afterPanelId?, description? }` → `201 { project, panel }`.
- `PATCH …/projects/:projectId/panels/:panelId { sceneDescription?, description?, action?, camera?, expression?, pose?, background?, bubbleSlot?, size?, width? 20–100, height? 120–1200, dialogue[]?, speech[]?, characterIds[]?, image?, imageId?, prompt?, seed? }` → `{ project, panel }`; without `prompt`, the server recomposes it from the edited fields.
- `DELETE …/projects/:projectId/panels/:panelId` → `{ project }`.
- `POST …/projects/:projectId/reorder { panelIds[] }` → `{ project }`; must be every panel id exactly once.
- `POST …/projects/:projectId/panels/:panelId/regenerate { illustrate?, seed?, provider? }` → `{ project, panel, illustrated }`.
- `POST …/projects/:projectId/panels/:panelId/illustrate { provider?: comfyui|openai|local, seed?, referenceAssetIds[]? }` → `{ project, panel, provider, seed }`. Resolves current character image locks, uses the Phase 5 engine, stores the file and records consistency.

### Publication

- `POST …/projects/:projectId/publish { published, synopsis?, readingDirection? }` → `{ project, publication }`. Requires an illustrated panel and a public/unlisted story. Toggles panel file visibility; published projects use the existing `/api/reader/:id/manga*` routes and `publicManga` strips authoring fields.

