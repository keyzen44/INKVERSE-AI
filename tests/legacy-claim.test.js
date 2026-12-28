/*
 * The legacy-owner convenience must not hand unowned stories to whoever
 * registers the configured address first. Mailbox control is proved by the
 * verification token, so ownership transfer waits for /account/verify.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { makeSeed } from '../server/seed.js';

const servers = [];
const freePort = () => new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });

async function start() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-legacy-'));
  const file = path.join(directory, 'store.json');
  const legacy = makeSeed();
  legacy.id = 'legacy-manuscript';
  legacy.title = 'Ownerless legacy manuscript';
  legacy.ownerId = undefined;
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 11, novels: [legacy], accounts: [], sessions: [], passwordResets: [], emailVerifications: [], files: [], journals: [] }));
  const port = await freePort();
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env, PORT: String(port), NODE_ENV: 'test', INKVERSE_DATA_FILE: file,
      INKVERSE_AUTH_MODE: 'accounts', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '',
      INKVERSE_LEGACY_OWNER_EMAIL: 'legacy-owner@example.com', INKVERSE_DEV_VERIFY: 'true',
      OPENAI_API_KEY: '', INKVERSE_TEXT_PROVIDER: 'local', INKVERSE_JOBS: 'off',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; }); child.stderr.on('data', chunk => { logs += chunk; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server did not start: ${logs}`)), 15000);
    child.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${logs}`)); });
  });
  const server = { child, directory, file, base: `http://127.0.0.1:${port}/api` };
  servers.push(server);
  return server;
}

async function request(server, url, { method = 'GET', cookie, body } = {}) {
  const response = await fetch(`${server.base}${url}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data, headers: response.headers, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

test.after(async () => {
  for (const server of servers) {
    if (server.child.exitCode === null && server.child.signalCode === null) {
      server.child.kill();
      await new Promise(resolve => server.child.once('exit', resolve));
    }
    fs.rmSync(server.directory, { recursive: true, force: true });
  }
});

test('registering the legacy owner address does not transfer stories until the email is verified', { timeout: 120000 }, async () => {
  const server = await start();
  const registered = await request(server, '/account/register', { method: 'POST', body: { name: 'Legacy Owner', email: 'legacy-owner@example.com', password: 'a-secure-password' } });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  const token = registered.data.developmentVerificationToken;
  assert.match(token, /^[a-f0-9]{64}$/);

  assert.equal((await request(server, '/novels/legacy-manuscript', { cookie: registered.cookie })).status, 404, 'unverified registration cannot read the legacy story');
  const storedBefore = JSON.parse(fs.readFileSync(server.file, 'utf8'));
  assert.equal(storedBefore.novels.find(novel => novel.id === 'legacy-manuscript').ownerId, undefined, 'registration alone does not assign ownership');

  const verified = await request(server, '/account/verify', { method: 'POST', body: { token } });
  assert.equal(verified.status, 200);
  assert.equal((await request(server, '/novels/legacy-manuscript', { cookie: registered.cookie })).status, 200, 'verified owner can read the legacy story');
  const storedAfter = JSON.parse(fs.readFileSync(server.file, 'utf8'));
  assert.equal(storedAfter.novels.find(novel => novel.id === 'legacy-manuscript').ownerId, registered.data.user.id);
});

test('a different verified account never claims ownerless stories', { timeout: 120000 }, async () => {
  const server = await start();
  const other = await request(server, '/account/register', { method: 'POST', body: { name: 'Someone Else', email: 'someone-else@example.com', password: 'a-secure-password' } });
  assert.equal(other.status, 201);
  assert.equal((await request(server, '/account/verify', { method: 'POST', body: { token: other.data.developmentVerificationToken } })).status, 200);
  assert.equal((await request(server, '/novels/legacy-manuscript', { cookie: other.cookie })).status, 404);
  const stored = JSON.parse(fs.readFileSync(server.file, 'utf8'));
  assert.equal(stored.novels.find(novel => novel.id === 'legacy-manuscript').ownerId, undefined);
});
