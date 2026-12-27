# Phase 6 — Manga Studio

A complete prose-to-manga workspace: choose a chapter, scene or selected
paragraphs, preview a panel-by-panel analysis, create an editable storyboard,
illustrate it through the Phase 5 image engine with character consistency,
compose speech/thought/narration/SFX separately from the art, reorder and
resize panels, and export paged manga, PDF or a vertical webtoon.

Nothing is applied automatically. Analysis is a preview until the author
presses **Create storyboard**; panel text is saved per panel; illustration,
regeneration, settings, publishing and export are explicit actions.

- UI: `src/MangaStudio.tsx` + `src/mangastudio.css`, sidebar **Manga studio**
  (`#mangaStudio`).
- Server: `server/manga-studio.js` (analysis, projects, panels, image
  integration, publication). The legacy deterministic `/api/novels/:id/manga/*`
  routes and `src/VisualStudio.tsx` stay intact.
- Storage: projects live in `branch.data.mangaProjects`, alongside legacy
  storyboards, so the existing reader, discovery and `publicManga` projections
  keep working. No migration is required.
- Tests: `tests/manga-studio.test.js` (19 tests) and
  `scripts/manga-studio-ui.mjs` (Playwright, real exports, axe at 1440 px and
  390 px).

## 1. Story-to-manga conversion

`GET /api/novels/:id/manga-studio/sources` returns chapters with numbered
paragraph previews, scenes with their own paragraphs, the six art styles,
reading formats, page layouts, directions and bubble kinds.

`POST …/manga-studio/analyze` and `POST …/manga-studio/projects` accept one of
three source shapes:

| Source | Body | Notes |
| --- | --- | --- |
| Entire chapter | `chapterId` | All prose in the chapter |
| Individual scene | `sceneId` | The scene's content and title |
| Selected paragraphs | `selectedParagraphs: [1, 3, 5]` or `paragraphStart` / `paragraphEnd` | 1-based, inclusive; arbitrary paragraph ranges keep their original order |
| Free text | `text` | Used by API clients and tests |

The local analyser splits the source into sentences, allocates them across up
to `maxPanels` (1–24) beats without dropping the ending, and derives:

- scene summary, mood, setting, cast and word count;
- a visual description, action beat, camera angle and background per panel;
- facial expression and body pose;
- character positions (`left foreground`, `centre midground`, `right
  background`) with canonical appearance and Phase 5 locks;
- speech, thought, narration and SFX bubbles;
- a panel prompt that explicitly excludes text, lettering and bubbles.

`mode: auto|ai|local` controls the provider. `auto` asks the configured text
provider and falls back to the deterministic analyser if it is unavailable;
`local` never calls a provider. Provider output is validated and merged
field-by-field with the deterministic storyboard, and failures are reported in
`analysis.notes` with `analysis.engine = 'local-fallback'`.

Secrets are redacted per panel with `redactSecretText`; a secret a panel's cast
does not know never reaches a prompt or the source excerpt.

## 2. Storyboard and panel editor

Projects record source scope, style, format, page layout, reading direction,
page background, analysis, consistency references and panels.

Each panel exposes editable:

- panel number / order, width (20–100% of the page) and height (120–1200 px);
- visual description, action sequence, camera angle, expression, pose and
  background;
- character references and their saved visual locks;
- speech, thought, narration and SFX bubbles with kind, speaker, text and
  bubble position;
- generated artwork, prompt, seed, provider, dimensions and consistency
  metadata.

Editing a panel recomposes its prompt from the current fields, so changing the
background or cast is reflected in the next illustration. Speech text is never
included in the image prompt.

The editor supports drag-and-drop reordering, keyboard-accessible move
up/down buttons, add-after, delete, and individual regeneration (rotates camera,
expression and pose and can re-illustrate in the same request).

Page composition is live: auto layout follows each panel's width/height, and
1/2/3/4/6/9 panel presets are available for export.

## 3. Illustration and visual consistency

`POST …/panels/:panelId/illustrate` calls the Phase 5 engine
(`generateImageForStory`) with the same provider resolution as the image
studio: ComfyUI, an OpenAI-compatible image endpoint, or the built-in renderer.
No provider is hardcoded.

Character consistency comes from:

1. the canonical character description;
2. `character.imageLock.attributes` (face, hair, eyes, skin, build, age, outfit,
   scars, accessories, palette), resolved again at illustration time so a lock
   added after storyboard creation still applies;
3. reference images from `imageLock.referenceAssetIds` (assets or images),
   passed to the provider and recorded with their palette.

Every illustrated panel records a `consistency` object with project/panel ids,
style, character names, locked attributes, reference names/ids and a prompt
hash. Local **Black-and-white manga** artwork is post-processed to grayscale
with the PNG codec; every other style stays in colour.

Panel artwork is stored as a story image asset (`kind: 'panel'`) and counted
against the same storage quota as covers, character art and scenes.

## 4. Art styles

The six presets are:

| Style | Tone | Local rendering |
| --- | --- | --- |
| Black-and-white manga | Ink lines, screentone, high contrast | Monochrome post-process |
| Full-colour manga | Clean ink + cel shading | Full colour |
| Anime | Expressive key-visual lighting | Full colour |
| Webtoon | Soft gradients, modern linework | Full colour |
| Graphic novel | Painterly ink wash, muted palette | Full colour |
| Chibi | Playful proportions, bright palette | Full colour |

Changing a project's style refreshes every panel prompt. Legacy names
(`Japanese manga`, `Black and white`, `Full colour`, `Manhwa`, `Western comics`)
map to the closest Phase 6 preset for import compatibility.

## 5. Export

The editor composes text and artwork on a canvas at export time:

| Format | Output |
| --- | --- |
| PDF | Multi-page PDF, one page per layout group |
| PNG | A single PNG page, or a ZIP of numbered pages |
| JPEG | A single JPEG page, or a ZIP of numbered pages |
| Vertical webtoon | One continuous strip (900 px base width) |

Quality is 1× (standard), 1.5× (high) or 2× (print). Auto layout paginates by
panel width and height; numeric page layouts use the 1/2/3/4/6/9 presets.
Speech bubbles, narration boxes and SFX are drawn by the exporter from the
editable bubble data — never by the image model. Images are cover-fit into
their cells; PNG/JPEG/PDF dimensions are asserted in the UI test.

## 6. Persistence, branches and publishing

Projects are stored per story branch and survive restarts. The project list is
author-scoped; another account receives 404 for reads and writes.

`POST …/projects/:projectId/publish { published, synopsis?, readingDirection? }`:

- requires at least one illustrated panel;
- requires the story itself to be public or unlisted;
- marks panel files public on publish and private again on unpublish;
- exposes the chapter through the existing `/api/reader/:id/manga` surfaces,
  with prompts, character appearances, source prose and other authoring fields
  stripped by `publicManga`.

The public file route (`GET /api/files/:id`) now attaches a session when one
exists but no longer requires authentication for public files, so published
manga artwork renders for anonymous readers while private files stay
owner-only.

## 7. Verification

- `tests/manga-studio.test.js`: pure analysis, six styles, paragraph selection,
  secret redaction, provider enrichment/fallback, sources, analysis preview,
  project lifecycle, panel editing/validation, add/reorder/delete, illustration
  with references, grayscale output, regeneration, restart persistence,
  publication, anonymous file access, reader projections and isolation.
- `scripts/manga-studio-ui.mjs`: builds from selected paragraphs, previews
  analysis, creates a storyboard, edits fields/dimensions/bubbles/cast, saves,
  drag-reorders, adds a panel, illustrates, regenerates, exports and validates
  PNG/JPEG/PDF/webtoon files, reloads for persistence, scans axe and checks
  horizontal overflow at 390 px.
