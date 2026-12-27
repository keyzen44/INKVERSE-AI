# Phase 9 — Advanced AI intelligence

Status: **implemented and verified.** This phase adds a creative-intelligence
workspace beside the manuscript. Its governing rule is simple: **an idea is not
a change.** Twists, what-ifs, endings and simulations are speculative drafts;
selections and branch creation are explicit author actions; analyses state what
they measured and never present a subjective reading as an objective fact.

## What shipped

| Requirement | Implementation |
|---|---|
| Plot twist generator | `POST /api/novels/:id/creative/twists` (aliases `/twists/generate`, `/plot-twists`), canon-filtered, saved to idea history |
| What-if engine | `POST /api/novels/:id/creative/what-if` (alias `/what-if`); stores consequence paths and reports `originalStoryUnchanged: true` |
| Multiple endings | `POST …/creative/endings/generate`; separate version records, one selected preference per branch, select/delete never edits chapters |
| Foreshadowing tracker | `GET/POST/PATCH/DELETE …/creative/foreshadowing`; derives secrets, plot threads, timelines and mysteries, and merges manual clues |
| Emotional graph | `GET …/creative/emotional-graph`; per-chapter valence, intensity, tension and dominant emotion, plus tracked character-state points |
| Character simulation | `POST …/creative/simulations`; profile + state + known secrets + bounded history; local or provider mode |
| Dialogue analyzer | `POST …/creative/dialogue-analysis`; speaker attribution, voice fingerprints and questions, with an optional subjective AI review |
| AI critic | `POST …/creative/critic`; counts and indicators with bases, confidence, caveats and questions — no grades, no verdict |
| Story branching | `POST …/creative/branch-plan`; plan first, then `createBranch: true` copies the fork into a separate branch |
| AI memory optimization | `GET …/creative/context`, `POST …/memory/optimize|apply|summarize`; explainable retrieval, reversible housekeeping, extractive summaries |
| Models per task | `GET/PUT /api/ai/runtime` now returns and accepts `tasks`/`taskConfig`; nine task profiles inherit identity settings |

The UI is `src/Intelligence.tsx` (route `#intelligence`, nav group **Story**),
with ten tabs: Overview, Plot twists, What-if, Alternate endings,
Foreshadowing, Emotional graph, Character simulation, Dialogue analyzer, AI
critic, and Memory & models.

## Canon, secrecy and authorship rules

- **Hidden truths are excluded from prompts.** Twists, what-ifs, endings,
  simulations and branch plans receive only facts, characters, known secrets
  and resolved state available at the selected chapter. Unrevealed secrets are
  represented as a count, never as titles.
- **Provider output is checked again.** A generated twist, scenario or ending
  that mentions an unrevealed secret is discarded, the rejection count is
  returned as `filteredForCanon`, and safe local drafts fill the gap. A test
  uses a real HTTP stub provider whose first twist deliberately reveals a
  chapter-9 secret; that twist never reaches the response or the store.
- **Simulation is character-bounded.** The prompt uses `safeCharacter`,
  state at the chapter, only that character's known secrets and recent history.
  Provider prose is redacted, and local records are deep-redacted before they
  are saved.
- **The original storyline is immutable** for what-if generation, ending
  generation/selection, critic runs and memory summaries. Only branch creation
  adds structure, and the test compares the main manuscript byte-for-byte
  before and after.
- **The critic is explicitly subjective.** Findings combine countable text
  statistics with interpretive heuristics. Every indicator carries a label,
  meaning and caveat; the response has `framing.subjective: true` and
  `framing.objectiveClaims: false`. No grade is produced.
- **Dialogue flags are questions.** Voice fingerprints are heuristic. The
  response and UI say the flags are "not proof that a line is wrong"; the
  optional AI review is labelled "Subjective AI reflection".
- **Memory actions are previews until applied.** `optimize` returns
  suggestions with a concrete `apply` operation; `apply` executes one
  suggestion and keeps version history when merging.

## API surface

All routes are under `/api`, are owner-scoped, and accept `?branchId=` or
`branchId` in the body. New routes are registered in `server/validation.js`;
unknown body fields return `400`.

### Overview

`GET /novels/:id/creative?branchId=` →
`{ story, counts, endingsSelected, canon, tasks, provider, capabilities, caveat }`.
`canon` is `{ chapter, chapters[], characters[], knownSecrets[], hiddenSecretCount,
unresolvedThreads[], note }`.

`GET /novels/:id/creative/summary` → saved counts plus the same canon snapshot.

### Twists, what-ifs and endings

- `GET /novels/:id/creative/twists` → `{ twists[], all, disclaimer }`.
- `POST /novels/:id/creative/twists { premise?, chapterId?, count? 1–5, save?, branchId? }`
  → `201 { twists[], provider, model, warning, canon, context, filteredForCanon, disclaimer, saved }`.
- `GET /novels/:id/creative/what-if` → `{ explorations[], originalStoryUnchanged }`.
- `POST /novels/:id/creative/what-if { decision | whatIf, chapterId?, count? 1–5, save?, branchId? }`
  → `201 { decision, scenarios[], provider, model, warning, canon, filteredForCanon, originalStoryUnchanged, disclaimer }`.
- `GET /novels/:id/creative/endings` → `{ endings[], selected, disclaimer }`.
- `POST /novels/:id/creative/endings/generate { tone?, count? 2–4, branchId? }`
  → `201 { endings[], provider, model, warning, canon, originalStoryUnchanged, disclaimer }`.
- `PATCH /novels/:id/creative/endings/:endingId { selected?, title?, summary?, beats[]?, notes? }`
  → `{ ending, selected }`; selecting is exclusive per branch.
- `DELETE /novels/:id/creative/endings/:endingId` → `{ ok, id, originalStoryUnchanged }`.

Each generated object carries `id`, `provider`, `model`, `branchId`, `chapter`,
`createdAt`, `speculative: true` and (for endings) `selected`, `tone`, `beats`,
`note`. This is an idea record, not a chapter revision.

### Foreshadowing

`GET /novels/:id/creative/foreshadowing` →
`{ clues[], summary, caveat }` with clue
`{ id, title, description, kind, source: secret|thread|timeline|manual|mystery,
plantedChapter, plannedChapter, revealedChapter, status, evidence[], risk,
editable }`. Summary counts total/planted/scheduled/open/due/revealed/unplanted
and the current chapter.

- `POST …/foreshadowing { title, kind?, description?, plantedChapter?, plannedChapter? }`
  → `201 { clues[], summary, clue, caveat }`.
- `PATCH …/foreshadowing/:clueId { title?, description?, kind?, status?: open|planted|scheduled|revealed, plantedChapter?, plannedChapter? }`
  → `{ clues[], summary, clue, caveat }`. Derived clues are read-only (`404` on
  edit); edit the secret, thread or timeline source.
- `DELETE …/foreshadowing/:clueId` → the full clue result after deletion;
  manual clues only.

### Emotional graph, simulation and dialogue

- `GET …/creative/emotional-graph` → `{ points[], characters[], overall, caveat }`.
  `points` are per chapter with `valence` (−1…1), `intensity`, `tension`,
  `dominantEmotion`, `confidence` and lexical `evidence`. Character points use
  recorded state at each chapter. This is emotional language, not reader
  emotion.
- `GET …/creative/simulations` → `{ simulations[] }`.
- `POST …/creative/simulations { characterId, situation, chapterId?, mode?: local|ai, branchId? }`
  → `201 { simulation, history[], warning?, canon }`.
  Simulation shape: `{ id, characterId, characterName, situation, prediction,
  reasoning[], dialogue, grounding[], history[], knowledge[], constraints[],
  confidence, provider, mode, chapter, createdAt }`.
- `POST …/creative/dialogue-analysis { chapterId?, text?, ai?, branchId? }` →
  `201 { issues[], voices[], summary, aiReview, warning, reviewId, framing }`.
  Every issue has `type`, `severity`, `area`, `message`, `evidence[]`, `question`,
  `confidence` and a caveat.

### AI critic

- `GET …/creative/critic` → saved critiques plus the framing note.
- `POST …/creative/critic { chapterId?, text?, focus?: all|pacing|structure|character|dialogue|narration|readability|originality, ai?, branchId? }`
  → `201 { findings[], indicators, metrics, summary, framing, scope, provider,
  aiReflection, warning, critiqueId }`.
  Indicators are descriptive 0–100 signals with a caveat. `framing.subjective`
  is always true and `framing.objectiveClaims` is always false.

### Context, memory and branching

- `GET …/creative/context?query=&chapterId=&limit=` → the exact retrieval result
  with `items[{ id, kind, title, excerpt, score, reason, hidden }]`,
  `promptLines`, `method` and `note`. Hidden secrets are excluded by default.
- `POST …/creative/memory/optimize { branchId? }` → `{ suggestions[], stats, caveat }`.
  Suggestion types include `merge`, `dismiss`, `unlink`, `unlinkBranch`, `kind`
  and `create`; each is reversible or explicitly dismissible.
- `POST …/creative/memory/apply { suggestionId, branchId? }` → `{ applied, op,
  optimization, memories }`; `404` if the suggestion is stale.
- `POST …/creative/memory/summarize { chapterId?, sentences? 2–8, save?: boolean }`
  → `201 { summary, record, memory, method, note }`. `save: false` keeps it a
  session-only summary.
- `POST …/creative/branch-plan { decision | whatIf, name?, chapterId?, createBranch?, branchId? }`
  → plan `{ name, forkChapter, premise, choices[], caveat }`. Without
  `createBranch`, `200` and no structural change; with it, `201` and a new
  branch whose data is a fork of the current branch at the latest chapter. The
  original branch and chapters are untouched and the active branch is not
  switched.

## Per-task model routing

`server/ai-tasks.js` defines nine profiles: `drafting`, `twists`, `what-if`,
`endings`, `dialogue`, `critic`, `simulation`, `memory`, `branching`. Each has
a label, description and default temperature.

Resolution order for a task is **request override → saved task model/temperature
→ identity-level runtime settings → task default**. Temperatures are clamped to
0–1.5. `GET /api/ai/runtime` returns `tasks` (catalog plus `taskConfig`) and
`PUT /api/ai/runtime { tasks: { <id>: { model, temperature } } }` persists
per-identity task settings. The writing-studio stream resolves the `drafting`
profile when the request does not override the model. Settings survive a
server restart; the Phase 9 test proves this for the `critic` profile.

## Local-first behaviour

No provider is required. Every generation route has a deterministic local
fallback built from the branch data:

- `server/creative-generators.js` — story signals, canon snapshot, twist
  generation, what-if scenarios, endings, character simulation and branch
  planning.
- `server/creative-analysis.js` — chapter/character state, foreshadowing
  derivation, emotional analysis, dialogue attribution and fingerprints, critic
  heuristics, memory optimization and text utilities.

Local responses carry `provider: "local"` and a warning explaining that no
provider is configured. They are labelled `speculative: true` where applicable.
When a provider is configured, a malformed or empty response also falls back
locally instead of failing the author's workflow.

## Verification

- `tests/creative-intelligence.test.js` — **13/13 passing**: overview/canon,
  twists, what-ifs, endings select/delete, foreshadowing derived + manual,
  emotional bounds, simulation secrecy, dialogue voice detection and caveat,
  critic subjectivity, memory optimize/apply/summarize, branch copying,
  per-task persistence across restart, and a stub-provider canon leak test.
- `npm test` — **227/227 passing** (196 top-level tests + subtests).
- `npm run typecheck` and `npm run build`.
- `npm run test:design` — 128 axe scans, light and dark themes at 1440 px and
  390 px, including `#intelligence`; zero violations and zero layout overflow.
- `npm run test:interactions` — 110/110, including the new intelligence page,
  four tab transitions, a real local twist generated through the API, and no
  page errors.

## Known limits

- The emotional graph is lexical. It estimates emotional language and tension
  from word lists and punctuation; it does not measure reader response.
- Readability uses a Flesch reading-ease estimate calibrated for English. Other
  languages get a rough signal, not a validated score.
- Dialogue fingerprints are shallow (line length, contractions, formality,
  questions/exclamations). They surface patterns to review, not conclusions.
- The local critic is a heuristic reading. It is deliberately not a quality
  score; the UI and API both say so.
- Simulation is bounded by stored character psychology/state and recent
  timeline history. Missing records make the simulation more generic rather
  than inventing facts.
- Branch creation copies the selected branch at its latest chapter and resets
  knowledge/positions for the new branch. It is a fork, not a merge; there is
  no automatic three-way merge back into the original line.
- Context retrieval is weighted lexical + embedding similarity; it is not a
  pgvector index. The context preview exposes why each item was selected.
- Endings are stored as idea versions, not alternate manuscripts. Selecting one
  records the author's preference and never changes chapter prose.
