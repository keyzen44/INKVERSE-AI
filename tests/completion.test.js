/*
 * Completion-pass verification (spec audit gaps closed after Phases 1–3):
 * character reference packages, ranked room roles + expiring invites +
 * activity log, companion related stories / boundary character info /
 * assistance-off switch, and the creator dashboard aggregates.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const servers = [];
async function start(extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-completion-'));
  const port = await new Promise(resolve => { const p = net.createServer(); p.listen(0, '127.0.0.1', () => { const n = p.address().port; p.close(() => resolve(n)); }); });
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: path.join(directory, 'store.json'), INKVERSE_AUTH_MODE: 'accounts', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', INKVERSE_PAYMENTS_PROVIDER: '', INKVERSE_LEGAL_TAX_CONFIRMED: '', OPENAI_API_KEY: '', INKVERSE_TEXT_PROVIDER: 'local', INKVERSE_JOBS: 'off', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', c => logs += c); child.stderr.on('data', c => logs += c);
  await new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error(logs)), 30000); child.stdout.on('data', c => { if (c.toString().includes('Inkverse AI is ready')) { clearTimeout(t); resolve(); } }); });
  const server = { base: `http://127.0.0.1:${port}/api`, child };
  servers.push(server);
  return server;
}
async function request(server, url, { method = 'GET', cookie, body } = {}) {
  const response = await fetch(`${server.base}${url}`, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  const setCookie = response.headers.get('set-cookie');
  return { status: response.status, data, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}
const register = async (server, name, email) => (await request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password', role: 'both' } })).cookie;
const makeNovel = async (server, cookie, title, genre = 'Fantasy') => {
  const created = await request(server, '/novels', { method: 'POST', cookie, body: { title, genre } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  return created.data.id;
};
const addChapter = async (server, cookie, novelId, title, number, content) => {
  const res = await request(server, `/novels/${novelId}/chapters`, { method: 'POST', cookie, body: { title, number, content, status: 'Draft' } });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.data.chapters.at(-1);
};
const addEntity = async (server, cookie, novelId, body) => {
  const res = await request(server, `/novels/${novelId}/entities`, { method: 'POST', cookie, body });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.data.entities.at(-1);
};
const publish = async (server, cookie, novel, chapters) => {
  const map = {};
  for (const c of chapters) map[c.id] = { published: true };
  const res = await request(server, `/novels/${novel}/publication`, { method: 'PATCH', cookie, body: { visibility: 'public', chapters: map } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
};
test.after(async () => { for (const s of servers) s.child?.kill?.('SIGTERM'); });

test('reference package: aggregates lock, features, views and a prompt block', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-package@example.com');
  const novel = await makeNovel(server, alice, 'Package Story');
  const mira = await addEntity(server, alice, novel, { name: 'Mira Vale', type: 'Character', description: 'Cartographer.' });
  const patched = await request(server, `/novels/${novel}/entities/${mira.id}`, {
    method: 'PATCH', cookie: alice,
    body: { profile: { hair: 'Short black hair', eyes: 'Grey eyes', clothing: 'Weather-stained coat', distinguishingMarks: 'Scar through left brow', height: '168 cm' } },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));

  const unlocked = await request(server, `/novels/${novel}/character-locks/${mira.id}/reference-package`, { cookie: alice });
  assert.equal(unlocked.status, 200, JSON.stringify(unlocked.data));
  assert.equal(unlocked.data.source, 'live-profile');
  assert.match(unlocked.data.promptBlock, /Mira Vale/);
  assert.match(unlocked.data.promptBlock, /hair black/);
  assert.ok(unlocked.data.distinguishingFeatures.some(f => f.key === 'distinguishingMarks'));
  assert.equal(unlocked.data.views.front, 'none captured');

  await request(server, `/novels/${novel}/character-locks/${mira.id}`, { method: 'PUT', cookie: alice, body: { outfitLocked: true } });
  const locked = await request(server, `/novels/${novel}/character-locks/${mira.id}/reference-package`, { cookie: alice });
  assert.equal(locked.data.source, 'lock');
  assert.ok(locked.data.lockedAt);

  assert.equal((await request(server, `/novels/${novel}/character-locks/nope/reference-package`, { cookie: alice })).status, 404);
});

test('rooms: ranked roles, invite lifecycle, activity log', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-ranks@example.com');
  const bob = await register(server, 'Bob', 'bob-ranks@example.com');
  const carol = await register(server, 'Carol', 'carol-ranks@example.com');
  const dave = await register(server, 'Dave', 'dave-ranks@example.com');
  const novel = await makeNovel(server, alice, 'Rank Story');
  const chapter = await addChapter(server, alice, novel, 'One', 1, 'The ferry crossed slowly.');

  const created = await request(server, '/rooms', { method: 'POST', cookie: alice, body: { novelId: novel, name: 'Rank room', chapterId: chapter.id } });
  const roomId = created.data.room.id;

  const invite = async (email, role, as = alice) => request(server, `/rooms/${roomId}/invites`, { method: 'POST', cookie: as, body: { email, role } });
  const accept = async (token, as) => request(server, `/rooms/${roomId}/invites/accept`, { method: 'POST', cookie: as, body: { token } });

  // Bob as contributor: can propose, cannot accept. Carol as admin: can invite. Dave tries Bob's token: email mismatch.
  const bobInvite = await invite('bob-ranks@example.com', 'contributor');
  assert.equal(bobInvite.status, 201, JSON.stringify(bobInvite.data));
  assert.equal((await accept(bobInvite.data.token, dave)).status, 403, 'token belongs to a different account');
  assert.equal((await accept(bobInvite.data.token, bob)).status, 200);

  const carolInvite = await invite('carol-ranks@example.com', 'admin');
  assert.equal((await accept(carolInvite.data.token, carol)).status, 200);

  const carolName = carolInvite.data.invite;
  void carolName;
  // Admin Carol can create invites; editor-ranked Bob cannot invite at all (contributor).
  const daveInvite = await invite('dave-ranks@example.com', 'viewer', carol);
  assert.equal(daveInvite.status, 201, JSON.stringify(daveInvite.data));
  const bobInviteAttempt = await invite('dave-ranks@example.com', 'viewer', bob);
  assert.equal(bobInviteAttempt.status, 403);

  // Revoked invite cannot be accepted.
  const revoke = await request(server, `/rooms/${roomId}/invites/${daveInvite.data.invite.id}`, { method: 'DELETE', cookie: alice });
  assert.equal(revoke.status, 200, JSON.stringify(revoke.data));
  assert.equal((await accept(daveInvite.data.token, dave)).status, 400);

  // Contributor proposes; contributor cannot accept own suggestion (needs editor+).
  const suggestion = await request(server, `/rooms/${roomId}/suggestions`, { method: 'POST', cookie: bob, body: { chapterId: chapter.id, originalText: 'crossed slowly', suggestedText: 'crossed reluctantly' } });
  assert.equal(suggestion.status, 201, JSON.stringify(suggestion.data));
  const bobAccept = await request(server, `/rooms/${roomId}/suggestions/${suggestion.data.suggestion.id}`, { method: 'PATCH', cookie: bob, body: { status: 'accepted' } });
  assert.equal(bobAccept.status, 403);
  // Admin (≥ editor) accepts.
  const carolAccept = await request(server, `/rooms/${roomId}/suggestions/${suggestion.data.suggestion.id}`, { method: 'PATCH', cookie: carol, body: { status: 'accepted' } });
  assert.equal(carolAccept.status, 200, JSON.stringify(carolAccept.data));

  // Admin can change Bob's role; Bob cannot change his own.
  const bobMember = carolAccept.data.room.members.find(m => m.userId);
  const bobEntry = carolAccept.data.room.members.find(m => m.role === 'contributor');
  assert.ok(bobEntry);
  const selfChange = await request(server, `/rooms/${roomId}/members/${bobEntry.userId}`, { method: 'PATCH', cookie: bob, body: { role: 'editor' } });
  assert.equal(selfChange.status, 403);
  const promoted = await request(server, `/rooms/${roomId}/members/${bobEntry.userId}`, { method: 'PATCH', cookie: carol, body: { role: 'editor' } });
  assert.equal(promoted.status, 200, JSON.stringify(promoted.data));
  assert.equal(promoted.data.room.members.find(m => m.userId === bobEntry.userId).role, 'editor');
  void bobMember;

  // Activity log records the story of the room.
  const actions = promoted.data.room.activity.map(a => a.action);
  for (const expected of ['room-created', 'invite-created', 'invite-accepted', 'invite-revoked', 'suggestion-added', 'suggestion-accepted', 'member-role-changed']) {
    assert.ok(actions.includes(expected), `activity missing ${expected}: ${actions.join(',')}`);
  }
});

test('companion: boundary character info, related stories, assistance off', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-comp2@example.com');
  const bob = await register(server, 'Bob', 'bob-comp2@example.com');
  const novel = await makeNovel(server, alice, 'Boundary Cast', 'Fantasy');
  const other = await makeNovel(server, alice, 'Kindred Tale', 'Fantasy');
  const otherChapter = await addChapter(server, alice, other, 'Kindred One', 1, 'A kindred beginning.');
  await publish(server, alice, other, [otherChapter]);

  await addEntity(server, alice, novel, { name: 'Tomas Reed', type: 'Character', description: 'Harbour keeper.' });
  await addEntity(server, alice, novel, { name: 'Perseline Ash', type: 'Character', description: 'Late arrival.' });
  const ch1 = await addChapter(server, alice, novel, 'Ch One', 1, 'Tomas Reed kept the records.');
  const ch2 = await addChapter(server, alice, novel, 'Ch Two', 2, 'Perseline Ash arrived on the evening ferry.');
  await publish(server, alice, novel, [ch1, ch2]);

  await request(server, `/reader/${novel}/companion/progress`, { method: 'PUT', cookie: bob, body: { chapterId: ch1.id } });
  // Regression: the web client always sends an explicit token field (null when
  // no share token is in the URL); validation must accept that, not 400.
  const nullToken = await request(server, `/reader/${novel}/companion/progress`, { method: 'PUT', cookie: bob, body: { chapterId: ch1.id, token: null } });
  assert.equal(nullToken.status, 200, JSON.stringify(nullToken.data));
  const atOne = await request(server, `/reader/${novel}/companion/characters`, { cookie: bob });
  assert.equal(atOne.status, 200, JSON.stringify(atOne.data));
  assert.deepEqual(atOne.data.characters.map(c => c.name), ['Tomas Reed']);

  await request(server, `/reader/${novel}/companion/progress`, { method: 'PUT', cookie: bob, body: { chapterId: ch2.id } });
  const atTwo = await request(server, `/reader/${novel}/companion/characters`, { cookie: bob });
  assert.deepEqual(atTwo.data.characters.map(c => c.name), ['Tomas Reed', 'Perseline Ash']);

  const related = await request(server, `/reader/${novel}/companion/related`, { cookie: bob });
  assert.equal(related.status, 200, JSON.stringify(related.data));
  assert.ok(related.data.related.some(r => r.id === other));

  await request(server, `/reader/${novel}/companion/level`, { method: 'PUT', cookie: bob, body: { level: 'off' } });
  const off = await request(server, `/reader/${novel}/companion/questions`, { method: 'POST', cookie: bob, body: { text: 'Who kept the harbour records?' } });
  assert.equal(off.data.question.answer.sentences.length, 0);
  assert.match(off.data.question.answer.note, /turned off/i);
});

test('creator dashboard aggregates audience signals honestly', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-dash@example.com');
  const bob = await register(server, 'Bob', 'bob-dash@example.com');
  const novel = await makeNovel(server, alice, 'Dashboard Story');
  const ch1 = await addChapter(server, alice, novel, 'One', 1, 'Tomas kept the records in a cedar chest.');
  const ch2 = await addChapter(server, alice, novel, 'Two', 2, 'The ferry came at dusk.');
  await publish(server, alice, novel, [ch1, ch2]);

  await request(server, `/reader/${novel}/community`, { method: 'POST', cookie: bob, body: { type: 'rating', rating: 4 } });
  await request(server, `/reader/${novel}/community`, { method: 'POST', cookie: bob, body: { type: 'review', text: 'Slow start, strong ending.' } });
  await request(server, `/reader/${novel}/community`, { method: 'POST', cookie: bob, body: { type: 'like' } });
  await request(server, `/reader/${novel}/community`, { method: 'POST', cookie: bob, body: { type: 'follow' } });
  await request(server, `/reader/${novel}/companion/progress`, { method: 'PUT', cookie: bob, body: { chapterId: ch1.id } });

  const dash = await request(server, '/community/creator-dashboard', { cookie: alice });
  assert.equal(dash.status, 200, JSON.stringify(dash.data));
  assert.equal(dash.data.totals.publishedStories, 1);
  assert.equal(dash.data.totals.followers, 1);
  assert.equal(dash.data.totals.ratingsReceived, 1);
  assert.equal(dash.data.totals.reviewsReceived, 1);
  assert.equal(dash.data.totals.readersTotal, 1);
  const entry = dash.data.novels.find(n => n.id === novel);
  assert.equal(entry.ratings.average, 4);
  assert.equal(entry.likes, 1);
  assert.equal(entry.chaptersPerformance.find(c => c.id === ch1.id).readersReached, 1);
  assert.equal(entry.chaptersPerformance.find(c => c.id === ch2.id).readersReached, 0);

  // A reader with no stories gets an empty dashboard, not someone else's.
  const carol = await register(server, 'Carol', 'carol-dash@example.com');
  const empty = await request(server, '/community/creator-dashboard', { cookie: carol });
  assert.equal(empty.data.totals.stories, 0);
  assert.equal(empty.data.totals.followers, 0);
});

test('world layout endpoint: whole-layout replace backs undo/redo', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-layout@example.com');
  const bob = await register(server, 'Bob', 'bob-layout@example.com');
  const novel = await makeNovel(server, alice, 'Layout Story');
  const created = await request(server, `/novels/${novel}/worlds3d`, { method: 'POST', cookie: alice, body: { name: 'Coast' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const world = created.data.world.id;

  const placed = await request(server, `/novels/${novel}/worlds3d/${world}/objects`, { method: 'POST', cookie: alice, body: { kind: 'landmark', name: 'Lighthouse', x: 6, z: -3 } });
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  const lighthouse = placed.data.object.id;
  const snapshot = placed.data.world.objects;

  // Replace wholesale: move the lighthouse, drop nothing, add a harbour linked to it.
  const replaced = await request(server, `/novels/${novel}/worlds3d/${world}/layout`, {
    method: 'PUT', cookie: alice,
    body: { objects: [
      { ...snapshot[0], x: 9, z: 1 },
      { kind: 'location', name: 'Harbour', x: -5, z: 2, connections: [lighthouse] },
    ], sky: 'night' },
  });
  assert.equal(replaced.status, 200, JSON.stringify(replaced.data));
  assert.equal(replaced.data.world.objects.length, 2);
  assert.equal(replaced.data.world.objects.find(o => o.id === lighthouse).x, 9, 'id preserved so undo can restore exactly');
  assert.equal(replaced.data.world.settings.sky, 'night');

  // Undo = PUT the earlier snapshot back.
  const undone = await request(server, `/novels/${novel}/worlds3d/${world}/layout`, { method: 'PUT', cookie: alice, body: { objects: snapshot, sky: 'dusk' } });
  assert.equal(undone.status, 200, JSON.stringify(undone.data));
  assert.equal(undone.data.world.objects.length, 1);
  assert.equal(undone.data.world.objects[0].x, 6);

  // Validation and ownership still bite.
  assert.equal((await request(server, `/novels/${novel}/worlds3d/${world}/layout`, { method: 'PUT', cookie: alice, body: { objects: [{ kind: 'castle', name: 'X' }] } })).status, 400);
  assert.equal((await request(server, `/novels/${novel}/worlds3d/${world}/layout`, { method: 'PUT', cookie: bob, body: { objects: [] } })).status, 404);
});

test('rooms: token-only accept lets an invitee join without listing the room', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-token@example.com');
  const erin = await register(server, 'Erin', 'erin-token@example.com');
  const novel = await makeNovel(server, alice, 'Token Story');
  const chapter = await addChapter(server, alice, novel, 'One', 1, 'The ferry crossed slowly.');
  const created = await request(server, '/rooms', { method: 'POST', cookie: alice, body: { novelId: novel, name: 'Token room', chapterId: chapter.id } });
  const roomId = created.data.room.id;

  // Erin is not a member: the room is invisible to her.
  assert.equal((await request(server, `/rooms/${roomId}`, { cookie: erin })).status, 404);
  assert.equal((await request(server, '/rooms', { cookie: erin })).data.rooms.length, 0);

  const invite = await request(server, `/rooms/${roomId}/invites`, { method: 'POST', cookie: alice, body: { email: 'erin-token@example.com', role: 'contributor' } });
  assert.equal(invite.status, 201, JSON.stringify(invite.data));

  const accepted = await request(server, '/rooms/accept-invite', { method: 'POST', cookie: erin, body: { token: invite.data.token } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  assert.equal(accepted.data.member.role, 'contributor');
  assert.equal((await request(server, `/rooms/${roomId}`, { cookie: erin })).status, 200);

  // Tokens are single-use, and unknown tokens 404 rather than guessing a room.
  assert.equal((await request(server, '/rooms/accept-invite', { method: 'POST', cookie: erin, body: { token: invite.data.token } })).status, 409);
  assert.equal((await request(server, '/rooms/accept-invite', { method: 'POST', cookie: erin, body: { token: 'not-a-real-token' } })).status, 404);
});
