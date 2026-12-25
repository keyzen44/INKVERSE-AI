-- Inkverse AI Phase 2 (migration 005): 3D worlds, character designs, cinematic scenes.
-- Relational mirrors for the document-first Phase 2 collections. The store
-- document remains the source of truth; these tables give FK integrity and
-- make worlds/designs/scenes queryable (e.g. scenes by chapter). Additive.

CREATE TABLE IF NOT EXISTS world_scenes (
  novel_id   text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  id         text NOT NULL,
  name       text,
  data       jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (novel_id, id)
);

CREATE TABLE IF NOT EXISTS character_designs (
  novel_id  text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  entity_id text NOT NULL,
  data      jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (novel_id, entity_id)
);

CREATE TABLE IF NOT EXISTS scenes3d (
  novel_id   text NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
  id         text NOT NULL,
  name       text,
  chapter_id text,
  data       jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (novel_id, id)
);

CREATE INDEX IF NOT EXISTS idx_world_scenes_novel ON world_scenes(novel_id);
CREATE INDEX IF NOT EXISTS idx_scenes3d_novel_chapter ON scenes3d(novel_id, chapter_id);
