# REPOSITORY_AUDIT — INKVERSE-AI (2026-12-26)

Systematic audit of the repository at merge commit `71b46ac` (PR #21:
realism upgrade) plus the fixes landed on `arena/e82c0f40-inkverse-ai`
after it. Companion documents: `BUG_REPORT.md` (confirmed defects),
`SECURITY_AUDIT.md`, `FEATURE_GAP_REPORT.md`, `DEPLOYMENT_REPORT.md`,
`FINAL_PROJECT_STATUS.md`. Historical reports (FIX_REPORT,
TEST_REPORT, PERFORMANCE_REPORT, HUMAN_UX_AUDIT, VISUAL_ISSUES,
RESPONSIVE_TEST_REPORT, SECURITY, DATABASE_SCHEMA, ARCHITECTURE) were
treated as evidence and re-verified against the code.

## Architecture overview

Single-package full-stack app: a Vite/React/TypeScript SPA served either
by Vite dev middleware (development) or by the API server itself
(production, `dist/`). The Express 4 server (`server/index.js`) mounts
feature modules (`attach*`) over one shared document store, validates
every write through a schema layer (`server/validation.js`), and applies
auth/CSRF/rate-limit middleware first (`server/security.js`).

## Technology inventory (verified from package.json + lockfile)

| Layer | Technology |
|---|---|
| Frontend | React 18.3.1, TypeScript 5.7, Vite 6, Lucide icons, Fontsource fonts |
| 3D | three 0.188 (core + addons via lazy chunks), Draco/Meshopt decoders |
| Backend | Node 22, Express 4.21, `node:` builtins (crypto scrypt, http) |
| Persistence | Atomic JSON document store (`server/store.js`, tmp+rename, `.bak` rotation); optional PostgreSQL mirror (`pg`, debounced upserts, PGlite in tests) |
| Storage | Local filesystem or S3-compatible signed requests (`server/storage.js`) |
| Mail | nodemailer (SMTP env-configured) |
| AI | Provider abstraction (`server/providers.js`): OpenAI-compatible, Ollama, ComfyUI, built-in local engine |
| Export | pdf-lib, docx, fflate |
| Tests | `node --test` (unit/integration, server-spawning), Playwright (smoke, axe, interactions), perf harness (`scripts/perf-profile.mjs`) |
| CI | GitHub Actions `qa.yml`: typecheck → unit → build → Playwright UI, Linux + Windows |
| Deploy | Dockerfile (multi-stage, non-root, healthcheck) + compose.yaml; Vercel status unverified (see DEPLOYMENT_REPORT) |

## Feature inventory

Verified against `FEATURE_STATUS.md` and route registrations:
writing studio (novels/chapters/branches/entities/graph/timeline),
accounts + reader publishing, 3D character creator (realistic + blocky
builders, topology inspector, turnaround, reference sheets, GLB
import/export), 3D world builder, manga storyboard, journal, secrets/
consistency, companion, community, rooms, monetization (sandbox),
asset library. Full matrix lives in FEATURE_STATUS.md.

## Dependency inventory

Runtime: express, pg, nodemailer, three, react(-dom), lucide-react,
pdf-lib + fontkit, docx, fflate, Fontsource fonts. Dev: vite,
typescript, @types/*, playwright + @sparticuz/chromium, axe-core,
pglite. `npm audit` at audit time: **0 vulnerabilities**.

## Security architecture (summary; detail in SECURITY_AUDIT.md)

Token auth (workspace admin + per-project bearer tokens, constant-time
compare) or cookie accounts (scrypt passwords, hashed 7-day sessions,
HttpOnly/SameSite=Lax cookies). CSRF via same-origin checks +
`Sec-Fetch-Site`. Schema validation on every registered write route.
Magic-byte upload validation (GLB/glTF/images), 25 MB model / 4 MB file
caps, traversal-safe storage keys. AI calls rate-limited, deduplicated,
concurrency-capped; secrets scrubbed from prompts and errors. Security
headers: nosniff, Referrer-Policy, conditional HSTS, no-store on API.

## Database architecture

One JSON document (novels with branches containing all story data;
top-level accounts/sessions/files/journals/community/notifications).
Additive migrations v1→v7 on boot; writes are atomic (tmp file + rename)
with `.bak` rotation before destructive operations. PostgreSQL backend
is a debounced mirror of the same document; JSON remains the local
source of truth and backup. No SQL query layer is exposed to clients.

## API inventory

Grouped under `/api`: health/ready, options, novels (+entities,
chapters, timeline, memory, assets, relationships, conflicts, export),
account (register/login/logout/verify/recover/reset/sessions),
reader (+publication, library, community, moderation), providers
(status/test), jobs/status, files, studio (AI assist), journal,
characters (3D designs, models, turnaround/sheets support), manga,
intelligence, consistency-lock, animatic, rooms, companion,
community, monetization. Unknown `/api/*` returns JSON 404.

## Testing inventory

- Unit/integration: 121 tests (`node --test`), incl. server-spawning
  security tests with real HTTP.
- Browser: smoke + design-qa with axe (120 scans) + 104 interaction
  checks (`npm run test:ui`).
- Originals QA script; perf harness (SwiftShader-relative).
- No linter is configured; gates are tsc + tests + build (CI mirrors).

## Deployment architecture

`npm start` → `server/start.js` (forces production) → Express serves
API + `public/` + `dist/`. Docker multi-stage build with healthcheck
on `/api/health`. Compose defaults to accounts auth mode. Vercel
deployment could not be verified from the sandbox (no credentials) —
BLOCKED, see DEPLOYMENT_REPORT.md.

## Identified risks (residual)

- Dev-mode servers bind 0.0.0.0; data-store HTTP exposure fixed this
  audit (fs.deny), but dev servers should still not run on untrusted
  networks.
- No Content-Security-Policy header (recommendation in SECURITY_AUDIT).
- Bearer tokens live in sessionStorage (XSS-adjacent tradeoff, chosen
  deliberately over localStorage); cookie accounts are the hardened path.
- `X-Forwarded-For` handling now env-gated (`INKVERSE_TRUST_PROXY`);
  misconfiguration either way is documented.
- Live PostgreSQL/S3/SMTP/AI-image endpoints unverified (operator PARTIALs).

## Confirmed defects

Five, all fixed with regression tests — see BUG_REPORT.md
(BUG-01…BUG-05) and the Phase-22 summary in FINAL_PROJECT_STATUS.md.

## Incomplete functionality

See FEATURE_GAP_REPORT.md (DOF, skinning, cloth, hair physics, FBX,
node scripting, grouping, version-restore UI, terrain configurability).
