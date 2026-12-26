-- Inkverse AI intelligence layer (migration 004)
-- Relational mirrors for project memories, consistency issues and plot
-- versions. The store document remains the source of truth; these tables
-- give FK integrity and indexes for dashboards, searches and analytics.
-- Additive and idempotent, like migrations 001-003.

CREATE TABLE IF NOT EXISTS ai_memories (
  novel_id    text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  id          text NOT NULL,
  kind        text,
  title       text,
  body        text,
  importance  integer NOT NULL DEFAULT 3,
  pinned      boolean NOT NULL DEFAULT false,
  status      text NOT NULL DEFAULT 'active',
  chapter_id  text,
  branch_id   text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (novel_id, id)
);

CREATE TABLE IF NOT EXISTS consistency_issues (
  novel_id   text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  id         text NOT NULL,
  kind       text,
  severity   text,
  status     text NOT NULL DEFAULT 'open',
  branch_id  text,
  chapter_id text,
  chapter    integer,
  title      text,
  data       jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (novel_id, id)
);

CREATE TABLE IF NOT EXISTS plot_versions (
  novel_id   text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  id         text NOT NULL,
  name       text,
  branch_id  text,
  nodes      jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (novel_id, id)
);

CREATE INDEX IF NOT EXISTS idx_ai_memories_novel_kind ON ai_memories(novel_id, kind);
CREATE INDEX IF NOT EXISTS idx_ai_memories_novel_status ON ai_memories(novel_id, status);
CREATE INDEX IF NOT EXISTS idx_consistency_novel_status_severity ON consistency_issues(novel_id, status, severity);
CREATE INDEX IF NOT EXISTS idx_plot_versions_novel ON plot_versions(novel_id);
