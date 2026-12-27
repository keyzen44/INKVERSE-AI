-- Inkverse AI Phase 4 (migration 009): world builder + story intelligence.
--
-- The world document, locations, world bible entries, periods, timelines and
-- timeline dependencies all live inside `branches.data` (jsonb) so the JSON
-- store and PostgreSQL stay identical without schema churn. This migration
-- only prepares opt-in vector storage for persistent story memory.
--
-- pgvector is optional. If the server cannot install the extension the
-- migration still succeeds and retrieval keeps running in process; the author
-- can retry from POST /api/context/vector/setup once the extension is
-- available. Nothing here is required for authoring.

DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS vector;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pgvector is unavailable; context_embeddings will stay in process until the extension is installed.';
  END;

  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    BEGIN
      CREATE TABLE IF NOT EXISTS context_embeddings (
        novel_id  text NOT NULL,
        item_id   text NOT NULL,
        kind      text NOT NULL,
        body      text NOT NULL,
        embedding vector(256) NOT NULL,
        updated   timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (novel_id, item_id)
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'context_embeddings could not be created: %', SQLERRM;
    END;

    BEGIN
      CREATE INDEX IF NOT EXISTS context_embeddings_cosine_idx
        ON context_embeddings USING hnsw (embedding vector_cosine_ops);
    EXCEPTION WHEN OTHERS THEN
      -- Older pgvector builds have no HNSW; exact search still works.
      RAISE NOTICE 'context_embeddings HNSW index unavailable: %', SQLERRM;
    END;
  END IF;
END $$;
