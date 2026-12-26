import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const freePort = () => new Promise(resolve => { const server = net.createServer(); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });

test('npm start is cross-platform and starts production without shell environment assignment', async () => {
  const packageJson = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.equal(packageJson.scripts.start, 'node server/start.js');
  assert.equal(packageJson.scripts.test, 'node --test --test-force-exit');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-start-'));
  const port = await freePort();
  const npm = process.env.npm_execpath;
  const options = { cwd: process.cwd(), detached: process.platform !== 'win32', env: { ...process.env, PORT: String(port), INKVERSE_DATA_FILE: path.join(directory, 'store.json'), OPENAI_API_KEY: '', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', INKVERSE_REQUIRE_AUTH: '', INKVERSE_PUBLIC: '' }, stdio: ['ignore', 'pipe', 'pipe'] };
  const child = npm ? spawn(process.execPath, [npm, 'start'], options) : spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['start'], { ...options, shell: process.platform === 'win32' });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; }); child.stderr.on('data', chunk => { logs += chunk; });
  try {
    await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`npm start did not become ready: ${logs}`)), 10000); child.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } }); child.once('exit', code => { clearTimeout(timer); reject(new Error(`npm start exited ${code}: ${logs}`)); }); });
    const response = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(response.status, 200); assert.equal((await response.json()).ok, true);
  } finally {
    if (child.exitCode === null) { if (process.platform === 'win32') { const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']); await new Promise(resolve => killer.once('exit', resolve)); } else { try { process.kill(-child.pid, 'SIGTERM'); } catch {} } await new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once('exit', resolve); }); }
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
