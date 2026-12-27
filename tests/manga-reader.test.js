/*
 * Manga publishing + public manga reading (blueprint modules E5 & H3).
 *
 * Verifies that:
 *  - a storyboard cannot be published without generated artwork or before
 *    the story itself is public/unlisted;
 *  - published manga is discoverable (list, detail, `format=manga`), while
 *    unpublished or private-story manga stays unreachable;
 *  - reader projections never leak authoring fields (image prompts, chapter
 *    source prose, character appearance locks);
 *  - bubble kinds, sizes and slots are validated, and progress/bookmarks are
 *    per-reader and clamped to the published panels;
 *  - a manga-only story (no published prose) is still readable.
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
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-manga-reader-'));
  const port = await new Promise(resolve => { const p = net.createServer(); p.listen(0, '127.0.0.1', () => { const n = p.address().port; p.close(() => resolve(n)); }); });
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: path.join(directory, 'store.json'), INKVERSE_AUTH_MODE: 'accounts', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', OPENAI_API_KEY: '', INKVERSE_TEXT_PROVIDER: 'local', INKVERSE_JOBS: 'off' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', chunk => logs += chunk); child.stderr.on('data', chunk => logs += chunk);
  await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(logs)), 30000); child.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } }); });
  const server = { base: `http://127.0.0.1:${port}/api`, child };
  servers.push(server);
  return server;
}
async function request(server, url, { method = 'GET', cookie, body } = {}) {
  const response = await fetch(`${server.base}${url}`, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0] || cookie };
}
const register = async (server, name, email) => (await request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password', role: 'both' } })).cookie;

const PROSE = 'Kael stepped into the rain. "We go together," Lyra said. The harbour records waited below the pier.';

async function buildManga(server, cookie, title = 'Painted Harbour', withChapter = true) {
  const created = await request(server, '/novels', { method: 'POST', cookie, body: { title, genre: 'Fantasy' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const novelId = created.data.id;
  let chapter = null;
  if (withChapter) {
    const added = await request(server, `/novels/${novelId}/chapters`, { method: 'POST', cookie, body: { title: 'The Pier', number: 1, content: PROSE, status: 'Draft' } });
    assert.equal(added.status, 201, JSON.stringify(added.data));
    chapter = added.data.data.chapters.at(-1);
  }
  const storyboard = await request(server, `/novels/${novelId}/manga/storyboard`, { method: 'POST', cookie, body: { style: 'Japanese manga', layout: 'page', maxPanels: 4, ...(chapter ? { chapterId: chapter.id } : {}) } });
  assert.equal(storyboard.status, 201, JSON.stringify(storyboard.data));
  return { novelId, chapter, project: storyboard.data.project };
}

async function publishStory(server, cookie, novelId, chapterId) {
  const published = await request(server, `/novels/${novelId}/publication`, { method: 'PATCH', cookie, body: { visibility: 'public', ...(chapterId ? { chapters: { [chapterId]: { published: true } } } : {}) } });
  assert.equal(published.status, 200, JSON.stringify(published.data));
}

async function addArtwork(server, cookie, novelId, project) {
  const panel = project.panels[0];
  const patched = await request(server, `/novels/${novelId}/manga/${project.id}/panels/${panel.id}`, { method: 'PATCH', cookie, body: { image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AARAIAAf8B2mBtAAAAAElFTkSuQmCC', speech: [{ speaker: 'Lyra', text: 'We go together.', kind: 'thought' }], size: 'wide', bubbleSlot: 'right' } });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  return patched.data.project;
}

test('manga publishing, discovery and public manga reading', async t => {
  const server = await start();
  const author = await register(server, 'Alice Author', 'alice-manga-reader@example.com');
  const reader = await register(server, 'Rin Reader', 'rin-manga-reader@example.com');
  const other = await register(server, 'Ola Outsider', 'ola-manga-reader@example.com');

  const { novelId, chapter, project } = await buildManga(server, author);

  await t.test('publishing requires generated artwork', async () => {
    await publishStory(server, author, novelId, chapter.id);
    const attempt = await request(server, `/novels/${novelId}/manga/${project.id}/publication`, { method: 'PATCH', cookie: author, body: { published: true } });
    assert.equal(attempt.status, 400);
    assert.match(attempt.data.error, /panel image/i);
  });

  await t.test('publishing requires the story itself to be public or unlisted', async () => {
    const privateStory = await buildManga(server, author, 'Still Private');
    await addArtwork(server, author, privateStory.novelId, privateStory.project);
    const attempt = await request(server, `/novels/${privateStory.novelId}/manga/${privateStory.project.id}/publication`, { method: 'PATCH', cookie: author, body: { published: true } });
    assert.equal(attempt.status, 400);
    assert.match(attempt.data.error, /publish the story/i);
  });

  await addArtwork(server, author, novelId, project);

  await t.test('bubble, size and slot values are validated', async () => {
    const failing = [
      { speech: [{ speaker: 'Lyra', text: 'Hm', kind: 'karaoke' }], expect: /bubble type/i },
      { size: 'gigantic', expect: /panel size/i },
      { bubbleSlot: 'nowhere', expect: /bubble position/i },
    ];
    for (const item of failing) {
      const { expect, ...body } = item;
      const response = await request(server, `/novels/${novelId}/manga/${project.id}/panels/${project.panels[0].id}`, { method: 'PATCH', cookie: author, body });
      assert.equal(response.status, 400);
      assert.match(response.data.error, expect);
    }
  });

  await t.test('only the owner can publish a manga chapter', async () => {
    const attempt = await request(server, `/novels/${novelId}/manga/${project.id}/publication`, { method: 'PATCH', cookie: other, body: { published: true } });
    assert.equal(attempt.status, 404);
  });

  await t.test('published manga is discoverable without leaking authoring fields', async () => {
    const published = await request(server, `/novels/${novelId}/manga/${project.id}/publication`, { method: 'PATCH', cookie: author, body: { published: true, synopsis: 'A rain-soaked harbour mystery.', readingDirection: 'rtl' } });
    assert.equal(published.status, 200, JSON.stringify(published.data));
    assert.equal(published.data.publication.published, true);
    assert.ok(published.data.publication.publishedAt);

    const list = await request(server, `/reader/${novelId}/manga`);
    assert.equal(list.status, 200);
    assert.equal(list.data.projects.length, 1);
    const [summary] = list.data.projects;
    assert.equal(summary.synopsis, 'A rain-soaked harbour mystery.');
    assert.equal(summary.panels, 1);
    assert.equal(summary.readingDirection, 'rtl');
    assert.ok(summary.cover.startsWith('data:image/png'));

    const detail = await request(server, `/reader/${novelId}/manga/${project.id}`);
    assert.equal(detail.status, 200);
    const body = JSON.stringify(detail.data);
    assert.ok(!body.includes('consistent character appearance'), 'appearance locks must stay author-only');
    assert.ok(!body.includes('harbour records'), 'chapter source prose must stay author-only');
    assert.ok(!body.includes('"prompt"'), 'image prompts must stay author-only');
    assert.equal(detail.data.project.panelList.length, 1);
    assert.deepEqual(detail.data.project.panelList[0].speech[0], { speaker: 'Lyra', text: 'We go together.', kind: 'thought' });
    assert.equal(detail.data.project.panelList[0].size, 'wide');
    assert.equal(detail.data.project.panelList[0].bubbleSlot, 'right');

    const discover = await request(server, '/reader?format=manga');
    assert.ok(discover.data.items.some(item => item.id === novelId));
    const summaryDetail = await request(server, `/reader/${novelId}`);
    assert.equal(summaryDetail.data.manga, 1);
    assert.equal(summaryDetail.data.mangaProjects.length, 1);
  });

  await t.test('reading progress and bookmarks are per-reader and validated', async () => {
    const anonymous = await request(server, `/reader/${novelId}/manga/${project.id}/progress`, { method: 'POST', body: { panelIndex: 0 } });
    assert.equal(anonymous.status, 401);

    const saved = await request(server, `/reader/${novelId}/manga/${project.id}/progress`, { method: 'POST', cookie: reader, body: { panelIndex: 0, bookmarked: true } });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    assert.equal(saved.data.progress.panelIndex, 0);
    assert.equal(saved.data.progress.progress, 100);
    assert.equal(saved.data.progress.bookmarked, true);

    const invalid = await request(server, `/reader/${novelId}/manga/${project.id}/progress`, { method: 'POST', cookie: reader, body: { panelIndex: 4 } });
    assert.equal(invalid.status, 400);

    const seed = await request(server, `/reader/${novelId}/manga/${project.id}`, { cookie: reader });
    assert.deepEqual(seed.data.progress, { panelIndex: 0, progress: 100, bookmarked: true });

    const library = await request(server, '/reader-manga-library', { cookie: reader });
    assert.equal(library.status, 200);
    assert.equal(library.data.length, 1);
    assert.equal(library.data[0].project.title, project.title);
    assert.ok(library.data[0].story);

    const strangerLibrary = await request(server, '/reader-manga-library', { cookie: other });
    assert.equal(strangerLibrary.data.length, 0);
  });

  await t.test('unpublishing hides the manga from readers but keeps the studio copy', async () => {
    const hidden = await request(server, `/novels/${novelId}/manga/${project.id}/publication`, { method: 'PATCH', cookie: author, body: { published: false } });
    assert.equal(hidden.status, 200);
    assert.equal((await request(server, `/reader/${novelId}/manga`)).data.projects.length, 0);
    assert.equal((await request(server, `/reader/${novelId}/manga/${project.id}`)).status, 404);
    const studio = await request(server, `/novels/${novelId}/manga/${project.id}?branchId=${encodeURIComponent((await request(server, `/novels/${novelId}`, { cookie: author })).data.branchId)}`, { cookie: author });
    assert.equal(studio.status, 200);
    assert.ok(studio.data.project.panels.some(panel => panel.image));
  });

  await t.test('a private story never exposes its published manga', async () => {
    const hiddenStory = await buildManga(server, author, 'Hidden Manga Story');
    await publishStory(server, author, hiddenStory.novelId, hiddenStory.chapter.id);
    await addArtwork(server, author, hiddenStory.novelId, hiddenStory.project);
    assert.equal((await request(server, `/novels/${hiddenStory.novelId}/manga/${hiddenStory.project.id}/publication`, { method: 'PATCH', cookie: author, body: { published: true } })).status, 200);
    await request(server, `/novels/${hiddenStory.novelId}/publication`, { method: 'PATCH', cookie: author, body: { visibility: 'private' } });
    assert.equal((await request(server, `/reader/${hiddenStory.novelId}/manga`)).status, 404);
    assert.equal((await request(server, `/reader/${hiddenStory.novelId}/manga/${hiddenStory.project.id}`)).status, 404);
  });

  await t.test('a manga-only story (no published prose) is readable', async () => {
    const mangaOnly = await buildManga(server, author, 'Manga Only Release');
    await publishStory(server, author, mangaOnly.novelId, null);
    await addArtwork(server, author, mangaOnly.novelId, mangaOnly.project);
    assert.equal((await request(server, `/novels/${mangaOnly.novelId}/manga/${mangaOnly.project.id}/publication`, { method: 'PATCH', cookie: author, body: { published: true } })).status, 200);
    const detail = await request(server, `/reader/${mangaOnly.novelId}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.chapters.length, 0);
    assert.equal(detail.data.manga, 1);
    assert.ok((await request(server, '/reader?format=manga')).data.items.some(item => item.id === mangaOnly.novelId));
    assert.ok(!(await request(server, '/reader?format=novel')).data.items.some(item => item.id === mangaOnly.novelId));
  });
});

test.after(() => { for (const server of servers) server.child.kill(); });
