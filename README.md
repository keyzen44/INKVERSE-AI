# Inkverse AI

An interconnected creative workspace for fictional worldbuilding, character psychology, knowledge-aware writing, and alternative storylines.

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

# Isolated Playwright smoke/regression test (starts its own server)
npm run test:ui
```

The browser test uses a temporary store and does not modify your workspace. It starts production when `dist/index.html` exists, otherwise development; set `INKVERSE_UI_MODE=development` to override. Set `INKVERSE_URL` to test an existing server (destructive graph tests are skipped). Linux can use the bundled Chromium; on Windows/macOS run `npx playwright install chromium` once, or set `INKVERSE_BROWSER_EXECUTABLE`.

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
- **Secrets:** a visual knowledge matrix tracks knows, suspects, misunderstands, does not know, and has evidence; planned/actual revelations and consequences are editable.
- **Roleplay lab:** five exploratory modes, context-aware replies, Save to Character Notes, and explicit Make Canon actions.
- **Writing studio:** eight-stage pipeline, 15 writing modes plus custom direction, eight adjustable controls, structured scene plans, continuity checks, and writer-approved drafts.
- **Branches:** isolated timelines, states, secrets, chapters, and memory; compare, merge selected ideas, archive/restore, and promote with an archived backup of the original.
- **World bible and visuals:** connected locations, objects, organizations, rules, abilities, mysteries, plot threads, and image assets.

The included **The Last Ember** project is fictional sample data. Create a new story from the workspace switcher to start with an empty graph. Data is persisted atomically to `data/store.json`; set `INKVERSE_DATA_FILE` to use another path. The data directory is ignored by Git. Export a complete story from Workspace settings.

## AI provider

No API key is required to explore the app. The built-in local engine uses established story context, character knowledge, and deterministic narrative templates; the UI labels it **Local engine**. For model-generated prose and roleplay, set the following environment variables on the server:

```bash
OPENAI_API_KEY=your-server-side-key
OPENAI_MODEL=gpt-4o-mini
# Optional: an OpenAI-compatible base URL
OPENAI_BASE_URL=https://api.openai.com/v1
```

Keys stay on the server and are never sent to the browser. If the provider is unavailable, the app falls back to the local engine. The quality score is a transparent heuristic, not a guarantee of literary quality. AI requests have per-client and global concurrency limits, a request window, duplicate protection, and a provider timeout; see `.env.example` for configuration.

## Safety and approval

- AI-generated relationships are suggestions until a writer approves them.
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

## Access control

Local development remains open by default. For a shared or public deployment, set `INKVERSE_API_TOKEN` to a workspace administrator token, or set `INKVERSE_PROJECT_TOKENS` to a JSON object mapping project IDs to one token or an array of tokens. For example: `{"last-ember":"project-token"}`. Project tokens can read and modify only their listed project; creating projects requires the administrator token. The browser asks for the token when needed and keeps it in session storage, not in URLs. Health and static option metadata remain public; all story data and writes are protected when authentication is configured.

Set `INKVERSE_REQUIRE_AUTH=true` or `INKVERSE_PUBLIC=true` to fail startup unless a token is configured. `INKVERSE_ALLOWED_ORIGINS` can list explicitly trusted frontend origins, comma-separated. The application is still a single-workspace JSON store, not a multi-user account service; use a database and per-user accounts before offering a public multi-tenant product. Do not expose an unauthenticated instance to the internet.

GitHub Actions runs dependency installation, typecheck, Node tests, production build, and Playwright regressions on Ubuntu and Windows for pull requests and pushes to `qa/bug-fixes` or `arena/**`.
