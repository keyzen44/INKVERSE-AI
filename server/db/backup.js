import fs from 'node:fs';
import path from 'node:path';
import { backupToFile, restoreFromFile, postgresUrl } from '../postgres.js';

/*
 * Inkverse backup/restore CLI.
 *   node server/db/backup.js backup [target.json]
 *   node server/db/backup.js restore <source.json>
 * With DATABASE_URL set it exports/imports the PostgreSQL store document
 * (and rebuilds relational mirrors on restore). Without it, it wraps/copies
 * the JSON store file (INKVERSE_DATA_FILE, default data/store.json) and
 * keeps a .bak of the current file before restoring.
 */
const mode = process.argv[2];
const target = process.argv[3];
if (!['backup', 'restore'].includes(mode)) {
  console.error('Usage: node server/db/backup.js backup [target.json] | restore <source.json>');
  process.exit(1);
}
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const defaultTarget = path.resolve(`backups/inkverse-${stamp}.json`);
const jsonFile = process.env.INKVERSE_DATA_FILE || path.resolve('data/store.json');

async function withPool(fn) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: postgresUrl() });
  try { return await fn(pool); } finally { await pool.end(); }
}

if (postgresUrl()) {
  if (mode === 'backup') {
    const result = await withPool(pool => backupToFile(pool, target || defaultTarget));
    console.log(`Backup written to ${result.path} (schema v${result.schemaVersion}, ${result.novels} novels).`);
  } else {
    if (!target) { console.error('Restore needs a backup file path.'); process.exit(1); }
    const result = await withPool(pool => restoreFromFile(pool, target));
    console.log(`Restored backup (schema v${result.schemaVersion}, ${result.novels} novels) into PostgreSQL.`);
  }
} else if (mode === 'backup') {
  if (!fs.existsSync(jsonFile)) { console.error(`No store file at ${jsonFile}.`); process.exit(1); }
  const data = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
  const out = target || defaultTarget;
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ kind: 'inkverse-backup', version: 1, exportedAt: new Date().toISOString(), source: 'json-file', schemaVersion: data.schemaVersion || null, data }, null, 2));
  console.log(`Backup written to ${out} (${data.novels?.length || 0} novels).`);
} else {
  if (!target) { console.error('Restore needs a backup file path.'); process.exit(1); }
  const manifest = JSON.parse(fs.readFileSync(target, 'utf8'));
  if (manifest.kind !== 'inkverse-backup' || !manifest.data?.novels) { console.error('Not a valid Inkverse backup file.'); process.exit(1); }
  if (fs.existsSync(jsonFile)) fs.copyFileSync(jsonFile, `${jsonFile}.bak`);
  fs.mkdirSync(path.dirname(path.resolve(jsonFile)), { recursive: true });
  const tmp = `${jsonFile}.restore.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(manifest.data, null, 2));
  fs.renameSync(tmp, jsonFile);
  console.log(`Restored backup into ${jsonFile} (previous file kept at ${jsonFile}.bak).`);
}
