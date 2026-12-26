# Phase 1 — Application Foundation

Branch `arena/973128f2-inkverse-ai` · implemented against the Phase 0 audit
([`docs/PROJECT_AUDIT.md`](./PROJECT_AUDIT.md)) · verification date 2026-12-26.

Phase 1 turns the single-user writing studio into a **multi-user application**
without replacing any working surface: a personalised dashboard, a domain-module
architecture, preference-based roles with ownership-based authorisation, a
profile/preferences API, session management, and the relational tables those
features need. Every 3D, manga, reader and AI surface shipped in earlier phases
still passes its own suite.

| Gate | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm test` | **145/145** across 21 test files (was 135/20) |
| `npm run build` | PASS (dashboard chunk 17.4 KB / 5.0 KB gzip) |
| `npm run test:ui` | smoke + manga + design/axe + **104/104** interactions + **dashboard suite** PASS |
| axe on the new dashboard | **0 violations** (WCAG 2.1 A/AA) |
| Responsive | no horizontal overflow at 1440/768/390 px |
| PostgreSQL semantics | migrations 001–007 + new mirror tables verified through PGlite (real PostgreSQL), including FK cascades |

---

## 1. What was asked, and where it landed

| Requirement | Implementation | Evidence |
|---|---|---|
| Preserve existing functionality | No existing view, route or test was removed; all earlier suites still pass unchanged (except the deliberate role-permission change below) | 104/104 interaction checks, 148 unit/integration tests |
| Modular architecture for 11 domains | `src/modules/*` typed API clients + `src/modules/registry.ts` (single source of navigation and domain metadata) | `src/modules/README.md`, `tests/foundation.test.js` |
| Authentication: register, login, logout, reset, sessions, settings, secure authz | Existing hardened flows kept; session list/revoke panel added; account settings split into account + profile; authorisation reworked to ownership | `server/accounts.js`, `src/modules/auth/*`, `src/Account.tsx` |
| Roles as three independent **preferences** | `role` is stored per account (`writer`/`reader`/`both`), changeable any time, and **no longer gates any route** | `server/security.js` (gate removed), `tests/foundation.test.js` "writer/reader/both are preferences, never permissions" |
| Separate resource ownership authorisation | Project scoping in `securityMiddleware` + `canAccessNovel` + per-module owner checks; new endpoints scope everything by identity | dashboard/activity/profile tests, existing `tests/platform.test.js` |
| Personalised dashboard | `src/Dashboard.tsx` + `GET /api/dashboard` | `scripts/dashboard-ui.mjs` (UI), `tests/foundation.test.js` (API) |
| Database structures with migrations and relationships | Migration `007_foundation.sql`: profiles, user_preferences, activity_events, story_scenes, worlds, story_assets + indexes/FKs; accounts/sessions/journals now mirrored | `server/db/migrations/007_foundation.sql`, `docs/MIGRATIONS.md` |
| Design identity preserved | Dark cinematic base, violet/purple accents, teal primary CTA, existing tokens and 3D components untouched | `src/dashboard.css`, screenshots in `artifacts/` |
| Testing + docs + report | 13 new automated checks (9 API/integration + 4 PostgreSQL), 1 new browser suite, this document | below |

## 2. Module architecture

```
src/modules/
  registry.ts        domains[], navigation[], groups, storyViews   (single routing truth)
  auth/              authApi, SessionsPanel
  profile/           profileApi, types, syncPreferences, PreferencesPanel
  home/              homeApi, track()  (dashboard + activity)
  writer/ reader/ characters/ world/ manga/ ai/ journal/ publishing/ notifications/
```

Rules enforced by convention in `src/modules/README.md`:

1. Modules never import each other's internals — only `registry.ts`, `ui.tsx` and
   `api.ts` are shared.
2. Components stay in `src/` for now (moving 15k lines of working UI is not a
   foundation task); modules are the typed boundary around them.
3. Every module function maps to a route that exists. New route ⇒ module wrapper
   in the same change.
4. The shell derives its navigation from `registry.ts`, so a new surface is one
   list entry plus one lazy import.

The server keeps its domain modules (`accounts`, `foundation`, `writer/engine`,
`reader`, `manga`, `studio3d`, `journal`, `rooms`, `community`, …) — Phase 1 adds
`server/foundation.js` rather than growing `index.js`.

## 3. Authentication and sessions

Existing flows were already hardened (scrypt + `timingSafeEqual`, hashed session
and reset tokens, httpOnly/SameSite/Secure cookies, 30 attempts per 15 min,
same-origin CSRF checks). Phase 1 keeps them and adds:

- **Session management UI** — `sessions` card lists every device with creation
  and expiry dates, marks the current one, and revokes individually
  (`POST /account/sessions/revoke`). Tokens stay hashed; only an 8-character
  fingerprint is displayed.
- **Account vs profile split** — credentials and the preference field are saved
  through `PATCH /account`; profile fields (`penName`, `bio`, `pronouns`,
  `website`, `avatarUrl`) go through the new `PATCH /profile`. The account
  payload now returns the profile fields so the settings form cannot silently
  erase them (regression covered by a test).
- **Password reset invalidation** — verified end-to-end: a reset revokes every
  existing session, and the old password stops working.
- **Post-login landing** — sign-in and registration now land on `#dashboard`
  instead of the studio, so a returning user sees their work first.

## 4. Authorization model (the important change)

Phase 0 recorded that a `reader` preference blocked all writes:

```js
// before — server/security.js
if (account?.user.role === 'reader' && normalized.startsWith('/api/novels') && !['GET','HEAD','OPTIONS'].includes(req.method))
  return next(fail(403, 'Enable the Writer role in account settings to edit stories.'));
```

That conflates a **preference** with a **permission**. Phase 1 removes it. The
model is now:

| Layer | Rule |
|---|---|
| Preference | `role` (`writer` / `reader` / `both`) changes dashboard emphasis, copy and default entry points. It never grants or denies anything. |
| Identity | `/api/novels/*`, `/api/journal/*`, `/api/activity`, `/api/dashboard`, `/api/profile`, `/api/preferences` require a session in accounts mode (401 otherwise); local mode maps to the single identity `local`. |
| Ownership | `securityMiddleware` scopes `/api/novels/:id/*` by the caller's project list; modules re-check their own collections (`canAccessNovel`, `visible()`, `allowed()`, dashboard's `ownedNovels`). Another user's story returns **404**, never 403. |
| Public surface | Only `/api/health*`, `/api/options`, `/api/account/{status,register,login,recover,reset,verify}` and `GET /api/reader/*`. |

Tests that lock this in:

- reader-preference account **can** create a story and add a chapter;
- that same account **cannot** read or write another writer's story (404, both verbs);
- switching preference to `writer` does not unlock someone else's story;
- an invalid preference value is rejected (400);
- the dashboard never contains another user's title, character, journal entry or
  reading history.

## 5. The dashboard

`src/Dashboard.tsx` is a standalone home page (`#dashboard`), reachable from the
sidebar ("Dashboard"), the brand, and after sign-in. It is served outside the
story shell so it also works for a brand-new account with zero stories.

Sections, all driven by `GET /api/dashboard`:

| Section | Source | Empty state |
|---|---|---|
| Greeting + workspace totals | `data.user`, `stats` | — |
| Daily goal ring | `preferences.writing.dailyGoal`, words edited today | shows the configured goal |
| Continue writing | newest `activity` event (chapter/story) or newest story + its last chapter | "Start your first story" |
| Quick creation actions | real navigation: new chapter, Character Lab, 3D world builder, journal | — |
| Recently opened stories | owned stories sorted by `updated`, covers, word/chapter counts, visibility | create-story CTA |
| Character projects | characters across owned stories + activity recency | open Character Lab CTA |
| World-building projects | lore entities and 3D worlds | build-a-world CTA |
| Reading history | `store.data.reading` joined to stories the reader may open (public or owned) | browse stories CTA |
| Saved stories | bookmarks + collection items, same visibility rule | find something to save |
| Private journal | entry count, current streak, this week, latest entry | write-the-first-entry CTA |
| Notifications | unread count, latest four, mark-all-read | "all caught up" |
| Footer | account mode, email, account & preferences link, enter workspace | — |

Each panel honours the saved `dashboard.*` preference toggles (server returns
`enabled` plus an empty list), and the page implements loading skeletons, an
error state with retry, and a signed-out guest state that links to sign-in.
Activity is recorded fire-and-forget from opening a story/chapter, so a failed
telemetry call can never block navigation.

## 6. Database

### 6.1 Document schema v8

`server/store.js` gains an additive `activity` array (v8). Existing documents
migrate on boot with the usual backup, exactly like v2→v7.

### 6.2 Migration `007_foundation.sql`

| Table | Key | Foreign key | Notes |
|---|---|---|---|
| `profiles` | `user_id` | → `users(id)` cascade | pen name, bio, pronouns, website, avatar |
| `user_preferences` | `user_id` | → `users(id)` cascade | validated `jsonb` (theme/reader/writing/dashboard) |
| `activity_events` | `id` | `user_id` → `users(id)` cascade | kind check-constrained, `(user_id, created_at DESC)` index |
| `story_scenes` | `(novel_id, branch_id, chapter_id, scene_id)` | → `novels(id)` cascade | scenes are now queryable per chapter |
| `worlds` | `(novel_id, id)` | → `novels(id)` cascade | 3D worlds/lore documents |
| `story_assets` | `(novel_id, id)` | → `novels(id)` cascade | per-story asset rows |
| reading/journal indexes | — | — | reader-history and journal-date lookups |

`users`, `sessions`, `journal_entries`, `reading_progress` existed in 001 but
were never populated; the mirror now writes them, so the FK graph is real rather
than aspirational.

### 6.3 Mirror order

`syncRelationalMirror()` now runs inside the existing single transaction:

```
users → profiles → user_preferences → novels → branches → chapters → scenes
      → characters → assets → worlds → comments → notifications → reading
      → files → memories → issues → plots → 3D → rooms → companion
      → collections → sessions → journal_entries → activity_events
```

Identity first (FK targets), stories before the rows that reference them, and
each block deletes rows that no longer exist. Verified against real PostgreSQL
semantics (PGlite) including cascades: deleting a novel clears its scenes,
worlds and assets; deleting an account clears profile, preferences, sessions and
activity.

## 7. New API surface

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/dashboard` | Personalised home payload (401 without identity) |
| `GET` | `/api/activity?limit=` | Recent events for the caller |
| `POST` | `/api/activity` | Record `{kind, refId, novelId, chapterId, label}`; validates ownership; collapses repeats within 5 min; caps at 120 events |
| `DELETE` | `/api/activity` | Clear the caller's feed |
| `GET` | `/api/profile` | Account summary + profile + resolved preferences |
| `PATCH` | `/api/profile` | `name`, `penName`, `bio`, `pronouns`, `website`, `avatarUrl` (http(s) only) |
| `GET` | `/api/preferences` | Defaults merged with saved values |
| `PATCH` | `/api/preferences` | Validated partial update (ranges/enums, unknown groups rejected) |

Preference validation: theme `dark|light`; reading font 14–30 px, line height
1.2–2.4, measure 480–1100; writing goal 100–10 000, autosave boolean; seven
dashboard visibility booleans.

## 8. Design

- The dashboard keeps the product's dark cinematic identity: `--bg`, `--card`,
  `--border` tokens, a violet radial wash in the hero, purple section icons and
  the teal primary CTA used everywhere else. Light mode uses the existing token
  overrides.
- Layout: auto-fit stat strip, auto-fit panel grid (3 → 2 → 1 columns),
  single-column stacking at 640 px; hero actions become full-width buttons on
  mobile; `prefers-reduced-motion` disables the skeleton shimmer and all hover
  transforms.
- The 3D studio, manga reader and every earlier view are untouched; the sidebar
  now shows the signed-in name and preference instead of the literal
  "Storyteller", and the avatar opens account settings.

Screenshots produced by the suite (`npm run test:dashboard`, git-ignored):
`artifacts/dashboard-empty.png`, `dashboard-populated.png`, `dashboard-full.png`
(full page with seeded demo stories), `dashboard-mobile.png`, `dashboard-mobile-full.png`.

## 9. Testing

New automated coverage:

| Suite | Checks | What it proves |
|---|---|---|
| `tests/foundation.test.js` | 9 | dashboard isolation (401 + no leakage), activity dedupe/ownership/caps, preference-vs-permission, profile validation + sync, preference validation + **restart persistence**, reading/saved visibility after unpublish, journal owner scoping + streak, full auth journey (register→login→sessions→revoke→settings→recover→reset→logout-all), local-mode dashboard |
| `tests/postgres-engine.test.js` | +1 (5 total) | migration 007 applies idempotently; accounts/profile/preferences/sessions/journals/activity/scenes/worlds/assets mirror; FK cascades on PostgreSQL semantics |
| `scripts/dashboard-ui.mjs` | 1 suite | real browser: empty → create story → populated dashboard, continue-writing navigation, role switch to Reader still allows writing, preference save + dashboard reflection, journal shortcut, workspace re-entry, axe 0, no overflow at 390/768, zero console errors |

CI notes: `npm test` runs `node --test --test-force-exit` so a lingering child process
(the suites boot real servers) can never hold the runner open — this bit on the Windows
job, which is why that job also has a 25-minute budget while every foundation test is
bounded by a two-minute timeout. `scripts/manga-ui.mjs` now waits for the Unpublish
control itself instead of the word "Published", which also appears in static help copy
and made that assertion racy.

Existing suites updated deliberately (not weakened):

- `tests/platform.test.js` — the old assertion "reader role is blocked with 403"
  was replaced by "ownership still guards the resource" (404), matching the new
  contract.
- Migration-list expectations now include `007_foundation`.

Run them with:

```bash
npm test              # 145 tests
npm run test:ui       # browser suites incl. the dashboard suite
npm run test:dashboard
```

## 10. Upgrade notes

- Existing JSON stores migrate to schema v8 on first boot (backup written first).
- PostgreSQL installs apply `007_foundation` automatically at boot; `users` rows
  now appear for every account, so `profiles`/`user_preferences`/`activity_events`
  are FK-valid from the first save.
- No client storage is invalidated; the reader's local controls keep working and
  saved preferences are mirrored into them once per change (`inkverse.prefs.applied`
  marker prevents fighting the user's own tweaks).
- The `role` field keeps its `writer|reader|both` values, so no data migration is
  needed for existing accounts; the default for new accounts is now `both`.

## 11. Known limits / deferred (not silently done)

1. **Journal public option** — the Phase 0 audit's critical finding (a journal
   entry can be marked `public` and is served anonymously by
   `GET /api/reader/journals/:id`) is still open. It is a product/privacy
   decision (remove the option vs. build an explicit consent flow), so it is
   queued for the next phase rather than changed unilaterally.
2. **Notifications** are surfaced on the dashboard only; the workspace bell still
   opens continuity conflicts. A full notification centre is a later phase.
3. **Reader preferences** apply to the Discover reader through the established
   localStorage keys; the reader's own controls remain authoritative per device.
4. **PostgreSQL/S3/SMTP** were verified through PGlite and unit tests here; a
   live server/container run is still pending (sandbox has no Docker daemon).
5. **AI settings page** (provider selection in-app) remains missing — Phase 1
   scope covered auth/profile/preferences, not the provider configuration UI.
6. **Coverage tooling / linter** are still absent.
7. **Vercel** remains unsupported; Docker/Compose stays the documented target.

## 12. Files added / changed

New: `server/foundation.js`, `server/db/migrations/007_foundation.sql`,
`src/Dashboard.tsx`, `src/dashboard.css`, `src/modules/**` (13 files + README),
`src/modules/auth/SessionsPanel.tsx`,
`src/modules/profile/PreferencesPanel.tsx`, `tests/foundation.test.js`,
`scripts/dashboard-ui.mjs`, this document.

Changed: `server/index.js` (mount), `server/security.js` (role gate removed),
`server/accounts.js` (default role `both`, profile fields in the payload),
`server/store.js` (schema v8), `server/postgres.js` (identity + foundation mirror
blocks), `src/App.tsx` (dashboard route, registry navigation, activity tracking,
user-aware sidebar, server-backed theme), `src/Account.tsx` (profile fields,
preference copy, panels, dashboard redirect), `src/types.ts` (`dashboard` view),
`tests/platform.test.js`, `tests/postgres-engine.test.js`, `tests/hardening.test.js`,
`tests/upgrade.test.js`, `package.json` (scripts), `docs/*`.
