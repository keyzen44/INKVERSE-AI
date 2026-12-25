/*
 * Real-PostgreSQL verification for the persistence layer.
 *
 * Runs the actual migration files (001-003) and the relational mirror
 * against real PostgreSQL semantics: PGlite (PostgreSQL compiled to WASM,
 * in-process) by default, or a real server when INKVERSE_PG_URL is set.
 * Unlike the fake-pool tests in hardening.test.js, these tests exercise
 * the real SQL parser, foreign keys, indexes and transaction rollback.
 * The suite skips cleanly when neither engine is available.
 *
 * PGlite is a genuine PostgreSQL build, so parser/FK/transaction behaviour
 * matches production; deployment against a server PostgreSQL is still
 * validated separately (compose.yaml + `npm run db:migrate`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { runMigrations, syncRelationalMirror, PostgresBackend, backupToFile, restoreFromFile } = await import('../server/postgres.js');

/** Wrap a PGlite instance in the pool shape server/postgres.js expects. */
async function pglitePool() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  const query = async (text, params) => {
    if (params && params.length) return db.query(text, params);
    // No-parameter calls may be multi-statement migration scripts.
    const stripped = text.replace(/--[^\n]*/g, '');
    const parts = stripped.split(';').map(s => s.trim()).filter(Boolean);
    if (parts.length > 1) { await db.exec(text); return { rows: [] }; }
    return db.query(text);
  };
  return {
    query,
    connect: async () => ({ query, release() {} }),
    end: () => db.close(),
  };
}

async function realPgPool() {
  const { Client } = await import('pg');
  const client = new Client({ connectionString: process.env.INKVERSE_PG_URL });
  await client.connect();
  const query = (text, params) => client.query(text, params);
  return { query, connect: async () => ({ query, release() {} }), end: () => client.end() };
}

let engine = null;
if (process.env.INKVERSE_PG_URL) {
  engine = realPgPool;
} else {
  try {
    await import('@electric-sql/pglite');
    engine = pglitePool;
  } catch { /* optional devDependency */ }
}
const skip = engine ? false : '@electric-sql/pglite not installed and INKVERSE_PG_URL not set';

function fixture() {
  return {
    schemaVersion: 4,
    novels: [
      {
        id: 'novel-1', title: 'Mirror Story', genre: 'Fantasy', ownerId: 'user-1', mainBranchId: 'main',
        publication: { visibility: 'public', chapters: { ch1: { published: true } }, warnings: [] },
        branches: [{
          id: 'main', name: 'Main storyline', status: 'active', forkChapter: 0,
          data: {
            chapters: [
              { id: 'ch1', number: 1, title: 'First', status: 'written', revision: 2, content: 'Once upon a time.' },
              { id: 'ch2', number: 2, title: 'Second', status: 'draft', revision: 1, content: 'It continued.' },
            ],
            entities: [
              { id: 'ent-hero', name: 'Kael Voss', type: 'character' },
              { id: 'ent-place', name: 'Emberfall', type: 'location' },
            ],
          },
        }],
      },
      {
        id: 'novel-2', title: 'Second Story', genre: 'Sci-Fi', ownerId: null, mainBranchId: 'main',
        publication: { visibility: 'private', chapters: {}, warnings: [] },
        branches: [{ id: 'main', name: 'Main', status: 'active', forkChapter: 0, data: { chapters: [], entities: [] } }],
      },
    ],
    community: [
      { id: 'cmt-1', novelId: 'novel-1', userId: 'user-2', authorId: 'user-1', type: 'comment', text: 'Great chapter', rating: 5, hidden: false, created: '2026-12-24T10:00:00Z' },
    ],
    notifications: [
      { id: 'ntf-1', userId: 'user-1', message: 'New comment', read: false, created: '2026-12-24T11:00:00Z' },
    ],
    reading: [
      { userId: 'user-2', novelId: 'novel-1', chapterId: 'ch1', progress: 0.5, bookmarked: true },
    ],
    files: [
      { id: 'file-1', ownerId: 'user-1', name: 'cover.png', mime: 'image/png', size: 1234, storageKey: 'user-1/cover.png', public: false, created: '2026-12-24T09:00:00Z' },
    ],
  };
}

test('migrations 001-003 apply against real PostgreSQL and are idempotent', { skip }, async (t) => {
  const pool = await engine();
  t.after(() => pool.end().catch(() => {}));
  const first = await runMigrations(pool);
  assert.deepEqual(first.ran, ['001_core', '002_indexes', '003_normalize', '004_intelligence', '005_phase2', '006_phase3']);
  const second = await runMigrations(pool);
  assert.deepEqual(second.ran, []);
  const { rows } = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename");
  const names = rows.map(r => r.tablename);
  for (const expected of ['inkverse_store', 'inkverse_migrations', 'users', 'sessions', 'password_resets', 'novels', 'journal_entries', 'reading_progress', 'branches', 'chapters', 'characters', 'comments', 'notifications', 'files', 'ai_memories', 'consistency_issues', 'plot_versions', 'world_scenes', 'character_designs', 'scenes3d', 'character_locks', 'collaboration_rooms', 'companion_data', 'collections']) {
    assert.ok(names.includes(expected), `missing table ${expected}`);
  }
});

test('PostgresBackend persists the document and mirrors relational rows; FK cascades work', { skip }, async (t) => {
  const pool = await engine();
  t.after(() => pool.end().catch(() => {}));
  await runMigrations(pool);
  const backend = new PostgresBackend(pool);
  assert.equal(await backend.init(), null);
  await backend.saveNow(fixture());
  const loaded = await backend.init();
  assert.equal(loaded.schemaVersion, 4);
  assert.equal(loaded.novels.length, 2);

  const count = async (sql, params) => Number((await pool.query(sql, params)).rows[0].c);
  assert.equal(await count('SELECT count(*) AS c FROM novels'), 2);
  assert.equal(await count('SELECT count(*) AS c FROM branches'), 2);
  assert.equal(await count('SELECT count(*) AS c FROM chapters'), 2);
  assert.equal(await count('SELECT count(*) AS c FROM characters'), 2);
  assert.equal(await count('SELECT count(*) AS c FROM comments'), 1);
  assert.equal(await count('SELECT count(*) AS c FROM notifications WHERE read = false'), 1);
  assert.equal(await count('SELECT count(*) AS c FROM reading_progress WHERE bookmarked = true'), 1);
  assert.equal(await count('SELECT count(*) AS c FROM files'), 1);

  // FK cascade from migration 003: deleting the novel removes its chapters.
  await pool.query('DELETE FROM novels WHERE id = $1', ['novel-1']);
  assert.equal(await count('SELECT count(*) AS c FROM chapters WHERE novel_id = $1', ['novel-1']), 0);
  assert.equal(await count('SELECT count(*) AS c FROM branches WHERE novel_id = $1', ['novel-1']), 0);
});

test('mirror transaction rolls back completely on failure', { skip }, async (t) => {
  const pool = await engine();
  t.after(() => pool.end().catch(() => {}));
  await runMigrations(pool);
  const poisoned = fixture();
  poisoned.novels[1] = { ...poisoned.novels[1], id: null };
  await assert.rejects(syncRelationalMirror(pool, poisoned));
  const { rows } = await pool.query('SELECT count(*) AS c FROM novels');
  assert.equal(Number(rows[0].c), 0, 'first novel insert must roll back with the transaction');
});

test('backup file restores document and mirror into a fresh database', { skip }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-pglite-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = await engine();
  const dest = await engine();
  t.after(async () => { await source.end().catch(() => {}); await dest.end().catch(() => {}); });
  await runMigrations(source);
  await runMigrations(dest);
  await new PostgresBackend(source).saveNow(fixture());
  const target = path.join(dir, 'backup.json');
  const backed = await backupToFile(source, target);
  assert.equal(backed.novels, 2);
  const restored = await restoreFromFile(dest, target);
  assert.equal(restored.novels, 2);
  const loaded = await new PostgresBackend(dest).init();
  assert.deepEqual(loaded.novels.map(n => n.id).sort(), ['novel-1', 'novel-2']);
  const { rows } = await dest.query('SELECT count(*) AS c FROM chapters');
  assert.equal(Number(rows[0].c), 2);
});
