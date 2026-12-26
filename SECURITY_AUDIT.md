# SECURITY_AUDIT — INKVERSE-AI (2026-12-26)

Defensive assessment of the current implementation. Findings fixed in
this audit are in `BUG_REPORT.md` (BUG-01…BUG-05); this document records
the verified posture per area so future changes can regress against it.
No credentials were accessed or printed during the audit; reproductions
used local test servers with throwaway data.

## Authentication — PASS (with BUG-01/02 fixed)

- Passwords: scrypt (64-byte output, per-user 16-byte salt), timing-safe
  compare; login runs a dummy scrypt for unknown emails and returns one
  uniform error (no enumeration oracle).
- Sessions: 64-hex random tokens, stored SHA-256 hashed, 7-day expiry,
  pruned on issue; logout/password-change/reset revoke sessions;
  session list + revoke UI server-side.
- Cookies: HttpOnly, SameSite=Lax, Secure when TLS/forwarded-https or
  `INKVERSE_COOKIE_SECURE=true`.
- Bearer tokens (workspace/project): constant-time digest compare,
  uniqueness enforced at config load, length-capped.
- Rate limiting: 30 attempts/15 min/IP on register/login/verify/
  recover/reset (now correctly client-keyed behind proxies, BUG-02).
- Recovery/verification tokens: hashed at rest, single-use (prior
  tokens invalidated on re-issue), 30 min / 24 h expiry; dev-token
  exposure gated to non-production + explicit env flags.
- open mode (no tokens configured) is documented local-dev behaviour
  and refuses to combine with `INKVERSE_PUBLIC`/`REQUIRE_AUTH`.

## Authorization — PASS

- Novel-scoped routes return 404 (not 403) for non-owners — existence
  hidden. Account mode derives project list from `ownerId`.
- Reader role blocked from story writes; story creation requires
  workspace/admin or an account (project-token-only users get 403).
- File API: owner-only reads for non-public files; admin override.
- Journal AI reflection and reader moderation enforce ownership +
  explicit consent.
- `/api/providers/status|test` and `/api/jobs/status` require admin or
  a signed-in account (test additionally rate-limited, BUG-04).

## API security — PASS (one recommendation)

- Schema validation on registered write routes; unknown fields rejected.
- Body limits: JSON 3 MB; uploads 25 MB (models) / 4 MB (files);
  415 for non-JSON bodies; request/headers timeouts on the HTTP server.
- CSRF: cross-origin mutating requests rejected (Origin allowlist +
  same-host + loopback rules, `Sec-Fetch-Site: cross-site` rejected).
- Errors: 5xx generic; 4xx messages never include configured secrets
  (scrub list) or stack traces.
- CORS: only allowlisted origins reflected, with `Vary: Origin`.
- Headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy:
  same-origin`, `Cache-Control: no-store` on API, HSTS when HTTPS,
  `x-powered-by` disabled.
- **Recommendation (P3, not applied):** add a Content-Security-Policy
  for the production HTML. The app is fully bundled/self-hosted
  (local fonts, no inline scripts in the build output), so a strict
  policy should be feasible, but it must be rolled out with browser
  verification rather than blind — recorded as future work.

## Application security — PASS (BUG-01 fixed)

- Rich text: allowlist serializer (`src/RichEditor.tsx`) rebuilds HTML
  from parsed nodes, escapes text, drops script/style/iframe/object/svg
  and **all attributes** — no event-handler or URL injection path.
  No `dangerouslySetInnerHTML` anywhere in `src/`.
- Uploads: magic-byte + header validation for GLB (version-checked) and
  images, 25 MB/4 MB caps, generated storage keys, basename-sanitized
  display names, path-traversal-safe resolution (safe-key regex +
  `..` rejection + root containment), served with
  `Content-Security-Policy: default-src 'none'; sandbox`.
- Secrets: env-only; never returned by any endpoint
  (`providerStatus` exposes id/model/configured only); error scrubbing.
- Dependencies: `npm audit` 0 vulnerabilities at audit time.
- Dev-mode data-store HTTP exposure: **fixed** (BUG-01, fs.deny).

## AI security — PASS

- Provider keys server-side only; prompts scrub configured secrets
  (`secrets` list in engine/provider calls — asserted by tests that
  secret facts never reach the provider payload).
- Rate limit + concurrency caps + identical-request dedup (`aiGuard`),
  response-size caps, `redirect: 'error'` on provider fetches,
  `AbortSignal.timeout` on every provider call.
- Journal AI requires per-entry + per-request explicit consent.
- AI output is rendered as text/recipes through the same sanitizers;
  no code execution path exists for model output.
- Usage accounting persisted per provider (tokens + estimated cost);
  no per-user cost attribution (documented gap, not a vuln).

## Residual risks accepted / documented

1. **open local mode** when no tokens are configured (by design;
   server refuses public mode without auth configured).
2. **`INKVERSE_TRUST_PROXY` misuse** — enabling it without a sanitizing
   proxy lets clients spoof `X-Forwarded-For` (documented in
   `.env.example`); unset is safe for direct deployments.
3. **SessionStorage bearer tokens** for token-mode clients (chosen over
   localStorage; cookie accounts are the hardened path).
4. **In-memory rate-limit maps** reset on restart and don't coordinate
   across replicas (documented; PG mirror does not change this).
5. **Dev servers bind 0.0.0.0** — fine on a personal machine, not on
   untrusted networks (BUG-01 fix removes the credential-exposure part).

## Verification evidence

`tests/security.test.js` (9 tests incl. 3 new regressions),
`tests/hardening.test.js`, full unit suite 121/121, live probes quoted
in BUG_REPORT.md. Live PostgreSQL/S3/SMTP/AI endpoints: NOT RUN
(operator-dependent; local equivalents tested via PGlite/local storage).

---

## 2026-12-26 re-verification pass addendum

- **Production CSP implemented** (closing the earlier P3
  recommendation): when `NODE_ENV=production`, every response carries
  `default-src 'self'; script-src 'self' 'wasm-unsafe-eval';
  style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;
  font-src 'self' data:; connect-src 'self' blob: data:; media-src
  'self' data: blob:; worker-src 'self' blob:; frame-src 'self'
  blob: data:; object-src 'none'; base-uri 'self'; form-action
  'self'; frame-ancestors 'self'` (blob:/data: connect+media and
  wasm-unsafe-eval exist for three.js model loaders, session audio
  previews, and wasm decoders; JS eval stays blocked).
  Sizing rationale: scripts/fonts/connect are same-origin only;
  generated/uploaded imagery is served as `data:` URLs. Verified by a
  header regression test (`tests/security.test.js`) and by the
  production-mode browser UI suite in CI. Dev mode (Vite HMR) is
  intentionally unaffected.
- **Per-user AI usage attribution** added without exposing cross-user
  data: usage is recorded per actor identity (request context via
  `AsyncLocalStorage` in `server/security.js`); `GET
  /api/providers/status` returns only the caller’s own totals
  (`yourUsage`). Covered by an isolation test (second account sees
  `null`).
- Re-verified unchanged: timing-safe auth, hashed sessions/recovery
  tokens, CSRF same-origin + `sec-fetch-site` guards, reader-role
  write enforcement, journal dual-consent AI gate, hidden-character
  exclusion from public endpoints, dev-store `fs.deny` (BUG-01),
  `INKVERSE_TRUST_PROXY` (BUG-02). `npm audit`: 0 vulnerabilities.
