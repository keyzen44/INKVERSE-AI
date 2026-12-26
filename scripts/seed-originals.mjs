import fs from 'node:fs';
import path from 'node:path';
import { Store } from '../server/store.js';
import { loadOriginals, seedOriginals, validateOriginals } from '../server/originals/index.js';

const args = process.argv.slice(2);
const db = args.find(arg => arg.startsWith('--db='))?.split('=')[1] || process.env.INKVERSE_DATA_FILE || path.resolve('data/store.json');
const loaded = loadOriginals();
const issues = validateOriginals(loaded);
if (issues.length) { console.error(issues.join('\n')); process.exitCode = 1; }
else if (args.includes('--validate')) console.log(`Validated ${loaded.length} complete originals (${loaded.reduce((sum, story) => sum + story.wordCount, 0).toLocaleString('en-US')} words).`);
else {
  const store = new Store(db, { originals: false });
  const before = fs.existsSync(db) ? fs.readFileSync(db, 'utf8') : '';
  const result = seedOriginals(store.data, loaded);
  if (result.collisions.length) { console.error(result.collisions.join('\n')); process.exitCode = 1; }
  else { if (result.added.length || result.updated.length || result.authorAdded) { if (before) store.backup(); store.save(); } console.log(JSON.stringify({ added: result.added.length, updated: result.updated.length, skipped: result.skipped.length, authorAdded: result.authorAdded, total: loaded.length, database: db }, null, 2)); }
}
