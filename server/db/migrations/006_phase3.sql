-- Inkverse AI Phase 3 (migration 006): consistency locks, collaboration
-- rooms, reading-companion data, community collections.
-- Relational mirrors for the document-first Phase 3 collections. The store
-- document remains the source of truth; these tables give FK integrity and
-- make locks/rooms/collections queryable. Companion data is keyed by
-- (user, novel) — never shared between readers. Additive only.

CREATE TABLE IF NOT EXISTS character_locks (
  novel_id   text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  entity_id  text NOT NULL,
  data       jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (novel_id, entity_id)
);

CREATE TABLE IF NOT EXISTS collaboration_rooms (
  novel_id   text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  id         text NOT NULL,
  name       text,
  data       jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (novel_id, id)
);

CREATE TABLE IF NOT EXISTS companion_data (
  user_id    text NOT NULL,
  novel_id   text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  data       jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, novel_id)
);

CREATE TABLE IF NOT EXISTS collections (
  user_id    text NOT NULL,
  id         text NOT NULL,
  name       text,
  data       jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_character_locks_novel ON character_locks(novel_id);
CREATE INDEX IF NOT EXISTS idx_collaboration_rooms_novel ON collaboration_rooms(novel_id);
CREATE INDEX IF NOT EXISTS idx_companion_data_novel ON companion_data(novel_id);
CREATE INDEX IF NOT EXISTS idx_collections_user ON collections(user_id);
