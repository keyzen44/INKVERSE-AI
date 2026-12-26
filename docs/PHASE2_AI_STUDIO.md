# Phase 2 — Advanced AI Writer Studio

Phase 2 turns the writer surface into a professional, model-agnostic writing
studio. Every AI action is a **proposal**: the manuscript only changes when the
author accepts it, and every accept stores a new chapter version so it can be
undone. Manual writing never touches a provider — with no model configured the
editor, structure editor, trash and version history all still work.

- UI: sidebar → **AI studio** (`#aiStudio`)
- Server: `server/writing-studio.js`, `server/rough-work.js`,
  `server/richtext.js`, `server/providers.js`
- Client: `src/AiStudio.tsx`, `src/RichEditor.tsx`, `src/studio/*`,
  `src/modules/writer/studio.ts`, `src/aistudio.css`
- Tests: `tests/writing-studio.test.js` (14), `tests/postgres-engine.test.js`
  (5, incl. the `ai_generations` mirror), `scripts/studio-ui.mjs` (full browser
  journey against a real server and a fake streaming provider)

## 1. Story management

The **Stories** tab edits title, genre, category, status
(`draft | revising | complete | archived`), series, tags (max 10) and
description for the story that is open, and can start a new story without
leaving the studio (`switchStory()` keeps the tab you were on instead of
jumping to the overview).

Categories come from `STORY_CATEGORIES`: Fantasy, Science fiction, Mystery,
Thriller, Horror, Romance, Historical, Literary, Young adult, Adventure, Fan
fiction, Experimental, Short story collection, Non-fiction.

Deletion is recoverable by design:

1. **Move story to trash** — `DELETE /api/novels/:id` unshifts the whole novel
   (chapters, scenes, version history) into `store.trash` with `trashedAt` and
   `trashedBy`, then removes it from the workspace. The response says
   `{trashed: true, restore: "POST /api/trash/:id/restore"}`.
2. **Restore** — `POST /api/trash/:id/restore` puts it back untouched and
   re-opens it.
3. **Delete forever** — `DELETE /api/trash/:id` requires `{confirm: true}` and
   the panel additionally asks the author to type the story title. The button
   stays disabled until the typed title matches exactly.

`store.trash` keeps the newest 50 stories (`MAX_TRASH`).

## 2. Rich text editor (`src/RichEditor.tsx`)

`contentEditable` editor with a toolbar and keyboard shortcuts:

| Control | Action | Stored markup |
| --- | --- | --- |
| Paragraph / Heading 2 / Heading 3 / Quote | `formatBlock` | `<p>`, `<h2>`, `<h3>`, `<blockquote>` |
| **Bold** (`Ctrl/⌘+B`) | `bold` | `<strong>` |
| *Italic* (`Ctrl/⌘+I`) | `italic` | `<em>` |
| Underline (`Ctrl/⌘+U`) | `underline` | `<u>` |
| Dialogue | inline wrap | `<span class="dialogue">“…”</span>` |
| Scene break | insert HTML | `<hr><p><br></p>` |
| Undo / Redo (`Ctrl/⌘+Z`, `Ctrl/⌘+Shift+Z`) | `undo` / `redo` | browser edit stack |
| Find & replace (`Ctrl/⌘+F`) | replace one / all | plain text search |

Two behaviours matter for correctness and are covered by the browser suite:

- The selection is remembered on `selectionchange`, so clicking a toolbar
  button (which blurs the editor) still applies to the text the author had
  selected.
- Formatting commands and insertions that replace a selection first collapse
  the range to its end, so a scene break lands *after* the formatted paragraph
  instead of swallowing it.

The editor exposes the HTML as the chapter `content`; word count comes from
`countWords()` (server) and a shared client helper. Autosave debounces 900 ms
after the last keystroke and shows `Saving… / Saved`; `Ctrl/⌘+S` forces a save.
An apply-then-save updates the draft ref synchronously, so an accepted
suggestion can never be saved as the previous paragraph.

### Formatting survives the round trip

`server/richtext.js#sanitizeRichHtml` keeps
`h2 h3 p strong em u b i blockquote hr ul ol li br` and
`span.dialogue`; it maps `div → p`, `b → strong`, `i → em`, drops every other
tag (keeping its text) and strips `script`, `style`, `iframe`, `on*` attributes.
The client sanitiser mirrors the same allow-list, so what the author typed,
what the server stored and what the editor reloads are identical.

## 3. Rough work transformation (`RoughPanel`, `server/rough-work.js`)

**Analyze** is deterministic and offline (`POST …/rough-work/analyze`): it
reads unstructured notes — fragments, bullets, half-sentences — and reports
characters, locations, events, conflict, emotional beats, story progression
and missing details (no setting, no arc, no conflict, single character, no
time markers, …). Name inference uses capitalisation plus sentence-position
heuristics and a stop-word list, so "The bell rang" does not become a
character.

**Transform** (`POST …/rough-work/transform`, SSE) sends the notes plus the
analysis to the model with a prompt asking for prose that preserves every
fact, adds connective tissue and invents nothing. The result is shown
side-by-side with the rough notes as a proposal; *Accept* appends it to the
chapter, *Discard* throws it away. Input is capped at 60 000 characters.

## 4. AI writing tools (`ToolsPanel`)

Twelve tools, all SSE (`POST /api/novels/:id/ai/tools/:tool`):

| id | Purpose |
| --- | --- |
| `improve-grammar` | grammar, spelling, punctuation, light clarity |
| `enhance-narration` | richer narration without purple prose |
| `generate-dialogue` | dialogue from a situation or notes |
| `expand-description` | sensory detail for a place/object |
| `emotional-depth` | interiority and feeling for a beat |
| `improve-pacing` | tighten or slow the rhythm |
| `generate-suspense` | tension, foreshadowing, withheld information |
| `rewrite-selection` | rewrite only the selected prose |
| `continue-story` | continue from where the chapter stops |
| `alternative-versions` | three different directions, clearly separated |
| `summary-to-scenes` | turn a summary into staged scene beats |
| `chapter-titles` | title options for the chapter |

Every call sends `tool`, `selection` (≤ 8 000 chars), `instructions`
(optional) and `where` (`replace-selection | append | chapter`). The server
builds the prompt from the story context (title, genre, premise, structure,
recent chapters) via `buildStoryContext()`, records a generation row
(`streaming`), and streams `start / token / done / error`.

**A tool call never writes prose.** The SSE response is a suggestion; the
author compares it with the original in two panes and chooses *Accept*
(applies through the normal editor save path, which stores a new version),
*Reject*, *Regenerate* or *Undo previous apply* (restores the version taken
before the last accept).

History is per story (`GET …/ai/history`, 40 newest) with
`status ∈ streaming | suggested | accepted | rejected | dismissed | cancelled | error`.
`POST …/ai/history/:generationId/status` records the author's decision;
`DELETE …/ai/history` clears the list.

## 5. Story structure generator (`StructurePanel`)

`GET/PUT /api/novels/:id/structure` edits premise, synopsis, themes, subplots,
and a nested acts → chapters → scenes tree (≤ 6 acts, ≤ 12 chapters per act,
≤ 8 scenes per chapter). Two generators:

- `mode: "template"` — `buildTemplateStructure()`: a deterministic three-act
  scaffold with beats, always available without a provider.
- `mode: "ai"` — asks the model for JSON, validated by `normalizeStructure()`;
  malformed JSON raises `provider_invalid_json` and is never partially applied.
- `mode: "auto"` — AI when a provider is configured, template otherwise.

The structure is a draft the author edits freely; **Create chapters from this
structure** (`POST …/structure/chapters`) only runs on the saved structure and
is idempotent (existing act/chapter titles are not duplicated). Scenes arrive
with their chapters.

## 6. Version history and recovery

- `GET /api/novels/:id/chapters/:chapterId/versions` — snapshots taken on save
  and before every suggestion apply.
- `POST …/chapters/:chapterId/restore` — `{version}` restores content, keeping
  the newer state as a new version (so a restore is itself undoable).

Combined with the trash flow above, no author action destroys prose:
accept → new version, undo → previous version, delete → restore.

## 7. Providers (`server/providers.js`, `SettingsPanel`)

`providerChatStream(messages, { signal })` speaks the Ollama chat API
(`/api/chat`, NDJSON) and the OpenAI-compatible `/v1/chat/completions` SSE
shape, so Ollama, llama.cpp, LM Studio, vLLM and hosted compatible endpoints
all work. Configuration lives in `store.aiSettings` and is edited in the
**AI settings** tab:

- `GET/PUT /api/ai/runtime` — provider, base URL, model, temperature
  (0–1.5), max tokens; `PUT` validates and returns a `runtime` block with
  `models` discovered from the provider.
- `POST /api/ai/runtime/test` — real round trip with the configured model;
  the panel shows the replied text, the model and the latency.
- Model selection: `GET /api/ai/runtime` lists provider models; a free-text
  field remains for providers that do not expose `/api/tags`.

Streaming is abortable end to end: the client uses `AbortController` and the
server passes the signal to `fetch`, so *Cancel* stops the HTTP request, marks
the generation `cancelled` and keeps whatever text arrived. Errors are always
JSON with a machine code — `provider_unconfigured` (503),
`provider_invalid_json`, `provider_error`, `cancelled`, `validation` — and the
panel shows the message with a *Retry* affordance. Nothing is hardcoded: with
no provider the tools return `503 provider_unconfigured` and the UI says so,
while analysis, structure templates, editing and persistence keep working.

## 8. Accessibility and layout

- Tabs follow the WAI-ARIA tab pattern (`role="tab"`, `aria-selected`,
  panel labelling); the compare panes use headings, not colour alone, to
  distinguish original from suggestion.
- `axe-core` runs over the studio in `scripts/studio-ui.mjs` with **0**
  violations, and the layout is checked at 390 px (no horizontal overflow) and
  980/720 px breakpoints.
- All motion respects `prefers-reduced-motion`; the streamed text is announced
  through a polite live region.

## 9. Verification

```bash
npm test          # incl. tests/writing-studio.test.js + postgres engine
npm run build
npm run test:ui   # smoke, manga, design QA, interactions, dashboard, studio
npm run test:studio   # the studio journey on its own
```

`scripts/studio-ui.mjs` boots the production build on a free port in `local`
auth mode, runs a fake Ollama provider (real NDJSON streaming) and drives the
whole flow: create a chapter, type prose, bold it, add dialogue and a scene
break, save and verify the stored HTML, find/replace, run a tool, compare and
accept, regenerate and reject, edit and save the structure, create chapters,
save story details, move the story to the trash, restore it, and test the
provider connection.
