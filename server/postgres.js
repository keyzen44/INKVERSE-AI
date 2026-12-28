import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'db', 'migrations');

export const postgresUrl = (env = process.env) =>
  env.DATABASE_URL || env.INKVERSE_DATABASE_URL || env.POSTGRES_URL || env.POSTGRES_PRISMA_URL || env.POSTGRES_URL_NON_POOLING || '';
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
      await pool.query('INSERT INTO inkverse_migrations (version, name) VALUES ($1, $2) ON CONFLICT (version) DO NOTHING', [migration.version, migration.name]);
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
    // Identity first: every user-facing table below has a FK to users(id).
    const accountIds = [];
    for (const user of data?.accounts || []) {
      accountIds.push(user.id);
      await query(
        `INSERT INTO users (id, email, name, pen_name, password_salt, password_hash, role, bio, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9::timestamptz, now()), now())
         ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, name = EXCLUDED.name, pen_name = EXCLUDED.pen_name,
           password_salt = EXCLUDED.password_salt, password_hash = EXCLUDED.password_hash, role = EXCLUDED.role,
           bio = EXCLUDED.bio, updated_at = now()`,
        [user.id, user.email, user.name || '', user.penName || '', user.salt || '', user.hash || '', user.role || 'both', user.bio || '', user.created || null],
      );
      await query(
        `INSERT INTO profiles (user_id, pen_name, bio, pronouns, website, avatar_url, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, now())
         ON CONFLICT (user_id) DO UPDATE SET pen_name = EXCLUDED.pen_name, bio = EXCLUDED.bio,
           pronouns = EXCLUDED.pronouns, website = EXCLUDED.website, avatar_url = EXCLUDED.avatar_url, updated_at = now()`,
        [user.id, user.penName || '', user.bio || '', user.pronouns || '', user.website || '', user.avatarUrl || ''],
      );
      await query(
        `INSERT INTO user_preferences (user_id, preferences, updated_at) VALUES ($1, $2::jsonb, now())
         ON CONFLICT (user_id) DO UPDATE SET preferences = EXCLUDED.preferences, updated_at = now()`,
        [user.id, JSON.stringify(user.preferences || {})],
      );
    }
    if (accountIds.length) await query('DELETE FROM users WHERE id <> ALL($1::text[])', [accountIds]);
    else await query('DELETE FROM users');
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
        const sceneKeys = [];
        for (const chapter of branch.data?.chapters || []) {
          for (const [index, scene] of (chapter.scenes || []).entries()) {
            const sceneId = scene.id || `${chapter.id}-scene-${index + 1}`;
            sceneKeys.push(`${chapter.id}:${sceneId}`);
            await query(
              `INSERT INTO story_scenes (novel_id, branch_id, chapter_id, scene_id, title, order_index, data, updated_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, now())
               ON CONFLICT (novel_id, branch_id, chapter_id, scene_id) DO UPDATE SET title = EXCLUDED.title,
                 order_index = EXCLUDED.order_index, data = EXCLUDED.data, updated_at = now()`,
              [novel.id, branch.id, chapter.id, sceneId, scene.title || '', index, JSON.stringify(scene)],
            );
          }
        }
        if (sceneKeys.length) await query('DELETE FROM story_scenes WHERE novel_id = $1 AND branch_id = $2 AND (chapter_id || chr(58) || scene_id) <> ALL($3::text[])', [novel.id, branch.id, sceneKeys]);
        else await query('DELETE FROM story_scenes WHERE novel_id = $1 AND branch_id = $2', [novel.id, branch.id]);
        const assetIds = [];
        for (const asset of branch.data?.assets || []) {
          assetIds.push(asset.id);
          await query(
            `INSERT INTO story_assets (novel_id, id, kind, name, url, data) VALUES ($1, $2, $3, $4, $5, $6::jsonb)
             ON CONFLICT (novel_id, id) DO UPDATE SET kind = EXCLUDED.kind, name = EXCLUDED.name, url = EXCLUDED.url, data = EXCLUDED.data`,
            [novel.id, asset.id, asset.type || asset.kind || '', asset.name || '', asset.url || '', JSON.stringify(asset)],
          );
        }
        if (assetIds.length) await query('DELETE FROM story_assets WHERE novel_id = $1 AND id <> ALL($2::text[])', [novel.id, assetIds]);
        else await query('DELETE FROM story_assets WHERE novel_id = $1', [novel.id]);
      }
      if (branchIds.length) await query('DELETE FROM branches WHERE novel_id = $1 AND id <> ALL($2::text[])', [novel.id, branchIds]);
      const worldIds = [];
      for (const world of novel.worlds3d || []) {
        worldIds.push(world.id);
        await query(
          `INSERT INTO worlds (novel_id, id, name, kind, summary, data, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, now())
           ON CONFLICT (novel_id, id) DO UPDATE SET name = EXCLUDED.name, kind = EXCLUDED.kind,
             summary = EXCLUDED.summary, data = EXCLUDED.data, updated_at = now()`,
          [novel.id, world.id, world.name || '', world.kind || world.terrain || '3D world', world.summary || world.description || '', JSON.stringify(world)],
        );
      }
      if (worldIds.length) await query('DELETE FROM worlds WHERE novel_id = $1 AND id <> ALL($2::text[])', [novel.id, worldIds]);
      else await query('DELETE FROM worlds WHERE novel_id = $1', [novel.id]);
      const generationIds = [];
      for (const generation of novel.aiHistory || []) {
        generationIds.push(generation.id);
        await query(
          `INSERT INTO ai_generations (id, novel_id, tool, provider, model, chapter_id, status, input_chars, output_chars, latency_ms, error, created_at, data)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::timestamptz, $13::jsonb)
           ON CONFLICT (id) DO UPDATE SET tool = EXCLUDED.tool, provider = EXCLUDED.provider, model = EXCLUDED.model,
             chapter_id = EXCLUDED.chapter_id, status = EXCLUDED.status, input_chars = EXCLUDED.input_chars,
             output_chars = EXCLUDED.output_chars, latency_ms = EXCLUDED.latency_ms, error = EXCLUDED.error, data = EXCLUDED.data`,
          [generation.id, novel.id, generation.tool || '', generation.provider || '', generation.model || '', generation.chapterId || null,
            generation.status || 'suggested', Number(generation.inputChars) || 0, String(generation.output || '').length,
            Number.isFinite(Number(generation.latencyMs)) ? Number(generation.latencyMs) : null, generation.error || null,
            generation.created || new Date().toISOString(), JSON.stringify({ ...generation, output: String(generation.output || '').slice(0, 4000) })],
        );
      }
      if (generationIds.length) await query('DELETE FROM ai_generations WHERE novel_id = $1 AND id <> ALL($2::text[])', [novel.id, generationIds]);
      else await query('DELETE FROM ai_generations WHERE novel_id = $1', [novel.id]);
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
    // reading_progress has no FK to users (local/anonymous reading is valid),
    // so reconcile by the full composite key. Otherwise deleting an account
    // leaves its progress rows behind forever.
    const readingKeys = (data.reading || []).map(r => `${r.userId}:${r.novelId}`);
    if (readingKeys.length) await query('DELETE FROM reading_progress WHERE (user_id || chr(58) || novel_id) <> ALL($1::text[])', [readingKeys]);
    else await query('DELETE FROM reading_progress');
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
    const imageKeys = [];
    for (const novel of novels) {
      for (const image of novel.imageAssets || []) {
        imageKeys.push(`${novel.id}:${image.id}`);
        await query(
          `INSERT INTO image_assets (novel_id, id, kind, provider, model, file_id, width, height, bytes, starred, data, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, COALESCE($12::timestamptz, now()))
           ON CONFLICT (novel_id, id) DO UPDATE SET kind = EXCLUDED.kind, provider = EXCLUDED.provider, model = EXCLUDED.model,
             file_id = EXCLUDED.file_id, width = EXCLUDED.width, height = EXCLUDED.height, bytes = EXCLUDED.bytes,
             starred = EXCLUDED.starred, data = EXCLUDED.data`,
          [novel.id, image.id, image.kind || '', image.provider || '', image.model || '', image.fileId || '',
            Number(image.width) || 0, Number(image.height) || 0, Number(image.bytes) || 0, image.starred === true,
            JSON.stringify(image), image.created || null],
        );
      }
    }
    if (imageKeys.length) await query('DELETE FROM image_assets WHERE (novel_id || chr(58) || id) <> ALL($1::text[])', [imageKeys]);
    else await query('DELETE FROM image_assets');
    const jobKeys = [];
    for (const job of data.imageJobs || []) {
      if (!novels.some(n => n.id === job.novelId)) continue;
      jobKeys.push(`${job.novelId}:${job.id}`);
      await query(
        `INSERT INTO image_jobs (novel_id, id, status, kind, provider, attempts, data, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, COALESCE($8::timestamptz, now()), now())
         ON CONFLICT (novel_id, id) DO UPDATE SET status = EXCLUDED.status, kind = EXCLUDED.kind, provider = EXCLUDED.provider,
           attempts = EXCLUDED.attempts, data = EXCLUDED.data, updated_at = now()`,
        [job.novelId, job.id, job.status || '', job.kind || '', job.provider || '', Number(job.attempts) || 0, JSON.stringify(job), job.created || null],
      );
    }
    if (jobKeys.length) await query('DELETE FROM image_jobs WHERE (novel_id || chr(58) || id) <> ALL($1::text[])', [jobKeys]);
    else await query('DELETE FROM image_jobs');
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
    const sessionIds = [];
    for (const session of data?.sessions || []) {
      sessionIds.push(session.hash);
      await query(
        `INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
         VALUES ($1, $2, to_timestamp($3 / 1000.0), COALESCE($4::timestamptz, now()))
         ON CONFLICT (token_hash) DO UPDATE SET user_id = EXCLUDED.user_id, expires_at = EXCLUDED.expires_at`,
        [session.hash, session.userId, Number(session.expires || 0), session.created || null],
      );
    }
    if (sessionIds.length) await query('DELETE FROM sessions WHERE token_hash <> ALL($1::text[])', [sessionIds]);
    else await query('DELETE FROM sessions');
    const journalIds = [];
    for (const entry of data?.journals || []) {
      journalIds.push(entry.id);
      await query(
        `INSERT INTO journal_entries (id, owner_id, privacy, entry_date, data, updated_at)
         VALUES ($1, $2, $3, $4::date, $5::jsonb, now())
         ON CONFLICT (id) DO UPDATE SET owner_id = EXCLUDED.owner_id, privacy = EXCLUDED.privacy,
           entry_date = EXCLUDED.entry_date, data = EXCLUDED.data, updated_at = now()`,
        [entry.id, entry.ownerId, entry.privacy || 'private', entry.date || null, JSON.stringify(entry)],
      );
    }
    if (journalIds.length) await query('DELETE FROM journal_entries WHERE id <> ALL($1::text[])', [journalIds]);
    else await query('DELETE FROM journal_entries');
    const activityIds = [];
    for (const event of data?.activity || []) {
      const owned = accountIds.includes(event.userId);
      if (!owned) continue;
      activityIds.push(event.id);
      await query(
        `INSERT INTO activity_events (id, user_id, kind, ref_id, novel_id, chapter_id, label, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8::timestamptz, now()))
         ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, ref_id = EXCLUDED.ref_id, novel_id = EXCLUDED.novel_id,
           chapter_id = EXCLUDED.chapter_id, label = EXCLUDED.label, created_at = EXCLUDED.created_at`,
        [event.id, event.userId, event.kind, event.refId || null, event.novelId || null, event.chapterId || null, event.label || '', event.created || null],
      );
    }
    if (activityIds.length) await query('DELETE FROM activity_events WHERE id <> ALL($1::text[])', [activityIds]);
    else await query('DELETE FROM activity_events');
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
    this.lastError = null;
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
      this.chain = this.chain.then(async () => {
        try {
          await this.saveNow(snapshot);
          this.lastError = null;
        } catch (error) {
          // Keep the chain usable for a later retry, but retain the failure so
          // flush() can fail the HTTP response instead of confirming a lost save.
          this.lastError = error;
          this.logger.error?.(`PostgreSQL save failed: ${error.message}`);
        }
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
      if (snapshot) {
        this.chain = this.chain.then(async () => {
          try {
            await this.saveNow(snapshot);
            this.lastError = null;
          } catch (error) {
            this.lastError = error;
            this.logger.error?.(`PostgreSQL save failed: ${error.message}`);
          }
        });
      }
    }
    await this.chain;
    if (this.lastError) throw this.lastError;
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
  const pool = options.pool || new pg.Pool({
    connectionString,
    max: Number(env.INKVERSE_PG_POOL_MAX || (env.VERCEL ? 3 : 10)),
    idleTimeoutMillis: Number(env.INKVERSE_PG_IDLE_TIMEOUT_MS || 10000),
    connectionTimeoutMillis: Number(env.INKVERSE_PG_CONNECT_TIMEOUT_MS || 10000),
    application_name: 'inkverse-ai',
  });
  return new PostgresBackend(pool, options);
}
