import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

import { makeSeed } from '../server/seed.js';
import { generateNarrative } from '../server/engine.js';
import {
  textProviderConfig, imageProviderConfig, providerChat, providerGenerateImage,
  buildComfyWorkflow, providerUsage, resetProviderStats, providerStatus,
} from '../server/providers.js';
import { listMigrations, runMigrations, PostgresBackend } from '../server/postgres.js';
import { buildStoryboard, regeneratePanel, MANGA_STYLES } from '../server/manga.js';
import { buildFamilyTree, buildReferenceSheet } from '../server/characters.js';
import { clientToday, computeJournalStats } from '../server/journal.js';

process.env.OPENAI_API_KEY = '';
process.env.INKVERSE_TEXT_PROVIDER = 'local';

const seedData = () => makeSeed().branches[0].data;
const jsonResponse = (body, ok = true) => new Response(JSON.stringify(body), { status: ok ? 200 : 500, headers: { 'Content-Type': 'application/json' } });

/* ---------------- AI provider adapter ---------------- */

test('provider selection: auto prefers configured OpenAI, explicit Ollama/local win', () => {
  assert.equal(textProviderConfig({}).id, 'local');
  assert.equal(textProviderConfig({ OPENAI_API_KEY: 'k' }).id, 'openai');
  assert.equal(textProviderConfig({ INKVERSE_TEXT_PROVIDER: 'ollama', OPENAI_API_KEY: 'k' }).id, 'ollama');
  assert.equal(textProviderConfig({ INKVERSE_TEXT_PROVIDER: 'ollama' }).model, 'llama3.1');
  assert.equal(textProviderConfig({ INKVERSE_TEXT_PROVIDER: 'local', OPENAI_API_KEY: 'k' }).configured, false);
  assert.equal(imageProviderConfig({}).id, 'unconfigured');
  assert.equal(imageProviderConfig({ COMFYUI_BASE_URL: 'http://127.0.0.1:8188' }).id, 'comfyui');
  assert.equal(imageProviderConfig({ OPENAI_API_KEY: 'k' }).id, 'openai');
});

test('providerChat speaks to OpenAI-compatible and Ollama endpoints and guards secrets', async () => {
  resetProviderStats();
  const openaiFetch = async (url, options) => {
    assert.match(String(url), /\/chat\/completions$/);
    assert.equal(options.headers.Authorization, 'Bearer test-key');
    return jsonResponse({ choices: [{ message: { content: 'A moonlit gate.' } }] });
  };
  const env = { OPENAI_API_KEY: 'test-key', OPENAI_BASE_URL: 'https://api.example.test/v1', INKVERSE_TEXT_PROVIDER: 'auto' };
  const openaiResult = await providerChat([{ role: 'user', content: 'hi' }], { env, fetchImpl: openaiFetch, secrets: ['test-key'] });
  assert.equal(openaiResult.candidate, 'A moonlit gate.');
  assert.equal(openaiResult.provider, 'openai');

  const leakingFetch = async () => jsonResponse({ choices: [{ message: { content: 'key is test-key' } }] });
  const leaked = await providerChat([{ role: 'user', content: 'hi' }], { env, fetchImpl: leakingFetch, secrets: ['test-key'] });
  assert.equal(leaked.candidate, '');

  const ollamaFetch = async url => {
    assert.match(String(url), /\/api\/chat$/);
    return jsonResponse({ message: { content: 'Local prose.' } });
  };
  const ollamaResult = await providerChat([{ role: 'user', content: 'hi' }], {
    env: { INKVERSE_TEXT_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'http://localhost:11434', OLLAMA_MODEL: 'llama3.1' },
    fetchImpl: ollamaFetch,
  });
  assert.equal(ollamaResult.provider, 'ollama');
  assert.equal(providerUsage().openai.successes, 1);
  assert.equal(providerUsage().ollama.successes, 1);
});

test('providerChat rejects non-loopback http provider URLs', async () => {
  await assert.rejects(
    providerChat([{ role: 'user', content: 'hi' }], { env: { OPENAI_API_KEY: 'k', OPENAI_BASE_URL: 'http://insecure.example.test/v1' }, fetchImpl: async () => jsonResponse({}) }),
    /Invalid AI provider URL/,
  );
});

test('ComfyUI workflow and image flow stay text-free and validate PNG bytes', async () => {
  const workflow = buildComfyWorkflow({ prompt: 'moonlit gate', width: 1024, height: 1536, checkpoint: 'sd.safetensors' });
  assert.equal(workflow['1'].inputs.ckpt_name, 'sd.safetensors');
  assert.equal(workflow['5'].class_type, 'KSampler');
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from('fake-png-bytes')]);
  let calls = 0;
  const fetchImpl = async url => {
    calls += 1;
    const target = String(url);
    if (target.endsWith('/prompt')) return jsonResponse({ prompt_id: 'p1' });
    if (target.includes('/history/')) return jsonResponse(calls < 4 ? {} : { p1: { outputs: { '7': { images: [{ filename: 'inkverse_00001.png', subfolder: '', type: 'output' }] } } } });
    if (target.includes('/view?')) return new Response(png, { status: 200 });
    throw new Error(`unexpected ${target}`);
  };
  const result = await providerGenerateImage({
    kind: 'manga', prompt: 'a knight at a gate', style: 'Japanese manga', size: '1024x1536',
    env: { INKVERSE_IMAGE_PROVIDER: 'comfyui', COMFYUI_BASE_URL: 'http://127.0.0.1:8188' },
    fetchImpl, sleepImpl: async () => {}, pollAttempts: 5,
  });
  assert.equal(result.provider, 'comfyui');
  assert.ok(result.url.startsWith('data:image/png;base64,'));
  await assert.rejects(providerGenerateImage({ kind: 'cover', prompt: 'x', env: {} }), /not configured/);
  const status = providerStatus({ INKVERSE_TEXT_PROVIDER: 'ollama' });
  assert.equal(status.text.provider, 'ollama');
  assert.ok(status.usage['image:comfyui']);
});

/* ---------------- PostgreSQL backend ---------------- */

test('Postgres migrations are numbered, relational, and idempotent with a fake pool', async () => {
  const migrations = listMigrations();
  assert.deepEqual(migrations.map(m => m.version), ['001_core', '002_indexes', '003_normalize', '004_intelligence', '005_phase2', '006_phase3', '007_foundation', '008_writing_studio', '009_world_intelligence', '010_image_studio', '011_file_objects']);
  assert.match(migrations[0].sql, /CREATE TABLE IF NOT EXISTS users/);
  assert.match(migrations[0].sql, /REFERENCES users\(id\) ON DELETE CASCADE/);
  assert.match(migrations[0].sql, /inkverse_store/);
  const applied = new Set();
  const queries = [];
  const pool = {
    async query(text, params = []) {
      queries.push(text);
      if (typeof text === 'string' && text.startsWith('SELECT version FROM inkverse_migrations')) return { rows: [...applied].map(version => ({ version })) };
      if (typeof text === 'string' && text.startsWith('INSERT INTO inkverse_migrations')) { applied.add(params[0]); return { rows: [] }; }
      if (typeof text === 'string' && text.startsWith('SELECT data')) return { rows: [] };
      return { rows: [] };
    },
    async end() {},
  };
  const first = await runMigrations(pool, { log: () => {} });
  assert.deepEqual(first.ran, ['001_core', '002_indexes', '003_normalize', '004_intelligence', '005_phase2', '006_phase3', '007_foundation', '008_writing_studio', '009_world_intelligence', '010_image_studio', '011_file_objects']);
  const second = await runMigrations(pool, { log: () => {} });
  assert.deepEqual(second.ran, []);
  const backend = new PostgresBackend(pool, { debounceMs: 1 });
  assert.equal(await backend.init(), null);
  backend.scheduleSave({ schemaVersion: 3, novels: [] });
  await backend.flush();
  assert.ok(queries.some(q => typeof q === 'string' && q.includes('INSERT INTO inkverse_store')));
});

/* ---------------- Manga storyboard (pure) ---------------- */

test('storyboard converts prose to panels with speech kept out of image prompts', () => {
  const data = seedData();
  const project = buildStoryboard(data, { chapterId: 'ch1', style: 'Anime', layout: 'page' });
  assert.equal(project.style, 'Anime');
  assert.ok(project.panels.length >= 2);
  const first = project.panels[0];
  assert.ok(first.camera && first.expression && first.pose && first.background);
  assert.ok(Array.isArray(first.speech));
  const withSpeech = project.panels.find(p => p.speech.length);
  assert.ok(withSpeech, 'dialogue should be extracted as editable speech');
  assert.ok(!withSpeech.prompt.includes(withSpeech.speech[0].text), 'speech text must not be baked into the image prompt');
  assert.ok(MANGA_STYLES.includes('Full colour'));
  const before = project.panels[0].camera;
  regeneratePanel(project.panels[0]);
  assert.notEqual(project.panels[0].camera, before);
  assert.equal(project.panels[0].regenCount, 1);
  assert.equal(project.panels[0].image, '');
});

test('storyboard redacts secrets the mentioned characters do not know', () => {
  const data = seedData();
  data.chapters = [{ id: 'x1', number: 9, title: 'Test', content: 'Lyra whispered that the crown did not shatter; it only changed form, rebuilding itself beneath the citadel.' }];
  const project = buildStoryboard(data, { chapterId: 'x1' });
  const joined = project.panels.map(p => `${p.source} ${p.prompt} ${p.description}`).join(' ');
  assert.ok(!joined.includes('did not shatter'), 'unknown secret leaked into storyboard');
});

/* ---------------- Characters (pure) ---------------- */

test('family tree derives from approved family relationships only', () => {
  const data = seedData();
  data.relationships.push({ id: 'fam1', from: 'aldric', to: 'kael', label: 'Parent of', status: 'approved' });
  data.relationships.push({ id: 'fam2', from: 'kael', to: 'lyra', label: 'Trusts', status: 'approved' });
  const tree = buildFamilyTree(data);
  assert.equal(tree.characters.length, 4);
  assert.deepEqual(tree.links, [{ from: 'aldric', to: 'kael', label: 'Parent of', kind: 'parent' }]);
  assert.deepEqual(tree.characters.find(c => c.id === 'kael').parents, []);
});

test('reference sheet respects character knowledge boundaries', () => {
  const data = seedData();
  const kael = buildReferenceSheet(data, 'kael');
  assert.ok(kael.knowledge.known.some(s => s.title.includes('brother')), 'Kael knows the brother secret');
  const lyra = buildReferenceSheet(data, 'lyra');
  assert.ok(!lyra.knowledge.known.some(s => s.title.includes('brother')), 'Lyra must not be shown the brother secret');
  assert.ok(lyra.knowledge.unknownCount >= 1);
  assert.ok(!JSON.stringify(lyra).includes('bound to the Ember Crown. The Forgotten Oath was never broken'));
});

/* ---------------- Journal stats (pure) ---------------- */

test('journal stats compute streaks, weeks, moods, and tags', () => {
  const entries = [
    { date: '2026-12-22', mood: 'Calm', tags: ['day'] },
    { date: '2026-12-23', mood: 'calm', tags: ['day', 'idea'] },
    { date: '2026-12-23', mood: '', tags: [] },
    { date: '2026-12-24', mood: 'Hopeful', tags: ['idea'] },
  ];
  const stats = computeJournalStats(entries, '2026-12-24');
  assert.equal(stats.total, 4);
  assert.equal(stats.currentStreak, 3);
  assert.equal(stats.longestStreak, 3);
  assert.equal(stats.thisWeek, 4);
  assert.equal(stats.byMood.calm, 2);
  assert.deepEqual(stats.topTags[0], { tag: 'day', count: 2 });
});

test('calendar-day windows follow the reader time zone, not the server UTC date', () => {
  const utcToday = new Date().toISOString().slice(0, 10);
  // A browser east of UTC sends its own day; invalid input falls back to UTC
  // instead of throwing or producing an anchor that silently disables streaks.
  assert.equal(clientToday('2026-12-26'), '2026-12-26');
  assert.equal(clientToday(' 2026-12-26 '), '2026-12-26');
  for (const value of [undefined, '', 'junk', '2026-13-01', '2026-02-31', '2026-12-26T00:00:00Z', 42]) {
    assert.equal(clientToday(value), utcToday, `unexpected fallback for ${String(value)}`);
  }
  // The same entries read as a 2-day streak on the reader's day and as no streak
  // once the anchor drifts, which is what the client-supplied day fixes.
  const entries = [{ date: '2026-12-25' }, { date: '2026-12-26' }];
  assert.equal(computeJournalStats(entries, clientToday('2026-12-26')).currentStreak, 2);
  assert.equal(computeJournalStats(entries, clientToday('2026-12-28')).currentStreak, 0);
});

/* ---------------- Writing modes (local engine) ---------------- */

test('new writing modes produce summary, thoughts, and alternative ending drafts', async () => {
  const data = seedData();
  const summary = await generateNarrative(data, { prompt: 'Kael entered the Blackwood at dawn. Lyra mocked his fear of the forest. The ember warmed in his pocket.', mode: 'Chapter Summary' });
  assert.ok(summary.draft.startsWith('Summary:'), summary.draft);
  const thoughts = await generateNarrative(data, { prompt: 'Kael hesitated at the gate.', mode: 'Character Thoughts' });
  assert.ok(thoughts.draft.includes('thought'), thoughts.draft);
  const ending = await generateNarrative(data, { prompt: 'Kael reached the lower gate.', mode: 'Alternative Ending' });
  assert.ok(ending.draft.includes('Alternative ending'), ending.draft);
  for (const result of [summary, thoughts, ending]) assert.equal(result.provider, 'local');
});

/* ---------------- HTTP integration ---------------- */

const servers = [];
async function start(extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-upgrade-'));
  const port = await new Promise(resolve => { const p = net.createServer(); p.listen(0, '127.0.0.1', () => { const n = p.address().port; p.close(() => resolve(n)); }); });
  const file = path.join(directory, 'store.json');
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: file, INKVERSE_AUTH_MODE: 'accounts', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', OPENAI_API_KEY: '', INKVERSE_TEXT_PROVIDER: 'local', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', c => logs += c); child.stderr.on('data', c => logs += c);
  await new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error(logs)), 20000); child.stdout.on('data', c => { if (c.toString().includes('Inkverse AI is ready')) { clearTimeout(t); resolve(); } }); });
  const server = { base: `http://127.0.0.1:${port}/api`, child, directory, file };
  servers.push(server);
  return server;
}
async function request(server, url, { method = 'GET', cookie, body } = {}) {
  const response = await fetch(`${server.base}${url}`, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  const setCookie = response.headers.get('set-cookie');
  return { status: response.status, data, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}
const register = async (server, name, email) => request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password', role: 'both' } });

test('HTTP: manga storyboard lifecycle persists panels, speech, reorder, and regeneration', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-manga@example.com');
  assert.equal(alice.status, 201, JSON.stringify(alice.data));
  const novel = await request(server, '/novels', { method: 'POST', cookie: alice.cookie, body: { title: 'Manga Story' } });
  const id = novel.data.id;
  assert.ok(id);
  const chapterRes = await request(server, `/novels/${id}/chapters`, { method: 'POST', cookie: alice.cookie, body: { title: 'Gate', content: 'Kael entered the dark gate at dawn.\n\n\u201cWe go together,\u201d Lyra said.\n\nThe ember warmed in Kael\u2019s pocket as bells rang below.' } });
  const chapterId = chapterRes.data.data.chapters[0].id;
  const created = await request(server, `/novels/${id}/manga/storyboard`, { method: 'POST', cookie: alice.cookie, body: { chapterId, style: 'Anime' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const project = created.data.project;
  assert.ok(project.panels.length >= 2);
  const panel = project.panels[0];
  const patched = await request(server, `/novels/${id}/manga/${project.id}/panels/${panel.id}`, { method: 'PATCH', cookie: alice.cookie, body: { speech: [{ speaker: 'Lyra Ashford', text: 'We go together.' }] } });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  assert.equal(patched.data.project.panels[0].speech[0].text, 'We go together.');
  const regen = await request(server, `/novels/${id}/manga/${project.id}/panels/${panel.id}/regenerate`, { method: 'POST', cookie: alice.cookie, body: {} });
  assert.equal(regen.status, 200);
  assert.equal(regen.data.panel.regenCount, 1);
  const ids = regen.data.project.panels.map(p => p.id).reverse();
  const reordered = await request(server, `/novels/${id}/manga/${project.id}/reorder`, { method: 'POST', cookie: alice.cookie, body: { panelIds: ids } });
  assert.equal(reordered.status, 200);
  assert.deepEqual(reordered.data.project.panels.map(p => p.id), ids);
  const bad = await request(server, `/novels/${id}/manga/${project.id}/reorder`, { method: 'POST', cookie: alice.cookie, body: { panelIds: [panel.id] } });
  assert.equal(bad.status, 400);
  const list = await request(server, `/novels/${id}/manga`, { cookie: alice.cookie });
  assert.equal(list.data.projects.length, 1);
  const bob = await register(server, 'Bob', 'bob-manga@example.com');
  assert.equal((await request(server, `/novels/${id}/manga/${project.id}`, { cookie: bob.cookie })).status, 404);
});

test('HTTP: character reference sheet + family tree + journal stats + provider status', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-char@example.com');
  assert.equal(alice.status, 201, JSON.stringify(alice.data));
  const novel = await request(server, '/novels', { method: 'POST', cookie: alice.cookie, body: { title: 'Character Story' } });
  const id = novel.data.id;
  const withKael = await request(server, `/novels/${id}/entities`, { method: 'POST', cookie: alice.cookie, body: { name: 'Kael', type: 'Character' } });
  const kaelId = withKael.data.data.entities.at(-1).id;
  const withLyra = await request(server, `/novels/${id}/entities`, { method: 'POST', cookie: alice.cookie, body: { name: 'Lyra', type: 'Character' } });
  const lyraId = withLyra.data.data.entities.at(-1).id;
  const secretRes = await request(server, `/novels/${id}/secrets`, { method: 'POST', cookie: alice.cookie, body: { title: 'The hidden brother', description: 'hidden-marker-description-text' } });
  assert.equal(secretRes.status, 201, JSON.stringify(secretRes.data));
  const sheet = await request(server, `/novels/${id}/characters/${lyraId}/reference-sheet`, { cookie: alice.cookie });
  assert.equal(sheet.status, 200, JSON.stringify(sheet.data));
  assert.equal(sheet.data.sheet.knowledge.known.length, 0);
  assert.ok(sheet.data.sheet.knowledge.unknownCount >= 1);
  assert.ok(!JSON.stringify(sheet.data).includes('hidden-marker-description-text'));
  assert.equal((await request(server, `/novels/${id}/relationships`, { method: 'POST', cookie: alice.cookie, body: { from: kaelId, to: lyraId, label: 'Sibling of' } })).status, 201);
  const tree = await request(server, `/novels/${id}/family-tree`, { cookie: alice.cookie });
  assert.equal(tree.status, 200, JSON.stringify(tree.data));
  assert.equal(tree.data.characters.length, 2);
  assert.equal(tree.data.links.length, 1);
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  assert.equal((await request(server, '/journal', { method: 'POST', cookie: alice.cookie, body: { title: 'One', content: 'a', date: yesterday, mood: 'calm', tags: ['day'] } })).status, 201);
  assert.equal((await request(server, '/journal', { method: 'POST', cookie: alice.cookie, body: { title: 'Two', content: 'b', date: today, mood: 'calm', tags: ['day'] } })).status, 201);
  const stats = await request(server, '/journal/stats', { cookie: alice.cookie });
  assert.equal(stats.status, 200);
  assert.equal(stats.data.currentStreak, 2);
  assert.equal((await request(server, '/journal/stats')).status, 401);
  const providers = await request(server, '/providers/status', { cookie: alice.cookie });
  assert.equal(providers.status, 200, JSON.stringify(providers.data));
  assert.equal(providers.data.text.provider, 'local');
  assert.equal(providers.data.database, 'json');
  assert.equal((await request(server, '/providers/status')).status, 401);
});

test('HTTP: public author profile exposes only published work and follower counts', async () => {
  const server = await start();
  const alice = await register(server, 'Alice Author', 'alice-author@example.com');
  assert.equal(alice.status, 201, JSON.stringify(alice.data));
  const authorId = alice.data.user.id;
  const novel = await request(server, '/novels', { method: 'POST', cookie: alice.cookie, body: { title: 'Public Book' } });
  const id = novel.data.id;
  const chapter = await request(server, `/novels/${id}/chapters`, { method: 'POST', cookie: alice.cookie, body: { title: 'One', content: 'Public words.' } });
  const chapterId = chapter.data.data.chapters[0].id;
  assert.equal((await request(server, `/reader/authors/${authorId}`)).status, 404);
  assert.equal((await request(server, `/novels/${id}/publication`, { method: 'PATCH', cookie: alice.cookie, body: { visibility: 'public', chapters: { [chapterId]: { published: true } } } })).status, 200);
  const profile = await request(server, `/reader/authors/${authorId}`);
  assert.equal(profile.status, 200, JSON.stringify(profile.data));
  assert.equal(profile.data.author.name, 'Alice Author');
  assert.equal(profile.data.novels.length, 1);
  assert.equal(profile.data.followers, 0);
  assert.ok(!JSON.stringify(profile.data).includes('alice-author@example.com'));
  const bob = await register(server, 'Bob Reader', 'bob-author@example.com');
  assert.equal((await request(server, `/reader/${id}/community`, { method: 'POST', cookie: bob.cookie, body: { type: 'follow' } })).status, 200);
  assert.equal((await request(server, `/reader/authors/${authorId}`)).data.followers, 1);
});

test.after(async () => {
  for (const server of servers) {
    if (server.child.exitCode === null && server.child.signalCode === null) { server.child.kill(); await new Promise(resolve => server.child.once('exit', resolve)); }
    fs.rmSync(server.directory, { recursive: true, force: true });
  }
});
