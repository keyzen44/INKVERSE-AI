# Application modules

Phase 1 restructures the client into domain modules without rewriting the
working views. Each folder owns the typed API client and the shared types for
one product domain; `registry.ts` owns the relationships between domains, their
views and the navigation.

| Module | Domain | Primary views | Server modules |
|---|---|---|---|
| `home/` | Dashboard + activity feed | `dashboard` | `foundation.js` |
| `auth/` | Registration, login, recovery, sessions | `account` | `accounts.js`, `security.js` |
| `profile/` | Profile fields, preferences | `account` | `foundation.js` |
| `writer/` | Writer Studio, branches, plot, rooms | `writing`, `plot`, `branches`, `rooms` | `index.js`, `engine.js`, `intelligence.js` |
| `characters/` | Character Lab and 3D characters | `characters`, `characters3d`, `lab` | `characters.js`, `companion.js`, `studio3d.js` |
| `world/` | World Builder and scenes | `world`, `worlds3d`, `scenes3d` | `studio3d.js`, `index.js` |
| `manga/` | Manga Studio | `assets`, `assets3d` | `manga.js`, `visuals.js` |
| `ai/` | Provider configuration and generation | `writing`, `lab` | `providers.js`, `engine.js`, `memory.js` |
| `journal/` | Private journal | `journal` | `journal.js` |
| `reader/` | Discovery, reading, library, community | `reader`, `community` | `reader.js`, `community.js` |
| `publishing/` | Publication scopes and exports | `overview`, `writing` | `index.js`, `studio.js` |
| `notifications/` | Reader/writer notifications | `dashboard` | `reader.js`, `jobs.js` |

## Rules

1. A module never imports another module's internals — only `registry.ts` and
   the shared `ui.tsx` primitives are shared.
2. Components stay in `src/` (moving 15k lines of working UI is not a Phase 1
   goal); modules provide the typed boundary and the API surface around them.
3. Every API function here maps to a route that exists on the server. If a
   route is added, its module wrapper is added in the same change.
4. Dashboard/account UI reads from these modules rather than calling
   `api()` directly, so a route change is a one-file change.
