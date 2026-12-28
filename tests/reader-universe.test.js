/*
 * Phase 7 — reader universe and publishing.
 *
 * These tests exercise the writer's publishing workflow, public discovery,
 * reader privacy, ratings/reviews, following notifications, reading progress,
 * history and reading lists. Every public response is checked to ensure
 * unpublished manuscripts and private story material stay hidden.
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
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-reader-universe-'));
  const file = path.join(directory, 'store.json');
  const port = await new Promise(resolve => {
    const probe = net.createServer();
    probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); });
  });
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'production',
      INKVERSE_DATA_FILE: file,
      INKVERSE_AUTH_MODE: 'accounts',
      INKVERSE_API_TOKEN: '',
      INKVERSE_PROJECT_TOKENS: '',
      OPENAI_API_KEY: '',
      INKVERSE_TEXT_PROVIDER: 'local',
      INKVERSE_JOBS: 'off',
      ...extra,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(logs)), 30000);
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
  const setCookie = response.headers.get('set-cookie');
  return { status: response.status, data, headers: response.headers, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

async function register(server, name, email) {
  const response = await request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password', role: 'both' } });
  assert.equal(response.status, 201, JSON.stringify(response.data));
  return response.cookie;
}

async function makeNovel(server, cookie, body) {
  const response = await request(server, '/novels', { method: 'POST', cookie, body: { genre: 'Fantasy', ...body } });
  assert.equal(response.status, 201, JSON.stringify(response.data));
  return response.data.id;
}

async function addChapter(server, cookie, novelId, { title, number, content, status = 'Draft' }) {
  const response = await request(server, `/novels/${novelId}/chapters`, { method: 'POST', cookie, body: { title, number, content, status } });
  assert.equal(response.status, 201, JSON.stringify(response.data));
  return response.data.data.chapters.at(-1);
}

async function publishChapter(server, cookie, novelId, chapterId, publishAt = null) {
  return request(server, `/publishing/stories/${novelId}/chapters/${chapterId}/publish`, { method: 'POST', cookie, body: publishAt ? { publishAt } : {} });
}

test('publishing is owner-only, schedules releases, updates published content and unpublishes cleanly', async () => {
  const server = await start();
  const alice = await register(server, 'Alice Author', 'alice@example.com');
  const bob = await register(server, 'Bob Reader', 'bob@example.com');
  const carol = await register(server, 'Carol Writer', 'carol@example.com');
  const novelId = await makeNovel(server, alice, { title: 'The Lantern Archive', description: 'A public premise.' });
  const first = await addChapter(server, alice, novelId, { title: 'The Door', number: 1, content: 'The first public words.' });
  const second = await addChapter(server, alice, novelId, { title: 'The Locked Room', number: 2, content: 'Scheduled manuscript marker.' });
  const draft = await addChapter(server, alice, novelId, { title: 'Unfinished', number: 3, content: 'Draft manuscript marker.' });

  assert.equal((await request(server, '/publishing/studio')).status, 401);
  const studio = await request(server, '/publishing/studio', { cookie: alice });
  assert.equal(studio.status, 200);
  assert.equal(studio.data.stories.length, 1);
  assert.equal(studio.data.stories[0].visibility, 'private');
  assert.equal(studio.data.stories[0].draftChapters, 3);
  assert.equal((await request(server, '/publishing/studio', { cookie: carol })).data.stories.length, 0);

  assert.equal((await request(server, `/publishing/stories/${novelId}/publish`, { method: 'POST', cookie: carol, body: {} })).status, 404);
  assert.equal((await request(server, `/publishing/stories/${novelId}/publish`, { method: 'POST', cookie: bob, body: {} })).status, 404);
  assert.equal((await request(server, `/reader/${novelId}`)).status, 404, 'a public story with no published chapter is still not readable');

  const publish = await request(server, `/publishing/stories/${novelId}/publish`, { method: 'POST', cookie: alice, body: { visibility: 'public', warnings: ['Mild peril'] } });
  assert.equal(publish.status, 200, JSON.stringify(publish.data));
  assert.equal(publish.data.publication.visibility, 'public');
  assert.equal(publish.data.story.warnings[0], 'Mild peril');
  assert.ok(publish.data.story.publishedAt);

  const chapterPublish = await publishChapter(server, alice, novelId, first.id);
  assert.equal(chapterPublish.status, 200, JSON.stringify(chapterPublish.data));
  assert.equal(chapterPublish.data.chapter.published, true);
  assert.equal(chapterPublish.data.chapter.scheduled, false);
  const detail = await request(server, `/reader/${novelId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.chapters.length, 1);
  assert.ok(!JSON.stringify(detail.data).includes('Scheduled manuscript marker'));
  assert.ok(!JSON.stringify(detail.data).includes('Draft manuscript marker'));
  assert.equal((await request(server, `/reader/${novelId}/chapters/${second.id}`)).status, 404, 'future chapters are not readable early');

  const future = new Date(Date.now() + 86400000).toISOString();
  const scheduled = await publishChapter(server, alice, novelId, second.id, future);
  assert.equal(scheduled.status, 200);
  assert.equal(scheduled.data.chapter.scheduled, true);
  assert.equal((await request(server, `/reader/${novelId}`)).data.chapters.length, 1);
  assert.ok(!JSON.stringify(await request(server, '/reader/discover')).includes('Scheduled manuscript marker'));
  assert.ok(!JSON.stringify(await request(server, '/reader/catalog')).includes('Scheduled manuscript marker'));

  const edit = await request(server, `/novels/${novelId}/chapters/${first.id}`, { method: 'PATCH', cookie: alice, body: { content: 'The revised public words.' } });
  assert.equal(edit.status, 200, JSON.stringify(edit.data));
  assert.equal((await request(server, `/reader/${novelId}/chapters/${first.id}`)).data.content, 'The revised public words.');

  assert.equal((await publishChapter(server, alice, novelId, draft.id)).status, 200);
  assert.equal((await request(server, `/reader/${novelId}`)).data.chapters.length, 2, 'published chapter 3 appears');
  assert.equal((await request(server, `/publishing/stories/${novelId}/chapters/${draft.id}/unpublish`, { method: 'POST', cookie: alice, body: {} })).status, 200);
  assert.equal((await request(server, `/reader/${novelId}/chapters/${draft.id}`)).status, 404, 'unpublished chapter disappears');

  const unpublish = await request(server, `/publishing/stories/${novelId}/unpublish`, { method: 'POST', cookie: alice, body: {} });
  assert.equal(unpublish.status, 200);
  assert.equal(unpublish.data.story.visibility, 'private');
  assert.equal((await request(server, `/reader/${novelId}`)).status, 404);
  assert.ok(!JSON.stringify(await request(server, '/reader/discover')).includes('The Lantern Archive'));
  assert.ok(!JSON.stringify(await request(server, '/reader/trending')).includes('The Lantern Archive'));
  assert.equal((await request(server, `/reader/${novelId}/share`, { method: 'POST', body: {} })).status, 404);
});

test('discovery only lists public work and never leaks private story material', async () => {
  const server = await start();
  const alice = await register(server, 'Alice Author', 'alice@example.com');
  const bob = await register(server, 'Bob Reader', 'bob@example.com');
  const publicId = await makeNovel(server, alice, { title: 'Public Orchard', genre: 'Literary Fiction' });
  const publicChapter = await addChapter(server, alice, publicId, { title: 'Harvest', number: 1, content: 'Public orchard words.' });
  await request(server, `/publishing/stories/${publicId}/publish`, { method: 'POST', cookie: alice, body: {} });
  await publishChapter(server, alice, publicId, publicChapter.id);

  const privateId = await makeNovel(server, alice, { title: 'Private Manuscript', genre: 'Mystery' });
  const privateChapter = await addChapter(server, alice, privateId, { title: 'Private chapter', number: 1, content: 'PRIVATE-MANUSCRIPT-MARKER' });
  const unlistedId = await makeNovel(server, alice, { title: 'Unlisted Preview', genre: 'Fantasy' });
  const unlistedChapter = await addChapter(server, alice, unlistedId, { title: 'Preview chapter', number: 1, content: 'UNLISTED-PREVIEW-MARKER' });
  await publishChapter(server, alice, unlistedId, unlistedChapter.id);
  const unlisted = await request(server, `/publishing/stories/${unlistedId}/publish`, { method: 'POST', cookie: alice, body: { visibility: 'unlisted' } });
  assert.equal(unlisted.status, 200);
  assert.ok(unlisted.data.publication.previewToken);

  const discover = await request(server, '/reader/discover');
  assert.equal(discover.status, 200);
  assert.ok(Array.isArray(discover.data.trending));
  assert.ok(discover.data.trending.some(item => item.id === publicId));
  assert.ok(!discover.data.trending.some(item => item.id === privateId || item.id === unlistedId));
  assert.ok(!JSON.stringify(discover.data).includes('PRIVATE-MANUSCRIPT-MARKER'));
  assert.ok(!JSON.stringify(discover.data).includes('UNLISTED-PREVIEW-MARKER'));
  assert.ok(discover.data.categories.some(item => item.name === 'Literary Fiction'));
  assert.ok(discover.data.popularAuthors.some(item => item.name === 'Alice Author'));
  assert.ok(discover.data.recommendations.length >= 1);
  assert.ok(discover.data.recommendations.every(item => item.id !== privateId && item.id !== unlistedId));

  const search = await request(server, '/reader/catalog?q=orchard');
  assert.equal(search.data.total, 1);
  assert.equal(search.data.items[0].id, publicId);
  assert.ok(!(await request(server, '/reader/catalog?q=private')).data.items.some(item => item.id === privateId));
  assert.ok(!(await request(server, '/reader/catalog?genre=Mystery')).data.items.some(item => item.id === privateId));
  assert.ok((await request(server, '/reader/catalog?category=Literary Fiction')).data.items.some(item => item.id === publicId));
  assert.ok((await request(server, '/reader/catalog?sort=trending')).data.items.length >= 1);
  assert.ok((await request(server, '/reader/categories')).data.categories.length >= 1);
  assert.ok((await request(server, '/reader/popular-authors')).data.authors.length >= 1);
  assert.ok((await request(server, '/reader/recommendations')).data.items.length >= 1);

  assert.equal((await request(server, `/reader/${privateId}`)).status, 404);
  assert.equal((await request(server, `/reader/${unlistedId}`)).status, 404);
  assert.equal((await request(server, `/reader/${unlistedId}?token=${unlisted.data.publication.previewToken}`)).status, 200);
  assert.ok(!JSON.stringify(await request(server, `/reader/${unlistedId}?token=${unlisted.data.publication.previewToken}`)).includes('UNLISTED-PREVIEW-MARKER'));

  const privateShare = await request(server, `/reader/${privateId}/share`, { method: 'POST', body: {} });
  assert.equal(privateShare.status, 404);
  const publicShare = await request(server, `/reader/${publicId}/share`, { method: 'POST', body: {} });
  assert.equal(publicShare.status, 200);
  assert.ok(publicShare.data.url.includes(`story=${publicId}`));
  assert.ok(!publicShare.data.url.includes('token='));
  const unlistedShare = await request(server, `/reader/${unlistedId}/share`, { method: 'POST', body: { token: unlisted.data.publication.previewToken } });
  assert.equal(unlistedShare.status, 200);
  assert.ok(unlistedShare.data.url.includes(`token=${unlisted.data.publication.previewToken}`));

  // A reader can rate, review and comment only on published work.
  assert.equal((await request(server, `/reader/${privateId}/community`, { method: 'POST', cookie: bob, body: { type: 'rating', rating: 5 } })).status, 404);
  assert.equal((await request(server, `/reader/${publicId}/community`, { method: 'POST', cookie: bob, body: { type: 'rating', rating: 4 } })).status, 200);
  assert.equal((await request(server, `/reader/${publicId}/community`, { method: 'POST', cookie: bob, body: { type: 'review', text: 'A generous, careful book.' } })).status, 200);
  const rating = await request(server, `/reader/${publicId}/rating-summary`);
  assert.equal(rating.data.average, 4);
  assert.equal(rating.data.count, 1);
  assert.equal(rating.data.mine, null);
  assert.equal((await request(server, `/reader/${publicId}/rating-summary`, { cookie: bob })).data.mine, 4);
  assert.equal((await request(server, `/reader/${publicId}/community`)).data.filter(item => item.type === 'review').length, 1);
  assert.equal((await request(server, `/reader/${privateId}/rating-summary`)).status, 404);
});

test('reader progress, history, reading lists and author following stay private to each reader', async () => {
  const server = await start();
  const alice = await register(server, 'Alice Author', 'alice@example.com');
  const bob = await register(server, 'Bob Reader', 'bob@example.com');
  const carol = await register(server, 'Carol Reader', 'carol@example.com');
  const novelId = await makeNovel(server, alice, { title: 'Follow the River', genre: 'Adventure' });
  const first = await addChapter(server, alice, novelId, { title: 'Source', number: 1, content: 'Chapter one words.' });
  const second = await addChapter(server, alice, novelId, { title: 'Mouth', number: 2, content: 'Chapter two words.' });
  await request(server, `/publishing/stories/${novelId}/publish`, { method: 'POST', cookie: alice, body: {} });
  await publishChapter(server, alice, novelId, first.id);

  assert.equal((await request(server, `/reader/${novelId}/progress`, { method: 'POST', body: { chapterId: first.id } })).status, 401);
  const progress = await request(server, `/reader/${novelId}/progress`, { method: 'POST', cookie: bob, body: { chapterId: first.id } });
  assert.equal(progress.status, 200, JSON.stringify(progress.data));
  assert.equal(progress.data.record.chapterId, first.id);
  assert.equal(progress.data.record.progress, 100);
  assert.ok(progress.data.record.lastReadAt);
  const history = await request(server, '/reader/history', { cookie: bob });
  assert.equal(history.status, 200);
  assert.equal(history.data.items.length, 1);
  assert.equal(history.data.items[0].story.id, novelId);
  assert.equal(history.data.items[0].chapter.id, first.id);
  assert.equal((await request(server, '/reader/history', { cookie: carol })).data.items.length, 0);
  assert.equal((await request(server, '/reader/history')).status, 401);

  assert.equal((await request(server, `/reader/${novelId}/progress`, { method: 'POST', cookie: bob, body: { chapterId: 'not-a-chapter' } })).status, 404);
  assert.equal((await request(server, `/reader/${novelId}/progress`, { method: 'POST', cookie: bob, body: { chapterId: first.id, progress: 101 } })).status, 400);

  const lists = await request(server, '/reading-lists', { cookie: bob });
  assert.equal(lists.status, 200);
  const created = await request(server, '/reading-lists', { method: 'POST', cookie: bob, body: { name: 'Weekend reads', description: 'Short and luminous.' } });
  assert.equal(created.status, 201);
  const listId = created.data.list.id;
  assert.equal((await request(server, `/reading-lists/${listId}/stories`, { method: 'POST', cookie: bob, body: { novelId } })).status, 200);
  const list = await request(server, '/reading-lists', { cookie: bob });
  assert.equal(list.data.lists[0].count, 1);
  assert.equal(list.data.lists[0].stories[0].title, 'Follow the River');
  assert.equal((await request(server, `/reading-lists/${listId}/stories`, { method: 'POST', cookie: carol, body: { novelId } })).status, 404);
  assert.equal((await request(server, `/reading-lists/${listId}`, { method: 'PATCH', cookie: carol, body: { name: 'Stolen' } })).status, 404);
  assert.equal((await request(server, `/reading-lists/${listId}`, { method: 'DELETE', cookie: bob })).status, 200);

  await publishChapter(server, alice, novelId, second.id);
  const detail = await request(server, `/reader/${novelId}`);
  const authorId = detail.data.authorId;
  assert.ok(authorId);
  const follow = await request(server, `/reader/authors/${authorId}/follow`, { method: 'POST', cookie: bob, body: {} });
  assert.equal(follow.status, 200, JSON.stringify(follow.data));
  assert.equal(follow.data.following, true);
  assert.equal((await request(server, `/reader/authors/${authorId}/follow`, { cookie: bob })).data.following, true);
  assert.equal((await request(server, '/reader/following', { cookie: bob })).data.following, 1);
});

test('author follow, new-chapter notifications and progress survive re-reading public chapters', async () => {
  const server = await start();
  const alice = await register(server, 'Alice Author', 'alice@example.com');
  const bob = await register(server, 'Bob Reader', 'bob@example.com');
  const novelId = await makeNovel(server, alice, { title: 'Night Train', genre: 'Thriller' });
  const first = await addChapter(server, alice, novelId, { title: 'Platform', number: 1, content: 'First chapter.' });
  await request(server, `/publishing/stories/${novelId}/publish`, { method: 'POST', cookie: alice, body: {} });
  await publishChapter(server, alice, novelId, first.id);
  const detail = await request(server, `/reader/${novelId}`);
  const authorId = detail.data.authorId;
  assert.ok(authorId);

  const follow = await request(server, `/reader/authors/${authorId}/follow`, { method: 'POST', cookie: bob, body: {} });
  assert.equal(follow.status, 200, JSON.stringify(follow.data));
  assert.equal(follow.data.following, true);
  assert.equal((await request(server, `/reader/authors/${authorId}/follow`, { cookie: bob })).data.following, true);
  const following = await request(server, '/reader/following', { cookie: bob });
  assert.equal(following.status, 200);
  assert.equal(following.data.following, 1);
  assert.ok(following.data.feed.some(item => item.id === novelId));
  const notifications = await request(server, '/notifications', { cookie: alice });
  assert.ok(notifications.data.some(item => item.message.includes('followed your author profile')));

  const second = await addChapter(server, alice, novelId, { title: 'Arrival', number: 2, content: 'Second chapter.' });
  await publishChapter(server, alice, novelId, second.id);
  const release = await request(server, '/notifications', { cookie: bob });
  assert.ok(release.data.some(item => item.message.includes('New chapters are available')));

  const last = await request(server, `/reader/${novelId}/progress`, { method: 'POST', cookie: bob, body: { chapterId: second.id } });
  assert.equal(last.data.record.progress, 100);
  assert.ok(last.data.record.chaptersRead.includes(second.id));
  const history = await request(server, '/reader/history', { cookie: bob });
  assert.equal(history.data.items[0].chapterId, second.id);
  assert.equal(history.data.items[0].progress, 100);

  const unfollow = await request(server, `/reader/authors/${authorId}/follow`, { method: 'POST', cookie: bob, body: {} });
  assert.equal(unfollow.data.following, false);
  assert.equal((await request(server, '/reader/following', { cookie: bob })).data.following, 0);
});

test('unpublished chapters disappear from history and unlisted work is token-gated', async () => {
  const server = await start();
  const alice = await register(server, 'Alice Author', 'alice@example.com');
  const bob = await register(server, 'Bob Reader', 'bob@example.com');
  const novelId = await makeNovel(server, alice, { title: 'Secret Season', genre: 'Mystery' });
  const chapter = await addChapter(server, alice, novelId, { title: 'The gate', number: 1, content: 'Public chapter.' });
  await request(server, `/publishing/stories/${novelId}/publish`, { method: 'POST', cookie: alice, body: {} });
  await publishChapter(server, alice, novelId, chapter.id);
  await request(server, `/reader/${novelId}/progress`, { method: 'POST', cookie: bob, body: { chapterId: chapter.id } });
  assert.equal((await request(server, '/reader/history', { cookie: bob })).data.items.length, 1);
  await request(server, `/publishing/stories/${novelId}/unpublish`, { method: 'POST', cookie: alice, body: {} });
  assert.equal((await request(server, '/reader/history', { cookie: bob })).data.items.length, 0, 'private stories leave no public trace in history');
  assert.equal((await request(server, `/reader/${novelId}`)).status, 404);

  // Unlisted work is readable only with its preview token and still appears in no public list.
  await request(server, `/publishing/stories/${novelId}/publish`, { method: 'POST', cookie: alice, body: { visibility: 'unlisted' } });
  const settings = await request(server, `/novels/${novelId}/publication`, { cookie: alice });
  assert.equal(settings.status, 200);
  assert.ok(settings.data.previewToken);
  assert.equal((await request(server, `/reader/${novelId}`)).status, 404);
  assert.equal((await request(server, `/reader/${novelId}?token=${settings.data.previewToken}`)).status, 200);
  assert.ok(!JSON.stringify(await request(server, '/reader/discover')).includes('Secret Season'));
});

test.after(async () => {
  for (const server of servers) {
    if (server.child.exitCode === null && server.child.signalCode === null) {
      server.child.kill();
      await new Promise(resolve => server.child.once('exit', resolve));
    }
    fs.rmSync(server.directory, { recursive: true, force: true });
  }
});

test('public share writes are throttled per client instead of being unbounded', { timeout: 120000 }, async () => {
  const server = await start({ INKVERSE_SHARE_RATE_LIMIT: '5' });
  const alice = await register(server, 'Share Author', 'share-author@example.com');
  const novelId = await makeNovel(server, alice, { title: 'Share Throttle Story' });
  const chapter = await addChapter(server, alice, novelId, { title: 'One', number: 1, content: 'Shareable words.' });
  assert.equal((await request(server, `/publishing/stories/${novelId}/publish`, { method: 'POST', cookie: alice, body: { visibility: 'public' } })).status, 200);
  assert.equal((await publishChapter(server, alice, novelId, chapter.id)).status, 200);
  for (let index = 0; index < 5; index++) {
    const shared = await request(server, `/reader/${novelId}/share`, { method: 'POST', body: { channel: 'copy' } });
    assert.equal(shared.status, 200, `share ${index + 1}`);
  }
  const limited = await request(server, `/reader/${novelId}/share`, { method: 'POST', body: { channel: 'copy' } });
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.get('retry-after'));
  const stored = JSON.parse(fs.readFileSync(server.file, 'utf8'));
  assert.equal(stored.storyShares.find(item => item.novelId === novelId).count, 5, 'the rejected request did not write a counter');
});
