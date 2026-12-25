# INKVERSE-AI — API documentation

Base path: `/api`. All responses are JSON. Errors use the shape
`{ "error": "message" }` with an appropriate HTTP status (400 validation,
401 unauthenticated, 403 forbidden, 404 not found — including "not yours" for
owner-gated resources, 409 conflict, 429 rate-limited).

For narrative endpoint documentation (request/response examples per feature),
see `docs/API.md`. This file is the complete route inventory, generated from
the server source.

## Conventions

- **Auth.** Cookie session in accounts mode (`INKVERSE_AUTH_MODE=accounts`);
  otherwise a bearer/API token (`INKVERSE_API_TOKEN`) or per-project tokens
  (`INKVERSE_PROJECT_TOKENS`). Public reader routes work for guests; features
  needing identity (companion, ratings) return 401 without one.
- **Branches.** Novel-scoped routes accept `branchId` in the query string (GET)
  or request body (mutations). Omitting it uses the novel's active branch.
  Conflicting body/query branch IDs are rejected.
- **Validation.** Every mutating route is schema-validated
  (`server/validation.js`): unknown fields are rejected with 400, strings are
  trimmed and length/control-character checked, numbers are range-checked.
  `targetId` in a body is reserved for branch-merge operations — other routes
  use `targetNodeId`/`targetObjectId`.
- **Revisions.** Chapter edits and room-suggestion acceptance are revision
  checked; stale writes return 409 instead of silently overwriting.
- **Health.** `GET /api/health` (liveness) and `GET /api/health/ready`
  (readiness, including store/mirror checks).
- **Realtime.** `GET /api/rooms/:roomId/events` is a Server-Sent Events stream
  (presence + room mutations) with a client polling fallback.

## Route inventory (224 routes)

### `accounts` (14 routes)

- `GET /api/account/status`
- `GET /api/account`
- `POST /api/account/register`
- `POST /api/account/login`
- `POST /api/account/logout`
- `POST /api/account/verify`
- `POST /api/account/resend-verification`
- `POST /api/account/logout-all`
- `GET /api/account/sessions`
- `POST /api/account/sessions/revoke`
- `PATCH /api/account`
- `DELETE /api/account`
- `POST /api/account/recover`
- `POST /api/account/reset`

### `animatic` (3 routes)

- `GET /api/novels/:id/animatic/settings`
- `PATCH /api/novels/:id/animatic/settings`
- `GET /api/novels/:id/animatic/:projectId`

### `characters` (6 routes)

- `GET /api/novels/:id/family-tree`
- `GET /api/novels/:id/characters/:characterId/images`
- `POST /api/novels/:id/characters/:characterId/portrait`
- `POST /api/novels/:id/characters/:characterId/references`
- `DELETE /api/novels/:id/characters/:characterId/references/:assetId`
- `GET /api/novels/:id/characters/:characterId/reference-sheet`

### `community` (9 routes)

- `GET /api/reader/:id/rating-summary`
- `GET /api/collections`
- `POST /api/collections`
- `PATCH /api/collections/:collectionId`
- `DELETE /api/collections/:collectionId`
- `POST /api/collections/:collectionId/items`
- `DELETE /api/collections/:collectionId/items/:novelId`
- `GET /api/community/creator-dashboard`
- `GET /api/community/feed`

### `companion` (16 routes)

- `GET /api/reader/:id/companion`
- `PUT /api/reader/:id/companion/progress`
- `PUT /api/reader/:id/companion/level`
- `POST /api/reader/:id/companion/marks`
- `PATCH /api/reader/:id/companion/marks/:markId`
- `DELETE /api/reader/:id/companion/marks/:markId`
- `POST /api/reader/:id/companion/highlights`
- `PATCH /api/reader/:id/companion/highlights/:highlightId`
- `DELETE /api/reader/:id/companion/highlights/:highlightId`
- `POST /api/reader/:id/companion/notes`
- `PATCH /api/reader/:id/companion/notes/:noteId`
- `DELETE /api/reader/:id/companion/notes/:noteId`
- `POST /api/reader/:id/companion/questions`
- `GET /api/reader/:id/companion/related`
- `GET /api/reader/:id/companion/characters`
- `DELETE /api/reader/:id/companion/questions/:questionId`

### `consistency-lock` (7 routes)

- `GET /api/novels/:id/character-locks/alerts`
- `GET /api/novels/:id/character-locks`
- `GET /api/novels/:id/character-locks/:entityId`
- `PUT /api/novels/:id/character-locks/:entityId`
- `DELETE /api/novels/:id/character-locks/:entityId`
- `GET /api/novels/:id/character-locks/:entityId/reference-package`
- `POST /api/novels/:id/character-locks/:entityId/verify`

### `index` (50 routes)

- `GET /api/health`
- `GET /api/health/ready`
- `GET /api/providers/status`
- `GET /api/jobs/status`
- `POST /api/providers/test`
- `GET /api/options`
- `GET /api/novels`
- `POST /api/novels`
- `GET /api/novels/:id`
- `PATCH /api/novels/:id`
- `GET /api/novels/:id/export`
- `DELETE /api/novels/:id`
- `POST /api/novels/:id/entities`
- `PATCH /api/novels/:id/entities/:entityId`
- `DELETE /api/novels/:id/entities/:entityId`
- `POST /api/novels/:id/graph/reset`
- `POST /api/novels/:id/relationships`
- `PATCH /api/novels/:id/relationships/:relationshipId`
- `DELETE /api/novels/:id/relationships/:relationshipId`
- `POST /api/novels/:id/suggestions`
- `POST /api/novels/:id/characters/:characterId/state`
- `POST /api/novels/:id/secrets`
- `PATCH /api/novels/:id/secrets/:secretId`
- `DELETE /api/novels/:id/secrets/:secretId`
- `POST /api/novels/:id/chapters`
- `PATCH /api/novels/:id/chapters/:chapterId`
- `DELETE /api/novels/:id/chapters/:chapterId`
- `POST /api/novels/:id/generate`
- `POST /api/novels/:id/generate/stream`
- `POST /api/novels/:id/visuals/generate`
- `POST /api/novels/:id/chat`
- `POST /api/novels/:id/chat/:messageId/notes`
- `POST /api/novels/:id/chat/:messageId/canon`
- `POST /api/novels/:id/branches`
- `POST /api/novels/:id/branches/:branchId/select`
- `POST /api/novels/:id/branches/:branchId/archive`
- `POST /api/novels/:id/branches/:branchId/promote`
- `POST /api/novels/:id/branches/:branchId/merge`
- `GET /api/novels/:id/compare`
- `POST /api/novels/:id/events`
- `PATCH /api/novels/:id/events/:eventId`
- `DELETE /api/novels/:id/events/:eventId`
- `POST /api/novels/:id/memory`
- `PATCH /api/novels/:id/memory/:memoryId`
- `DELETE /api/novels/:id/memory/:memoryId`
- `POST /api/novels/:id/conflicts/:conflictId/resolve`
- `POST /api/novels/:id/assets`
- `PATCH /api/novels/:id/assets/:assetId`
- `DELETE /api/novels/:id/assets/:assetId`
- `GET *`

### `intelligence` (23 routes)

- `GET /api/novels/:id/memories`
- `POST /api/novels/:id/memories`
- `PATCH /api/novels/:id/memories/:memoryId`
- `DELETE /api/novels/:id/memories/:memoryId`
- `POST /api/novels/:id/memories/suggest`
- `GET /api/novels/:id/memory-context`
- `POST /api/novels/:id/consistency/analyze`
- `GET /api/novels/:id/consistency`
- `PATCH /api/novels/:id/consistency/:issueId`
- `POST /api/novels/:id/consistency/:issueId/accept-fix`
- `POST /api/novels/:id/coauthor`
- `GET /api/novels/:id/plot`
- `POST /api/novels/:id/plot`
- `PATCH /api/novels/:id/plot/:versionId`
- `DELETE /api/novels/:id/plot/:versionId`
- `POST /api/novels/:id/plot/:versionId/nodes`
- `PATCH /api/novels/:id/plot/:versionId/nodes/:nodeId`
- `DELETE /api/novels/:id/plot/:versionId/nodes/:nodeId`
- `POST /api/novels/:id/plot/:versionId/nodes/:nodeId/connect`
- `POST /api/novels/:id/plot/:versionId/nodes/:nodeId/disconnect`
- `POST /api/novels/:id/plot/:versionId/derive`
- `POST /api/novels/:id/plot/generate`
- `GET /api/novels/:id/plot-analysis`

### `journal` (9 routes)

- `GET /api/journal`
- `GET /api/journal/stats`
- `GET /api/journal/:id`
- `POST /api/journal`
- `PATCH /api/journal/:id`
- `DELETE /api/journal/:id`
- `GET /api/journal/:id/export`
- `POST /api/journal/:id/reflect`
- `GET /api/reader/journals/:id`

### `manga` (8 routes)

- `POST /api/novels/:id/manga/storyboard`
- `GET /api/novels/:id/manga`
- `GET /api/novels/:id/manga/:projectId`
- `PATCH /api/novels/:id/manga/:projectId/panels/:panelId`
- `POST /api/novels/:id/manga/:projectId/panels/:panelId/regenerate`
- `POST /api/novels/:id/manga/:projectId/reorder`
- `DELETE /api/novels/:id/manga/:projectId/panels/:panelId`
- `DELETE /api/novels/:id/manga/:projectId`

### `monetization` (4 routes)

- `GET /api/monetization/status`
- `GET /api/novels/:id/monetization`
- `PATCH /api/novels/:id/monetization/settings`
- `POST /api/novels/:id/monetization/checkout-intent`

### `reader` (17 routes)

- `GET /api/notifications`
- `PATCH /api/notifications/read-all`
- `PATCH /api/notifications/:id`
- `GET /api/reader`
- `GET /api/reader/moderation`
- `DELETE /api/notifications/:id`
- `GET /api/reader/authors/:authorId`
- `GET /api/reader/:id`
- `GET /api/reader/:id/chapters/:chapterId`
- `GET /api/novels/:id/publication`
- `PATCH /api/novels/:id/publication`
- `GET /api/reader/:id/community`
- `POST /api/reader/:id/community`
- `POST /api/reader/:id/report`
- `PATCH /api/reader/:id/moderate/:itemId`
- `GET /api/reader-library`
- `POST /api/reader/:id/library`

### `rooms` (19 routes)

- `POST /api/rooms`
- `GET /api/rooms`
- `GET /api/rooms/:roomId`
- `PATCH /api/rooms/:roomId`
- `POST /api/rooms/:roomId/presence`
- `GET /api/rooms/:roomId/presence`
- `GET /api/rooms/:roomId/events`
- `POST /api/rooms/:roomId/invites`
- `POST /api/rooms/:roomId/invites/accept`
- `POST /api/rooms/accept-invite`
- `DELETE /api/rooms/:roomId/invites/:inviteId`
- `PATCH /api/rooms/:roomId/members/:userId`
- `DELETE /api/rooms/:roomId/members/:userId`
- `POST /api/rooms/:roomId/comments`
- `PATCH /api/rooms/:roomId/comments/:commentId`
- `DELETE /api/rooms/:roomId/comments/:commentId`
- `POST /api/rooms/:roomId/suggestions`
- `PATCH /api/rooms/:roomId/suggestions/:suggestionId`
- `DELETE /api/rooms/:roomId/suggestions/:suggestionId`

### `storage` (4 routes)

- `POST /api/files`
- `GET /api/files`
- `GET /api/files/:id`
- `DELETE /api/files/:id`

### `studio` (8 routes)

- `GET /api/novels/:id/manuscript`
- `POST /api/novels/:id/chapters/reorder`
- `POST /api/novels/:id/chapters/:chapterId/restore`
- `POST /api/novels/:id/chapters/:chapterId/scenes`
- `PATCH /api/novels/:id/chapters/:chapterId/scenes/:sceneId`
- `DELETE /api/novels/:id/chapters/:chapterId/scenes/:sceneId`
- `POST /api/novels/:id/studio/generations`
- `PATCH /api/novels/:id/studio`

### `studio3d` (27 routes)

- `GET /api/novels/:id/worlds3d`
- `POST /api/novels/:id/worlds3d`
- `GET /api/novels/:id/worlds3d/:worldId`
- `PATCH /api/novels/:id/worlds3d/:worldId`
- `DELETE /api/novels/:id/worlds3d/:worldId`
- `POST /api/novels/:id/worlds3d/:worldId/objects`
- `PATCH /api/novels/:id/worlds3d/:worldId/objects/:objectId`
- `DELETE /api/novels/:id/worlds3d/:worldId/objects/:objectId`
- `POST /api/novels/:id/worlds3d/:worldId/objects/:objectId/connect`
- `POST /api/novels/:id/worlds3d/:worldId/objects/:objectId/disconnect`
- `PUT /api/novels/:id/worlds3d/:worldId/layout`
- `POST /api/novels/:id/worlds3d/:worldId/states`
- `POST /api/novels/:id/worlds3d/:worldId/states/:stateId/restore`
- `GET /api/novels/:id/characters/:characterId/design`
- `PUT /api/novels/:id/characters/:characterId/design`
- `POST /api/novels/:id/characters/:characterId/design/outfits`
- `POST /api/novels/:id/characters/:characterId/design/outfits/:outfitId/apply`
- `DELETE /api/novels/:id/characters/:characterId/design/outfits/:outfitId`
- `GET /api/novels/:id/relationship-network`
- `GET /api/novels/:id/scenes3d/templates`
- `GET /api/novels/:id/scenes3d`
- `POST /api/novels/:id/scenes3d`
- `PATCH /api/novels/:id/scenes3d/:sceneId`
- `DELETE /api/novels/:id/scenes3d/:sceneId`
- `POST /api/novels/:id/scenes3d/from-template`
- `GET /api/novels/:id/writing-context`
- `GET /api/novels/:id/timeline-3d`
