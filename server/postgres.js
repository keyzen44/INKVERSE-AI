import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'db', 'migrations');

export const postgresUrl = (env = process.env) => env.DATABASE_URL || env.INKVERSE_DATABASE_URL || '';
export const postgresEnabled = (env = process.env) => Boolean(postgresUrl(env));

export function listMigrations(dir = migrationsDir) {
  return fs.readdirSync(dir)
    .filter(name => /^\d+.*\.sql$/.test(name))
    .sort()
    .map(filename => {
      const version = filename.replace(/\.sql$/, '');
      return { version, name: filename, filename, sql: fs.readFileSync(path.join(dir, filename), 'utf8') };
    });
}

/** Apply pending SQL migrations (each in its own transaction). Idempotent. */
export async function runMigrations(pool, { dir = migrationsDir, log = () => {} } = {}) {
  await pool.query(`CREATE TABLE IF NOT EXISTS inkverse_migrations (
    version text PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
  const { rows } = await pool.query('SELECT version FROM inkverse_migrations ORDER BY version');
  const applied = new Set(rows.map(row => row.version));
  const pending = listMigrations(dir).filter(migration => !applied.has(migration.version));
  for (const migration of pending) {
    await pool.query('BEGIN');
    try {
      await pool.query(migration.sql);
      await pool.query('INSERT INTO inkverse_migrations (version, name) VALUES ($1, $2)', [migration.version, migration.name]);
      await pool.query('COMMIT');
      log(`applied migration ${migration.version} (${migration.name})`);
    } catch (error) {
      await pool.query('ROLLBACK').catch(() => {});
      throw error;
    }
  }
  return { applied: [...applied], ran: pending.map(migration => migration.version) };
}


async function withTransaction(pool, fn) {
  const client = typeof pool.connect === 'function' ? await pool.connect() : null;
  const query = client ? (text, params) => client.query(text, params) : (text, params) => pool.query(text, params);
  try {
    await query('BEGIN');
    const result = await fn(query);
    await query('COMMIT');
    return result;
  } catch (error) {
    await query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client?.release?.();
  }
}

/**
 * Mirror the store document into relational tables (novels, branches,
 * chapters, characters, comments, notifications, reading progress, files)
 * inside one transaction. The document remains the source of truth; these
 * tables give FK integrity and indexes for queries like chapter lists,
 * character searches, comment feeds, and unread counts.
 */
export async function syncRelationalMirror(pool, data) {
  const novels = Array.isArray(data?.novels) ? data.novels : [];
  return withTransaction(pool, async (query) => {
    const novelIds = [];
    for (const novel of novels) {
      novelIds.push(novel.id);
      await query(
        `INSERT INTO novels (id, owner_id, title, genre, visibility, publication, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, now())
         ON CONFLICT (id) DO UPDATE SET owner_id = EXCLUDED.owner_id, title = EXCLUDED.title, genre = EXCLUDED.genre,
           visibility = EXCLUDED.visibility, publication = EXCLUDED.publication, updated_at = now()`,
        [novel.id, novel.ownerId || null, novel.title || '', novel.genre || '', novel.publication?.visibility || 'private', JSON.stringify(novel.publication || {})],
      );
    }
    if (novelIds.length) await query('DELETE FROM novels WHERE id <> ALL($1::text[])', [novelIds]);
    for (const novel of novels) {
      const branchIds = [];
      for (const branch of novel.branches || []) {
        branchIds.push(branch.id);
        await query(
          `INSERT INTO branches (novel_id, id, name, status, fork_chapter, is_main, data, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, now())
           ON CONFLICT (novel_id, id) DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status,
             fork_chapter = EXCLUDED.fork_chapter, is_main = EXCLUDED.is_main, data = EXCLUDED.data, updated_at = now()`,
          [novel.id, branch.id, branch.name || '', branch.status || '', Number(branch.forkChapter || 0), branch.id === novel.mainBranchId, JSON.stringify(branch.data || {})],
        );
        const chapterIds = [];
        for (const chapter of branch.data?.chapters || []) {
          chapterIds.push(chapter.id);
          await query(
            `INSERT INTO chapters (novel_id, branch_id, chapter_id, number, title, status, revision, content, published, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
             ON CONFLICT (novel_id, branch_id, chapter_id) DO UPDATE SET number = EXCLUDED.number, title = EXCLUDED.title,
               status = EXCLUDED.status, revision = EXCLUDED.revision, content = EXCLUDED.content,
               published = EXCLUDED.published, updated_at = now()`,
            [novel.id, branch.id, chapter.id, Number(chapter.number || 0), chapter.title || '', chapter.status || '', Number(chapter.revision || 1), chapter.content || '', novel.publication?.chapters?.[chapter.id]?.published === true],
          );
        }
        if (chapterIds.length) await query('DELETE FROM chapters WHERE novel_id = $1 AND branch_id = $2 AND chapter_id <> ALL($3::text[])', [novel.id, branch.id, chapterIds]);
        else await query('DELETE FROM chapters WHERE novel_id = $1 AND branch_id = $2', [novel.id, branch.id]);
        const entityIds = [];
        for (const entity of branch.data?.entities || []) {
          entityIds.push(entity.id);
          await query(
            `INSERT INTO characters (novel_id, branch_id, entity_id, name, entity_type, data)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb)
             ON CONFLICT (novel_id, branch_id, entity_id) DO UPDATE SET name = EXCLUDED.name, entity_type = EXCLUDED.entity_type, data = EXCLUDED.data`,
            [novel.id, branch.id, entity.id, entity.name || '', entity.type || '', JSON.stringify(entity)],
          );
        }
        if (entityIds.length) await query('DELETE FROM characters WHERE novel_id = $1 AND branch_id = $2 AND entity_id <> ALL($3::text[])', [novel.id, branch.id, entityIds]);
        else await query('DELETE FROM characters WHERE novel_id = $1 AND branch_id = $2', [novel.id, branch.id]);
      }
      if (branchIds.length) await query('DELETE FROM branches WHERE novel_id = $1 AND id <> ALL($2::text[])', [novel.id, branchIds]);
    }
    const commentIds = [];
    for (const entry of data.community || []) {
      commentIds.push(entry.id);
      await query(
        `INSERT INTO comments (id, novel_id, user_id, author_id, type, text, rating, hidden, created_at, data)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10::jsonb)
         ON CONFLICT (id) DO UPDATE SET novel_id = EXCLUDED.novel_id, user_id = EXCLUDED.user_id, author_id = EXCLUDED.author_id,
           type = EXCLUDED.type, text = EXCLUDED.text, rating = EXCLUDED.rating, hidden = EXCLUDED.hidden, created_at = EXCLUDED.created_at, data = EXCLUDED.data`,
        [entry.id, entry.novelId || null, entry.userId || null, entry.authorId || null, entry.type || '', entry.text || '', entry.rating ?? null, entry.hidden === true, entry.created || null, JSON.stringify(entry)],
      );
    }
    if (commentIds.length) await query('DELETE FROM comments WHERE id <> ALL($1::text[])', [commentIds]);
    else await query('DELETE FROM comments');
    for (const entry of data.notifications || []) {
      await query(
        `INSERT INTO notifications (id, user_id, message, read, created_at, data)
         VALUES ($1, $2, $3, $4, $5::timestamptz, $6::jsonb)
         ON CONFLICT (id) DO UPDATE SET user_id = EXCLUDED.user_id, message = EXCLUDED.message, read = EXCLUDED.read, created_at = EXCLUDED.created_at, data = EXCLUDED.data`,
        [entry.id, entry.userId, entry.message || '', entry.read === true, entry.created || null, JSON.stringify(entry)],
      );
    }
    const notificationIds = (data.notifications || []).map(n => n.id);
    if (notificationIds.length) await query('DELETE FROM notifications WHERE id <> ALL($1::text[])', [notificationIds]);
    else await query('DELETE FROM notifications');
    for (const entry of data.reading || []) {
      await query(
        `INSERT INTO reading_progress (user_id, novel_id, chapter_id, progress, bookmarked, updated_at)
         VALUES ($1, $2, $3, $4, $5, now())
         ON CONFLICT (user_id, novel_id) DO UPDATE SET chapter_id = EXCLUDED.chapter_id, progress = EXCLUDED.progress, bookmarked = EXCLUDED.bookmarked, updated_at = now()`,
        [entry.userId, entry.novelId, entry.chapterId || null, Number(entry.progress || 0), entry.bookmarked === true],
      );
    }
    const readingKeys = (data.reading || []).map(r => r.userId);
    if (readingKeys.length) await query('DELETE FROM reading_progress WHERE user_id = ANY($1::text[]) AND novel_id <> ALL($2::text[])', [readingKeys, novels.map(n => n.id)]);
    for (const file of data.files || []) {
      await query(
        `INSERT INTO files (id, owner_id, name, mime, size, storage_key, public, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz)
         ON CONFLICT (id) DO UPDATE SET owner_id = EXCLUDED.owner_id, name = EXCLUDED.name, mime = EXCLUDED.mime, size = EXCLUDED.size, storage_key = EXCLUDED.storage_key, public = EXCLUDED.public`,
        [file.id, file.ownerId, file.name || '', file.mime || '', Number(file.size || 0), file.storageKey || '', file.public === true, file.created || null],
      );
    }
    const memoryIds = [];
    for (const novel of novels) {
      for (const memory of novel.memories || []) {
        memoryIds.push(memory.id);
        await query(
          `INSERT INTO ai_memories (novel_id, id, kind, title, body, importance, pinned, status, chapter_id, branch_id, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, COALESCE($11::timestamptz, now()))
           ON CONFLICT (novel_id, id) DO UPDATE SET kind = EXCLUDED.kind, title = EXCLUDED.title, body = EXCLUDED.body,
             importance = EXCLUDED.importance, pinned = EXCLUDED.pinned, status = EXCLUDED.status, chapter_id = EXCLUDED.chapter_id,
             branch_id = EXCLUDED.branch_id, updated_at = EXCLUDED.updated_at`,
          [novel.id, memory.id, memory.kind || 'fact', memory.title || '', memory.body || '', Number(memory.importance || 3), memory.pinned === true, memory.status || 'active', memory.chapterId || null, memory.branchId || null, memory.updatedAt || null],
        );
      }
    }
    if (memoryIds.length) await query('DELETE FROM ai_memories WHERE id <> ALL($1::text[])', [memoryIds]);
    else await query('DELETE FROM ai_memories');
    const issueIds = [];
    for (const novel of novels) {
      for (const issue of novel.consistencyIssues || []) {
        issueIds.push(issue.id);
        await query(
          `INSERT INTO consistency_issues (novel_id, id, kind, severity, status, branch_id, chapter_id, chapter, title, data, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, COALESCE($11::timestamptz, now()))
           ON CONFLICT (novel_id, id) DO UPDATE SET kind = EXCLUDED.kind, severity = EXCLUDED.severity, status = EXCLUDED.status,
             branch_id = EXCLUDED.branch_id, chapter_id = EXCLUDED.chapter_id, chapter = EXCLUDED.chapter, title = EXCLUDED.title,
             data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
          [novel.id, issue.id, issue.kind || '', issue.severity || '', issue.status || 'open', issue.branchId || null, issue.chapterId || null, issue.chapter ?? null, issue.title || '', JSON.stringify(issue), issue.updatedAt || null],
        );
      }
    }
    if (issueIds.length) await query('DELETE FROM consistency_issues WHERE id <> ALL($1::text[])', [issueIds]);
    else await query('DELETE FROM consistency_issues');
    const plotIds = [];
    for (const novel of novels) {
      for (const version of novel.plotVersions || []) {
        plotIds.push(version.id);
        await query(
          `INSERT INTO plot_versions (novel_id, id, name, branch_id, nodes, updated_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, COALESCE($6::timestamptz, now()))
           ON CONFLICT (novel_id, id) DO UPDATE SET name = EXCLUDED.name, branch_id = EXCLUDED.branch_id, nodes = EXCLUDED.nodes, updated_at = EXCLUDED.updated_at`,
          [novel.id, version.id, version.name || '', version.branchId || null, JSON.stringify(version.nodes || []), version.updatedAt || null],
        );
      }
    }
    if (plotIds.length) await query('DELETE FROM plot_versions WHERE id <> ALL($1::text[])', [plotIds]);
    else await query('DELETE FROM plot_versions');
    const worldIds = [];
    for (const novel of novels) {
      for (const world of novel.worlds3d || []) {
        worldIds.push(world.id);
        await query(
          `INSERT INTO world_scenes (novel_id, id, name, data, updated_at)
           VALUES ($1, $2, $3, $4::jsonb, COALESCE($5::timestamptz, now()))
           ON CONFLICT (novel_id, id) DO UPDATE SET name = EXCLUDED.name, data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
          [novel.id, world.id, world.name || '', JSON.stringify(world), world.updatedAt || null],
        );
      }
    }
    if (worldIds.length) await query('DELETE FROM world_scenes WHERE id <> ALL($1::text[])', [worldIds]);
    else await query('DELETE FROM world_scenes');
    const designKeys = [];
    for (const novel of novels) {
      for (const design of novel.characterDesigns || []) {
        designKeys.push(`${novel.id}:${design.entityId}`);
        await query(
          `INSERT INTO character_designs (novel_id, entity_id, data, updated_at)
           VALUES ($1, $2, $3::jsonb, COALESCE($4::timestamptz, now()))
           ON CONFLICT (novel_id, entity_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
          [novel.id, design.entityId, JSON.stringify(design), design.updatedAt || null],
        );
      }
    }
    if (designKeys.length) await query('DELETE FROM character_designs WHERE (novel_id || chr(58) || entity_id) <> ALL($1::text[])', [designKeys]);
    else await query('DELETE FROM character_designs');
    const sceneIds = [];
    for (const novel of novels) {
      for (const scene of novel.scenes3d || []) {
        sceneIds.push(scene.id);
        await query(
          `INSERT INTO scenes3d (novel_id, id, name, chapter_id, data, updated_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, COALESCE($6::timestamptz, now()))
           ON CONFLICT (novel_id, id) DO UPDATE SET name = EXCLUDED.name, chapter_id = EXCLUDED.chapter_id, data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
          [novel.id, scene.id, scene.name || '', scene.chapterId || null, JSON.stringify(scene), scene.updatedAt || null],
        );
      }
    }
    if (sceneIds.length) await query('DELETE FROM scenes3d WHERE id <> ALL($1::text[])', [sceneIds]);
    else await query('DELETE FROM scenes3d');
    const lockKeys = [];
    for (const novel of novels) {
      for (const lock of novel.characterLocks || []) {
        lockKeys.push(`${novel.id}:${lock.entityId}`);
        await query(
          `INSERT INTO character_locks (novel_id, entity_id, data, updated_at)
           VALUES ($1, $2, $3::jsonb, COALESCE($4::timestamptz, now()))
           ON CONFLICT (novel_id, entity_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
          [novel.id, lock.entityId, JSON.stringify(lock), lock.updatedAt || null],
        );
      }
    }
    if (lockKeys.length) await query('DELETE FROM character_locks WHERE (novel_id || chr(58) || entity_id) <> ALL($1::text[])', [lockKeys]);
    else await query('DELETE FROM character_locks');
    const roomIds = [];
    for (const novel of novels) {
      for (const room of novel.rooms || []) {
        roomIds.push(room.id);
        await query(
          `INSERT INTO collaboration_rooms (novel_id, id, name, data, updated_at)
           VALUES ($1, $2, $3, $4::jsonb, COALESCE($5::timestamptz, now()))
           ON CONFLICT (novel_id, id) DO UPDATE SET name = EXCLUDED.name, data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
          [novel.id, room.id, room.name || '', JSON.stringify(room), room.updatedAt || null],
        );
      }
    }
    if (roomIds.length) await query('DELETE FROM collaboration_rooms WHERE id <> ALL($1::text[])', [roomIds]);
    else await query('DELETE FROM collaboration_rooms');
    const companionKeys = [];
    for (const [key, entry] of Object.entries(data.companion || {})) {
      const split = key.indexOf(':');
      if (split < 0) continue;
      const userId = key.slice(0, split);
      const novelId = key.slice(split + 1);
      if (!novels.some(n => n.id === novelId)) continue; // orphaned key: skip FK-violating mirror row
      companionKeys.push(key);
      await query(
        `INSERT INTO companion_data (user_id, novel_id, data, updated_at)
         VALUES ($1, $2, $3::jsonb, now())
         ON CONFLICT (user_id, novel_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
        [userId, novelId, JSON.stringify(entry)],
      );
    }
    if (companionKeys.length) await query('DELETE FROM companion_data WHERE (user_id || chr(58) || novel_id) <> ALL($1::text[])', [companionKeys]);
    else await query('DELETE FROM companion_data');
    const collectionKeys = [];
    for (const collection of data.collections || []) {
      collectionKeys.push(`${collection.userId}:${collection.id}`);
      await query(
        `INSERT INTO collections (user_id, id, name, data, updated_at)
         VALUES ($1, $2, $3, $4::jsonb, COALESCE($5::timestamptz, now()))
         ON CONFLICT (user_id, id) DO UPDATE SET name = EXCLUDED.name, data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
        [collection.userId, collection.id, collection.name || '', JSON.stringify(collection), collection.updatedAt || null],
      );
    }
    if (collectionKeys.length) await query('DELETE FROM collections WHERE (user_id || chr(58) || id) <> ALL($1::text[])', [collectionKeys]);
    else await query('DELETE FROM collections');
    return { novels: novels.length };
  });
}

async function upsertStoreDocument(pool, data) {
  await pool.query(
    `INSERT INTO inkverse_store (id, schema_version, data, updated_at) VALUES (1, $1, $2::jsonb, now())
     ON CONFLICT (id) DO UPDATE SET schema_version = EXCLUDED.schema_version, data = EXCLUDED.data, updated_at = now()`,
    [Number(data?.schemaVersion || 2), JSON.stringify(data)],
  );
}

/** Logical backup: export the store document to a timestamped JSON file. */
export async function backupToFile(pool, targetPath) {
  const { rows } = await pool.query('SELECT data, schema_version, updated_at FROM inkverse_store WHERE id = 1');
  if (!rows.length) throw new Error('No Inkverse store document found in PostgreSQL to back up.');
  const data = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
  const manifest = { kind: 'inkverse-backup', version: 1, exportedAt: new Date().toISOString(), source: 'postgres', schemaVersion: rows[0].schema_version, sourceUpdatedAt: rows[0].updated_at || null, data };
  fs.mkdirSync(path.dirname(path.resolve(targetPath)), { recursive: true });
  fs.writeFileSync(targetPath, JSON.stringify(manifest, null, 2));
  return { path: targetPath, schemaVersion: manifest.schemaVersion, novels: data.novels?.length || 0 };
}

/** Restore a backup file produced by backupToFile (document + relational mirror). */
export async function restoreFromFile(pool, sourcePath) {
  const manifest = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
  if (manifest.kind !== 'inkverse-backup' || !manifest.data || !Array.isArray(manifest.data.novels)) throw new Error('Not a valid Inkverse backup file.');
  await upsertStoreDocument(pool, manifest.data);
  await syncRelationalMirror(pool, manifest.data);
  return { schemaVersion: manifest.data.schemaVersion || null, novels: manifest.data.novels.length };
}

/**
 * PostgreSQL persistence backend for the Store document.
 * The whole store (accounts, novels, branches, journals, reader data) is
 * persisted as one jsonb document row, while identity/reading tables are
 * relational (see db/migrations). Saves are debounced; flush() awaits the
 * pending upsert. The JSON file remains a local mirror/backup when the
 * backend is active (Store.save still writes it).
 */
export class PostgresBackend {
  constructor(pool, { debounceMs = 250, logger = console } = {}) {
    this.pool = pool;
    this.debounceMs = debounceMs;
    this.logger = logger;
    this.timer = null;
    this.pending = null;
    this.chain = Promise.resolve();
  }

  async init() {
    await runMigrations(this.pool);
    const { rows } = await this.pool.query('SELECT data, schema_version FROM inkverse_store WHERE id = 1');
    if (!rows.length) return null;
    const data = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
    return data && typeof data === 'object' ? data : null;
  }

  async saveNow(data) {
    await upsertStoreDocument(this.pool, data);
    await syncRelationalMirror(this.pool, data);
  }

  async ping() {
    await this.pool.query('SELECT 1');
    return true;
  }

  scheduleSave(data) {
    this.pending = data;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      const snapshot = this.pending;
      this.pending = null;
      this.chain = this.chain.then(() => this.saveNow(snapshot)).catch(error => {
        this.logger.error?.(`PostgreSQL save failed: ${error.message}`);
      });
    }, this.debounceMs);
    this.timer.unref?.();
    return this.chain;
  }

  async flush() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
      const snapshot = this.pending;
      this.pending = null;
      if (snapshot) this.chain = this.chain.then(() => this.saveNow(snapshot));
    }
    await this.chain;
  }

  async close() {
    await this.flush();
    await this.pool.end?.();
  }
}

export async function createPostgresBackendFromEnv(env = process.env, options = {}) {
  const connectionString = postgresUrl(env);
  if (!connectionString) return null;
  const { default: pg } = await import('pg');
  const pool = options.pool || new pg.Pool({ connectionString, max: Number(env.INKVERSE_PG_POOL_MAX || 10) });
  return new PostgresBackend(pool, options);
}
