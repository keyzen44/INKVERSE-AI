# INKVERSE-AI — Architecture

A single-process creative-writing platform: an Express API server (`server/`)
serves both the JSON API and the built React client (`src/` → `dist/`). There
is no separate frontend server in production; Vite is only the dev/build tool.

```
Browser (React SPA, code-split pages)
  │  fetch /api/* (cookie session or API token)          EventSource /api/rooms/:id/events (SSE)
  ▼                                                      ▼
Express app ── security gate ── route() wrapper ── validateRequest ── domain handler ── store.save()
     │                │                │
     │                │                └─ server/validation.js (strict per-route schemas)
     │                └─ server/security.js (identity, owner gates, rate limits)
     └─ server/store.js (JSON document store, schema v7) · optional Postgres mirror (server/db/)
```

## Repository layout

| Path | Contents |
| --- | --- |
| `src/` | React + TypeScript client. One lazy page module per feature area (`Writing.tsx`, `WorldBuilder.tsx`, `Rooms.tsx`, …), shared shell in `App.tsx`/`context.tsx`, API client in `api.ts`, design system in `ui.tsx` + `styles.css`/`workspace.css`/`extensions.css`. Three.js scenes: `Graph3D.tsx`, `HeroScene.tsx`, `Timeline3D.tsx`, `figure3d.ts`. |
| `server/` | Express server. `index.js` wires everything; domain modules attach route groups (`attachX(app, store)` pattern): `intelligence.js`, `studio3d.js`, `consistency-lock.js`, `animatic.js`, `rooms.js`, `companion.js`, `community.js`, `monetization.js`, `accounts.js`, `reader.js`, `manga.js`, `memory.js`, `branches.js`, `characters.js`, `visuals.js`, `journal.js`, `graph.js`, `consistency.js`, `jobs.js`. Cross-cutting: `security.js`, `validation.js`, `providers.js`, `engine.js` (local story engine), `storage.js`, `store.js`, `postgres.js`. |
| `server/db/migrations/` | PostgreSQL migrations 001–006 (see `DATABASE_SCHEMA.md`). |
| `tests/` | `node:test` suites that boot the real server on ephemeral ports against temp data files. |
| `scripts/` | `browser.mjs` (Playwright launcher), `interactions.mjs` (UI interaction checks), `smoke.mjs`. |

## Request lifecycle

1. **Security gate** (`server/security.js`): resolves identity (session cookie
   in accounts mode, `INKVERSE_API_TOKEN`, or per-project tokens), rate-limits,
   and owner-gates `/api/novels/:id/*` to the novel's owner (404 for outsiders,
   so existence is not leaked). Public reader routes are available to guests.
2. **`route()` wrapper** (per module): calls `validateRequest` then the handler;
   errors become `{ error }` JSON with the right status.
3. **Validation** (`server/validation.js`): every mutating route has a schema.
   Unknown fields are rejected, strings are length/control-char checked,
   numbers range-checked, cross-references (entities, chapters, branches)
   resolved before the handler runs. `branchId` handling is centralised here.
4. **Handler**: reads/mutates the in-memory document store, then
   `touch(novel)` + `store.save()` persists. Mutations go through the store so
   the optional Postgres mirror stays in sync.

## Data model in one paragraph

The store is a single JSON document (`{ schemaVersion: 7, novels, accounts,
sessions, … }`). Each novel owns branches; each branch owns a `data` object
with chapters, entities, relationships, secrets, events, memories, assets, a
plot board, manga projects, etc. Novel-level (branch-independent) collections
hold worlds3d, scenes3d, character designs, rooms, character locks and
publication settings. See `DATABASE_SCHEMA.md` for the full picture and the
Postgres mirror tables. File uploads go through `storage.js` (local disk or
S3-compatible) behind an owner-private file API.

## Realtime

Writing-room presence and room events stream over **SSE**
(`GET /api/rooms/:roomId/events`) with a polling fallback in the client — no
WebSocket dependency. Presence is a 45-second TTL heartbeat map.

## AI providers

All generation goes through `server/providers.js` (text: OpenAI-compatible,
Ollama, or the built-in deterministic local engine; images: OpenAI-compatible
or ComfyUI). Credentials stay server-side; `"auto"` prefers an explicitly
configured remote provider and falls back to local-only providers, so the app
always runs offline. See `AI_PROVIDERS.md`.

## Frontend notes

- Pages are code-split by route; the 3D graph and studio pages load Three.js
  chunks on demand.
- `prefers-reduced-motion` is honoured globally (CSS kills animation/
  transition) and in every continuous Three.js loop (Graph3D, HeroScene,
  Timeline3D, WorldBuilder render on demand instead of animating).
- The animatic player renders video export **client-side** (canvas +
  MediaRecorder → WebM); there is no server render farm.

## Testing

- `npm test` — server suites (phase 1–3 features, engine, upgrade/migration,
  hardening) against temp stores; embedded PGlite covers the Postgres mirror
  schema locally.
- `npm run test:ui` — Playwright smoke + accessibility + scripted interaction
  checks (`scripts/interactions.mjs`) against the production build.
- `npm run typecheck` / `npm run build` — `tsc` and Vite production build.

## Known operational limits (honest PARTIALs)

Server-class PostgreSQL, live S3 and live SMTP are operator-provided; the
sandbox-verified paths are the JSON store, local/PGlite storage, and the local
AI providers. Monetisation is disabled by design until a payment provider and
legal/tax confirmation are configured (sandbox intents only for testing).

## 3D rendering performance (Phase A)

All WebGL scenes (story graph, hero, character studio, world builder, scene
composer, relationship network, 3D timeline) share `src/perf3d.ts`:

- **Capability probe** — WebGL2/WebGL1 presence is real (a disposable probe
  context measures max texture size and detects software renderers such as
  SwiftShader/llvmpipe). WebGPU presence is *detected and reported* in
  Account settings; rendering stays on Three.js `WebGLRenderer` (WebGL2) for
  maximum compatibility — no WebGPU renderer dependency yet.
- **Profiles** — LOW/MEDIUM/HIGH budgets (pixel-ratio cap 1 / 1.5 / 2, shadow
  policy, hero particle count). `auto` derives a profile from hardware
  signals (mobile + low cores/RAM or software renderer → LOW; capable desktop
  → HIGH; otherwise MEDIUM). Account → "3D rendering quality" persists the
  choice in `localStorage` (`inkverse.3d.profile`); scenes read it on mount.
- **Context loss** — `watchContextLoss` prevents the default on
  `webglcontextlost` (allowing browser restore), shows a `.webgl-lost-overlay`
  explaining the pause, and Three re-initialises on restore. Graph3D keeps
  its own handler that falls back to the 2D graph.
- **Asset pipeline** — GLTF/GLB loading (Character Studio) uses Three's
  bundled `GLTFLoader` as a lazy chunk with Meshopt and Draco decoders.
  Phase B persists models to the character library (see below).
- **Idle cost** — scenes render on demand or via requestAnimationFrame
  (browsers pause RAF in hidden tabs); Graph3D/HeroScene also pause via
  IntersectionObserver. Writing and the 2D graph never depend on WebGL.

## 3D experience Phase B: persistent models and studio upgrades

- **Character model library** (`server/studio3d.js`): `POST/GET/DELETE
  /api/novels/:id/characters/:characterId/design/model`. Uploads are raw
  bytes (the one route exempt from the JSON-only guard and the 3 MB JSON
  limit; `express.raw` capped at 26 MB), validated by magic bytes and glTF
  2.0 header integrity, capped at 25 MB, and rejected if a `.gltf`
  references external (non-`data:`) resources. Bytes go to the existing
  object-storage abstraction (`server/storage.js`, local dir or S3) under a
  novel-scoped key; the design record keeps only public metadata
  (name/format/size/uploadedAt) — storage keys never leave the server.
  Downloads stream back through the same authenticated, novel-scoped route
  with `private` caching and a sandbox CSP. Design PUTs preserve the saved
  model; replacement deletes the old object. Character Studio auto-loads
  the saved model, offers camera view presets (front/profile/¾/top) and an
  animation-clip picker; Draco decoder files are served from `/draco/`.
- **World Builder:** object duplication (inspector), 0.5 m snap toggle for
  3D dragging, layout export/import as JSON through the existing validated
  `PUT .../layout` (settings included). Fixed a latent bug where saving an
  object with no colour sent `color: null` to a non-nullable validator.
- **Relationship Network:** name search (dims non-matches in 3D, filters
  chips), relationship-status filter chips (also filters the bond editor),
  and a name-label toggle. Chapter scrubber (history) already existed.
- **Scene Composer:** per-element visibility (cast + props, persisted via
  the scene cleaners as `hidden`), prop rotation control, and scene
  duplication (POST copy keeping chapter/manga-project links).

## 3D experience Phase C: writing workspace, timeline modes, landing resilience

- **Writing studio** (`src/Writing.tsx`): the right tools panel is now a
  resizable split — drag handle (pointer + arrow keys, `role="separator"`
  with aria-valuenow/min/max) driving a `--writing-panel-w` grid variable,
  persisted in `localStorage` (240–480px, hidden ≤1050px where panels stack
  full-width). Shortcuts: Ctrl/⌘+S saves immediately through the existing
  save queue; Ctrl/⌘+Shift+F toggles distraction-free focus mode (Esc
  exits); both documented in the Help modal. The save status now shows the
  last-saved time. Autosave (1.2s debounce + queue + session drafts +
  beforeunload guard) already existed and is unchanged; the writing path
  touches no WebGL — the optional 3D Context tab loads lazily on demand.
- **Story timeline** (`src/Timeline3D.tsx`): persisted 2D-list/3D-ribbon
  mode toggle. 2D mode unmounts the WebGL scene entirely (no hidden canvas
  cost) and keeps the selectable chapter-ordered event list + detail
  panel; when WebGL is unavailable the toggle forces 2D and disables the
  3D option. The separate classic Timeline page remains as before.
- **Landing hero**: already resilient by construction (lazy HeroScene
  inside ErrorBoundary, static hero image beneath the transparent WebGL
  book, plain-button navigation, profile-capped pixels/particles,
  IntersectionObserver + scroll pause, reduced-motion stills). Phase C
  verified it end-to-end with WebGL forcibly broken (canvas `getContext`
  stubbed to null in a fresh browser context): heading renders, fallback
  image shows, and the CTA navigates into the workspace.


## Phase D — Hardening: profiling, visibility gating, compatibility, security

- **Profiling harness** (`scripts/perf-profile.mjs`): spawns the production server on an isolated store and drives the real UI in headless Chromium, reporting canvas-ready latency and sustained FPS per 3D surface plus writing-autosave settle time. Sandbox GPU is SwiftShader (software), so numbers are a floor for relative comparison. Indicative results: landing hero ~3.1 s ready (includes the full app boot + lazy chunks) at 61 fps; story graph ~1.0 s / 47 fps; character studio ~0.35 s / 30–33 fps; world builder ~0.18–0.2 s / 29–49 fps; timeline ribbon ~0.17–0.18 s / 42–49 fps; writing autosave settles in ~1.25 s (1.2 s debounce + round trip), as designed. Bundle impact stays bounded: three-core 106.2 kB gzip, three-renderer 93.6 kB gzip, GLTFLoader/DRACOLoader lazy (14.1/3.1 kB gzip); initial route JS is 67.8 kB gzip.
- **Visibility-gated render loops**: `watchVisibility()` in `src/perf3d.ts` (IntersectionObserver) pauses `renderer.render()` in CharacterStudio, SceneComposer, RelationshipNet, Timeline3D and WorldBuilder while the canvas is off-screen; the RAF still schedules so returning to view resumes immediately, and CharacterStudio drains the animation clock while hidden so no delta spike hits the mixer on re-show. HeroScene/Graph3D already had IO/scroll pausing.
- **Compatibility fallbacks proven in a WebGL-less browser**: with `getContext('webgl*')` stubbed to null, the story graph renders its interactive 2D SVG (`role="group"`, `aria-label="Interactive story knowledge graph"`), Timeline3D forces the 2D list mode with the 3D-ribbon button disabled, and the landing page shows the static hero image with working CTAs. Mobile (390×844, touch): landing navigation opens, no horizontal overflow, writing studio loads. Reduced motion: landing hides the WebGL layer by design (`display:none` under `prefers-reduced-motion: reduce`) and shows the static image; Timeline3D renders demand-driven.
- **Security suite** (`tests/phaseD.test.js`): anonymous requests get 401 across `/novels` and model endpoints; cross-user read/write/upload attempts get 404 (existence not leaked); a character ID from another novel is not addressable; script payloads disguised as `.glb`/`.gltf` fail magic-byte validation (400); `javascript:` URIs in `.gltf` images are rejected as external references; path-traversal filenames are reduced to a basename (`../../etc/passwd.glb` → `passwd.glb`); model downloads carry `Content-Security-Policy: sandbox` and `Cache-Control: private` with byte-identical round-trip; the `/api` JSON-only guard still returns 415 for non-JSON bodies (model route remains the single raw exception).
- **Full regression**: `npm test` 106/106; `npm run test:ui` exit 0 — 58/58 interaction checks plus 120-route axe scans, no page errors, no WebGL warnings. Typecheck clean. Performance numbers are SwiftShader-relative; real-device GPU/browser-matrix verification remains an operator task because the sandbox has no hardware GPU or device farm, and no FPS numbers are claimed for end-user devices.


## Advanced 3D Evolution (Phases 1–6, master prompt)

- **Phase 1 audit** (`3D_EVOLUTION_AUDIT.md`): gap matrix vs the master prompt; verdict — terrain, rigs, gizmos, camera modes/timeline and a generic asset system were genuinely missing; no new npm dependencies required (Three 0.188 addons cover TransformControls, PointerLockControls, Sky/Water-class effects, postprocessing).
- **Shared scene-kit** (`src/sceneKit.ts`): `createStudioRenderer` (ACES/sRGB/quality shadows/DPR caps), `disposeObjectTree` (deduplicated from three studios, includes `root.clear()`), `tweenCameraTo`, material-finish presets. World/Character/Scene studios migrated.
- **Phase 2 — World Builder**: 33×33 terrain heightfield (quantised 0.05 m steps, comma-encoded in `settings.terrain`, validated server-side: exactly 1089 values), vertex-colour terrain painting (5 palettes), Raise/Lower/Smooth/Flatten/Paint brushes with size+strength integrated into existing undo snapshots, terrain reset, biome presets (Highlands/Desert/Snowfield/Coast/Forest vale) that stage paint+settings, time-of-day sun with animated day/night cycle, weather (rain/snow Points, budget-gated), wind, drifting clouds, fog density by weather. Objects sit on sampled terrain height.
- **Phase 5 — Interaction** (implemented with Phases 2/4): TransformControls gizmo (translate/rotate/scale, local/world space, snap) in World Builder and for Scene props; BoxHelper selection outlines; Shift-click multi-select with batch duplicate/delete; hierarchy chips; Delete-key + arrow-key nudging; focus-camera tween; Scene prop ground-drag and click-to-focus figures.
- **Phase 3 — Character Creator**: head-size/breadth proportions, material finishes, named joint pivots on the procedural figure (`figure.userData.joints`), joint-map pose overrides (8 sliders, degrees) saved in the design, two-bone IK solver (`solveTwoBoneIK`) driving the procedural right arm from an IK target, rig report (procedural joints or imported skeleton bone/skinned/clip counts with no-skeleton warning), full animation transport for imported clips (play/pause/stop, speed, loop, timeline scrub, crossfade on clip switch), procedural motions (idle/wave/walk), and cross-character design presets (`/character-presets`).
- **Phase 4 — Scene Composer**: camera modes (orbit, orthographic, first-person via PointerLockControls + WASD, third-person follow, cinematic drift), FOV control, keyframed shot timeline (add/apply/reorder/duplicate/delete shots, play/pause/scrub with interpolated azimuth/elevation/distance/FOV/focus), lighting rig per scene (key/fill/rim/spotlight intensities, exposure, colour grades) persisted server-side. Depth-of-field post-processing remains not implemented (see honest-status note in CHANGELOG).
- **Phase 6 — Asset/material system**: per-novel asset library (`/assets3d`): categorised GLB/glTF uploads through the hardened validation/storage path (magic bytes, traversal-safe names, no key leakage), material-preset records, authenticated byte-identical downloads (`sandbox` CSP), auto-captured JPEG thumbnails from the live preview, apply-model-to-character reuse, delete lifecycle with cross-user 404 isolation (tests/evolution.test.js). Material finishes also apply to world objects and scene props.
- **Verification**: `tests/evolution.test.js` (4 suites) covers terrain validation, design sanitisation/presets, scene shots/rig, and asset security; browser interactions extended (terrain brush, gizmo modes, biome staging, rig/IK, orthographic mode, shot scrub, material save, model upload+preview). Full regression results recorded in CHANGELOG.
