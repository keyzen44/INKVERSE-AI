-- Inkverse AI storage for serverless deployments (migration 011).
-- Object bytes live in PostgreSQL when no external object store is configured.
-- Uploads are still owner-scoped through the application and served only via
-- the authenticated /api/files/:id route. Additive and idempotent.

CREATE TABLE IF NOT EXISTS inkverse_file_objects (
  key         text PRIMARY KEY,
  bytes       bytea NOT NULL,
  size        integer NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
