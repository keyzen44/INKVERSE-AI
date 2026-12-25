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
    const payload = JSON.stringify(data);
    await this.pool.query(
      `INSERT INTO inkverse_store (id, schema_version, data, updated_at) VALUES (1, $1, $2::jsonb, now())
       ON CONFLICT (id) DO UPDATE SET schema_version = EXCLUDED.schema_version, data = EXCLUDED.data, updated_at = now()`,
      [Number(data?.schemaVersion || 2), payload],
    );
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
