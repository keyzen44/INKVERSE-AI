import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const servers = [];
async function start(extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-hardening-'));
  const port = await new Promise(resolve => { const p = net.createServer(); p.listen(0, '127.0.0.1', () => { const n = p.address().port; p.close(() => resolve(n)); }); });
  const file = path.join(directory, 'store.json');
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: file, INKVERSE_AUTH_MODE: 'accounts', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', OPENAI_API_KEY: '', INKVERSE_TEXT_PROVIDER: 'local', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', c => logs += c); child.stderr.on('data', c => logs += c);
  await new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error(logs)), 30000); child.stdout.on('data', c => { if (c.toString().includes('Inkverse AI is ready')) { clearTimeout(t); resolve(); } }); });
  const server = { base: `http://127.0.0.1:${port}/api`, child, directory, file };
  servers.push(server);
  return server;
}
async function request(server, url, { method = 'GET', cookie, body, raw = false } = {}) {
  const response = await fetch(`${server.base}${url}`, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = raw ? Buffer.from(await response.arrayBuffer()) : await response.json().catch(() => ({}));
  const setCookie = response.headers.get('set-cookie');
  return { status: response.status, data, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}
const register = async (server, name, email, extra = {}) => request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password', role: 'both', ...extra } });

test('email verification lifecycle: dev token verifies once and unlocks the account', async () => {
  const server = await start({ NODE_ENV: 'development', INKVERSE_DEV_VERIFY: 'true' });
  const alice = await register(server, 'Alice', 'alice-verify@example.com', { penName: 'A. Ember' });
  assert.equal(alice.status, 201, JSON.stringify(alice.data));
  assert.equal(alice.data.user.verified, false);
  assert.equal(alice.data.user.penName, 'A. Ember');
  assert.ok(alice.data.developmentVerificationToken);
  assert.ok(!JSON.stringify(alice.data).includes('password'));
  const token = alice.data.developmentVerificationToken;
  assert.equal((await request(server, '/account/verify', { method: 'POST', cookie: alice.cookie, body: { token: '0'.repeat(64) } })).status, 400);
  const verified = await request(server, '/account/verify', { method: 'POST', cookie: alice.cookie, body: { token } });
  assert.equal(verified.status, 200);
  assert.equal(verified.data.verified, true);
  assert.equal((await request(server, '/account/verify', { method: 'POST', cookie: alice.cookie, body: { token } })).status, 400);
  const me = await request(server, '/account', { cookie: alice.cookie });
  assert.equal(me.data.user.verified, true);
  // pen name updates are reflected publicly
  assert.equal((await request(server, '/account', { method: 'PATCH', cookie: alice.cookie, body: { penName: 'Ember A.' } })).data.user.penName, 'Ember A.');
  // resend on verified account is a no-op success
  assert.equal((await request(server, '/account/resend-verification', { method: 'POST', cookie: alice.cookie, body: {} })).status, 200);
});

test('verified-login enforcement when INKVERSE_REQUIRE_VERIFIED=true', async () => {
  const server = await start({ NODE_ENV: 'development', INKVERSE_DEV_VERIFY: 'true', INKVERSE_REQUIRE_VERIFIED: 'true' });
  const bob = await register(server, 'Bob', 'bob-verify@example.com');
  assert.equal(bob.status, 201);
  await request(server, '/account/logout', { method: 'POST', cookie: bob.cookie, body: {} });
  const blocked = await request(server, '/account/login', { method: 'POST', body: { email: 'bob-verify@example.com', password: 'a-secure-password' } });
  assert.equal(blocked.status, 403);
  assert.equal((await request(server, '/account/verify', { method: 'POST', body: { token: bob.data.developmentVerificationToken } })).status, 200);
  const allowed = await request(server, '/account/login', { method: 'POST', body: { email: 'bob-verify@example.com', password: 'a-secure-password' } });
  assert.equal(allowed.status, 200);
});

test('session listing, revocation, and logout-all', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-sessions@example.com');
  const second = await request(server, '/account/login', { method: 'POST', body: { email: 'alice-sessions@example.com', password: 'a-secure-password' } });
  assert.equal(second.status, 200);
  const list = await request(server, '/account/sessions', { cookie: second.cookie });
  assert.equal(list.status, 200);
  assert.ok(list.data.sessions.length >= 2);
  assert.ok(list.data.sessions.some(s => s.current));
  assert.ok(list.data.sessions.every(s => s.hashPrefix.length >= 8 && !('password' in s)));
  const other = list.data.sessions.find(s => !s.current);
  assert.equal((await request(server, '/account/sessions/revoke', { method: 'POST', cookie: second.cookie, body: { hashPrefix: other.hashPrefix } })).status, 200);
  const afterRevoke = await request(server, '/account/sessions', { cookie: second.cookie });
  assert.equal(afterRevoke.data.sessions.length, list.data.sessions.length - 1);
  assert.equal((await request(server, '/account/sessions/revoke', { method: 'POST', cookie: second.cookie, body: { hashPrefix: 'deadbeef' } })).status, 404);
  const out = await request(server, '/account/logout-all', { method: 'POST', cookie: second.cookie, body: {} });
  assert.equal(out.status, 200);
  assert.equal((await request(server, '/account', { cookie: second.cookie })).data.user, null);
  assert.equal((await request(server, '/account/sessions', { cookie: alice.cookie })).data.user, undefined);
});

test.after(async () => {
  for (const server of servers) {
    if (server.child.exitCode === null && server.child.signalCode === null) { server.child.kill(); await new Promise(resolve => server.child.once('exit', resolve)); }
    fs.rmSync(server.directory, { recursive: true, force: true });
  }
});
