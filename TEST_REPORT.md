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
