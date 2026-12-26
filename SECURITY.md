# Security policy

## Reporting a vulnerability

Use GitHub’s private vulnerability reporting if available. Otherwise contact the repository maintainers privately. Do not open a public issue containing credentials, private writing, exploit payloads, or user data.

Include affected versions or commits, a minimal reproduction, impact, and suggested mitigations. Please allow maintainers time to investigate and release a fix before public disclosure.

## Supported configuration

- Use `INKVERSE_AUTH_MODE=accounts` for multi-user deployments.
- Use HTTPS and `INKVERSE_COOKIE_SECURE=true` behind a trusted proxy.
- Configure `INKVERSE_ALLOWED_ORIGINS` for explicitly trusted frontend origins.
- Keep OpenAI and SMTP credentials server-side; never use a `VITE_` prefix for secrets.
- Keep `INKVERSE_DEV_RECOVERY` off in production.
- Back up the persistent data volume externally and restrict filesystem access.

## Scope and limitations

The application uses an atomic single-process JSON store, not a multi-tenant SQL database. Account passwords use salted scrypt; session and recovery tokens are hashed. Public reader projections exclude unpublished chapters and private story data. Secret and prompt-injection filtering is conservative and heuristic, not a guarantee against arbitrary model paraphrases.
