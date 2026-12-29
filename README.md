# Inkverse AI

An interconnected creative workspace for fictional worldbuilding, character psychology, knowledge-aware writing, and alternative storylines.

Inkverse AI runs as a multi-user application: register an account, choose a
Writer / Reader / Both **preference** (changeable at any time — it never limits
what you can do), and land on a dashboard with continue-writing, recent stories,
characters, worlds, reading history, saved stories, your private journal and
notifications. Access to each story is decided by ownership, not by the
preference. See [`docs/PHASE1_FOUNDATION.md`](docs/PHASE1_FOUNDATION.md).

## Run locally

Requires Node.js 22 or newer.

```bash
npm ci
npm run dev
```

Open `http://localhost:5173`. The Express API and Vite client run on the same port. The server binds to `0.0.0.0` and accepts preview hosts. Set `PORT` to use another port.

```bash
npm run typecheck
npm test
npm run build
npm start

# Isolated Playwright workflows and responsive accessibility checks
npm run test:ui
# Dashboard, auth preferences and responsive home page only
npm run test:dashboard
# AI writer studio journey (editor formatting, streaming tools, trash, versions)
npm run test:studio
# Character lab journey (identity, psychology, vault, simulation, graph, visuals)
npm run test:character
# Manga publishing + public manga reader flow only
npm run test:manga:ui
# Run just the responsive design checks (also available with -- --light-only)
npm run test:design
# Private journal: encryption, reload/unlock, attachments, export, delete
npm run test:journal
# Loading, API-error/retry, empty-library and mobile error-state checks
npm run test:resilience
# Measure page load, large-manuscript saves, local AI latency and 3D FPS
npm run perf:audit
# Measure migrations, mirror save/load and indexed queries with PGlite
npm run perf:db
```

The browser tests use a temporary store and do not modify your workspace. They start production when `dist/index.html` exists, otherwise development; set `INKVERSE_UI_MODE=development` to override. Set `INKVERSE_URL` to test an existing server (destructive graph tests are skipped). Linux can use the bundled Chromium; on Windows/macOS run `npx playwright install chromium` once, or set `INKVERSE_BROWSER_EXECUTABLE`.

`npm run test:ui` runs every browser suite as its own Node process through `scripts/browser-suite.mjs`. Each suite prints its name, streams its own output, keeps a full log under `artifacts/browser-logs/`, and returns its own exit code; the runner stops at the first genuine failure and prints the failing suite plus the tail of its log. Use `npm run test:ui:list` to see the order, or `node scripts/browser-suite.mjs --only publishing-ui` to isolate one suite. Run `npm run check:syntax` before the browser suites when editing test scripts.

Design QA captures 15 routes at 1440, 1280, 1024, 768, 390, and 360 pixels in dark mode and at 1440 and 390 pixels in light mode. It checks horizontal overflow, clipped controls, broken images, browser warnings/errors, and axe WCAG A/AA rules. It also scans the character identity/state dialogs and mobile navigation/branch switcher in both themes. Screenshots and JSON results are ignored Git artifacts under `artifacts/redesign/after/`; light screenshots use the `light-` prefix. Run `npm run test:design -- --light-only` or `npm run test:design -- --dark-only` to select a theme.

### Windows (PowerShell)

```powershell
npm ci
npm run dev
npm run typecheck
npm test
npm run build
npm start
# Optional browser regression suite
npx playwright install chromium
npm run test:ui
```

`npm start` sets production mode in Node, so it does not require Unix shell syntax. Use `$env:PORT='5174'` to change the port in PowerShell.

## Story systems

- **Knowledge graph:** searchable, filterable, draggable SVG graph; manually editable entities and relationships; writer-approved AI suggestions; conflict detection.
- **Characters:** five psychological layers, 17 personality parameters, chapter-based state snapshots, notes, and knowledge boundaries.
- **Character lab** (`#lab`): sixteen-field identity sheets; psychological profiles generated offline (or by a provider) and fully editable; an author-only secret vault with nine secret types, reveal conditions, reveal chapters, linked timeline events and a per-character knowledge matrix; “what would they do if…” simulation with grounding and history; an interactive relationship graph whose seven kinds evolve chapter by chapter; and a visual identity card (portrait upload or AI portrait, wardrobe, hair, expressions, proportions) with a reusable reference prompt.
- **Secrets:** a visual knowledge matrix tracks knows, suspects, misunderstands, does not know, and has evidence; planned/actual revelations and consequences are editable.
- **Roleplay lab:** five exploratory modes, context-aware replies, Save to Character Notes, and explicit Make Canon actions.
- **Writing studio:** eight-stage pipeline, 15 writing modes plus custom direction, eight adjustable controls, structured scene plans, continuity checks, and writer-approved drafts.
- **AI writer studio** (`#aiStudio`): rich-text editor with headings, dialogue, scene breaks, find/replace and autosave; a rough-work analyser that works offline; twelve streaming AI tools (grammar, narration, dialogue, description, emotion, pacing, suspense, rewrite, continue, alternatives, summary→scenes, titles) shown side-by-side for accept/reject/regenerate/undo; an editable premise → acts → chapters → scenes structure generator; recoverable story deletion; provider settings for Ollama and OpenAI-compatible servers with a real connection test and per-story generation history. Manual writing never needs a model, and no suggestion is ever applied automatically.
- **Creative intelligence** (`#intelligence`): plot-twist and what-if exploration, alternate ending versions, a foreshadowing/clue tracker, an emotional graph, character simulation, a dialogue analyzer with questions instead of verdicts, and an explicitly subjective AI critic. The canon guard excludes secrets the selected chapter has not revealed and discards provider output that leaks them. Endings and what-ifs never rewrite the manuscript; branch creation is explicit. The same page previews retrieval context, optimizes memory reversibly, summarizes chapters and routes a different model/temperature to each of nine tasks. See [`docs/PHASE9_ADVANCED_AI_INTELLIGENCE.md`](docs/PHASE9_ADVANCED_AI_INTELLIGENCE.md).
- **Branches:** isolated timelines, states, secrets, chapters, and memory; compare, merge selected ideas, archive/restore, and promote with an archived backup of the original.
- **World builder** (`#world`): the twelve-field world document (genre, history, geography, civilizations, cultures, languages, politics, technology, magic, species), the nine location kinds in a cycle-free hierarchy with secret places and reveal chapters, a searchable world bible of rules/lore/objects/history/character facts, and a timeline board with positions, dependencies, historical periods, flashbacks and alternate timelines.
- **Story intelligence:** persistent retrieval before every AI generation ranks characters, world facts, rules, events, chapter-gated secrets, open plot threads and approved memory with visible scores and reasons; the continuity guardian adds eight world-level detectors (contradictory ages, characters in two places, timeline order, forgotten abilities, overlapping relationships, world-rule violations, premature secret reveals, repeated events) to the existing ten.
- **Image studio** (`#imageStudio`): cover concepts generated from title, author, genre, synopsis, character, environment, art style, palette and mood (multiple concepts per request); character portraits, full-body art, model sheets, expression sheets, clothing variations and pose studies with locked visual attributes and reference images; scene illustrations from chapter text; uploads, variations, background changes, cropping, resizing and asset management. Jobs expose progress, retries and cancellation; artwork is generated without text and title/author typography is edited separately. Providers are configuration: editable ComfyUI workflows, an optional OpenAI-compatible endpoint, or the built-in offline renderer.
- **World bible and visuals:** connected locations, objects, organizations, rules, abilities, mysteries, plot threads, and image assets.
- **Manga studio** (`#mangaStudio`): convert an entire chapter, one scene or selected paragraphs into an editable storyboard; preview scene/panel descriptions, character positions, expressions, poses, camera angles, backgrounds, action beats, dialogue, narration and SFX before creating anything; choose from black-and-white manga, full-colour manga, anime, webtoon, graphic novel or chibi; drag, resize, reorder, add and delete panels; edit speech, thought, narration and sound-effect bubbles separately from the art; illustrate and individually regenerate panels through the provider-agnostic image engine with character appearance locks and reference images; compose auto or 1/2/3/4/6/9 page layouts; and export PDF, PNG, JPEG or a continuous vertical webtoon at 1×/1.5×/2× quality. Projects persist per branch and can be published to the existing manga reader, where prompts and authoring fields are stripped.
- **Reading experience:** discover by search, genre, category, format, trending, popular authors and personalised recommendations; follow authors, bookmark, keep private reading history and named reading lists, share stories, take spoiler-safe notes and highlights, read distraction-free, and tune typography (size, typeface, line spacing, dark/light/sepia theme). Writers get a publishing studio for explicit publish/unpublish, chapter scheduling, updating published text and preview links.

The included **The Last Ember** project is fictional sample data. Create a new story from the workspace switcher to start with an empty graph. Data is persisted atomically to `data/store.json`; set `INKVERSE_DATA_FILE` to use another path. The data directory is ignored by Git. Export a complete story from Workspace settings.

## AI provider

No API key is required to explore the app. The built-in local engine uses established story context, character knowledge, and deterministic narrative templates; the UI labels it **Local engine**. For model-generated prose and roleplay, set the following environment variables on the server:

```bash
OPENAI_API_KEY=your-server-side-key
OPENAI_MODEL=gpt-4o-mini
# Optional: an OpenAI-compatible base URL
OPENAI_BASE_URL=https://api.openai.com/v1
```

Keys stay on the server and are never sent to the browser. If the provider is unavailable, the app falls back to the local engine.

Text and image providers are selected through a modular adapter (`server/providers.js`): set `INKVERSE_TEXT_PROVIDER=openai|ollama|local` (or `auto`) and `INKVERSE_IMAGE_PROVIDER=openai|comfyui` (or `auto`). Ollama runs fully local models with no API key (`OLLAMA_BASE_URL`, `OLLAMA_MODEL`); ComfyUI image generation uses `COMFYUI_BASE_URL` and `COMFYUI_CHECKPOINT`. Signed-in users can view configured providers and usage counters at `GET /api/providers/status`. Manual writing never requires a provider. The quality score is a transparent heuristic, not a guarantee of literary quality. AI requests have per-client and global concurrency limits, a request window, duplicate protection, and a provider timeout; see `.env.example` for configuration.

## Safety and approval

- AI-generated relationships are suggestions until a writer approves them.
- Twists, what-ifs, ending versions, simulations and critiques are speculative drafts or labelled readings; they never edit a chapter. Selecting an ending records a preference, and a branch is created only by an explicit action.
- Roleplay conversations never automatically change canon.
- Generated scenes are drafts until explicitly approved and saved.
- Branches never overwrite the main storyline without explicit promotion; the previous main branch is retained as a backup.
- Uploaded images are limited to 2 MB; PNG, JPEG, WebP, and GIF are supported. SVG, HTML, remote URLs, and disguised image data are rejected.
- All user-provided text is rendered as text, not HTML.
- Graph reset restores and persists each branch’s default layout. Destructive API operations create a latest-state backup at `<INKVERSE_DATA_FILE>.bak` before changing data.

## Architecture

- React + TypeScript + Vite frontend, with Lucide icons and locally bundled fonts.
- Express API and atomic JSON persistence.
- Shared story model: all tools operate on the same branch-scoped entities, relationships, secrets, chapters, timeline, and memory.
- Optional OpenAI-compatible provider behind the server; local engine fallback.

## Character creator: clothing, materials, poses

The 3D Character Creator builds its figure procedurally in
`src/figure3d.ts` (`buildFigure`). Two builders share one rig contract:
**Realistic** (default) — 7.5-head proportions, lathe torso, two-segment
limbs with elbow/knee pivots, layered eyes with pivoting eyelids, spiky
hair clumps — and **Blocky (legacy)**, the original primitive figure,
preserved unchanged behind the Figure style toggle. Existing saved
designs load either way: `figureStyle` is an additive field
(`server/validation.js` + `server/studio3d.js` defaults; realistic for
new designs, absent on old saves falls back client-side too).

- **Adding clothing:** pieces are separate meshes/slots built in
  `buildFigure` (top, bottom, shoes, belt, pouches; accessories in
  `addAccessories`). Colours come from design fields (`outfitColor`,
  `bottomColor`, `accentColor`, `shoeColor`, …) so the existing UI keeps
  working. Add a garment as a new branch keyed by `outfitTop` /
  `outfitBottom` / `shoeStyle` in both builders so the toggle stays
  consistent.
- **Materials:** `src/materialTextures.ts` holds the procedural PBR
  factories (skin sheen SSS approximation, fabric weave bump, leather
  grain, hair sheen, clearcoat plastic, metal, rubber). Textures are
  generated on canvas and cached — the repo commits no binary assets.
  The realistic builder uses these factories; blocky/toon keep the
  legacy `mat()` finish path.
- **Poses & motion:** static presets live in `applyPose` (relaxed
  contrapposto default; a-pose/t-pose for turnarounds; heroic, action,
  seated, …). Looping motion is applied per frame in
  `src/CharacterStudio.tsx` from the pivots the builder exposes via
  `figure.userData.joints` (knees included on the realistic rig) and
  `figure.userData.faceParts` (eyes, eyelids, brows, mouth — blink and
  talk already consume them). Register new joints in `userData.joints`
  and they are auto-based every frame.
- **Render quality:** the Render quality select drives the shared
  `src/perf3d.ts` profiles (Auto/Low/Medium/High/Ultra). High/Ultra also
  enable the multisampled EffectComposer + subtle bloom in the live
  viewport; reference-sheet and turnaround captures always render
  directly through the plain renderer.

## Access control

Local development remains open by default. For a shared or public deployment, set `INKVERSE_API_TOKEN` to a workspace administrator token, or set `INKVERSE_PROJECT_TOKENS` to a JSON object mapping project IDs to one token or an array of tokens. For example: `{"last-ember":"project-token"}`. Project tokens can read and modify only their listed project; creating projects requires the administrator token. The browser asks for the token when needed and keeps it in session storage, not in URLs. Health and static option metadata remain public; all story data and writes are protected when authentication is configured.

Set `INKVERSE_REQUIRE_AUTH=true` or `INKVERSE_PUBLIC=true` to fail startup unless a token is configured. `INKVERSE_ALLOWED_ORIGINS` can list explicitly trusted frontend origins, comma-separated. The default local mode is a single workspace. Account mode adds per-user ownership to the same single-process JSON store; it is not a distributed multi-tenant database. Do not expose an unauthenticated instance to the internet.

GitHub Actions runs dependency installation, typecheck, Node tests, production build, and Playwright regressions on Ubuntu and Windows for pull requests and pushes to `main`, `qa/bug-fixes` or `arena/**`.

## Accounts and privacy

Set `INKVERSE_AUTH_MODE=accounts` to enable registration, login, logout, profiles, roles (Writer, Reader, Both), password recovery, and per-user story ownership. Sessions use HttpOnly, SameSite cookies; passwords use salted scrypt and session/recovery tokens are hashed. The local open workspace remains available when account mode is off. Existing unowned stories stay accessible to workspace administrators; set `INKVERSE_LEGACY_OWNER_EMAIL` before the matching account registers; ownerless stories transfer only after that account's email is verified.

Configure SMTP variables for password recovery email. `INKVERSE_DEV_RECOVERY=true` exposes recovery tokens only in non-production development and is intended solely for local testing. Never enable it publicly.

Account throttling keeps three separate 15-minute budgets: a loose ceiling of 120 account requests per IP, 30 failed logins per IP, and 10 failed logins per email. Successful sign-ins do not consume a failure budget. Behind a reverse proxy, set `INKVERSE_TRUST_PROXY` to the number of trusted hops (for example `1`), `true`, or a comma-separated list of trusted proxy addresses so `req.ip` is the real client; enabling it without a trusted proxy lets clients spoof `X-Forwarded-For` and evade these limits.

## Writing, publishing, and journal

- The writing studio supports debounced autosave, session recovery, revision conflicts, 30-version history, chapter reordering, scenes, rich-text mode, search/replace, focus mode, notes, goals, and PDF/DOCX/EPUB/Markdown/TXT export.
- Only explicitly published chapters from the main storyline are exposed through `/api/reader`. Private and unlisted stories are not listed publicly; unlisted previews require an opaque token. Scheduled chapters stay hidden until their publication time.
- Journals are private-only: daily entries, a calendar, search, moods, personal notes, encrypted image attachments and optional voice-to-text. Every payload is AES-256-GCM encrypted at rest and can additionally be encrypted on the client with a passphrase before it leaves the browser. The optional AI assistant requires saved per-entry consent plus an explicit request, and journal text never enters stories, story memory, character profiles, public search or reader recommendations. See [`docs/PHASE8_PRIVATE_JOURNAL.md`](./docs/PHASE8_PRIVATE_JOURNAL.md).
- Manga and cover generation require a configured image provider. The UI shows setup instructions when unavailable; uploads, layout editing, speech bubbles, and PNG export remain available.
- The Manga studio can build a persisted storyboard from any chapter or scene (`POST /api/novels/:id/manga/storyboard`): panels get camera, expression, pose, and background direction, dialogue is extracted as editable speech-bubble text (never baked into image prompts), unknown secrets are redacted, and panels can be edited, reordered, regenerated, and exported as pages or a vertical webtoon. Styles include Japanese manga, Anime, Manhwa, Webtoon, Western comics, Black and white, Grayscale, and Full colour.
- The Cover designer exports a front cover or a full front + spine + back wrap (2048px) with editable title/author typography and genre palettes.

## Cinematic landing page

The root URL shows the cinematic landing page. The existing workspace remains at `/#overview` and its existing hash routes are unchanged. The hero uses optimized local WebP artwork, a lazy-loaded Three.js scene, a static fallback, reduced-motion support, and intersection-based rendering. The landing demos use fictional data only.

## Deployment and project documentation

- [API documentation](docs/API.md)
- [Advanced AI writer studio (Phase 2)](docs/PHASE2_AI_STUDIO.md)
- [Character lab (Phase 3)](docs/PHASE3_CHARACTER_LAB.md)
- [World builder and story intelligence (Phase 4)](docs/PHASE4_WORLD_BUILDER.md)
- [AI image generation studio (Phase 5)](docs/PHASE5_IMAGE_STUDIO.md)
- [Manga studio (Phase 6)](docs/PHASE6_MANGA_STUDIO.md)
- [Reader universe and publishing (Phase 7)](docs/PHASE7_READER_UNIVERSE.md)
- [Advanced AI intelligence (Phase 9)](docs/PHASE9_ADVANCED_AI_INTELLIGENCE.md)
- [Phase 10 QA and production release report](docs/PHASE10_RELEASE_REPORT.md)
- [Installation guide](docs/INSTALLATION.md)
- [Deployment and Docker](docs/DEPLOYMENT.md)
- [Vercel: frontend + Express API Function deployment](docs/VERCEL_DEPLOYMENT.md)
- [Production deployment (Caddy, TLS, Compose)](docs/PRODUCTION_DEPLOYMENT.md)
- [Backup and recovery runbook](docs/BACKUP_RECOVERY.md)
- [Local AI setup (Ollama, ComfyUI)](docs/LOCAL_AI.md)
- [Data migrations](docs/MIGRATIONS.md)
- [Contributing](CONTRIBUTING.md)
- [Code of conduct](CODE_OF_CONDUCT.md)
- [Security policy](SECURITY.md)
- [Human-perspective UI/UX audit](HUMAN_UX_AUDIT.md)

By default data persists to the atomic JSON store (`data/store.json`, schema v11, with `.bak` backups). Journal payloads are encrypted with `INKVERSE_JOURNAL_KEY` (or the generated `data/.journal-key`); back up that key separately and never commit it. Set `DATABASE_URL` to use PostgreSQL instead: numbered SQL migrations in `server/db/migrations/` run idempotently on startup (`npm run db:migrate` runs them manually), the store document is kept in `inkverse_store` (jsonb) with relational identity tables (`users`, `sessions`, `password_resets`, `novels`, `journal_entries`, `reading_progress`), and saves are written through with debounced upserts while the JSON file remains a local mirror. `compose.yaml` includes a health-checked PostgreSQL service wired to the app via `DATABASE_URL`. See `DATABASE_SCHEMA.md` and `docs/MIGRATIONS.md` for schema details and remaining limitations.
