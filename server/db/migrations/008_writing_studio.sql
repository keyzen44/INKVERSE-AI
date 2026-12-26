-- Inkverse AI Phase 2 (migration 008): advanced AI writer studio.
--
-- Adds the relational mirror for AI generation history. Suggestions are
-- recorded per story so the studio can show what the model produced, whether
-- the author accepted it, and which model/prompt size was used — never to
-- apply edits automatically.
--
-- Additive and idempotent; ON DELETE CASCADE keeps the table clean when a story
-- is purged from the trash. The document store stays the source of truth.

CREATE TABLE IF NOT EXISTS ai_generations (
  id          text PRIMARY KEY,
  novel_id    text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  tool        text NOT NULL,
  provider    text NOT NULL DEFAULT '',
  model       text NOT NULL DEFAULT '',
  chapter_id  text,
  status      text NOT NULL DEFAULT 'suggested' CHECK (status IN ('streaming', 'suggested', 'accepted', 'rejected', 'dismissed', 'cancelled', 'error')),
  input_chars integer NOT NULL DEFAULT 0,
  output_chars integer NOT NULL DEFAULT 0,
  latency_ms  integer,
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  data        jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS ai_generations_novel_created_idx ON ai_generations (novel_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_generations_tool_idx ON ai_generations (tool, status);
