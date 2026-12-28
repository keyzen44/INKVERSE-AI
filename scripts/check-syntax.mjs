import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const roots = ['scripts', 'server', 'tests'];
const files = [];
function collect(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') collect(file);
    } else if (entry.isFile() && /\.(?:js|mjs|cjs)$/.test(entry.name)) {
      files.push(file);
    }
  }
}
for (const root of roots) collect(root);
let failures = 0;
for (const file of files.sort()) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    failures++;
    console.error(`Syntax check failed: ${file}`);
    console.error(result.stderr || result.stdout || result.error?.message || 'Unknown error');
  }
}
if (failures) {
  console.error(`${failures} of ${files.length} JavaScript files failed syntax validation.`);
  process.exitCode = 1;
} else {
  console.log(`Syntax check passed: ${files.length} JavaScript files.`);
}
