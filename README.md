# Inkverse AI

An interconnected creative workspace for fictional worldbuilding, character psychology, knowledge-aware writing, and alternative storylines.

## Run locally

Requires Node.js 22 or newer.

```bash
npm install
npm run dev
```

Open `http://localhost:5173`. The Express API and Vite client run on the same port. The server binds to `0.0.0.0` and accepts preview hosts. Set `PORT` to use another port.

```bash
npm run typecheck
npm test
npm run build
npm start

# Optional browser smoke test (with the dev server running)
npm run test:ui
```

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

Keys stay on the server and are never sent to the browser. If the provider is unavailable, the app falls back to the local engine. The quality score is a transparent heuristic, not a guarantee of literary quality.

## Safety and approval

- AI-generated relationships are suggestions until a writer approves them.
- Roleplay conversations never automatically change canon.
- Generated scenes are drafts until explicitly approved and saved.
- Branches never overwrite the main storyline without explicit promotion; the previous main branch is retained as a backup.
- Uploaded images are limited to 2 MB and local image data; HTML is not accepted as an asset.
- All user-provided text is rendered as text, not HTML.

## Architecture

- React + TypeScript + Vite frontend, with Lucide icons and locally bundled fonts.
- Express API and atomic JSON persistence.
- Shared story model: all tools operate on the same branch-scoped entities, relationships, secrets, chapters, timeline, and memory.
- Optional OpenAI-compatible provider behind the server; local engine fallback.

The project is a single-workspace application. Add authentication and a multi-user database before exposing it as a public multi-tenant service.
