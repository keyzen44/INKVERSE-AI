# Contributing to Inkverse AI

Thank you for helping build a creative, privacy-first writing platform.

## Development

1. Use Node.js 22 or newer.
2. Run `npm ci` and `npm run dev`.
3. Keep changes incremental and preserve existing routes and user content.
4. Run `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:ui` before opening a pull request. UI changes also need `npm run test:resilience` for loading/error/empty states.
5. Use isolated `INKVERSE_DATA_FILE` paths for tests. Never commit `data/store.json`, credentials, or private writing.

## Pull requests

- Explain the user-facing change, affected files, and data/security impact.
- Add regression tests for behavior and authorization changes.
- Do not disable failing tests or replace real functionality with mock data.
- Keep dependencies minimal and compatible with the MIT license.
- Use descriptive commits and avoid unrelated refactors.

## Reporting issues

Include steps to reproduce, expected versus actual behavior, operating system, Node version, and sanitized logs. Never include passwords, API keys, recovery tokens, or private story content.
