# Inkverse AI — master development audit

Branch: `arena/54e270da-inkverse-ai` (`pr_open`)

Base: `cb27817996c8e3df913b42ed19e3aae30c1179f9`

This report continues the earlier [security and QA report](QA_REPORT.md). The [UI/UX redesign audit](UI_UX_AUDIT.md) documents the subsequent responsive, accessibility and interaction changes. The existing React/Express/JSON architecture and routes were retained. The workspace story file `data/store.json` was not edited manually; automated tests use temporary stores.

## 1. Initial problems discovered

| Severity | Finding | Resolution / status |
| --- | --- | --- |
| CRITICAL | No per-user accounts or ownership; workspace/project bearer tokens were the only access model. | Added opt-in account mode with registration, login/logout, hashed sessions, roles, ownership checks, password recovery, profile settings and account deletion. Legacy token mode remains compatible. |
| CRITICAL | Public reader behavior did not exist; there was no safe projection preventing unpublished chapters and hidden story data from being exposed. | Added explicit publication settings and public projections that expose only published main-storyline chapters; private/unlisted data is not listed. |
| CRITICAL | No private journal boundary or explicit AI consent. | Added private-by-default journals, owner/shared/public access checks, and per-entry plus per-request AI consent. |
| HIGH | Manuscript saves could overwrite a newer revision; history, scenes, reordering and robust autosave were absent. | Added revision conflicts, 30-version history, scene CRUD, chapter reorder, debounced autosave, session recovery and per-chapter revision tracking. |
| HIGH | The writing UI exposed only TXT/JSON export and a plain textarea. | Added optional rich-text mode, search/replace, focus mode, goals, notes, and PDF/DOCX/EPUB/Markdown/TXT manuscript exports. |
| HIGH | AI controls were limited and story memory had no explicit classification. | Added operation, creativity, perspective, tone, genre, language, model and target controls; added CANON/DRAFT/AI SUGGESTION/SECRET/RETCONNED memory classification and approved-memory retrieval. |
| MEDIUM | The root route opened the dashboard; no cinematic landing experience existed. | Added a cinematic root landing page while preserving `/#overview` and all existing workspace hash routes. |
| MEDIUM | Image generation had no backend integration or setup messaging. | Added an OpenAI-compatible image endpoint, manga/cover UI, panel editing, speech bubbles, cover title/author editing, PNG export and honest setup errors. |
| MEDIUM | Missing open-source operational documentation and Docker configuration. | Added contribution, conduct, security, API, deployment and migration docs plus Docker/Compose configuration. |

## 2. Security issues resolved

- Account passwords use salted scrypt; raw passwords are never persisted. Session and recovery tokens are stored as SHA-256 hashes; cookies are HttpOnly and SameSite=Lax, with secure-cookie configuration for HTTPS.
- Account registration/login/recovery are rate limited. Account mode fails closed for private APIs; ownership is checked for project access and mutation. Writer/Reader/Both roles are enforced on the backend.
- Recovery links are single-use, expire after 30 minutes and invalidate existing sessions after reset. SMTP delivery is configurable; development token exposure is disabled in production.
- Public reader projections omit branches, entities, secrets, journal data, unpublished chapters and reporter identities. Unlisted previews require an opaque token; scheduled chapters stay hidden until their timestamp.
- Journal entries default to private. Sharing is checked against the signed-in account email; public access requires explicit selection. AI reflection requires saved consent and an explicit request.
- Image uploads retain MIME/magic/size checks. Generated provider images must be PNG and bounded; unsafe provider responses are rejected.
- Hidden character identity fields are excluded from provider context. AI memory retrieval uses explicit canonical entries or established legacy canonical types; suggestions and drafts are not promoted automatically.
- Intentional 503 configuration errors now retain their safe message instead of being rewritten to generic 500 errors. Unexpected 500 errors remain sanitized.
- Existing origin/CSRF checks, token scoping, validation, AI rate/concurrency/dedup protection and secret redaction regressions remain in place.

## 3. Features and status

| Area | Status | Notes |
| --- | --- | --- |
| Existing graph, characters, secrets, timeline, branches, roleplay and assets | WORKING | Existing routes and workflows preserved; regression suite passes. |
| Accounts and roles | WORKING | Opt-in via `INKVERSE_AUTH_MODE=accounts`; registration, login/logout, profiles, role switching, deletion and recovery are implemented. SMTP delivery is not live-tested. |
| Writing studio | WORKING | Autosave, revision conflicts, history, scenes, reorder, rich-text mode, search/replace, focus, notes, goals and five manuscript formats. |
| AI writing integration | PARTIALLY IMPLEMENTED | Existing OpenAI-compatible text integration and local fallback remain; 15 operations and controls are exposed. Streaming, token accounting and live provider verification are not implemented/available. |
| Character profile and intelligence | PARTIALLY IMPLEMENTED | Existing psychology/state/knowledge/roleplay plus new basic, physical, personality, history, hidden and development profile fields. Dedicated AI character generation and portrait workflow are not fully exposed in the UI. |
| Story memory and world bible | PARTIALLY IMPLEMENTED | Canon classifications, CRUD and approved retrieval are implemented. Advanced plot-outline, flashback and foreshadowing planners are not implemented as dedicated tools. |
| Reader and publishing | PARTIALLY IMPLEMENTED | Public/unlisted/scheduled chapters, discovery/search/genre pagination, reading themes/font size, bookmarks/progress, comments/reviews/ratings/likes/follows, reporting and author moderation are implemented. Author profile pages and a full moderation dashboard are not implemented. |
| Personal journal | WORKING | Private/shared/public entries, calendar, tags, search, mood, export and explicit AI reflection permission. Live AI reflection and SMTP recovery require configuration. |
| Manga and cover studio | PARTIALLY IMPLEMENTED | Real provider endpoint, panel prompts/layouts/speech bubbles, cover title/author/style/genre, preview and PNG export are implemented. Automated story-to-storyboard conversion and character-reference management are not fully implemented. |
| Cinematic landing | WORKING | Static optimized art, lazy Three.js book scene, scroll opening, cursor parallax, interactive fictional demo/characters/world/gallery, responsive layouts and reduced-motion/static fallback. The world showcase uses perspective artwork, not a full 3D world model. |
| Open-source and operations | PARTIALLY IMPLEMENTED | MIT, README, contribution/conduct/security docs, API/deployment/migration docs, Docker/Compose and Ubuntu/Windows CI exist. Docker execution and deployment were not available/requested. |
| Multi-tenant database and distributed jobs | NOT IMPLEMENTED | The existing JSON store remains single-process. No SQL database, queues, distributed locks or multi-replica storage were introduced. |
| Live OpenAI/SMTP and deployment | BLOCKED | No live credentials or deployment were provided. Mock provider tests pass; Vercel is connected but off and was not used. |

## 4. Files modified or added

- Backend: `server/index.js`, `server/security.js`, `server/validation.js`, `server/store.js`, `server/seed.js`, `server/engine.js`, `server/knowledge.js`, `server/accounts.js`, `server/studio.js`, `server/journal.js`, `server/reader.js`, `server/visuals.js`.
- Frontend: `src/App.tsx`, `src/Writing.tsx`, `src/Characters.tsx`, `src/Extras.tsx`, `src/Modals.tsx`, `src/api.ts`, `src/types.ts`, `src/main.tsx`, `src/Account.tsx`, `src/Journal.tsx`, `src/Reader.tsx`, `src/Publishing.tsx`, `src/RichEditor.tsx`, `src/VisualStudio.tsx`, `src/Landing.tsx`, `src/HeroScene.tsx`, `src/ErrorBoundary.tsx`, `src/landing.css`, `src/extensions.css`.
- Assets: `public/assets/landing-book.webp`, `public/assets/landing-character.webp`, `public/assets/landing-world.webp`, `public/assets/landing-manga.webp` (optimized local fictional artwork).
- Tests/config: `tests/platform.test.js`, `tests/security.test.js`, `scripts/smoke.mjs`, `vite.config.ts`, `package.json`, `package-lock.json`, `.env.example`.
- Documentation/operations: `README.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `Dockerfile`, `.dockerignore`, `compose.yaml`, `docs/API.md`, `docs/DEPLOYMENT.md`, `docs/MIGRATIONS.md`.

## 5. Database changes

The existing JSON store uses additive schema version 2 migration in `server/store.js`. It preserves existing novels and graph positions, adds account/session/recovery/journal/reader/community/notification collections, initializes private publication settings, and adds chapter revisions/history/scenes. Destructive operations back up the latest store to `<INKVERSE_DATA_FILE>.bak`. No SQL schema or breaking data transformation was introduced.

## 6. Tests executed and passed

- `npm ci`: 186 packages installed; 0 audit vulnerabilities.
- `npm run typecheck`: passed.
- `npm test`: 32/32 passed, including account isolation, role checks, recovery, journal consent/sharing, publishing privacy, manuscript versions/exports and mocked image generation.
- `npm run build`: passed; Three.js is split into lazy chunks (about 170 kB core and 367 kB renderer before gzip).
- `npm run test:ui`: passed; landing and 11 workspace views at desktop/tablet/mobile, WebGL canvas rendered, journal save, visual setup messaging, autosave after refresh, graph/touch/branch regressions and theme switching. Browser errors: `[]`.
- `git diff --check`: passed.
- Direct dependency licenses reviewed: MIT, MIT-0, ISC and OFL-1.1 fonts; compatible with the project’s MIT license. Font packages retain their own OFL licenses.
- Existing GitHub Actions workflow covers Ubuntu and Windows; the latest pushed commit should be checked in the Actions tab. No lint script is configured.

## 7. Remaining risks and recommended next steps

1. Configure `INKVERSE_AUTH_MODE=accounts`, HTTPS, secure cookies and SMTP before a public multi-user launch; keep development recovery disabled in production.
2. Add a transactional database and migration framework before horizontal scaling or multi-replica deployment. The current store is single-process.
3. Configure and test live OpenAI text/image models and SMTP; mocked provider tests do not establish live provider availability, billing or model support.
4. Implement streaming and usage/token accounting if long-running generation is required; current requests are bounded and non-streaming.
5. Add dedicated AI character generation/portrait workflows, automated storyboard conversion, author profiles and a moderation dashboard if those are release requirements.
6. Add a real 3D world model, richer plot planning tools and dedicated notification delivery if required; current landing world interaction is optimized perspective artwork.
7. Secret redaction remains heuristic: arbitrary model paraphrases cannot be guaranteed without model-specific policies and writer review.
8. Docker configuration is provided but Docker is not installed in this environment, so an image build/run was not verified. No deployment was performed.
