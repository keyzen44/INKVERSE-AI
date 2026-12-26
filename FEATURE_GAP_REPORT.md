# FEATURE_GAP_REPORT — INKVERSE-AI (2026-12-26)

Classification of everything the audit found missing or incomplete.
"Implemented" claims cross-checked against routes/UI/tests; nothing
here is silently implied to exist. Canonical backlog remains
`REMAINING_ISSUES.md`; this file adds the audit's classification.

## Required but incomplete (core-shaped gaps)

| Feature | State | Evidence |
|---|---|---|
| Project version restore UI | **Resolved (verified 2026-12-26)** — restore ships for chapters (Writing History), world layout states (World Builder, auto-backup), and character designs (Character Studio) | REMAINING_ISSUES #12 |
| Server-side audio storage | Scene audio is session-only (labelled in UI), no upload route | REMAINING_ISSUES #11 |
| Per-user AI usage/cost attribution | **Implemented 2026-12-26** — per-actor totals in `store.data.aiUsageByUser` via `AsyncLocalStorage` request context; callers see their own totals (`yourUsage`) at `GET /api/providers/status`; migration-guarded in `server/store.js` | `server/security.js`, `server/index.js` sink; test `tests/intelligence.test.js` |

## Planned enhancements (designed-for, not built)

| Feature | State | Notes |
|---|---|---|
| Depth of field (BokehPass) | Not implemented; bloom shipped on High/Ultra in the live viewport | Composer path exists; captures stay direct-render. REMAINING_ISSUES #1 |
| FBX import | Not implemented (GLB/glTF/OBJ only) | Needs magic validation + loader compat pass |
| Animation retargeting between rigs | Not implemented | Bone-name mapping is the feasible first step |
| Weight painting / joint constraints | Not implemented | Imported-rig editor; high effort |
| Visual node scripting (world builder) | Not implemented | Rules-based trigger list is the pragmatic first step |
| Grouping / alignment / collections (world builder) | Not implemented; lock/hide/duplicate/snap exist | Props are flat list today |
| Terrain resolution configurability + streaming/LOD | Explicit non-goal: schema fixes 33×33 | Breaking schema change to alter |
| Physics (gravity/collision/cloth) | Not implemented | No engine dependency by design decision |
| Per-light colour/temperature + HDR env maps | Intensity/exposure/grade only; procedural RoomEnvironment IBL | Licensed HDRI could slot into `scene.environment` |
| Full/half-float texture tooling (painting, UV editor) | Procedural canvas bump maps only | Repo asset policy: no committed binaries |

## Optional future / architecture-tier (P4)

| Feature | State | Notes |
|---|---|---|
| Skinned-mesh character rig | Pivot rig with joint volumes ships today | New engine tier; see REMAINING_ISSUES realism limits |
| Facial blendshape rig + phoneme lip-sync | Expression presets × intensity + lid blink + talk scaling | No morph targets by design |
| Strand hair cards + hair physics | Spike clumps + vertex-lifted cap, merged to one draw call |  |
| Cloth simulation | Baked drape (lathe profiles, wrinkle rings, hems) |  |
| WebGPU renderer | WebGL2 only, graceful Low fallback | three WebGPU path is a separate renderer project |
| MCP/Agent tooling, plugin system | Not present | Product-level decision, out of audit scope |

## Verified implemented (spot-checked this audit)

Novel/chapter/branch CRUD with optimistic persistence + backups;
rich-text editor (sanitized); accounts + reader publishing with
publication scheduling and preview tokens; 3D character creator
(realistic + blocky builders, topology inspector, turnaround,
reference sheets PNG/PDF/JSON, GLB import/export, procedural motions);
3D world builder (terrain, props, scenes, persistence); manga
storyboard API + UI (projects, panels, reorder, regenerate);
journal with consent-gated AI reflection; consistency/secrets tooling;
asset library with upload; jobs (session/token pruning, scheduled
publishing); containerised deployment config.

## Classification policy used

- **Required but incomplete:** user-facing capability the product
  narrative implies (sharing/publishing exists; restore doesn't).
- **Planned enhancement:** documented intent with a credible path.
- **Optional future:** valuable but architecture-tier or product-level;
  explicitly not defects.

---

## 2026-12-26 re-verification pass addendum

Phase-by-phase re-verification with fresh evidence (routes, server
modules, UI surfaces, tests). Confirmed implemented as previously
reported: roles (Reader/Writer/Both selectable at signup, changeable,
writer-role enforced server-side in `server/security.js`), AI writing
studio (18 modes incl. rough→prose, narration/dialogue generation,
expand/continue/grammar/style/summary/plot-hole checks; before/after
compare with accept/reject; local honest fallbacks labelled),
character studio (full profile/psychology/history/hidden/development
field sets; hidden fields excluded from reader output by construction),
manga workflow (storyboard → panels → generated images → editable
speech bubbles → reorder/regenerate → canvas export), reader
(search/genre/sort/pagination, details, chapters, comments/reviews/
ratings/likes/follows, bookmarks + progress in the personal library,
author profiles, moderation), writer dashboard (autosave with save
indicators, revision history + restore, exports md/txt/pdf/docx/epub),
journal (private by default, owner-checked, search/stats/export,
dual-consent AI reflection).

Completions landed this pass:
- **Editable AI suggestions** (Writing studio Co-Author): edit the
  suggestion inline before accepting (Phase 3 “Edit”).
- **Per-user AI usage attribution**: see table above.
- **Production Content-Security-Policy** (see SECURITY_AUDIT addendum).
- **Character custom fields UI**: arbitrary profile keys can be added,
  edited, and removed in the writer workspace (server already merged
  arbitrary profile keys; they never enter reader output).
- **Saved cover becomes the story cover**: Cover designer “Save cover”
  now applies the saved Cover asset as `novel.cover`
  (`PATCH /api/novels/:id` `coverAssetId`, validated against the
  story’s own assets; `null` resets). Previously the asset saved but
  the story cover never changed.

Remaining required-but-incomplete: server-side audio storage only.
Everything else below remains planned/optional as classified above.

## 2026-12-26 addendum — manga publishing, reader and exports shipped

The largest gap in the previous passes — manga existed only as authoring
surface — is closed. Evidence: `server/manga.js` (publication +
`publishedMangaProjects`/`publicManga` projections, bubble kinds, size and
slot fields), `server/reader.js` (public manga list/detail/progress,
`/api/reader-manga-library`, `format=manga|novel` discovery, manga-only
stories readable), `src/MangaReader.tsx`, `src/VisualStudio.tsx`
(publish/unpublish, saved-storyboard picker, PNG/JPEG/PDF/webtoon export),
`src/Publishing.tsx` (manga chapters beside prose chapters),
`tests/manga-reader.test.js` (10 checks) and `scripts/manga-ui.mjs`
(real-browser flow in `npm run test:ui`).

Still absent and unchanged by this pass: audiobook/TTS narration, a
dedicated chapter-translation workflow, reader-facing interactive branch
choice, real-time collaborative text editing, client-side journal
encryption, WebGPU renderer, skinned/cloth rigs, DOF/FBX/retargeting.
Operator-blocked verifications (first Docker build, live PG/S3/SMTP/AI
endpoints, real-GPU FPS, Vercel deploy) are unchanged.
