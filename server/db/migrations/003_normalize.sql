-- Inkverse AI relational normalization (migration 003)
-- Mirrors of the document store's hot entities for queryability/FK integrity.
-- The branch-scoped story model itself stays in branches.data (jsonb), where
-- it provides genuine benefit; chapters/characters are additionally indexed
-- relationally. This migration is additive and idempotent.

CREATE TABLE IF NOT EXISTS branches (
  novel_id     text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  id           text NOT NULL,
  name         text,
  status       text,
  fork_chapter integer NOT NULL DEFAULT 0,
  is_main      boolean NOT NULL DEFAULT false,
  data         jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (novel_id, id)
);

CREATE TABLE IF NOT EXISTS chapters (
  novel_id    text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  branch_id   text NOT NULL,
  chapter_id  text NOT NULL,
  number      integer,
  title       text,
  status      text,
  revision    integer NOT NULL DEFAULT 1,
  content     text NOT NULL DEFAULT '',
  published   boolean NOT NULL DEFAULT false,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (novel_id, branch_id, chapter_id)
);

CREATE TABLE IF NOT EXISTS characters (
  novel_id    text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  branch_id   text NOT NULL,
  entity_id   text NOT NULL,
  name        text,
  entity_type text,
  data        jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (novel_id, branch_id, entity_id)
);

CREATE TABLE IF NOT EXISTS comments (
  id         text PRIMARY KEY,
  novel_id   text REFERENCES novels(id) ON DELETE CASCADE,
  user_id    text,
  author_id  text,
  type       text,
  text       text,
  rating     integer,
  hidden     boolean NOT NULL DEFAULT false,
  created_at timestamptz,
  data       jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS notifications (
  id         text PRIMARY KEY,
  user_id    text NOT NULL,
  message    text,
  read       boolean NOT NULL DEFAULT false,
  created_at timestamptz,
  data       jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS files (
  id          text PRIMARY KEY,
  owner_id    text NOT NULL,
  name        text,
  mime        text,
  size        integer,
  storage_key text,
  public      boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chapters_novel_branch_number ON chapters(novel_id, branch_id, number);
CREATE INDEX IF NOT EXISTS idx_characters_novel_name ON characters(novel_id, name);
CREATE INDEX IF NOT EXISTS idx_branches_novel_status ON branches(novel_id, status);
CREATE INDEX IF NOT EXISTS idx_comments_novel_created ON comments(novel_id, created_at);
CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, read);
CREATE INDEX IF NOT EXISTS idx_files_owner ON files(owner_id);
