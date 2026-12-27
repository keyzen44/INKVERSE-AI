#!/usr/bin/env node
/*
 * Phase 10 database performance probe.
 *
 * Uses PGlite (PostgreSQL compiled to WASM) so it can run without a database
 * server. It measures migrations, a document save with 100 chapters and 100
 * entities, a document load, and an indexed chapter query. Label the output
 * honestly: this is in-process WASM, not a network PostgreSQL benchmark.
 */
import { performance } from 'node:perf_hooks';
import { PGlite } from '@electric-sql/pglite';
import { runMigrations, PostgresBackend } from '../server/postgres.js';
import { makeNovel } from '../server/seed.js';

const db = new PGlite();
const query = async (text, params) => {
  if (params?.length) return db.query(text, params);
  const stripped = text.replace(/--[^\n]*/g, '');
  const parts = stripped.split(';').map(part => part.trim()).filter(Boolean);
  if (parts.length > 1) { await db.exec(text); return { rows: [] }; }
  return db.query(text);
};
const pool = { query, connect: async () => ({ query, release() {} }), end: () => db.close() };
const timed = async fn => { const started = performance.now(); const value = await fn(); return { ms: Number((performance.now() - started).toFixed(2)), value }; };
const percentile = (values, p) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]; };

try {
  const migrations = await timed(() => runMigrations(pool));
  const novel = makeNovel('DB performance fixture', 'Fantasy');
  const branch = novel.branches[0];
  for (let i = 0; i < 100; i++) branch.data.chapters.push({ id: `ch-${i}`, number: i + 100, title: `Chapter ${i}`, status: 'Draft', revision: 1, content: 'A sentence about a lantern and a harbor. '.repeat(40) });
  for (let i = 0; i < 100; i++) branch.data.entities.push({ id: `ent-${i}`, name: `Entity ${i}`, type: 'Character' });
  const doc = { schemaVersion: 11, novels: [novel], accounts: [], community: [], notifications: [], reading: [], files: [] };
  const backend = new PostgresBackend(pool);
  await backend.init();
  const save = await timed(() => backend.saveNow(doc));
  const load = await timed(() => backend.init());
  const reads = [];
  for (let i = 0; i < 50; i++) reads.push((await timed(() => pool.query('SELECT chapter_id, title FROM chapters WHERE novel_id = $1 ORDER BY number LIMIT 20', [novel.id]))).ms);
  const count = await pool.query('SELECT count(*) AS c FROM chapters WHERE novel_id = $1', [novel.id]);
  console.log(JSON.stringify({
    engine: 'PGlite (PostgreSQL WASM, in-process; not a server)',
    migrations: migrations.ms,
    appliedMigrations: migrations.value.ran.length,
    save100Chapters100EntitiesMs: save.ms,
    loadDocumentMs: load.ms,
    indexedChapterQuery: { n: reads.length, p50: Number(percentile(reads, 50).toFixed(2)), p95: Number(percentile(reads, 95).toFixed(2)), max: Number(percentile(reads, 100).toFixed(2)) },
    mirroredChapters: Number(count.rows[0].c),
  }, null, 2));
} finally {
  await db.close();
}
