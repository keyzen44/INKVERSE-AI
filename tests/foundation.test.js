import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

/**
 * Phase 1 — application foundation.
 *
 * Covers the dashboard aggregation, activity feed, profile/preferences API,
 * ownership-based authorisation (roles are preferences, not permissions) and
 * the auth/session surface the application shell depends on.
 *
 * The suite runs the real server against a throwaway data file, exactly like
 * tests/platform.test.js, so persistence is exercised rather than mocked.
 */

const servers = [];
const freePort = () => new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });

async function boot({ file, directory, extra = {} }) {
  const port = await freePort();
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), NODE_ENV: 'test', INKVERSE_DATA_FILE: file, INKVERSE_AUTH_MODE: 'accounts', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', OPENAI_API_KEY: '', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server did not start: ${logs}`)), 15000);
    child.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${logs}`)); });
  });
  const server = { child, directory, file, base: `http://127.0.0.1:${port}/api`, logs: () => logs };
  servers.push(server);
  return server;
}

async function start(extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-foundation-'));
  return boot({ file: path.join(directory, 'store.json'), directory, extra });
}

async function stop(server) {
  const child = server?.child;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  // Bounded shutdown: Windows does not deliver SIGTERM to a Node listener, and a
  // process that died between the check and the kill would never emit 'exit'.
  await new Promise(resolve => {
    let settled = false;
    const finish = () => { if (settled) return; settled = true; clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); finish(); }, 5000);
    child.once('exit', finish);
    child.kill('SIGTERM');
  });
}

async function restart(server) { await stop(server); return boot({ file: server.file, directory: server.directory }); }

async function request(server, url, { method = 'GET', cookie, body } = {}) {
  const response = await fetch(`${server.base}${url}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data, headers: response.headers, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

const register = (server, name, email, role) => request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password', ...(role ? { role } : {}) } });

async function seedStory(server, cookie, title = 'Foundation story') {
  const novel = await request(server, '/novels', { method: 'POST', cookie, body: { title, genre: 'Fantasy' } });
  assert.equal(novel.status, 201);
  const id = novel.data.id;
  const chapter = await request(server, `/novels/${id}/chapters`, { method: 'POST', cookie, body: { title: 'Chapter one', content: 'The lantern went out and the room kept listening.' } });
  assert.ok([200, 201].includes(chapter.status), `chapter create returned ${chapter.status}`);
  const chapterId = chapter.data.data.chapters.find(item => item.title === 'Chapter one').id;
  const character = await request(server, `/novels/${id}/entities`, { method: 'POST', cookie, body: { type: 'Character', name: 'Mira Vale', role: 'Protagonist' } });
  assert.ok([200, 201].includes(character.status), `character create returned ${character.status}`);
  const world = await request(server, `/novels/${id}/entities`, { method: 'POST', cookie, body: { type: 'Location', name: 'The Glass Harbour' } });
  assert.ok([200, 201].includes(world.status), `world create returned ${world.status}`);
  return { id, chapterId, characterId: character.data.data.entities.find(item => item.name === 'Mira Vale').id, worldId: world.data.data.entities.find(item => item.name === 'The Glass Harbour').id };
}

test.after(async () => { for (const server of servers) { await stop(server); try { fs.rmSync(server.directory, { recursive: true, force: true }); } catch { /* Windows may still hold the data file; temp dirs are disposable. */ } } });

test('dashboard needs an identity and never shows another writer\'s work', { timeout: 120000 }, async () => {
  const server = await start();
  assert.equal((await request(server, '/dashboard')).status, 401);
  const alice = await register(server, 'Alice', 'alice@example.com');
  const bob = await register(server, 'Bob', 'bob@example.com');
  assert.equal(alice.status, 201);
  const story = await seedStory(server, alice.cookie, 'Alice private novel');

  const aliceDash = await request(server, '/dashboard', { cookie: alice.cookie });
  assert.equal(aliceDash.status, 200);
  assert.equal(aliceDash.data.stats.stories, 1);
  assert.equal(aliceDash.data.stats.chapters, 1);
  assert.ok(aliceDash.data.stats.words >= 9);
  assert.equal(aliceDash.data.characters.count, 1);
  assert.equal(aliceDash.data.worlds.count, 1);
  assert.deepEqual(aliceDash.data.worlds.recent.map(world => world.name), ['The Glass Harbour'], 'lore entities appear even before their activity exists');
  assert.equal(aliceDash.data.characters.recent[0].name, 'Mira Vale');
  assert.equal(aliceDash.data.recentStories[0].title, 'Alice private novel');
  assert.equal(aliceDash.data.user.email, 'alice@example.com');
  assert.ok(aliceDash.data.greeting.length > 0);

  const bobDash = await request(server, '/dashboard', { cookie: bob.cookie });
  assert.equal(bobDash.status, 200);
  assert.equal(bobDash.data.stats.stories, 0);
  assert.equal(bobDash.data.characters.count, 0);
  assert.ok(!JSON.stringify(bobDash.data).includes('Alice private novel'), 'bob must not see alice\'s story');
  assert.equal(story.id.length > 0, true);
});

test('activity powers "continue writing", de-duplicates quickly repeated opens and is validated', { timeout: 120000 }, async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice@example.com');
  const story = await seedStory(server, alice.cookie);

  assert.equal((await request(server, '/activity', { method: 'POST', cookie: alice.cookie, body: { kind: 'chapter', novelId: story.id, chapterId: story.chapterId, label: 'Chapter one' } })).status, 201);
  await request(server, '/activity', { method: 'POST', cookie: alice.cookie, body: { kind: 'chapter', novelId: story.id, chapterId: story.chapterId, label: 'Chapter one' } });

  const activity = await request(server, '/activity', { cookie: alice.cookie });
  assert.equal(activity.status, 200);
  assert.equal(activity.data.events.length, 1, 'repeat opens within five minutes collapse into one event');

  const dash = await request(server, '/dashboard', { cookie: alice.cookie });
  assert.equal(dash.data.continueWriting.novelId, story.id);
  assert.equal(dash.data.continueWriting.chapterId, story.chapterId);
  assert.equal(dash.data.continueWriting.chapterTitle, 'Chapter one');
  assert.equal(dash.data.continueWriting.dailyGoal, 800);
  assert.ok(dash.data.recentActivity.length >= 1);

  assert.equal((await request(server, '/activity', { method: 'POST', cookie: alice.cookie, body: { kind: 'nonsense' } })).status, 400);
  const other = await register(server, 'Bob', 'bob@example.com');
  assert.equal((await request(server, '/activity', { method: 'POST', cookie: alice.cookie, body: { kind: 'story', novelId: story.id } })).status, 201);
  assert.equal((await request(server, '/activity', { method: 'POST', cookie: other.cookie, body: { kind: 'story', novelId: story.id } })).status, 404, 'activity cannot reference a story you do not own');
  assert.equal((await request(server, '/activity', { method: 'DELETE', cookie: alice.cookie })).status, 200);
  assert.equal((await request(server, '/activity', { cookie: alice.cookie })).data.events.length, 0);
});

test('writer/reader/both are preferences, never permissions', { timeout: 120000 }, async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice@example.com', 'reader');
  const bob = await register(server, 'Bob', 'bob@example.com');
  assert.equal(alice.data.user.role, 'reader');

  const created = await request(server, '/novels', { method: 'POST', cookie: alice.cookie, body: { title: 'A reader who writes' } });
  assert.equal(created.status, 201, 'a reader preference must not block creating your own story');
  const id = created.data.id;
  assert.ok([200, 201].includes((await request(server, `/novels/${id}/chapters`, { method: 'POST', cookie: alice.cookie, body: { title: 'Chapter', content: 'Words.' } })).status));
  assert.equal((await request(server, `/novels/${id}`, { cookie: bob.cookie })).status, 404, 'ownership still guards the resource');
  assert.equal((await request(server, `/novels/${id}/chapters`, { method: 'POST', cookie: bob.cookie, body: { title: 'Hijack' } })).status, 404);

  assert.equal((await request(server, '/account', { method: 'PATCH', cookie: bob.cookie, body: { role: 'writer' } })).status, 200);
  assert.equal((await request(server, `/novels/${id}`, { cookie: bob.cookie })).status, 404, 'switching preference never grants access to somebody else');
  assert.equal((await request(server, '/account', { method: 'PATCH', cookie: alice.cookie, body: { role: 'sideways' } })).status, 400);
});

test('profile fields persist, validate and stay private to the owner', { timeout: 120000 }, async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice@example.com');
  const bob = await register(server, 'Bob', 'bob@example.com');

  const saved = await request(server, '/profile', { method: 'PATCH', cookie: alice.cookie, body: { penName: 'A. L. Verne', bio: 'Writes about quiet apocalypses.', pronouns: 'she/her', website: 'https://example.com/alice' } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.profile.penName, 'A. L. Verne');
  assert.equal(saved.data.profile.website, 'https://example.com/alice');
  const accountAfter = (await request(server, '/account', { cookie: alice.cookie })).data.user;
  assert.equal(accountAfter.penName, 'A. L. Verne', 'profile and account fields stay in sync');
  assert.equal(accountAfter.pronouns, 'she/her', 'the account payload must carry pronouns so the settings form does not erase them');
  assert.equal(accountAfter.website, 'https://example.com/alice');

  const mine = await request(server, '/profile', { cookie: alice.cookie });
  assert.equal(mine.data.profile.pronouns, 'she/her');
  assert.equal((await request(server, '/profile', { cookie: bob.cookie })).data.profile.penName, '');

  assert.equal((await request(server, '/profile', { method: 'PATCH', cookie: alice.cookie, body: { website: 'javascript:alert(1)' } })).status, 400);
  assert.equal((await request(server, '/profile', { method: 'PATCH', cookie: alice.cookie, body: { role: 'writer' } })).status, 400, 'roles are changed through the account endpoint only');
  assert.equal((await request(server, '/profile', { method: 'PATCH', cookie: alice.cookie, body: { name: '' } })).status, 400);
  assert.equal((await request(server, '/profile', { method: 'PATCH', body: { penName: 'anonymous' } })).status, 401);
});

test('preferences validate, drive dashboard sections and survive a restart', { timeout: 120000 }, async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice@example.com');
  const story = await seedStory(server, alice.cookie);

  const defaults = await request(server, '/preferences', { cookie: alice.cookie });
  assert.equal(defaults.status, 200);
  assert.equal(defaults.data.preferences.theme, 'dark');
  assert.equal(defaults.data.preferences.writing.dailyGoal, 800);

  const updated = await request(server, '/preferences', { method: 'PATCH', cookie: alice.cookie, body: { theme: 'light', reader: { fontSize: 22, lineHeight: 2 }, writing: { dailyGoal: 1200 }, dashboard: { characters: false, journal: false } } });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.preferences.theme, 'light');
  assert.equal(updated.data.preferences.reader.fontSize, 22);
  assert.equal(updated.data.preferences.writing.dailyGoal, 1200);
  assert.equal(updated.data.preferences.dashboard.characters, false);

  const dash = await request(server, '/dashboard', { cookie: alice.cookie });
  assert.equal(dash.data.preferences.writing.dailyGoal, 1200);
  assert.equal(dash.data.characters.recent.length, 0, 'hidden dashboard section returns no rows');
  assert.equal(dash.data.characters.count, 1, 'the count still reflects reality');
  assert.equal(dash.data.journal.enabled, false);

  assert.equal((await request(server, '/preferences', { method: 'PATCH', cookie: alice.cookie, body: { reader: { fontSize: 99 } } })).status, 400);
  assert.equal((await request(server, '/preferences', { method: 'PATCH', cookie: alice.cookie, body: { settings: {} } })).status, 400);
  assert.equal((await request(server, '/preferences', { method: 'PATCH', body: { theme: 'dark' } })).status, 401);

  const restarted = await restart(server);
  const afterRestart = await request(restarted, '/preferences', { cookie: alice.cookie });
  assert.equal(afterRestart.status, 200, 'the session cookie survives a restart because sessions are persisted hashed');
  assert.equal(afterRestart.data.preferences.theme, 'light');
  assert.equal(afterRestart.data.preferences.writing.dailyGoal, 1200);
  const stored = JSON.parse(fs.readFileSync(restarted.file, 'utf8'));
  assert.equal(stored.schemaVersion, 11);
  assert.equal(stored.accounts.find(user => user.email === 'alice@example.com').preferences.writing.dailyGoal, 1200);
  const dashAfter = await request(restarted, '/dashboard', { cookie: alice.cookie });
  assert.equal(dashAfter.data.stats.stories, 1);
  assert.equal(dashAfter.data.recentStories[0].id, story.id);
});

test('reading history and saved stories include only stories the reader may see', { timeout: 120000 }, async () => {
  const server = await start();
  const author = await register(server, 'Author', 'author@example.com');
  const reader = await register(server, 'Reader', 'reader@example.com', 'reader');
  const story = await seedStory(server, author.cookie, 'A public story');

  const publishedChapter = (await request(server, `/novels/${story.id}`, { cookie: author.cookie })).data.data.chapters[0].id;
  assert.equal((await request(server, `/novels/${story.id}/publication`, { method: 'PATCH', cookie: author.cookie, body: { visibility: 'public', chapters: { [publishedChapter]: { published: true } } } })).status, 200);
  assert.equal((await request(server, `/reader/${story.id}/library`, { method: 'POST', cookie: reader.cookie, body: { bookmarked: true, chapterId: publishedChapter } })).status, 200);

  const dash = await request(server, '/dashboard', { cookie: reader.cookie });
  assert.equal(dash.data.reading.history.length, 1);
  assert.equal(dash.data.reading.history[0].title, 'A public story');
  assert.equal(dash.data.reading.saved.length, 1);
  assert.ok(dash.data.reading.history[0].progress >= 1);

  assert.equal((await request(server, `/novels/${story.id}/publication`, { method: 'PATCH', cookie: author.cookie, body: { visibility: 'private', chapters: { [publishedChapter]: { published: false } } } })).status, 200);
  const afterUnpublish = await request(server, '/dashboard', { cookie: reader.cookie });
  assert.equal(afterUnpublish.data.reading.history.length, 0, 'unpublishing must remove the story from reader history');
  assert.equal(afterUnpublish.data.reading.saved.length, 0);
});

test('the journal section is owner-scoped and feeds the dashboard streak', { timeout: 120000 }, async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice@example.com');
  const bob = await register(server, 'Bob', 'bob@example.com');
  const entry = await request(server, '/journal', { method: 'POST', cookie: alice.cookie, body: { title: 'A private marker', content: 'Nobody else reads this.', tags: ['test'], mood: 'calm', date: new Date().toISOString().slice(0, 10) } });
  assert.equal(entry.status, 201);

  const dash = await request(server, '/dashboard', { cookie: alice.cookie });
  assert.equal(dash.data.journal.count, 1);
  assert.equal(dash.data.journal.streak, 1);
  assert.equal(dash.data.journal.latest.title, 'A private marker');

  const bobDash = await request(server, '/dashboard', { cookie: bob.cookie });
  assert.equal(bobDash.data.journal.count, 0);
  assert.ok(!JSON.stringify(bobDash.data).includes('A private marker'));
});

test('auth foundation: register, login, logout, sessions, reset and account settings', { timeout: 120000 }, async () => {
  const server = await start({ INKVERSE_DEV_RECOVERY: 'true' });
  const alice = await register(server, 'Alice', 'alice@example.com');
  assert.equal(alice.status, 201);
  assert.equal(alice.data.user.role, 'both', 'the default preference is Both');
  assert.equal((await request(server, '/account/login', { method: 'POST', body: { email: 'alice@example.com', password: 'wrong-password-1' } })).status, 401);

  const second = await request(server, '/account/login', { method: 'POST', body: { email: 'alice@example.com', password: 'a-secure-password' } });
  assert.equal(second.status, 200);
  assert.ok(second.cookie);
  const confirmed = await request(server, '/account', { cookie: second.cookie });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.user.email, 'alice@example.com', 'the login response cookie must authenticate the very next account bootstrap request');
  assert.equal((await request(server, '/dashboard', { cookie: second.cookie })).status, 200, 'the confirmed login session must be accepted by the workspace dashboard');

  const sessions = await request(server, '/account/sessions', { cookie: alice.cookie });
  assert.equal(sessions.status, 200);
  assert.equal(sessions.data.sessions.length, 2);
  assert.equal(sessions.data.sessions.filter(session => session.current).length, 1);
  const other = sessions.data.sessions.find(session => !session.current);
  assert.equal((await request(server, '/account/sessions/revoke', { method: 'POST', cookie: alice.cookie, body: { hashPrefix: other.hashPrefix } })).status, 200);
  assert.equal((await request(server, '/account/sessions', { cookie: second.cookie })).status, 401);

  assert.equal((await request(server, '/account', { method: 'PATCH', cookie: alice.cookie, body: { name: 'Alice Ink', bio: 'A short bio.' } })).status, 200);
  assert.equal((await request(server, '/account', { cookie: alice.cookie })).data.user.name, 'Alice Ink');

  const recovery = await request(server, '/account/recover', { method: 'POST', body: { email: 'alice@example.com' } });
  assert.equal(recovery.status, 200);
  assert.ok(recovery.data.developmentToken, 'dev recovery token is exposed outside production');
  assert.equal((await request(server, '/account/reset', { method: 'POST', body: { token: recovery.data.developmentToken, password: 'a-brand-new-password' } })).status, 200);
  assert.equal((await request(server, '/account/login', { method: 'POST', body: { email: 'alice@example.com', password: 'a-secure-password' } })).status, 401, 'old password stops working');
  const fresh = await request(server, '/account/login', { method: 'POST', body: { email: 'alice@example.com', password: 'a-brand-new-password' } });
  assert.equal(fresh.status, 200);
  assert.equal((await request(server, '/dashboard', { cookie: alice.cookie })).status, 401, 'a password reset revokes every existing session');
  assert.equal((await request(server, '/account', { cookie: alice.cookie })).data.user, null);

  assert.equal((await request(server, '/account/logout-all', { method: 'POST', cookie: fresh.cookie, body: {} })).status, 200);
  assert.equal((await request(server, '/account', { cookie: fresh.cookie })).data.user, null);
  assert.equal((await request(server, '/dashboard', { cookie: fresh.cookie })).status, 401);
});

test('local single-user mode still gets a dashboard with the whole workspace', { timeout: 120000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-foundation-local-'));
  const server = await boot({ file: path.join(directory, 'store.json'), directory, extra: { INKVERSE_AUTH_MODE: '' } });
  const dash = await request(server, '/dashboard');
  assert.equal(dash.status, 200);
  assert.equal(dash.data.accountMode, false);
  assert.equal(dash.data.user.id, 'local');
  assert.ok(dash.data.stats.stories >= 1, 'the seeded workspace is visible without an account');
  assert.ok(Array.isArray(dash.data.recentStories));
  assert.equal((await request(server, '/profile')).data.profile.name.length > 0, true);
});
