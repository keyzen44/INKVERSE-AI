# TEST_REPORT — Advanced 3D Evolution cycle (2026-12-25)

## Commands executed (all from repo root, branch `arena/e82c0f40-inkverse-ai`)

| Command | Result |
|---|---|
| `npx tsc --noEmit` | ✅ clean (after every phase step; final run clean) |
| `npm run build` | ✅ exit 0 (final build includes PerfHud chunk, lazy `AssetLibrary`) |
| `npm test` | ✅ **114/114 pass, 0 fail** |
| `npm run test:ui` | ✅ exit 0 — smoke + axe (0 violations reported) + interactions |
| `npm run test:interactions` | ✅ **88/88 checks passed** |
| `node --test tests/evolution.test.js` | ✅ 4/4 (targeted reruns during phases) |
| `node --test tests/evolution2.test.js` | ✅ 4/4 (new this cycle) |
| CI (GitHub Actions, Linux + Windows) | ⏳ on PR #15 — `npm ci`, typecheck, test, build, Playwright, test:ui |

## New coverage this cycle

**Server (`tests/evolution2.test.js`)**
- Facial/limb/muscle/roughness/metalness params persist, skeletonPose cleans (clamp/drop rules), out-of-range facial factors → 400
- Scene `propTracks` (key sorting), `particles` (density clamp, unknown kind fallback), `worldId` link/clear, prop `locked` persistence; malformed tracks → 400
- World `seed` + `vegetation` settings round-trip
- Asset prefabs (objects cleaned, unknown kinds → `custom`), tags on JSON assets and model-upload header; OBJ model accepted (`format: obj`), prose rejected 400; cross-user 404

**Browser (`scripts/interactions.mjs`, +18 checks → 88 total)**
- World: seeded generation applies (seed 777 islands), vegetation density slider, minimap renders, camera bookmark saves, fly toggle, Perf HUD fps, World Assistant suggest→apply
- Character: skeleton honesty (no-bones warning or bone editor), facial slider applies, Character Assistant suggest→apply
- Scene: particles kind applies, world-backdrop select present, Scene Assistant suggest, Perf HUD fps
- Assets: search finds by name, empty state honest

## Regression posture

All pre-existing suites still pass (platform, perf3d, studio3d, phaseB/D, api, security, engine, hardening, postgres-engine via PGlite, etc.). No PARTIAL was upgraded without evidence: skeleton-editor/assistant/HUD checks assert the honest states described in FIX_REPORT. Live-service PARTIALs unchanged (server PostgreSQL, live S3, SMTP, AI image provider are operator-dependent; monetisation sandbox-disabled by design).

## Environment

Headless Chromium (Playwright) + SwiftShader WebGL. FPS figures in PERFORMANCE_REPORT are relative floors from this environment, not device claims.

---

## 2026-12-26 — Repository audit cycle (branch `arena/e82c0f40-inkverse-ai`)

| Command | Result |
|---|---|
| `npm run typecheck` | ✅ clean |
| `npm test` | ✅ 121/121 pass (3 new security regressions: dev-store exposure, trust-proxy rate limiting, account-deletion cleanup) |
| `npm run build` | ✅ exit 0 |
| `npm run test:ui` (smoke + design-qa/axe + interactions) | ✅ PASS — 104/104 interaction checks, axe clean |
| `npm audit` | ✅ 0 vulnerabilities |
| `node scripts/perf-profile.mjs` | ✅ RUN — SwiftShader floors; studio number is first-compile-bound (A/B sustained 60.7 fps both styles, see PERFORMANCE_REPORT) |
| Lint | NOT RUN — none configured |
| Docker build / live services / Vercel / real-GPU FPS | ⛔ BLOCKED in sandbox (see DEPLOYMENT_REPORT.md) |

Regression method for BUG-01: live curl probe reproduced HTTP 200 with
store contents pre-fix and 403 post-fix; BUG-02/05 covered by
server-spawning tests in `tests/security.test.js` (red logic traced
pre-fix, green after).

---

## 2026-12-26 re-verification pass addendum

Executed this pass: `npm run typecheck` ✅ clean · `npm test`
✅ **124/124 pass** (121 carried + 3 new: per-user AI attribution in
`tests/intelligence.test.js`, production CSP header in
`tests/security.test.js`, cover apply/reset in `tests/api.test.js`)
· `npm run build` ✅ · `npm audit` ✅ 0 vulnerabilities ·
production-boot smoke (CSP header on `/`, `/api/health` OK, new UI
strings present in bundle) ✅. `npm run test:ui` NOT RUN locally (no
browser binary in sandbox; download hosts not allowlisted) — covered
by CI on both OSes. Lint NOT RUN (none configured). Docker build /
live-service endpoints / real-GPU FPS remain BLOCKED as before.
