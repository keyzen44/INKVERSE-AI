# Phase 3 — Character Lab

Phase 3 turns character work into a lab: build a person, generate and edit their
psychology, keep their private truths in an author-only vault, predict what they
would do, watch their relationships change across the timeline, and pin down the
visual reference every future image should reuse.

- UI: sidebar → **Character lab** (`#lab`)
- Server: `server/character-lab.js`
- Client: `src/CharacterLab.tsx`, `src/modules/writer/characterLab.ts`,
  `src/characterlab.css`
- Tests: `tests/character-lab.test.js` (9), `scripts/character-ui.mjs`
  (full browser journey + axe), included in `npm test` and `npm run test:ui`

Everything works with no AI provider. With a provider, generation and
simulation use it; without one, both fall back to deterministic reasoning that
is derived from the author's own fields.

## 1. Character creation

The **Identity** tab writes the sixteen profile fields (plus the name and story
role) onto the character entity, so every existing surface — the character
editor, prompts, the roleplay chat, exports — reads the same data:

name · age · species · gender · occupation · physical appearance · personality ·
background · family · skills · abilities · weaknesses · goals · motivations ·
beliefs · habits · speech patterns

`PUT /api/novels/:id/characters/:characterId/lab/identity` validates each field
(length, type, unknown fields rejected) and returns the refreshed identity plus
the reference prompt. Empty fields are removed rather than stored as `''`.
Characters are not the only entities in the graph, so the endpoint answers `400`
for a location and `404` for a missing entity.

## 2. Psychological profile

Nine fields, generated on demand and **fully editable**:

personality analysis · fears · desires · insecurities · emotional triggers ·
moral boundaries · decision-making patterns · internal conflicts ·
psychological development

- `mode: "local"` composes the profile from the identity fields (personality
  traits, occupation, background, weaknesses, goals, beliefs, habits, speech) —
  no network, no model.
- `mode: "ai"` asks the configured provider for strict JSON using only the
  supplied material, then merges the answer over the local draft so missing keys
  are never left blank. Unreadable JSON returns
  `502 provider_invalid_json`; nothing partial is applied.
- `mode: "auto"` uses AI when configured, local otherwise.

Generation saves the result as an editable draft (`POST …/lab/psychology/generate`),
and `PUT …/lab/psychology` saves any manual rewrite. The canonical keys are
mirrored onto the legacy psychology names other screens read
(`greatestFear`, `coreDesire`, `subconsciousConflicts`, `evolution`,
`emotionalVulnerabilities`), so nothing goes stale.

## 3. Secret Character Vault

The **Secret vault** tab stores every private truth with the metadata a writer
needs to keep it straight:

- **Secret type** — secret identity, hidden past, secret motivation, unknown
  ability, family secret, hidden relationship, unrevealed information, false
  belief, future revelation.
- **Description** and **reveal conditions** (what must happen on the page).
- **Reveal chapter (planned)** and **revealed in chapter (actual)**.
- **Related story events** — linked to real timeline entries by id; unknown ids
  are rejected with `404`.
- **Who knows** — a per-character knowledge matrix (`Knows`, `Suspects`,
  `Has evidence`, `Misunderstands`, `Does not know`). The API derives the
  `knowers`, `suspects`, `unaware`, `evidence` and `misinformed` lists, so the
  three lists the brief asks for are always consistent with one source.

Routes: `GET /api/novels/:id/vault`, `POST /api/novels/:id/vault`,
`PATCH /api/novels/:id/vault/:secretId`, `DELETE …/vault/:secretId`. The vault
reuses the story's existing `secrets` array (the knowledge matrix screen and the
consistency checker stay in sync) and keeps the vault-only fields on the same
objects.

### Security

- Every vault route requires an identity; in accounts mode the story itself is
  scoped to its owner, so another account gets `404` (not `403` — the story is
  not theirs to know about) and anonymous requests get `401`.
- `publicCharacter()` reduces a character to `id`, `name`, `role`,
  `description` and `avatar`. `GET /api/reader/:id` maps public characters
  through it, and the reader payload never contains `secrets`, `psychology`,
  `profile`, `lab` or `knowledge`.
- `tests/character-lab.test.js` publishes a story, reads it as a stranger, and
  asserts the secret title, its description and the psychology fields are absent
  from the response body — the check is on the serialised payload, not the UI.

## 4. Character simulation

`POST /api/novels/:id/characters/:characterId/lab/simulate` takes a free-form
question — “What would this character do if their best friend betrayed them?” —
and returns:

```json
{
  "simulation": {
    "id": "sim-…", "question": "…", "answer": "…",
    "reasoning": ["Reading the situation as betrayal by someone trusted.", "…"],
    "grounding": [{ "label": "Moral boundaries", "value": "…" }],
    "mode": "local", "provider": "local", "model": null,
    "chapter": 4, "created": "…", "latencyMs": 12
  },
  "history": []
}
```

- Offline reasoning recognises the scenario family (betrayal, loss, romance,
  authority, secrets, danger), then builds the prediction from the character's
  goals, motivations, weaknesses, beliefs, habits, moral boundaries, decision
  patterns and speech — including the likely cost. Every claim is traceable to a
  field, and `grounding` lists those fields.
- With a provider and `mode: "ai"`, the same sheet is sent as a real prompt and
  the model's answer replaces the local one; errors return `502` with a code.
- The last 20 simulations per character are kept and shown as “Earlier
  questions”. Nothing is written to the manuscript; these are predictions.

The tab also keeps the in-character interview (modes, prompt chips, Save to
Character Notes, Make Canon) so the exploratory chat did not regress.

## 5. Relationship graph

`GET /api/novels/:id/relationship-graph?chapter=N` returns nodes, edges, the
seven kinds (family, friendship, rivalry, romantic, alliance, betrayal, secret)
and the story's chapter list.

- Edges carry `kind`, `label`, `strength`, `sinceChapter`, `secret` and a
  `history` of evolutions.
- `POST /api/novels/:id/relationships/:relationshipId/evolve`
  `{chapter, kind, label, note}` records a change from that chapter onward.
  Earlier chapters keep the original connection (`baseKind`/`baseLabel` are
  preserved), so asking for chapter 3 and chapter 30 gives different, true
  answers.
- Secret connections are marked (`secret: true`, dashed line) for the author and
  are never part of a reader payload.
- The UI draws an SVG graph with per-kind colours, a chapter selector, node
  focus, keyboard-focusable nodes and edges, a connection list, and an evolution
  form with the change history.

Relationship kinds can also be set at creation
(`POST /api/novels/:id/relationships` accepts `kind`), and the existing
`PATCH` accepts it too, so the graph is useful without any evolution yet.

## 6. Character visual identity

The **Visual identity** tab keeps portrait and reference material together:

- **Portrait uploads** (PNG/JPEG/WebP/GIF, ≤ 2 MB, re-validated server-side) and
  **AI-generated portraits** through the existing image-provider pipeline.
- **Clothing references, hairstyles, facial expressions, body proportions** and
  an “always include” note for marks or props.
- A **reference prompt** rebuilt from identity + visual fields and shown in the
  tab: name, age/species/gender, occupation, appearance, build, hair, wardrobe,
  expressions, bearing, and an explicit instruction to keep face, silhouette,
  palette and wardrobe identical. It can be copied into any image model.
- The existing JSON **reference sheet** download still works and continues to
  include only what that character knows.

## 7. Verification

```bash
npm test              # incl. tests/character-lab.test.js
npm run test:character
npm run test:ui       # smoke, manga, design QA, interactions, dashboard, studio, character lab
```

`tests/character-lab.test.js` covers: identity creation and validation,
local/AI/unreadable-JSON psychology, editing every generated field, local and AI
simulation (including prompt contents), the vault with knowers/suspects/reveal
metadata/related events, cross-account 404s, anonymous 401s, public-reader
redaction, relationship evolution at two chapters including secret edges, the
visual reference prompt and portrait validation, and persistence across a
server restart.

`scripts/character-ui.mjs` drives the real UI: identity form, generate + edit
psychology, create a vault secret with a suspect and a linked event, predict a
betrayal, run an in-character interview message, evolve a relationship and
check chapter 1 vs latest, upload a portrait, verify the reference prompt, scan
axe at 1440 px and check all six tabs at 390 px for horizontal overflow.

## 8. Storage notes

Phase 3 is additive and needs no new SQL migration: the lab writes to the
character entity (`profile`, `psychology`, `lab.visual`, `lab.simulations`) and
to the story's `secrets` / `relationships` arrays, all of which live in
`branches.data` and are already mirrored (characters as a whole jsonb row,
`ai_generations` for AI history). The JSON store schema stays at **v9**, and
older documents gain the new fields the first time they are saved.
