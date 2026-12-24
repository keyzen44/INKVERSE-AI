import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { loadOriginals, seedOriginals, validateOriginals } from '../server/originals/index.js';

const loaded = loadOriginals();
const expected = [
  ['The Thirteenth Hour','Mystery / Supernatural Thriller'], ['The Kingdom That Forgot Its Name','Epic Fantasy'], ['Letters From Tomorrow','Science Fiction / Mystery'], ['The Girl Who Collected Storms','Magical Realism / Adventure'], ['The Last Library on Earth','Post-Apocalyptic / Science Fiction'], ['The Silent Portrait','Gothic Mystery / Psychological Thriller'], ['When the Stars Went Missing','Cosmic Fantasy / Adventure'], ['The City Beneath the Rain','Urban Fantasy / Mystery'], ['The Memory Merchant','Psychological Science Fiction'], ['The Garden of Unfinished Dreams','Fantasy / Literary Fiction'],
];
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-originals-test-'));
const file = path.join(temporary, 'store.json');
const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, ['server/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: file, INKVERSE_AUTH_MODE: '', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', INKVERSE_REQUIRE_AUTH: '', INKVERSE_PUBLIC: '', OPENAI_API_KEY: '' }, stdio: ['ignore','pipe','pipe'] });
let logs = ''; child.stdout.on('data', chunk => { logs += chunk; }); child.stderr.on('data', chunk => { logs += chunk; });
await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(logs)), 15000); child.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } }); child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server ${code}: ${logs}`)); }); });
const request = async (url, options = {}) => { const response = await fetch(`${base}${url}`, options); return { status: response.status, data: response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.arrayBuffer(), headers: response.headers }; };

test('all ten originals are complete, distinct, attributed and ready to publish', () => {
  assert.deepEqual(loaded.map(story => [story.title, story.genre]), expected);
  assert.equal(loaded.length, 10); assert.deepEqual(validateOriginals(loaded), []);
  const paragraphs = new Set();
  for (const story of loaded) {
    assert.equal(story.chapters.length, 8); assert.equal(story.author, 'INKVERSE Originals'); assert.equal(story.completionStatus, 'complete'); assert.ok(story.ending); assert.ok(story.synopsis); assert.ok(story.setting); assert.ok(story.conflict);
    assert.ok(story.chapters.every(chapter => chapter.wordCount >= 1000 && chapter.wordCount <= 1500));
    assert.ok(story.characters.filter(character => character.major).every(character => character.name.includes(' ') && character.age > 0 && ['background','personality','motivations','fears','strengths','weaknesses','relationships','arc','secret'].every(key => Boolean(character[key]))));
    for (const chapter of story.chapters) for (const paragraph of chapter.content.split(/\n\s*\n/)) { assert.ok(!paragraphs.has(paragraph), `Repeated paragraph in ${story.title}`); paragraphs.add(paragraph); }
  }
});

test('seed is repeatable, updates only managed originals and preserves user content', () => {
  const user = { id: 'existing-user-story', title: 'User content', ownerId: 'real-user', chapters: ['keep me'] };
  const data = { novels: [user], accounts: [{ id: 'real-user', name: 'Existing user' }], reading: [{ id: 'reading', novelId: 'existing-user-story', bookmarked: true }] };
  const first = seedOriginals(data, loaded); assert.equal(first.added.length, 10); assert.equal(first.authorAdded, true); assert.deepEqual(data.novels[0], user); assert.equal(data.accounts.length, 1); assert.equal(data.reading[0].bookmarked, true);
  const second = seedOriginals(data, loaded); assert.equal(second.added.length, 0); assert.equal(second.updated.length, 0); assert.equal(second.skipped.length, 10); assert.equal(data.novels.length, 11);
  const collision = { novels: [{ id: loaded[0].id, title: 'Do not overwrite', ownerId: 'real-user' }], accounts: [] };
  assert.ok(seedOriginals(collision, loaded).collisions.length); assert.equal(collision.novels[0].title, 'Do not overwrite');
});

test('public reader exposes all chapters, safe profiles, covers, search and progress', async () => {
  const list = await request('/api/reader?originals=true&limit=20'); assert.equal(list.status, 200); assert.equal(list.data.total, 10); assert.equal(list.data.items.length, 10);
  for (const story of loaded) {
    const detail = await request(`/api/reader/${story.id}`); assert.equal(detail.status, 200); assert.equal(detail.data.chapters.length, 8); assert.equal(detail.data.author, 'INKVERSE Originals'); assert.equal(detail.data.platformManaged, true); assert.equal(detail.data.completionStatus, 'complete'); assert.ok(detail.data.synopsis); assert.ok(detail.data.setting); assert.ok(detail.data.conflict); assert.ok(detail.data.characters.length >= 3); assert.ok(detail.data.characters.filter(character => character.major).every(character => character.arc && character.weaknesses)); assert.ok(!JSON.stringify(detail.data).includes('"secret"')); assert.ok(!JSON.stringify(detail.data).includes('"development"')); assert.ok(!JSON.stringify(detail.data).includes('"fears"'));
    const cover = await request(story.cover); assert.equal(cover.status, 200); assert.match(cover.headers.get('content-type'), /image\/jpeg/); assert.ok(cover.data.byteLength > 100000);
    for (const chapter of detail.data.chapters) { const result = await request(`/api/reader/${story.id}/chapters/${chapter.id}`); assert.equal(result.status, 200); assert.equal(result.data.number, chapter.number); assert.ok(result.data.content.length > 4000); assert.ok(result.data.wordCount >= 1000 && result.data.wordCount <= 1500); assert.ok(!/\[(?:The scene continues here|TODO|PLACEHOLDER)\]/i.test(result.data.content)); }
  }
  const genre = await request('/api/reader?genre=Supernatural%20Thriller'); assert.equal(genre.data.items[0].title, 'The Thirteenth Hour');
  const search = await request('/api/reader?q=INKVERSE%20Originals'); assert.equal(search.data.total, 10);
  const featured = await request('/api/reader?featured=true&sort=featured&limit=20'); assert.equal(featured.data.items[0].title, 'The Thirteenth Hour');
  const recent = await request('/api/reader?sort=recent&limit=20'); assert.equal(recent.data.items[0].title, 'The Thirteenth Hour');
  const id = loaded[0].id; const chapter = loaded[0].chapters[6].id;
  const save = await request(`/api/reader/${id}/library`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bookmarked: true, chapterId: chapter, progress: 75 }) }); assert.equal(save.status, 200); assert.equal(save.data.bookmarked, true); assert.equal(save.data.chapterId, chapter); assert.equal(save.data.progress, 75);
  const library = await request('/api/reader-library'); assert.equal(library.status, 200); assert.equal(library.data[0].story.title, 'The Thirteenth Hour'); assert.equal(library.data[0].chapterId, chapter);
  const remove = await request(`/api/reader/${id}/library`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bookmarked: false }) }); assert.equal(remove.data.bookmarked, false);
});

test.after(async () => { if (child.exitCode === null && child.signalCode === null) { child.kill(); await new Promise(resolve => child.once('exit', resolve)); } fs.rmSync(temporary, { recursive: true, force: true }); });
