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

test('migrations 001-003 apply against real PostgreSQL and are idempotent', { skip, timeout: 180000 }, async (t) => {
  const pool = await engine();
  t.after(() => pool.end().catch(() => {}));
  const first = await runMigrations(pool);
  assert.deepEqual(first.ran, ['001_core', '002_indexes', '003_normalize', '004_intelligence', '005_phase2', '006_phase3', '007_foundation', '008_writing_studio', '009_world_intelligence', '010_image_studio', '011_file_objects']);
  const second = await runMigrations(pool);
  assert.deepEqual(second.ran, []);
  const { rows } = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename");
  const names = rows.map(r => r.tablename);
  for (const expected of ['inkverse_store', 'inkverse_migrations', 'users', 'sessions', 'password_resets', 'novels', 'journal_entries', 'reading_progress', 'branches', 'chapters', 'characters', 'comments', 'notifications', 'files', 'ai_memories', 'consistency_issues', 'plot_versions', 'world_scenes', 'character_designs', 'scenes3d', 'character_locks', 'collaboration_rooms', 'companion_data', 'collections', 'profiles', 'user_preferences', 'activity_events', 'story_scenes', 'worlds', 'story_assets', 'image_assets', 'image_jobs', 'inkverse_file_objects']) {
    assert.ok(names.includes(expected), `missing table ${expected}`);
  }
});

test('PostgresBackend flush surfaces a debounced write failure and permits a later retry', async () => {
  const backend = new PostgresBackend({}, { debounceMs: 0, logger: { error() {} } });
  let shouldFail = true;
  const persisted = [];
  backend.saveNow = async snapshot => {
    if (shouldFail) throw new Error('simulated PostgreSQL outage');
    persisted.push(snapshot);
  };

  backend.scheduleSave({ revision: 1 });
  await new Promise(resolve => setTimeout(resolve, 10));
  await assert.rejects(backend.flush(), /simulated PostgreSQL outage/);

  shouldFail = false;
  backend.scheduleSave({ revision: 2 });
  await new Promise(resolve => setTimeout(resolve, 10));
  await backend.flush();
  assert.deepEqual(persisted, [{ revision: 2 }]);
});

test('PostgresBackend persists the document and mirrors relational rows; FK cascades work', { skip, timeout: 180000 }, async (t) => {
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

test('SQL injection payloads are stored as literals and never executed', { skip, timeout: 180000 }, async (t) => {
  const pool = await engine();
  t.after(() => pool.end().catch(() => {}));
  await runMigrations(pool);
  const hostile = fixture();
  hostile.novels[0].title = "'; DROP TABLE novels; --";
  hostile.novels[0].branches[0].data.chapters[0].title = "'); DROP TABLE chapters; --";
  hostile.novels[0].branches[0].data.chapters[0].content = "x'); DELETE FROM chapters; --";
  hostile.novels[0].branches[0].data.entities[0].name = "' OR '1'='1";
  hostile.community[0].text = "'); DELETE FROM comments; --";
  await syncRelationalMirror(pool, hostile);
  const title = await pool.query('SELECT title FROM novels WHERE id = $1', ['novel-1']);
  assert.equal(title.rows[0].title, "'; DROP TABLE novels; --");
  const chapter = await pool.query('SELECT title, content FROM chapters WHERE novel_id = $1 AND chapter_id = $2', ['novel-1', 'ch1']);
  assert.equal(chapter.rows[0].title, "'); DROP TABLE chapters; --");
  assert.equal(chapter.rows[0].content, "x'); DELETE FROM chapters; --");
  const entity = await pool.query('SELECT name FROM characters WHERE novel_id = $1 AND entity_id = $2', ['novel-1', 'ent-hero']);
  assert.equal(entity.rows[0].name, "' OR '1'='1");
  const tables = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
  const names = tables.rows.map(row => row.tablename);
  for (const expected of ['novels', 'chapters', 'comments']) assert.ok(names.includes(expected), `injection dropped ${expected}`);
  const counts = await pool.query('SELECT (SELECT count(*) FROM chapters) AS chapters, (SELECT count(*) FROM comments) AS comments');
  assert.equal(Number(counts.rows[0].chapters), 2);
  assert.equal(Number(counts.rows[0].comments), 1);
});

test('mirror transaction rolls back completely on failure', { skip, timeout: 180000 }, async (t) => {
  const pool = await engine();
  t.after(() => pool.end().catch(() => {}));
  await runMigrations(pool);
  const poisoned = fixture();
  poisoned.novels[1] = { ...poisoned.novels[1], id: null };
  await assert.rejects(syncRelationalMirror(pool, poisoned));
  const { rows } = await pool.query('SELECT count(*) AS c FROM novels');
  assert.equal(Number(rows[0].c), 0, 'first novel insert must roll back with the transaction');
});

test('backup file restores document and mirror into a fresh database', { skip, timeout: 180000 }, async (t) => {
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

test('Phase 1 foundation tables mirror accounts, profiles, preferences, activity and scenes', { skip, timeout: 180000 }, async (t) => {
  const pool = await engine();
  t.after(() => pool.end().catch(() => {}));
  await runMigrations(pool);
  const backend = new PostgresBackend(pool);
  const count = async (sql, params = []) => Number((await pool.query(sql, params)).rows[0].c);

  await backend.saveNow({
    schemaVersion: 9,
    accounts: [{ id: 'user-1', email: 'alice@example.com', name: 'Alice', penName: 'A. L. Verne', bio: 'Quiet apocalypses.', role: 'both', salt: 'salt-1', hash: 'hash-1', pronouns: 'she/her', website: 'https://example.com', avatarUrl: '', preferences: { theme: 'light', writing: { dailyGoal: 1200 } }, created: '2026-12-01T00:00:00Z' }],
    sessions: [{ hash: 'a'.repeat(64), userId: 'user-1', expires: Date.now() + 86400000, created: '2026-12-01T00:00:00Z' }],
    journals: [{ id: 'journal-1', ownerId: 'user-1', privacy: 'private', date: '2026-12-20', title: 'A private day', content: 'Only mine.', tags: [], mood: 'calm' }],
    activity: [{ id: 'activity-1', userId: 'user-1', kind: 'story', refId: 'novel-1', novelId: 'novel-1', chapterId: null, label: 'Opened', created: '2026-12-20T10:00:00Z' }],
    novels: [{
      id: 'novel-1', ownerId: 'user-1', title: 'Foundation', genre: 'Fantasy', publication: { visibility: 'private', chapters: {} },
      worlds3d: [{ id: 'world-1', name: 'Glass Harbour', terrain: 'coast' }],
      aiHistory: [{ id: 'gen-1', tool: 'enhance-narration', provider: 'ollama', model: 'inkverse-test', chapterId: 'chapter-1', inputChars: 120, output: 'Polished prose.', status: 'accepted', created: '2026-12-20T11:00:00Z', latencyMs: 420 }],
      branches: [{
        id: 'main', name: 'Main storyline', status: 'active', forkChapter: 0,
        data: {
          chapters: [{ id: 'chapter-1', number: 1, title: 'One', content: 'Words here.', scenes: [{ id: 'scene-1', title: 'Opening', content: 'A lantern.' }] }],
          entities: [{ id: 'char-1', type: 'Character', name: 'Mira' }],
          assets: [{ id: 'asset-1', type: 'cover', name: 'Cover', url: '/assets/cover.jpg' }],
        },
      }],
    }],
    reading: [], community: [], notifications: [], files: [], collections: [],
  });

  assert.equal(await count('SELECT count(*) AS c FROM users'), 1);
  assert.equal(await count('SELECT count(*) AS c FROM profiles WHERE pronouns = $1', ['she/her']), 1);
  assert.equal(await count("SELECT count(*) AS c FROM user_preferences WHERE preferences->>'theme' = 'light'"), 1);
  assert.equal(await count('SELECT count(*) AS c FROM sessions'), 1);
  assert.equal(await count('SELECT count(*) AS c FROM journal_entries'), 1);
  assert.equal(await count('SELECT count(*) AS c FROM activity_events'), 1);
  assert.equal(await count('SELECT count(*) AS c FROM story_scenes'), 1);
  assert.equal(await count('SELECT count(*) AS c FROM worlds'), 1);
  assert.equal(await count('SELECT count(*) AS c FROM story_assets'), 1);
  assert.equal(await count('SELECT count(*) AS c FROM ai_generations WHERE tool = $1 AND status = $2', ['enhance-narration', 'accepted']), 1, 'AI generations mirror with their status');

  // FK cascades: removing the story clears its scenes/worlds/assets, removing
  // the account clears profile, preferences, sessions and activity.
  await pool.query('DELETE FROM novels WHERE id = $1', ['novel-1']);
  assert.equal(await count('SELECT count(*) AS c FROM story_scenes'), 0);
  assert.equal(await count('SELECT count(*) AS c FROM worlds'), 0);
  assert.equal(await count('SELECT count(*) AS c FROM story_assets'), 0);
  assert.equal(await count('SELECT count(*) AS c FROM ai_generations'), 0);

  await pool.query('DELETE FROM users WHERE id = $1', ['user-1']);
  assert.equal(await count('SELECT count(*) AS c FROM profiles'), 0);
  assert.equal(await count('SELECT count(*) AS c FROM user_preferences'), 0);
  assert.equal(await count('SELECT count(*) AS c FROM sessions'), 0);
  assert.equal(await count('SELECT count(*) AS c FROM activity_events'), 0);
  assert.equal(await count('SELECT count(*) AS c FROM journal_entries'), 1, 'journal rows are purged by the account-deletion route, not by a user FK');
});

test('two app instances using the same PostgreSQL document can overwrite each other (last-write-wins)', { skip, timeout: 180000 }, async (t) => {
  const pool = await engine();
  t.after(() => pool.end().catch(() => {}));
  await runMigrations(pool);
  const seedBackend = new PostgresBackend(pool);
  const seed = fixture();
  seed.schemaVersion = 11;
  seed.novels[0].title = 'Original title';
  seed.novels[0].branches[0].data.chapters[0].content = 'Original chapter text.';
  await seedBackend.saveNow(seed);

  // Two replicas load the same whole-document row at startup.
  const replicaA = new PostgresBackend(pool);
  const replicaB = new PostgresBackend(pool);
  const documentA = await replicaA.init();
  const documentB = await replicaB.init();
  assert.equal(documentA.novels[0].title, 'Original title');
  assert.equal(documentB.novels[0].title, 'Original title');

  // A saves a change. There is no version/etag/compare-and-swap in the write.
  documentA.novels[0].title = 'Title from instance A';
  documentA.novels[0].branches[0].data.chapters[0].content = 'Chapter edited by A.';
  await replicaA.saveNow(documentA);
  const afterA = await new PostgresBackend(pool).init();
  assert.equal(afterA.novels[0].title, 'Title from instance A');

  // B still holds its stale copy. Saving it replaces the entire jsonb document
  // and silently discards A's title/chapter change.
  documentB.novels[0].title = 'Title from instance B';
  documentB.novels[0].branches[0].data.chapters[0].content = 'Chapter edited by B.';
  await replicaB.saveNow(documentB);
  const final = await new PostgresBackend(pool).init();
  assert.equal(final.novels[0].title, 'Title from instance B');
  assert.equal(final.novels[0].branches[0].data.chapters[0].content, 'Chapter edited by B.');
  assert.ok(!JSON.stringify(final).includes('Title from instance A'), 'A\'s change was lost');
  assert.ok(!JSON.stringify(final).includes('Chapter edited by A'), 'A\'s chapter change was lost');
});
