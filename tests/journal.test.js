import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';

const servers = [];
async function start(extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-journal-'));
  const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });
  const file = path.join(directory, 'store.json');
  const child = spawn(process.execPath, ['server/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: file, INKVERSE_AUTH_MODE: 'accounts', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', OPENAI_API_KEY: '', ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; child.stdout.on('data', chunk => { logs += chunk; }); child.stderr.on('data', chunk => { logs += chunk; });
  await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(logs)), 15000); child.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } }); child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server ${code}: ${logs}`)); }); });
  const value = { child, directory, file, base: `http://127.0.0.1:${port}/api` }; servers.push(value); return value;
}
async function request(server, url, { method = 'GET', cookie, body, raw = false } = {}) {
  const response = await fetch(`${server.base}${url}`, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = raw ? Buffer.from(await response.arrayBuffer()) : await response.json().catch(() => ({}));
  return { status: response.status, data, headers: response.headers, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
const register = (server, name, email) => request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password', role: 'both' } });

test.after(() => { for (const server of servers) { try { server.child.kill(); } catch {} } });

test('journal search, calendar, attachments, encrypted client payloads, export and deletion stay owner-only', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-journal@example.com');
  const bob = await register(server, 'Bob', 'bob-journal@example.com');
  const created = await request(server, '/journal', { method: 'POST', cookie: alice.cookie, body: { title: 'Dragonfly day', content: 'A dragonfly landed on the window.', date: '2026-12-24', mood: 'Calm', tags: ['nature', 'quiet'], notes: 'A private note.' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.id;
  const found = await request(server, '/journal?q=dragonfly', { cookie: alice.cookie });
  assert.equal(found.status, 200); assert.equal(found.data.length, 1); assert.equal(found.data[0].title, 'Dragonfly day');
  assert.equal((await request(server, '/journal?q=dragonfly', { cookie: bob.cookie })).data.length, 0);
  assert.ok(!JSON.stringify((await request(server, '/reader/discover')).data).includes('Dragonfly day'), 'public discovery never includes journal text');
  assert.equal((await request(server, '/journal', { method: 'POST', cookie: alice.cookie, body: { title: 'Bad date', content: 'x', date: '2026-02-31' } })).status, 400);
  const calendar = await request(server, '/journal/calendar?month=2026-12', { cookie: alice.cookie });
  assert.equal(calendar.status, 200); assert.deepEqual(calendar.data.days, [{ date: '2026-12-24', count: 1 }]);
  const open = await request(server, `/journal/${id}`, { cookie: alice.cookie }); assert.equal(open.status, 200); assert.equal(open.data.notes, 'A private note.');
  const patched = await request(server, `/journal/${id}`, { method: 'PATCH', cookie: alice.cookie, body: { notes: 'Updated note', mood: 'Hopeful' } });
  assert.equal(patched.status, 200); assert.equal(patched.data.notes, 'Updated note'); assert.equal(patched.data.mood, 'Hopeful');
  assert.equal((await request(server, `/journal/${id}`, { method: 'PATCH', cookie: bob.cookie, body: { notes: 'Intrusion' } })).status, 404);
  const stats = await request(server, '/journal/stats', { cookie: alice.cookie }); assert.equal(stats.data.total, 1); assert.equal(stats.data.byMood.hopeful, 1);
  assert.equal((await request(server, '/journal/assistant', { method: 'POST', cookie: alice.cookie, body: { action: 'monthly-summary', month: '2026-12', consent: true } })).status, 400, 'no entry has saved AI consent yet');
  assert.equal((await request(server, `/journal/${id}`, { method: 'PATCH', cookie: alice.cookie, body: { aiConsent: true } })).status, 200);
  assert.equal((await request(server, '/journal/assistant', { method: 'POST', cookie: alice.cookie, body: { action: 'monthly-summary', month: '2026-12', consent: false } })).status, 403);
  assert.equal((await request(server, '/journal/assistant', { method: 'POST', cookie: alice.cookie, body: { action: 'monthly-summary', month: '2026-12', consent: true } })).status, 503, 'no text provider configured');
  assert.equal((await request(server, '/journal/stats', { cookie: bob.cookie })).data.total, 0);
  const md = await request(server, `/journal/${id}/export?format=md`, { cookie: alice.cookie, raw: true });
  assert.equal(md.status, 200); assert.match(md.data.toString(), /Dragonfly day/); assert.match(md.data.toString(), /Updated note/);
  assert.equal((await request(server, `/journal/${id}/export`, { cookie: bob.cookie })).status, 404);

  // A tiny valid PNG, stored inside the encrypted payload (not as plaintext).
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const attached = await request(server, `/journal/${id}`, { method: 'PATCH', cookie: alice.cookie, body: { attachments: [{ id: 'att-1', name: 'pixel.png', type: 'image/png', dataUrl: `data:image/png;base64,${png}` }] } });
  assert.equal(attached.status, 200, JSON.stringify(attached.data)); assert.equal(attached.data.attachments.length, 1);
  const rawAtRest = fs.readFileSync(server.file, 'utf8');
  assert.ok(!rawAtRest.includes('A dragonfly landed'), 'entry text must be encrypted at rest');
  assert.ok(!rawAtRest.includes(png), 'journal image data must be encrypted at rest');
  assert.ok(!fs.readFileSync(`${server.file}.bak`, 'utf8').includes('A dragonfly landed'), 'backups must not retain journal plaintext');

  const cipher = { v: 1, kdf: 'PBKDF2-SHA256', iterations: 200000, salt: Buffer.alloc(16, 1).toString('base64'), iv: Buffer.alloc(12, 2).toString('base64'), data: Buffer.from('opaque-client-ciphertext').toString('base64') };
  const locked = await request(server, '/journal', { method: 'POST', cookie: alice.cookie, body: { date: '2026-12-25', clientEncrypted: true, clientCipher: cipher } });
  assert.equal(locked.status, 201, JSON.stringify(locked.data)); assert.equal(locked.data.locked, true); assert.equal(locked.data.title, 'Encrypted journal entry'); assert.equal(locked.data.content, ''); assert.ok(locked.data.cipher);
  const lockedId = locked.data.id;
  assert.ok(!fs.readFileSync(server.file, 'utf8').includes('opaque-client-ciphertext'), 'client ciphertext is sealed at rest');
  assert.equal((await request(server, `/journal/${lockedId}`, { cookie: bob.cookie })).status, 404);
  assert.equal((await request(server, `/journal/${lockedId}`, { method: 'PATCH', cookie: alice.cookie, body: { content: 'server cannot write plaintext' } })).status, 400);
  assert.equal((await request(server, `/journal/${lockedId}/export`, { cookie: alice.cookie })).status, 409);
  assert.equal((await request(server, `/journal/${lockedId}/assist`, { method: 'POST', cookie: alice.cookie, body: { action: 'grammar', consent: true } })).status, 409);
  assert.equal((await request(server, `/journal/${lockedId}`, { method: 'DELETE', cookie: alice.cookie })).status, 200);
  assert.ok(!fs.readFileSync(server.file, 'utf8').includes(lockedId), 'deleted encrypted entry id is gone');

  const beforeDelete = fs.readFileSync(server.file, 'utf8'); assert.ok(beforeDelete.includes(id));
  assert.equal((await request(server, `/journal/${id}`, { method: 'DELETE', cookie: alice.cookie })).status, 200);
  const afterDelete = fs.readFileSync(server.file, 'utf8'); assert.ok(!afterDelete.includes(id)); assert.ok(!afterDelete.includes('Dragonfly day'));
  assert.ok(!fs.readFileSync(`${server.file}.bak`, 'utf8').includes(id), 'secure deletion also scrubs the pre-change backup');
});

test('legacy plaintext journal records are encrypted in place, including backups', async () => {
  const { Store } = await import('../server/store.js');
  const { journalSummary } = await import('../server/journal.js');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-journal-migrate-'));
  const file = path.join(directory, 'store.json');
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 11, novels: [], journals: [{ id: 'legacy-entry', ownerId: 'local', title: 'Legacy title', content: 'Legacy marker', notes: 'note', tags: ['old'], mood: 'Calm', date: '2026-12-20', privacy: 'public', shares: ['someone@example.com'] }], accounts: [], sessions: [], files: [] }));
  const store = new Store(file, { originals: false });
  const entry = store.data.journals[0];
  assert.ok(!('title' in entry) && !('content' in entry) && !('shares' in entry), 'legacy plaintext fields are removed from memory');
  assert.equal(entry.privacy, 'private'); assert.match(entry.payloadEnc, /^jenc:1:/);
  assert.equal(journalSummary(entry, file).title, 'Legacy title');
  const disk = fs.readFileSync(file, 'utf8'); assert.ok(!disk.includes('Legacy marker')); assert.ok(!disk.includes('Legacy title'));
  const backup = fs.readFileSync(`${file}.bak`, 'utf8'); assert.ok(!backup.includes('Legacy marker')); assert.ok(!backup.includes('Legacy title'));
});
