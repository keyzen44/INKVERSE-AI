# Changelog

All notable changes to INKVERSE-AI. Dates use the project timeline (UTC).
The platform shipped in three phases on top of the original writing studio;
each phase landed behind the full test suite (server tests, typecheck,
production build, Playwright UI checks).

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
