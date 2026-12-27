-- Inkverse AI Phase 1 (migration 007): application foundation.
--
-- Adds the relational surface the multi-user application layer needs:
--   * profiles            — public-facing identity, one row per user
--   * user_preferences    — validated workspace/reader/writing preferences
--   * activity_events     — "recently opened" feed that powers the dashboard
--   * story_scenes        — narrative scenes inside chapters (queryable)
--   * worlds              — world-builder documents per story
--   * story_assets        — per-story imagery/library rows
--
-- Every table is additive and idempotent, and every user-facing table has a
-- real foreign key with ON DELETE CASCADE so deleting an account cannot leave
-- orphans behind. The document store stays the source of truth; these tables
-- are mirrors maintained by syncRelationalMirror().

CREATE TABLE IF NOT EXISTS profiles (
  user_id     text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  pen_name    text NOT NULL DEFAULT '',
  bio         text NOT NULL DEFAULT '',
  pronouns    text NOT NULL DEFAULT '',
  website     text NOT NULL DEFAULT '',
  avatar_url  text NOT NULL DEFAULT '',
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id     text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preferences jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS activity_events (
  id         text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('story', 'chapter', 'character', 'world', 'journal', 'reader', 'manga')),
  ref_id     text,
  novel_id   text,
  chapter_id text,
  label      text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS story_scenes (
  novel_id    text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  branch_id   text NOT NULL,
  chapter_id  text NOT NULL,
  scene_id    text NOT NULL,
  title       text,
  order_index integer NOT NULL DEFAULT 0,
  data        jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (novel_id, branch_id, chapter_id, scene_id)
);

CREATE TABLE IF NOT EXISTS worlds (
  novel_id  text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  id        text NOT NULL,
  name      text,
  kind      text,
  summary   text,
  data      jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (novel_id, id)
);

CREATE TABLE IF NOT EXISTS story_assets (
  novel_id   text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  id         text NOT NULL,
  kind       text,
  name       text,
  url        text,
  data       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (novel_id, id)
);

CREATE INDEX IF NOT EXISTS idx_profiles_pen_name ON profiles(pen_name);
CREATE INDEX IF NOT EXISTS idx_activity_user_created ON activity_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_user_kind ON activity_events(user_id, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_novel ON activity_events(novel_id);
CREATE INDEX IF NOT EXISTS idx_story_scenes_chapter ON story_scenes(novel_id, branch_id, chapter_id);
CREATE INDEX IF NOT EXISTS idx_worlds_novel ON worlds(novel_id);
CREATE INDEX IF NOT EXISTS idx_story_assets_novel ON story_assets(novel_id);
CREATE INDEX IF NOT EXISTS idx_reading_progress_user_updated ON reading_progress(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_journal_owner_date ON journal_entries(owner_id, entry_date DESC);
