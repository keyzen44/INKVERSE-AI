import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

test('CI workflow uses a real local health URL and runs syntax validation before tests', () => {
  const workflow = fs.readFileSync('.github/workflows/qa.yml', 'utf8');
  assert.ok(!workflow.includes('<scrubbed-url-domain>'), 'workflow contains a placeholder instead of a real URL');
  assert.ok(workflow.includes('http://127.0.0.1:5173/api/health'), 'docker health check must target the published local port');
  assert.ok(workflow.includes('npm run check:syntax'), 'CI must validate JavaScript syntax');
  assert.ok(workflow.includes('id: browser_tests'), 'the browser step needs an id so reporting only runs for browser failures');
  assert.ok(!/printf '::error::%s/.test(workflow), 'successful browser output must never be re-emitted as error annotations');
  assert.ok(workflow.includes("grep -m1 '^FAIL '"), 'the failure annotation must name the suite that actually failed');
});

test('browser suites run one named process at a time instead of an opaque shell chain', () => {
  const packageJson = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.equal(packageJson.scripts['test:ui'], 'npm run check:syntax && node scripts/browser-suite.mjs');
  const output = execFileSync(process.execPath, ['scripts/browser-suite.mjs', '--list'], { encoding: 'utf8' });
  const suites = output.trim().split(/\r?\n/).map(line => {
    const [name, command] = line.split('\t');
    return { name, script: command.split(' ')[0] };
  });
  assert.equal(suites.length, 15);
  assert.equal(new Set(suites.map(suite => suite.name)).size, suites.length);
  for (const suite of suites) assert.ok(fs.existsSync(path.resolve(suite.script)), `${suite.name} points at a missing script`);
  assert.deepEqual(suites.map(suite => suite.name), [
    'smoke', 'manga-ui', 'design-qa', 'interactions', 'dashboard-ui', 'studio-ui',
    'character-ui', 'world-ui', 'image-ui', 'manga-studio-ui', 'reader-universe-ui',
    'reader-library-ui', 'publishing-ui', 'journal-ui', 'resilience-ui',
  ]);
});
