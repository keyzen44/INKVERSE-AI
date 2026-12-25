import { runMigrations, postgresUrl } from '../postgres.js';

const connectionString = postgresUrl();
if (!connectionString) {
  console.error('Set DATABASE_URL (or INKVERSE_DATABASE_URL) to run Inkverse migrations, e.g. postgres://user:pass@localhost:5432/inkverse');
  process.exit(1);
}
const { default: pg } = await import('pg');
const pool = new pg.Pool({ connectionString });
try {
  const result = await runMigrations(pool, { log: message => console.log(`[migrations] ${message}`) });
  console.log(`Inkverse database migrations complete. Applied now: ${result.ran.join(', ') || 'none'}; already applied: ${result.applied.join(', ') || 'none'}.`);
} finally {
  await pool.end();
}
