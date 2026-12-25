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
