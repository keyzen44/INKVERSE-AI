# API overview

All endpoints are under `/api`. JSON request bodies use `Content-Type: application/json`. Account sessions use an HttpOnly cookie; legacy workspace/project tokens use `Authorization: Bearer <token>`. Public reader routes return only explicitly published main-storyline chapters.

## Accounts

- `GET /account/status` — account mode and recovery availability.
- `GET /account` — current account or `null`.
- `POST /account/register` — `name`, `email`, `password`, `role` (`writer`, `reader`, `both`).
- `POST /account/login` — `email`, `password`.
- `POST /account/logout` — invalidate the current session.
- `PATCH /account` — `name`, `role`, `bio`; password changes require `currentPassword` and `password`.
- `DELETE /account` — requires `password`; deletes owned stories and journal entries.
- `POST /account/recover` — `email`; sends a recovery email when SMTP is configured.
- `POST /account/reset` — `token`, `password`.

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

## Journal statistics

- `GET /journal/stats` — current/longest writing streak, entries this week, mood and tag counts for the signed-in user's own entries.

## Reader and publishing

- `GET /reader/authors/:authorId` — public author profile (pen name, bio, follower count, published novels only; no email).
- `GET/PATCH /novels/:id/publication` — owner-only settings; `visibility` is `private`, `unlisted`, or `public`; chapter settings contain `published` and optional ISO `publishAt`.
- `GET /reader?q=&genre=&page=&limit=` — public discovery, paginated.
- `GET /reader/:id` and `GET /reader/:id/chapters/:chapterId` — public or token-authorized unlisted content only.
- `GET/POST /reader/:id/community` — comments, reviews, ratings, likes, and author follows.
- `POST /reader/:id/report` — report a community item.
- `PATCH /reader/:id/moderate/:itemId` — author moderation.
- `GET /reader-library`; `POST /reader/:id/library` — bookmarks and reading progress.

## Journal

- `GET/POST /journal`; `GET/PATCH/DELETE /journal/:id`.
- Entries default to `private`; `shared` entries accept selected account emails; `public` entries are explicitly opt-in.
- `GET /journal/:id/export` — authorized TXT export.
- `POST /journal/:id/reflect` — requires both saved `aiConsent: true` and request `consent: true`; returns 503 when the provider is unavailable.
- `GET /reader/journals/:id` — public journal projection only.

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
