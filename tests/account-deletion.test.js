/*
 * Account deletion must remove the account's own data everywhere it is stored,
 * including the recoverable trash, the pre-deletion `.bak`, community records,
 * share counters for its stories, and collaboration-room membership. Records
 * that cannot be attributed (another writer's AI history on a shared story)
 * are deliberately retained and documented in docs/QA_ACCOUNT_DELETION.md.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { removeAccountData } from '../server/accounts.js';
import { Store } from '../server/store.js';
import { runMigrations, syncRelationalMirror } from '../server/postgres.js';

const servers = [];
const freePort = () => new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });

async function start() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-delete-'));
  const file = path.join(directory, 'store.json');
  const port = await freePort();
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: file, INKVERSE_AUTH_MODE: 'accounts', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', OPENAI_API_KEY: '', INKVERSE_TEXT_PROVIDER: 'local' },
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
const register = (server, name, email) => request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password' } });

test.after(async () => {
  for (const server of servers) {
    if (server.child.exitCode === null && server.child.signalCode === null) {
      server.child.kill();
      await new Promise(resolve => server.child.once('exit', resolve));
    }
    fs.rmSync(server.directory, { recursive: true, force: true });
  }
});

test('removeAccountData purges owned, attributable and backup records without touching other writers', () => {
  const data = {
    schemaVersion: 11,
    accounts: [{ id: 'u1', email: 'gone@example.com' }, { id: 'u2', email: 'kept@example.com' }],
    sessions: [{ hash: 's1', userId: 'u1' }, { hash: 's2', userId: 'u2' }],
    passwordResets: [{ hash: 'r1', userId: 'u1' }, { hash: 'r2', userId: 'u2' }],
    emailVerifications: [{ hash: 'v1', userId: 'u1' }, { hash: 'v2', userId: 'u2' }],
    journals: [{ id: 'j1', ownerId: 'u1', payloadEnc: 'secret' }, { id: 'j2', ownerId: 'u2', payloadEnc: 'kept' }],
    files: [{ id: 'f1', ownerId: 'u1', storageKey: 'a' }, { id: 'f2', ownerId: 'u2', storageKey: 'b' }],
    modelUploads: [{ id: 'm1', ownerId: 'u1' }, { id: 'm2', ownerId: 'u2' }],
    novels: [
      { id: 'n1', ownerId: 'u1', rooms: [{ id: 'room-owned', createdBy: 'u1' }] },
      { id: 'n2', ownerId: 'u2', rooms: [
        { id: 'room-kept', createdBy: 'u2', members: [{ userId: 'u1' }, { userId: 'u2' }], comments: [{ userId: 'u1' }, { userId: 'u2' }], suggestions: [{ userId: 'u1' }], activity: [{ userId: 'u1' }], invites: [{ invitedBy: 'u1' }, { invitedBy: 'u2' }] },
        { id: 'room-created-by-u1', createdBy: 'u1', members: [{ userId: 'u2' }] },
      ] },
    ],
    trash: [{ id: 't1', ownerId: 'u1' }, { id: 't2', ownerId: 'u2' }, { id: 't3', ownerId: 'u1', trashedBy: 'u1' }],
    reading: [{ id: 'read1', userId: 'u1' }, { id: 'read2', userId: 'u2' }],
    readingHistory: [{ id: 'hist1', userId: 'u1' }, { id: 'hist2', userId: 'u2' }],
    mangaReading: [{ id: 'manga1', userId: 'u1' }, { id: 'manga2', userId: 'u2' }],
    collections: [{ id: 'c1', userId: 'u1' }, { id: 'c2', userId: 'u2' }],
    community: [
      { id: 'by-u1', userId: 'u1', novelId: 'n2' }, { id: 'by-u2', userId: 'u2', novelId: 'n1' },
      { id: 'on-owned-novel', userId: 'u2', novelId: 'n1' }, { id: 'on-kept-novel', userId: 'u2', novelId: 'n2' },
    ],
    notifications: [{ id: 'note1', userId: 'u1' }, { id: 'note2', userId: 'u2' }],
    activity: [{ id: 'a1', userId: 'u1' }, { id: 'a2', userId: 'u2' }],
    storyShares: [{ id: 'share1', novelId: 'n1' }, { id: 'share2', novelId: 'n2' }],
    aiUsageByUser: { u1: { requests: 1 }, u2: { requests: 2 } },
    aiSettings: { u1: { model: 'a' }, u2: { model: 'b' } },
    companion: { 'u1:n1': { level: 1 }, 'u2:n2': { level: 2 } },
  };
  removeAccountData(data, 'u1');
  assert.deepEqual(data.accounts.map(user => user.id), ['u2']);
  assert.deepEqual(data.sessions.map(item => item.userId), ['u2']);
  assert.deepEqual(data.passwordResets.map(item => item.userId), ['u2']);
  assert.deepEqual(data.emailVerifications.map(item => item.userId), ['u2']);
  assert.deepEqual(data.journals.map(item => item.id), ['j2']);
  assert.deepEqual(data.files.map(item => item.id), ['f2']);
  assert.deepEqual(data.modelUploads.map(item => item.id), ['m2']);
  assert.deepEqual(data.novels.map(item => item.id), ['n2'], 'owned novels are removed');
  assert.deepEqual(data.trash.map(item => item.id), ['t2'], 'owned trash is removed but another writer\'s is kept');
  assert.deepEqual(data.reading.map(item => item.userId), ['u2']);
  assert.deepEqual(data.readingHistory.map(item => item.userId), ['u2']);
  assert.deepEqual(data.mangaReading.map(item => item.userId), ['u2']);
  assert.deepEqual(data.collections.map(item => item.userId), ['u2']);
  assert.deepEqual(data.community.map(item => item.id), ['on-kept-novel'], 'the deleted writer\'s comments and comments on their stories are removed');
  assert.deepEqual(data.notifications.map(item => item.userId), ['u2']);
  assert.deepEqual(data.activity.map(item => item.userId), ['u2']);
  assert.deepEqual(data.storyShares.map(item => item.novelId), ['n2'], 'anonymous share counters for deleted stories are removed');
  assert.deepEqual(Object.keys(data.aiUsageByUser), ['u2']);
  assert.deepEqual(Object.keys(data.aiSettings), ['u2']);
  assert.deepEqual(Object.keys(data.companion), ['u2:n2']);
  assert.deepEqual(data.novels[0].rooms.map(room => room.id), ['room-kept'], 'a room the deleted user created is removed; the other room survives');
  const room = data.novels[0].rooms[0];
  assert.deepEqual(room.members.map(item => item.userId), ['u2']);
  assert.deepEqual(room.comments.map(item => item.userId), ['u2']);
  assert.deepEqual(room.suggestions, []);
  assert.deepEqual(room.activity, []);
  assert.deepEqual(room.invites.map(item => item.invitedBy), ['u2']);
});

test('deleting an account also clears its trash, shares, comments, room membership and the .bak copy', { timeout: 120000 }, async () => {
  const server = await start();
  const alice = await register(server, 'Alice Delete', 'alice-delete@example.com');
  const bob = await register(server, 'Bob Delete', 'bob-delete@example.com');
  assert.equal(alice.status, 201); assert.equal(bob.status, 201);

  const trashed = await request(server, '/novels', { method: 'POST', cookie: alice.cookie, body: { title: 'Trashed by Alice' } });
  assert.equal(trashed.status, 201);
  assert.equal((await request(server, `/novels/${trashed.data.id}`, { method: 'DELETE', cookie: alice.cookie })).status, 200);

  const publicStory = await request(server, '/novels', { method: 'POST', cookie: alice.cookie, body: { title: 'Alice public story' } });
  assert.equal(publicStory.status, 201);
  assert.equal((await request(server, `/novels/${publicStory.data.id}`, { method: 'PATCH', cookie: alice.cookie, body: { title: 'Alice public story' } })).status, 200);
  const chapter = await request(server, `/novels/${publicStory.data.id}/chapters`, { method: 'POST', cookie: alice.cookie, body: { title: 'One', content: 'A public chapter.' } });
  assert.equal(chapter.status, 201);
  const chapterId = chapter.data.data.chapters.at(-1).id;
  assert.equal((await request(server, `/novels/${publicStory.data.id}/publication`, { method: 'PATCH', cookie: alice.cookie, body: { visibility: 'public', chapters: { [chapterId]: { published: true } } } })).status, 200);
  const shared = await request(server, `/reader/${publicStory.data.id}/share`, { method: 'POST', cookie: alice.cookie, body: { channel: 'copy' } });
  assert.equal(shared.status, 200, JSON.stringify(shared.data));
  assert.equal((await request(server, `/reader/${publicStory.data.id}/community`, { method: 'POST', cookie: alice.cookie, body: { type: 'comment', text: 'Alice comment marker' } })).status, 200);
  assert.equal((await request(server, `/reader/${publicStory.data.id}/community`, { method: 'POST', cookie: bob.cookie, body: { type: 'comment', text: 'Bob comment on Alice story' } })).status, 200);

  const journal = await request(server, '/journal', { method: 'POST', cookie: alice.cookie, body: { title: 'Private marker', content: 'A private journal marker.', date: '2026-12-25', mood: 'calm', tags: ['private'] } });
  assert.equal(journal.status, 201, JSON.stringify(journal.data));

  const bobStory = await request(server, '/novels', { method: 'POST', cookie: bob.cookie, body: { title: 'Bob room story' } });
  assert.equal(bobStory.status, 201);
  const room = await request(server, '/rooms', { method: 'POST', cookie: bob.cookie, body: { novelId: bobStory.data.id, name: 'Shared room' } });
  assert.equal(room.status, 201, JSON.stringify(room.data));
  const roomId = room.data.room.id;
  const invite = await request(server, `/rooms/${roomId}/invites`, { method: 'POST', cookie: bob.cookie, body: { email: 'alice-delete@example.com', role: 'contributor' } });
  assert.equal(invite.status, 201, JSON.stringify(invite.data));
  assert.equal((await request(server, '/rooms/accept-invite', { method: 'POST', cookie: alice.cookie, body: { token: invite.data.token } })).status, 200);
  assert.equal((await request(server, `/rooms/${roomId}/comments`, { method: 'POST', cookie: alice.cookie, body: { text: 'Alice room marker' } })).status, 201);

  const deleted = await request(server, '/account', { method: 'DELETE', cookie: alice.cookie, body: { password: 'a-secure-password' } });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.data));

  const live = JSON.parse(fs.readFileSync(server.file, 'utf8'));
  const text = JSON.stringify(live);
  assert.ok(!text.includes('alice-delete@example.com'), `account is gone: ${text.slice(Math.max(0, text.indexOf('alice-delete@example.com') - 180), text.indexOf('alice-delete@example.com') + 120)}`);
  assert.ok(!text.includes(trashed.data.id), 'trashed story is gone');
  assert.ok(!text.includes(publicStory.data.id), 'owned story is gone');
  assert.ok(!text.includes('Alice comment marker') && !text.includes('Bob comment on Alice story'), 'comments by and about the deleted writer are gone');
  assert.ok(!text.includes('Private marker'), 'journal is gone');
  assert.ok(!text.includes('Alice room marker'), 'room comment is gone');
  assert.ok(!text.includes('"userId":"' + alice.data.user.id + '"'), 'room membership and attribution are gone');
  assert.equal(live.storyShares.filter(share => share.novelId === publicStory.data.id).length, 0);
  assert.ok(live.accounts.some(user => user.email === 'bob-delete@example.com'), 'Bob is untouched');
  const keptRoom = live.novels.find(novel => novel.id === bobStory.data.id).rooms.find(item => item.id === roomId);
  assert.ok(keptRoom, 'Bob keeps the collaboration room');
  assert.ok(!keptRoom.comments.some(comment => comment.text === 'Alice room marker'));

  const backupPath = `${server.file}.bak`;
  assert.ok(fs.existsSync(backupPath), 'the pre-deletion backup exists');
  const backup = fs.readFileSync(backupPath, 'utf8');
  assert.ok(!backup.includes('alice-delete@example.com'), 'backup does not resurrect the account');
  assert.ok(!backup.includes(trashed.data.id), 'backup does not resurrect trashed stories');
  assert.ok(!backup.includes(publicStory.data.id), 'backup does not resurrect owned stories');
  assert.ok(!backup.includes('Private marker'), 'backup does not retain journal plaintext');
});


test('account deletion is reflected in PostgreSQL relational rows after mirror reconciliation', { timeout: 180000 }, async (t) => {
  let PGlite;
  try { ({ PGlite } = await import('@electric-sql/pglite')); } catch { t.skip('@electric-sql/pglite not installed'); return; }
  const db = new PGlite();
  const query = async (text, params) => {
    if (params && params.length) return db.query(text, params);
    const parts = text.replace(/--[^\n]*/g, '').split(';').map(part => part.trim()).filter(Boolean);
    if (parts.length > 1) { await db.exec(text); return { rows: [] }; }
    return db.query(text);
  };
  const pool = { query, connect: async () => ({ query, release() {} }), end: () => db.close() };
  t.after(() => pool.end().catch(() => {}));
  await runMigrations(pool);
  const data = {
    schemaVersion: 11,
    accounts: [
      { id: 'u1', email: 'gone@example.com', name: 'Gone', salt: 's1', hash: 'h1' },
      { id: 'u2', email: 'kept@example.com', name: 'Kept', salt: 's2', hash: 'h2' },
    ],
    sessions: [{ hash: 'sess1', userId: 'u1', expires: Date.now() + 100000, created: new Date().toISOString() }],
    novels: [
      { id: 'n1', ownerId: 'u1', title: 'Gone story', mainBranchId: 'main', publication: { visibility: 'private', chapters: {} }, branches: [{ id: 'main', name: 'Main', status: 'active', forkChapter: 0, data: { chapters: [], entities: [], assets: [] } }] },
      { id: 'n2', ownerId: 'u2', title: 'Kept story', mainBranchId: 'main', publication: { visibility: 'private', chapters: {} }, branches: [{ id: 'main', name: 'Main', status: 'active', forkChapter: 0, data: { chapters: [], entities: [], assets: [] } }] },
    ],
    community: [
      { id: 'c1', novelId: 'n1', userId: 'u1', authorId: 'u1', type: 'comment', text: 'gone comment', created: new Date().toISOString() },
      { id: 'c2', novelId: 'n2', userId: 'u2', authorId: 'u2', type: 'comment', text: 'kept comment', created: new Date().toISOString() },
    ],
    reading: [{ id: 'r1', userId: 'u1', novelId: 'n2' }, { id: 'r2', userId: 'u2', novelId: 'n2' }],
    journals: [], files: [], collections: [], notifications: [], activity: [], storyShares: [], companion: {}, aiUsageByUser: {}, aiSettings: {},
  };
  await syncRelationalMirror(pool, data);
  const count = async table => Number((await pool.query(`SELECT count(*) AS c FROM ${table}`)).rows[0].c);
  assert.equal(await count('users'), 2);
  assert.equal(await count('novels'), 2);
  assert.equal(await count('comments'), 2);

  removeAccountData(data, 'u1');
  await syncRelationalMirror(pool, data);
  assert.equal(await count('users'), 1, 'deleted account row is reconciled away');
  assert.equal(await count('novels'), 1, 'deleted stories are reconciled away');
  assert.equal(await count('comments'), 1, 'deleted/attributed comments are reconciled away');
  assert.equal(await count('reading_progress'), 1, 'the deleted reader state is reconciled away');
  assert.equal((await pool.query('SELECT email FROM users')).rows[0].email, 'kept@example.com');
});
