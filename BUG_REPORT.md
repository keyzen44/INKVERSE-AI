# BUG_REPORT — INKVERSE-AI audit 2026-12-26

Every confirmed defect found by the 2026-12-26 repository audit, with
reproduction evidence gathered before fixing. severities follow the
audit priority scale (P0 critical … P4 enhancement).

## BUG-01 — Dev server exposes the full data store over HTTP (P2)

- **Affected:** `server/index.js` (Vite dev middleware configuration)
- **Root cause:** In development the server mounts Vite with default
  filesystem access rooted at the repo. `data/store.json` (password
  salts/hashes, session hashes, all story data) was served at
  `/data/store.json` and `/@fs/<abs>/data/store.json`; the dev server
  binds `0.0.0.0`.
- **Reproduction (pre-fix):** spawned dev server, then
  `GET /@fs/home/user/INKVERSE-AI/data/store.json` → **200** with the
  real store JSON; `GET /data/store.json` → **200**. `.env.example`
  was already 403 (Vite protects env files); `data/` was not denied.
- **Impact:** anyone able to reach a dev server (LAN, CI preview,
  tunnel) could read credential hashes. Production unaffected
  (serves only `public/` + `dist/`).
- **Fix:** `fs.deny: ['**/data/**', <store file>, <store file>.bak]`
  in the Vite server options.
- **Verification:** live re-probe → 403 on both paths, app page and
  `/src/main.tsx` still 200; regression test
  "development server does not serve the data store over HTTP"
  (`tests/security.test.js`) spawns a dev-mode server and asserts
  non-200 + marker absent. ✅

## BUG-02 — Rate limits key on the proxy IP behind reverse proxies (P2)

- **Affected:** `server/index.js` (no `trust proxy` configured);
  impacts `server/accounts.js` rate limiter and `server/security.js`
  `aiGuard` `local:` keying.
- **Root cause:** Express `req.ip` is the socket peer unless
  `trust proxy` is set. Behind any reverse proxy every client shares
  one bucket: 30 account attempts / 15 min collective lockout.
- **Reproduction:** code inspection (no `trust proxy` anywhere in
  server/src) + limiter logic trace; fixed-behaviour regression test
  proves correct keying with the env enabled.
- **Fix:** opt-in `INKVERSE_TRUST_PROXY` (hop count | `true` | IP list),
  documented in `.env.example` with the spoofing caveat. Default unset
  (direct-client deployments unchanged).
- **Verification:** test "trust proxy keys account rate limits by the
  forwarded client ip" — 31st login from forwarded `203.0.113.7`
  returns 429 while `203.0.113.8` still gets 401. ✅

## BUG-03 — Unlisted-story preview token compared with `===` (P3)

- **Affected:** `server/reader.js` `visible()`
- **Root cause:** plain string equality leaks timing side-channel on
  the 48-hex preview capability token (low practical risk, wrong habit).
- **Fix:** digest-compare via `crypto.timingSafeEqual` (same pattern as
  `server/security.js`).
- **Verification:** existing reader/publication tests green; behaviour
  unchanged (valid token accepted, invalid rejected). ✅

## BUG-04 — `POST /api/providers/test` had no rate limit (P3)

- **Affected:** `server/index.js`
- **Root cause:** any authenticated account (including reader role)
  could trigger outbound provider connection tests unbounded.
- **Fix:** per-identity 10/min limiter returning 429.
- **Verification:** unit suite green; limiter is a pure function of
  identity+time. ✅

## BUG-05 — Account deletion left orphaned upload blobs (P3)

- **Affected:** `server/accounts.js` `DELETE /api/account`
- **Root cause:** deletion removed novels/journals/sessions and file
  *records*, but the blobs in local storage / S3 were never deleted —
  deleted users' uploads persisted indefinitely.
- **Fix:** collect the user's files, drop the records, then
  best-effort delete each blob via `createStorage().delete`
  (`Promise.allSettled`, never blocks account deletion).
- **Verification:** test "deleting an account removes its file records
  and stored blobs" — uploads a PNG through the real API, deletes the
  account, asserts blob gone from disk and records cleared. ✅

## OBS-01 — Character studio FPS on the SwiftShader harness (not a defect)

- **Observation:** `scripts/perf-profile.mjs` reported the character
  studio at 14.7–17.3 fps (was 30–33 pre-realism) across repeated runs.
- **Investigation:** A/B probe in one browser session measured
  sustained rAF rate: Realistic first sample 7.0 fps (one-time
  physical-material/PMREM shader compilation on software GL), then
  Blocky 60.7 fps and Realistic again 60.7 fps. The harness window
  includes first-render compilation, which SwiftShader does very
  slowly; sustained throughput is unchanged.
- **Related change:** static hair geometry merged into one draw call
  (same visuals, verified by re-capture). No further action; treat
  harness studio FPS as compile-bound on software GL only. Real-GPU
  verification remains BLOCKED in this sandbox.

## Non-findings (checked, no defect)

No TODO/FIXME markers, no empty click handlers, no `href="#"` dead
links, no stray `console.log`/`alert` in `src/`, no unreferenced
source files, `npm audit` clean, rich-text sanitizer is an allowlist
serializer that never copies attributes, storage keys are
traversal-safe, reader publication gating exposes only published,
due chapters.
