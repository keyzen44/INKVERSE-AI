/*
 * Public Library contract tests.
 *
 * The reader UI and the publishing workflow must agree on one catalogue:
 * only public stories with at least one live chapter (or published manga)
 * count; filters, search, featured/recent ordering and pagination all operate
 * on that same list; publishing and unpublishing move a story in and out
 * immediately without leaking drafts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const servers = [];

async function start() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-reader-library-'));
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
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(logs)), 30000);
    child.stdout.on('data', chunk => { if (String(chunk).includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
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
  return { status: response.status, data, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

async function register(server, { name, penName, email }) {
  const response = await request(server, '/account/register', { method: 'POST', body: { name, penName, email, password: 'a-secure-password', role: 'both' } });
  assert.equal(response.status, 201, JSON.stringify(response.data));
  return response.cookie;
}

test('public library counts, pagination, search, filters and publication visibility stay consistent', async () => {
  const server = await start();

  // The seeded originals are the real public catalogue: 10 complete stories.
  const firstPage = await request(server, '/reader?page=1&limit=3');
  assert.equal(firstPage.status, 200);
  assert.equal(firstPage.data.total, 10);
  assert.equal(firstPage.data.items.length, 3);
  assert.equal(firstPage.data.limit, 3);
  const secondPage = await request(server, '/reader?page=2&limit=3');
  assert.equal(secondPage.data.total, 10);
  assert.equal(secondPage.data.items.length, 3);
  const lastPage = await request(server, '/reader?page=4&limit=3');
  assert.equal(lastPage.data.items.length, 1);
  const beyond = await request(server, '/reader?page=99&limit=3');
  assert.equal(beyond.data.items.length, 0);
  assert.equal(beyond.data.total, 10, 'an out-of-range page still reports the true catalogue size');

  const featured = await request(server, '/reader?featured=true&sort=featured&limit=100');
  assert.equal(featured.data.total, 10);
  assert.ok(featured.data.items.every(item => item.featured));
  assert.equal(featured.data.items[0].title, 'The Thirteenth Hour');
  const recent = await request(server, '/reader?sort=recent&limit=100');
  assert.equal(recent.data.total, 10);
  assert.equal(recent.data.items[0].title, 'The Thirteenth Hour');

  const genre = await request(server, '/reader?genre=Supernatural%20Thriller');
  assert.equal(genre.data.total, 1);
  assert.equal(genre.data.items[0].title, 'The Thirteenth Hour');
  const wrongGenre = await request(server, '/reader?genre=No%20Such%20Genre');
  assert.equal(wrongGenre.data.total, 0);
  assert.deepEqual(wrongGenre.data.items, []);

  const category = await request(server, '/reader?category=INKVERSE%20Originals');
  assert.equal(category.data.total, 10);
  const formatManga = await request(server, '/reader?format=manga');
  assert.equal(formatManga.data.total, 0);
  const formatNovel = await request(server, '/reader?format=novel');
  assert.equal(formatNovel.data.total, 10);

  const searchTitle = await request(server, '/reader?q=garden');
  assert.equal(searchTitle.data.total, 1);
  assert.equal(searchTitle.data.items[0].title, 'The Garden of Unfinished Dreams');
  const searchAuthor = await request(server, '/reader?q=INKVERSE%20Originals');
  assert.equal(searchAuthor.data.total, 10, 'author search works for platform-managed stories');
  const searchNothing = await request(server, '/reader?q=zzzz-no-such-story');
  assert.equal(searchNothing.data.total, 0);
  assert.deepEqual(searchNothing.data.items, []);
  assert.equal((await request(server, '/reader?q=GARDEN')).data.total, 1, 'search is case-insensitive');

  // A real author publishes a story through the same APIs the writer UI uses.
  const author = await register(server, { name: 'Alex Author', penName: 'A. Pen', email: 'alex@example.com' });
  const created = await request(server, '/novels', {
    method: 'POST',
    cookie: author,
    body: {
      title: 'The Salt-Glass Ferry',
      genre: 'Tidepool Fable',
      description: 'A ferry made of salt glass crosses a quiet inland sea.',
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const novelId = created.data.id;
  const chapter = await request(server, `/novels/${novelId}/chapters`, {
    method: 'POST',
    cookie: author,
    body: { title: 'Crossing', number: 1, content: 'The ferry pushed away from the salt dock.' },
  });
  assert.equal(chapter.status, 201, JSON.stringify(chapter.data));
  const chapterId = chapter.data.data.chapters.at(-1).id;

  assert.equal((await request(server, '/reader')).data.total, 10, 'a draft is not in the public library');
  assert.equal((await request(server, `/reader/${novelId}`)).status, 404);

  const published = await request(server, `/publishing/stories/${novelId}/publish`, {
    method: 'POST',
    cookie: author,
    body: { visibility: 'public' },
  });
  assert.equal(published.status, 200, JSON.stringify(published.data));
  assert.equal((await request(server, '/reader')).data.total, 10, 'public visibility alone is not enough without a live chapter');

  const chapterPublished = await request(server, `/publishing/stories/${novelId}/chapters/${chapterId}/publish`, {
    method: 'POST',
    cookie: author,
    body: {},
  });
  assert.equal(chapterPublished.status, 200, JSON.stringify(chapterPublished.data));

  const afterPublish = await request(server, '/reader?limit=100');
  assert.equal(afterPublish.data.total, 11, 'publishing adds exactly one public story');
  const newStory = afterPublish.data.items.find(item => item.id === novelId);
  assert.ok(newStory);
  assert.equal(newStory.author, 'A. Pen', 'the card uses the public pen name');
  assert.equal(newStory.chapters, 1);
  assert.ok(newStory.publishedAt);
  assert.ok(newStory.cover, 'the card has a cover field');
  assert.ok(newStory.description.includes('salt glass'));

  const searchPenName = await request(server, '/reader?q=A.%20Pen');
  assert.equal(searchPenName.data.total, 1);
  assert.equal(searchPenName.data.items[0].id, novelId);
  const searchDescription = await request(server, '/reader?q=salt%20glass');
  assert.equal(searchDescription.data.total, 1);
  assert.equal(searchDescription.data.items[0].id, novelId);
  const categoryFiltered = await request(server, '/reader?category=Tidepool%20Fable');
  assert.equal(categoryFiltered.data.total, 1);
  assert.equal(categoryFiltered.data.items[0].id, novelId);
  const formatFiltered = await request(server, '/reader?format=novel&q=ferry');
  assert.equal(formatFiltered.data.total, 1);

  const detail = await request(server, `/reader/${novelId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.chapters.length, 1);
  assert.ok(detail.data.chapters[0].content === undefined, 'chapter content is only returned by the chapter endpoint');

  const chapterDetail = await request(server, `/reader/${novelId}/chapters/${chapterId}`);
  assert.equal(chapterDetail.status, 200);
  assert.ok(chapterDetail.data.content.includes('salt dock'));

  const unpublished = await request(server, `/publishing/stories/${novelId}/unpublish`, {
    method: 'POST',
    cookie: author,
    body: {},
  });
  assert.equal(unpublished.status, 200, JSON.stringify(unpublished.data));
  const afterUnpublish = await request(server, '/reader?limit=100');
  assert.equal(afterUnpublish.data.total, 10);
  assert.ok(!afterUnpublish.data.items.some(item => item.id === novelId));
  assert.equal((await request(server, `/reader/${novelId}`)).status, 404);
});

test.after(() => {
  for (const server of servers) {
    if (server.child.exitCode === null) server.child.kill();
    fs.rmSync(server.directory, { recursive: true, force: true });
  }
});
