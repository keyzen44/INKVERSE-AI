import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Keep this list in the same order as the historical `test:ui` chain. Each
// suite is a standalone Node process so one crash cannot be mistaken for a
// passing neighbour, and so its own exit code is preserved.
export const suites = [
  { name: 'smoke', script: 'scripts/smoke.mjs' },
  { name: 'manga-ui', script: 'scripts/manga-ui.mjs' },
  { name: 'design-qa', script: 'scripts/design-qa.mjs', args: ['after', '--axe'] },
  { name: 'interactions', script: 'scripts/interactions.mjs' },
  { name: 'dashboard-ui', script: 'scripts/dashboard-ui.mjs' },
  { name: 'studio-ui', script: 'scripts/studio-ui.mjs' },
  { name: 'character-ui', script: 'scripts/character-ui.mjs' },
  { name: 'world-ui', script: 'scripts/world-ui.mjs' },
  { name: 'image-ui', script: 'scripts/image-ui.mjs' },
  { name: 'manga-studio-ui', script: 'scripts/manga-studio-ui.mjs' },
  { name: 'reader-universe-ui', script: 'scripts/reader-universe-ui.mjs' },
  { name: 'reader-library-ui', script: 'scripts/reader-library-ui.mjs' },
  { name: 'publishing-ui', script: 'scripts/publishing-ui.mjs' },
  { name: 'journal-ui', script: 'scripts/journal-ui.mjs' },
  { name: 'resilience-ui', script: 'scripts/resilience-ui.mjs' },
];

const args = process.argv.slice(2);
const listOnly = args.includes('--list');
const onlyIndex = args.indexOf('--only');
const only = onlyIndex === -1 ? null : new Set((args[onlyIndex + 1] || '').split(',').map(value => value.trim()).filter(Boolean));
if (onlyIndex !== -1 && !only?.size) {
  console.error('Usage: node scripts/browser-suite.mjs [--list] [--only name[,name]]');
  process.exit(2);
}

if (listOnly) {
  for (const suite of suites) console.log(`${suite.name}\t${suite.script}${suite.args ? ` ${suite.args.join(' ')}` : ''}`);
  process.exit(0);
}

const selected = only ? suites.filter(suite => only.has(suite.name)) : suites;
if (!selected.length) {
  console.error(`No browser suite matched: ${[...only].join(', ')}`);
  process.exit(2);
}

const logDirectory = path.join('artifacts', 'browser-logs');
fs.mkdirSync(logDirectory, { recursive: true });
const results = [];
let current = null;

function terminateGroup(child) {
  if (!child) return;
  try {
    if (process.platform === 'win32') {
      const killer = spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      if (killer.error) child.kill();
    } else {
      // Every suite is spawned as a process-group leader. Killing the group
      // also removes a server child that a crashed browser script left behind.
      process.kill(-child.pid, 'SIGTERM');
    }
  } catch {
    try { child.kill(); } catch {}
  }
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    terminateGroup(current);
    process.exitCode = signal === 'SIGINT' ? 130 : 143;
  });
}

for (const [index, suite] of selected.entries()) {
  const label = `[${index + 1}/${selected.length}] ${suite.name}`;
  const suiteStartedAt = Date.now();
  const logName = `${String(index + 1).padStart(2, '0')}-${suite.name}.log`;
  const logPath = path.join(logDirectory, logName);
  console.log(`\n=== ${label}: node ${suite.script}${suite.args ? ` ${suite.args.join(' ')}` : ''} ===`);
  const log = fs.createWriteStream(logPath, { flags: 'w' });
  const tail = [];
  let pendingLine = '';
  let logError = null;
  log.on('error', error => { logError = error; });

  const child = spawn(process.execPath, [suite.script, ...(suite.args || [])], {
    cwd: process.cwd(),
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    detached: process.platform !== 'win32',
  });
  current = child;

  const forward = (chunk, destination) => {
    destination.write(chunk);
    if (!logError) log.write(chunk);
    pendingLine += chunk.toString();
    const lines = pendingLine.split(/\r?\n/);
    pendingLine = lines.pop() || '';
    for (const line of lines) {
      tail.push(line);
      if (tail.length > 80) tail.shift();
    }
  };
  child.stdout.on('data', chunk => forward(chunk, process.stdout));
  child.stderr.on('data', chunk => forward(chunk, process.stderr));

  const outcome = await new Promise(resolve => {
    child.once('error', error => resolve({ code: null, signal: null, error }));
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  current = null;
  if (pendingLine) tail.push(pendingLine);
  if (logError) throw logError;
  await new Promise(resolve => log.end(resolve));

  const durationMs = Date.now() - suiteStartedAt;
  const passed = outcome.code === 0 && !outcome.error;
  results.push({ name: suite.name, script: suite.script, passed, ...outcome, durationMs, log: logPath });
  fs.writeFileSync(path.join(logDirectory, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);

  if (!passed) {
    const reason = outcome.error ? outcome.error.message : outcome.signal ? `signal ${outcome.signal}` : `exit code ${outcome.code}`;
    console.error(`\nFAIL ${label}: ${reason}`);
    console.error(`Full log: ${logPath}`);
    if (tail.length) {
      console.error('--- last 80 lines ---');
      for (const line of tail) console.error(line);
    }
    console.error(`\n${results.filter(item => item.passed).length}/${selected.length} browser suites passed before the failure.`);
    process.exitCode = typeof outcome.code === 'number' && outcome.code !== 0 ? outcome.code : 1;
    terminateGroup(child);
    break;
  }

  console.log(`PASS ${label} (${durationMs} ms; log: ${logPath})`);
}

if (!process.exitCode) {
  const passed = results.filter(item => item.passed).length;
  console.log(`\nBrowser suites: ${passed}/${selected.length} passed.`);
}
