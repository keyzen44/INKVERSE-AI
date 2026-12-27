# Phase 7 — Reader universe and publishing

Status: **implemented and verified**. This phase turns the reader from a
catalogue into a complete public reading platform without widening any
publication boundary: discovery, recommendations and history are projections
of the existing `visible()` + `publicChapters()` rules, and writer controls are
ownership-scoped.

## What readers can do

### Discovery

- **Search, genres, categories, formats**: `GET /api/reader` keeps the original
  filters; `GET /api/reader/catalog` adds category, trending and popular sorts.
- **Trending**: `/api/reader/trending` and the discovery payload use an honest
  engagement score (public chapters, likes, ratings, reviews and saved reading
  progress) with a recency weighting. It is not page-view analytics and the
  response says so.
- **Recently published**: newest public chapter activity first.
- **Popular authors**: public stories grouped by author with follower, rating,
  like and reader counts; email is never exposed.
- **Personalised recommendations**: signed-in readers get public stories
  scored from their own reading records, ratings, likes and followed authors.
  Anonymous readers see trending recommendations and a clear note.

The discovery UI (`src/ReaderUniverse.tsx`) presents trending, categories,
recommendations, popular authors, a following feed and recently published work
alongside the existing explore/featured/recent/library tabs. Search, genre and
format filters continue to work; a category chip narrows the catalogue with a
visible clear control.

### Reading experience

- Distraction-free mode hides the public header, discovery, story metadata and
  community sections and keeps only the chapter, controls and chapter
  navigation. `Escape` exits. The mode is announced and reversible.
- Dark, light and sepia reading themes, typeface, font size and line spacing are
  saved per browser (`inkverse.reader.*`).
- Reading progress is written through `POST /api/reader/:id/progress`; the
  original `/api/reader-library` records remain compatible. The last public
  chapter records 100%.
- Chapter navigation, previous/next disabled states, all-chapters view and
  "The end" treatment are preserved.
- Bookmarks continue to use `POST /api/reader/:id/library`.

### History, reading lists, following and community

- **Reading history** is private to the account (`GET /api/reader/history`).
  It lists only chapters that are still public; unpublishing a story removes its
  entries from the projection.
- **Reading lists** are private named shelves (`/api/reading-lists`) backed by
  the existing `collections` records. Only public stories can be added and the
  owner is checked on every list operation.
- **Author following** uses `POST /api/reader/authors/:authorId/follow`; the
  author receives a notification. New public chapters notify followers through
  the existing publication notification path.
- **Ratings, reviews, comments, reports and moderation** reuse the Phase 3
  community records. The detail page shows the aggregate rating, the caller's
  rating, recent reviews, a rating control and a reading-list picker.
- **Story sharing** uses `POST /api/reader/:id/share`; public URLs never carry a
  preview token, unlisted shares require the token, and the browser falls back
  from the native share sheet to copying the canonical link.

## What writers can do

The publishing modal (`src/Publishing.tsx`) is now a writer-facing studio:

- **Publish / unpublish story**: explicit buttons call
  `POST /api/publishing/stories/:id/publish|unpublish`. Unpublishing returns the
  story to private draft and preserves chapters, lists and history.
- **Drafts**: private visibility is the default. Draft chapter status and word
  counts come from `GET /api/publishing/studio`; saving publication settings
  never publishes new text implicitly.
- **Publish / schedule chapters**: publish now, choose a release time, or return
  a chapter to draft. Future chapters stay hidden until `publishAt`.
- **Update published content**: the publishing modal edits chapter title and
  text through the existing chapter revision endpoint. The save is explicit and
  immediately reflected in the public chapter. Version history is preserved by
  the writing studio.
- **Preview links and warnings**: unlisted preview tokens and content warnings
  remain explicit; the preview link and warnings are visible before saving.
- **Manga and moderation**: the existing manga publication and reader
  moderation queue remain in the same modal.

## Privacy contract

Every public response in `server/reader-universe.js` is built from `summary()`,
`publicChapters()` and `publishedMangaProjects()`. In particular:

- unpublished manuscript text is not returned by discovery, search, category,
  recommendation, author, share, history or follow endpoints;
- private/unlisted stories are absent from public discovery and popular-author
  counts; unlisted detail and share links require the preview token;
- private notes, highlights, journal entries, character secrets and vault
  knowledge never enter a public projection;
- history is scoped to the caller and drops entries when a chapter is no longer
  public;
- reading lists are scoped to their owner; only public stories can be added;
- publishing routes are owner-only and return 404 for another writer's story.

`tests/reader-universe.test.js` asserts these boundaries with explicit private
markers, including scheduled chapters, unpublished chapters, private and
unlisted stories, history after unpublishing, and cross-reader list access.

## Data and migrations

- No SQL migration is required; the Postgres migration list remains **001–010**.
- The JSON document store bumps to **v11** and backfills two additive arrays:
  `readingHistory` (newest 500 events per reader) and `storyShares` (aggregate
  share counters). Existing documents are migrated additively on boot.
- Reading records keep the existing shape and add optional `lastReadAt`,
  `updated`, `startedAt` and `chaptersRead` fields when progress is recorded.

## Verification

- `tests/reader-universe.test.js` — publishing, scheduling, owner permissions,
  unpublishing, content updates, discovery/privacy, ratings/reviews, follows,
  progress, history, reading lists and token-gated shares.
- `scripts/reader-universe-ui.mjs` — discovery sections, category clearing,
  chapter reading, progress, focus mode, ratings, history, list creation and
  add-to-list at 1440 px and 390 px with axe scans.
- `scripts/publishing-ui.mjs` — publishing modal, publish now, story publish/
  unpublish, public chapter read and axe scans at 1440 px and 390 px.
- Full `npm test`, `npm run typecheck`, `npm run build`, and `npm run test:ui`
  are green.
