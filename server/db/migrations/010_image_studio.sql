-- Inkverse AI Phase 5 (migration 010): AI image generation studio.
--
-- Images and their jobs are authored inside the story document
-- (`novel.imageAssets`, `data.imageJobs`) so the JSON store and PostgreSQL
-- stay identical. The binary artwork itself lives in the configured storage
-- backend (local disk or S3) behind `/api/files/:id`; these tables mirror the
-- metadata so operators can query/inspect artwork without loading the whole
-- document, and so generation history survives document compaction.

CREATE TABLE IF NOT EXISTS image_assets (
  novel_id    text NOT NULL,
  id          text NOT NULL,
  kind        text NOT NULL DEFAULT '',
  provider    text NOT NULL DEFAULT '',
  model       text NOT NULL DEFAULT '',
  file_id     text NOT NULL DEFAULT '',
  width       integer NOT NULL DEFAULT 0,
  height      integer NOT NULL DEFAULT 0,
  bytes       integer NOT NULL DEFAULT 0,
  starred     boolean NOT NULL DEFAULT false,
  data        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (novel_id, id)
);

CREATE INDEX IF NOT EXISTS image_assets_kind_idx ON image_assets (novel_id, kind);

CREATE TABLE IF NOT EXISTS image_jobs (
  novel_id    text NOT NULL,
  id          text NOT NULL,
  status      text NOT NULL DEFAULT '',
  kind        text NOT NULL DEFAULT '',
  provider    text NOT NULL DEFAULT '',
  attempts    integer NOT NULL DEFAULT 0,
  data        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (novel_id, id)
);

CREATE INDEX IF NOT EXISTS image_jobs_status_idx ON image_jobs (status);
