# Phase 5 — AI Image Generation Studio

A provider-agnostic image studio for everything visual in a story: cover
concepts, character art (portraits, full-body, sheets, expressions, clothing,
poses), scene illustrations drawn from chapters, uploads, and derived edits
(variations, background changes, crops, resizes). Generation runs as a
background job with progress, cancellation and retries; every image is stored
with a story, can be edited later, and keeps its prompt, seed, provider and
reference images.

Artwork never contains text. The book title and author are **typography
metadata** that can be edited independently from the image and are composed by
the reader/export surfaces, not by the image model.

- UI: `src/ImageStudio.tsx` + `src/imagestudio.css`, sidebar **Image studio**
  (`#imageStudio`). Five tabs: Cover concepts, Character art, Scene
  illustrations, Library & editing, Providers & storage.
- Server: `server/image-studio.js` (routes, jobs, storage, editing),
  `server/image-providers.js` (adapters + workflow compiler),
  `server/image-local.js` (built-in offline renderer),
  `server/image-codec.js` (PNG encode/decode/crop/resize/palette).
- Tests: `tests/image-studio.test.js` (12 tests) and `scripts/image-ui.mjs`
  (Playwright + axe at 1440 px and 390 px).

## 1. Providers are configuration, never hardcoded

`resolveImageProvider(settings, env)` picks the engine for each job:

| Order (`provider: auto`) | Engine | Configuration |
| --- | --- | --- |
| 1 | **ComfyUI** (self-hosted) | `comfyui.baseUrl` (or `COMFYUI_BASE_URL`), checkpoint, workflow JSON, negative, steps, cfg, sampler, denoise |
| 2 | **OpenAI-compatible images** | `OPENAI_API_KEY` + `OPENAI_IMAGE_MODEL` / `OPENAI_IMAGE_BASE_URL` (or `openai.model` / `openai.baseUrl`) |
| 3 | **Built-in renderer** | always available, dependency-free, offline |

An explicitly chosen provider that has no connection details falls back to the
built-in renderer instead of dead-ending jobs (the status shows which provider
is actually active). `mode: 'local'` is fully deterministic for a given seed,
so generation, storage and editing are testable without any model.

### Editable ComfyUI workflows

`PUT /api/images/settings` stores a JSON workflow template per account. The
compiler substitutes typed placeholders and validates node shape before a job
starts:

- string placeholders: `{{prompt}}`, `{{negative}}`, `{{checkpoint}}`,
  `{{sampler}}`, `{{image}}`
- numeric placeholders: `{{width}}`, `{{height}}`, `{{seed}}`, `{{steps}}`,
  `{{cfg}}`, `{{denoise}}`

Strings are JSON-escaped; numbers are emitted unquoted. A template that
contains `LoadImage` receives the first reference image through ComfyUI's
`/upload/image`; otherwise reference colours are folded into the prompt and
palette. Leaving the workflow empty uses the built-in txt2img graph.

## 2. Cover generator

`POST /api/novels/:id/images/cover` takes title, author, genre, synopsis, main
character, environment, art style, colour palette, mood, size and a concept
count (1–4). Each concept gets its own seed and its own stored image, so the
author compares real alternatives. The response returns a **job** immediately;
`GET …/images/jobs/:jobId` reports progress and image ids.

The prompt is composed from every field and always ends with an instruction to
leave the upper third clear for typography and to include no text, letters,
titles, author names, watermarks or logos.

## 3. Character art and visual consistency

`POST /api/novels/:id/images/character` supports `view`:
`portrait`, `full-body`, `sheet`, `expressions`, `clothing`, `pose`, plus
outfit, expression, pose, art style, palette, mood, size and count.

Consistency comes from three layers:

1. **Canonical description** — the character's profile/description is injected
   into the prompt.
2. **Locked attributes** — `PUT /api/novels/:id/characters/:characterId/image-lock`
   stores `attributes` (`face`, `hair`, `eyes`, `skin`, `build`, `age`,
   `outfit`, `scars`, `accessories`, `palette`), `referenceAssetIds` and notes.
   Locks apply to every later render and are merged with per-request locks.
3. **Reference images** — assets or uploaded/generated images are resolved to
   bytes; ComfyUI receives the first through `LoadImage`, other engines get
   their palette extracted by the PNG codec.

Every character image records a `consistency` object (`entityId`,
`characterName`, `locked`, `references`, `promptHash`) and `referenceNames`, so
an image can be audited and reproduced. Reference images are also uploadable
from the character panel (`referenceFor`).

## 4. Scenes from the manuscript

`POST /api/novels/:id/images/scene` accepts a chapter id (the chapter text
becomes the scene brief), extra scene text, location, characters present, art
style, palette, mood and size. Selected characters contribute their canonical
descriptions; the location contributes its name and description. Nothing in
an unpublished chapter is exposed in a reader payload.

## 5. Editing, regeneration and asset management

Every editing action creates a **new derived image**; originals are never
overwritten:

| Action | Endpoint | Notes |
| --- | --- | --- |
| Regenerate | `POST …/images/:imageId/regenerate` | new seed, optional prompt override |
| Variations | `POST …/images/:imageId/variations` | 1–4 images, `strength` recorded |
| Background change | `POST …/images/:imageId/background` | new environment; ComfyUI workflow uses img2img when it loads an image, other providers re-render |
| Crop | `POST …/images/:imageId/crop` | PNG pixels cropped server-side, bounds validated |
| Resize | `POST …/images/:imageId/resize` | bilinear, `cover`/`contain`, 32–4096 px |
| Upload | `POST …/images/upload` | PNG/JPEG/WebP data URL, magic-byte verified, ≤8 MB |
| Metadata | `PATCH …/images/:imageId` | name, tags, star, entity link, typography |
| Delete | `DELETE …/images/:imageId` | removes the stored file too |
| Apply cover | `POST …/images/:imageId/apply-cover` | marks the file public, creates a Cover asset and sets `novel.cover` |
| Apply asset | `POST …/images/:imageId/apply-asset` | Cover / Character portrait / Reference, optional entity link |

Derived images carry `parentId`, `rootId` and `editMode`. The library filters
by kind or starred, and every image exposes its recipe, prompt, negative,
seed, provider, model and dimensions.

### Typography

Images carry `typography: { title, author, visible, font, position, colour }`.
`PATCH …/images/:imageId` edits it; applying a cover copies it onto the Cover
asset and the story cover. The artwork file is never re-rendered, so the same
image can be re-titled or re-authored at any time. Reader/export surfaces
compose the text themselves.

## 6. Jobs, retries and cancellation

Generation requests return `202 { job }` and run through an in-process queue
(`INKVERSE_IMAGE_CONCURRENCY`, default 2). Job states: `queued` → `running` →
`succeeded` | `failed` | `cancelled`.

- progress advances per image (15% prepared → 95% stored → 100% done)
- failures carry a `code` and an actionable message; retryable failures are
  retried automatically up to the per-request/persisted retry count
- `POST …/images/jobs/:jobId/cancel` aborts the provider request (ComfyUI is
  sent `POST /interrupt`), removes queued jobs, and marks the job cancelled
- `POST …/images/jobs/:jobId/retry` re-queues failed or cancelled jobs
- jobs interrupted by a server restart are marked failed with `interrupted`
  so authors can retry them instead of waiting forever

ComfyUI polling is bounded by `INKVERSE_IMAGE_POLL_ATTEMPTS` (60) and
`INKVERSE_IMAGE_POLL_INTERVAL_MS` (1500).

## 7. Storage

Generated bytes go through the existing storage backend (`local` disk or S3)
and are served by `GET /api/files/:id`. Each image has a `files` record, a
per-account storage key and a private/public flag (only an applied cover is
public).

- quota: `INKVERSE_IMAGE_QUOTA_MB` (default 512, minimum 8) per account;
  checked before and after generation, and on upload, with a clear 413
- per-story cap: 400 images
- `GET /api/images/storage` reports images, bytes, quota and percent
- `POST /api/images/storage/prune { keepNewest }` deletes unstarred, non-derived
  images and their files (starred images are always kept)
- deleting an image deletes its file and clears it as a story cover

## 8. Data model and migrations

Images live in `novel.imageAssets`, jobs in `data.imageJobs`, provider settings
in `data.imageSettings`. The JSON store schema is **v10** (additive, backfilled
on boot). Migration `010_image_studio.sql` mirrors image assets and jobs into
`image_assets` and `image_jobs` for inspection; binaries stay in storage.

## 9. Verification

`tests/image-studio.test.js` covers codec round-trips, deterministic rendering,
provider resolution, workflow compilation, cover concepts with separate
typography, character locks and references, scene prompts, every editing path,
quota/pruning, provider failure → retry on another provider, cancellation of an
in-flight ComfyUI job (fake server), upload validation, and cross-account
isolation. `scripts/image-ui.mjs` drives the production build end to end and
scans axe at desktop and mobile widths.

```bash
npm test                 # includes the image studio server suite
npm run test:image       # Playwright + axe UI suite (run npm run build first)
```
