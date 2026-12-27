/**
 * Phase 4 — local embeddings and optional pgvector bridge.
 *
 * Retrieval must work with no model, no API key and no PostgreSQL extension.
 * The default embedding is a deterministic bag-of-words projection into 256
 * dimensions with L2 normalisation (the hashing trick), so identical text
 * always produces identical vectors and tests can assert real ranking.
 *
 * When PostgreSQL has the `vector` extension the same vectors can be persisted
 * (`POST /api/context/vector/setup`) and searched with the `<=>` cosine
 * operator; otherwise retrieval uses the same vectors in process. Nothing
 * here changes the JSON document, which stays the source of truth.
 */
import crypto from 'node:crypto';

export const EMBEDDING_DIMENSIONS = 256;
export const EMBEDDING_MODEL = 'local-hash-256';

const STOPWORDS = new Set('the a an and or of to in on at for with by from as is was were are be been being has have had he she it they them his her its their this that these those who whom which what when where why how not no yes if but so than then there here all any some more most other only over under again further once out up down off about into through during before after above below between both each few own same too very can will just should now'.split(' '));

export function embeddingTokens(text) {
  return (String(text || '').toLowerCase().match(/[a-z0-9][a-z0-9'-]{1,}/g) || []).filter(word => !STOPWORDS.has(word));
}

const hash = word => parseInt(crypto.createHash('sha256').update(word).digest('hex').slice(0, 8), 16) % EMBEDDING_DIMENSIONS;

/** Deterministic embedding for a passage. */
export function embed(text) {
  const vector = new Array(EMBEDDING_DIMENSIONS).fill(0);
  const tokens = embeddingTokens(text);
  for (const token of tokens) {
    vector[hash(token)] += 1;
    // A light bigram signal keeps word order meaningful without a model.
    const index = tokens.indexOf(token);
    const next = tokens[index + 1];
    if (next) vector[hash(`${token}:${next}`)] += 0.5;
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return norm ? vector.map(value => Math.round((value / norm) * 1e6) / 1e6) : vector;
}

export function cosine(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return 0;
  let dot = 0;
  for (let index = 0; index < left.length; index += 1) dot += left[index] * (right[index] || 0);
  return Math.round(dot * 1000) / 1000;
}

export const toPgVector = vector => `[${vector.map(value => Number(value).toFixed(6)).join(',')}]`;

/**
 * Report whether the database can store vectors. Never throws: a missing
 * extension, a JSON store or a failed query all report `available: false` with
 * a reason, and retrieval keeps working locally.
 */
export async function vectorStatus(store) {
  const base = { model: EMBEDDING_MODEL, dimensions: EMBEDDING_DIMENSIONS, storage: 'in-process' };
  if (!store?.postgres?.query) return { ...base, available: false, reason: 'json-store' };
  try {
    const result = await store.postgres.query("SELECT extname FROM pg_extension WHERE extname = 'vector'");
    const rows = result?.rows || [];
    if (!rows.length) return { ...base, available: false, reason: 'extension-missing' };
    const table = await store.postgres.query("SELECT to_regclass('public.context_embeddings') AS name");
    const exists = Boolean(table?.rows?.[0]?.name);
    return { ...base, available: true, storage: exists ? 'pgvector' : 'in-process', table: exists };
  } catch (error) {
    return { ...base, available: false, reason: `database-error: ${error?.message || 'unknown'}` };
  }
}

/** Opt-in: create the extension and table when the server supports it. */
export async function ensureVectorSchema(store) {
  if (!store?.postgres?.query) throw Object.assign(new Error('Vector storage needs PostgreSQL.'), { status: 400, code: 'postgres_required' });
  try {
    await store.postgres.query('CREATE EXTENSION IF NOT EXISTS vector');
    await store.postgres.query(`CREATE TABLE IF NOT EXISTS context_embeddings (
      novel_id text NOT NULL,
      item_id text NOT NULL,
      kind text NOT NULL,
      body text NOT NULL,
      embedding vector(${EMBEDDING_DIMENSIONS}) NOT NULL,
      updated timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (novel_id, item_id)
    )`);
    return { ok: true, ...(await vectorStatus(store)) };
  } catch (error) {
    throw Object.assign(new Error('pgvector is not available on this database. Retrieval keeps working in process.'), { status: 409, code: 'pgvector_unavailable', cause: error });
  }
}

/** Store vectors in PostgreSQL when the table exists. Never fails a request. */
export async function persistEmbeddings(store, novelId, items) {
  if (!store?.postgres?.query) return { stored: 0, storage: 'in-process' };
  const status = await vectorStatus(store);
  if (!status.available || status.storage !== 'pgvector') return { stored: 0, storage: 'in-process' };
  let stored = 0;
  for (const item of items) {
    try {
      await store.postgres.query(
        `INSERT INTO context_embeddings (novel_id, item_id, kind, body, embedding) VALUES ($1, $2, $3, $4, $5::vector)
         ON CONFLICT (novel_id, item_id) DO UPDATE SET kind = EXCLUDED.kind, body = EXCLUDED.body, embedding = EXCLUDED.embedding, updated = now()`,
        [novelId, item.id, item.kind, String(item.text || '').slice(0, 8000), toPgVector(item.vector)],
      );
      stored += 1;
    } catch { /* a failing row must not break authoring */ }
  }
  return { stored, storage: 'pgvector' };
}
