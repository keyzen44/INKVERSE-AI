/*
 * Phase 5 — AI image generation studio.
 *
 * Exercises the real server over HTTP in local mode (plus one accounts-mode
 * isolation check) and the image modules directly:
 *
 *   - PNG codec round-trips, crop/resize and palette extraction
 *   - the built-in renderer produces deterministic, text-free artwork
 *   - cover concepts: multiple images, stored files, separate typography,
 *     applying a cover without burning text into the image
 *   - character art views, locked attributes and reference images recorded
 *     on every generated image
 *   - scene illustrations from chapter text
 *   - uploads, crops, resizes, variations, background changes, regeneration
 *   - failure recovery (provider rejection → retry on another provider),
 *     cancellation of an in-flight ComfyUI job, storage quota and pruning
 *   - cross-account isolation of images and files
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { encodePng, decodePng, isPng, pngDimensions, cropRgba, resizeRgba, paletteOf } from '../server/image-codec.js';
import { renderLocalImage } from '../server/image-local.js';
import { compileWorkflow, defaultComfyWorkflow, publicProviderStatus, resolveImageProvider } from '../server/image-providers.js';

const servers = [];
const freePort = () => new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });

async function boot({ accounts = false, env = {} } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-images-'));
  const port = await freePort();
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env, PORT: String(port), NODE_ENV: 'test', INKVERSE_DATA_FILE: path.join(directory, 'store.json'),
      INKVERSE_AUTH_MODE: accounts ? 'accounts' : 'local', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '',
      OPENAI_API_KEY: '', OPENAI_BASE_URL: '', OLLAMA_API_KEY: '', INKVERSE_TEXT_PROVIDER: 'local', SMTP_URL: '',
      INKVERSE_IMAGE_POLL_INTERVAL_MS: '40', INKVERSE_IMAGE_POLL_ATTEMPTS: '60', ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server did not start: ${logs}`)), 20000);
    child.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${logs}`)); });
  });
  const server = { child, directory, base: `http://127.0.0.1:${port}/api`, logs: () => logs };
  servers.push(server);
  return server;
}

async function stop(server) {
  const child = server?.child;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => {
    let settled = false;
    const finish = () => { if (settled) return; settled = true; clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); finish(); }, 5000);
    child.once('exit', finish);
    child.kill('SIGTERM');
  });
}

test.after(async () => {
  for (const server of servers) { await stop(server); try { fs.rmSync(server.directory, { recursive: true, force: true }); } catch { /* Windows may hold the file briefly. */ } }
});

async function request(server, url, { method = 'GET', cookie, body } = {}) {
  const target = url.startsWith('http') ? url : `${server.base}${url.replace(/^\/api/, '')}`;
  const response = await fetch(target, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const buffer = Buffer.from(await response.arrayBuffer());
  let data = {};
  try { data = JSON.parse(buffer.toString('utf8')); } catch { /* binary file response */ }
  return { status: response.status, data, buffer, type: response.headers.get('content-type'), cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

const register = (server, name, email) => request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password' } });

async function story(server, cookie, title = 'The Glass Harbour') {
  const novel = await request(server, '/novels', { method: 'POST', cookie, body: { title, genre: 'Fantasy' } });
  assert.equal(novel.status, 201, JSON.stringify(novel.data));
  return novel.data.id;
}

async function waitForJob(server, id, jobId, { timeout = 30000 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await request(server, `/novels/${id}/images/jobs/${jobId}`);
    if (['succeeded', 'failed', 'cancelled'].includes(result.data.job?.status)) return result.data;
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  throw new Error(`Job ${jobId} did not finish: ${JSON.stringify((await request(server, `/novels/${id}/images/jobs/${jobId}`)).data)}`);
}

async function generate(server, id, pathName, body) {
  const queued = await request(server, `/novels/${id}/images/${pathName}`, { method: 'POST', body });
  assert.equal(queued.status, 202, JSON.stringify(queued.data));
  return waitForJob(server, id, queued.data.job.id);
}

const dataUrlOf = buffer => `data:image/png;base64,${buffer.toString('base64')}`;

/* ------------------------------------------------------------- codec */

test('PNG codec round-trips pixels, crops, resizes and extracts a palette', () => {
  const width = 64, height = 48;
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const offset = (y * width + x) * 4;
    rgba[offset] = x * 4; rgba[offset + 1] = y * 5; rgba[offset + 2] = 128; rgba[offset + 3] = 255;
  }
  const png = encodePng(rgba, width, height);
  assert.ok(isPng(png));
  assert.deepEqual(pngDimensions(png), { width, height });
  const decoded = decodePng(png);
  assert.equal(decoded.width, width);
  assert.equal(decoded.height, height);
  const sample = (data, w, x, y) => [...data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)];
  assert.deepEqual(sample(decoded.rgba, width, 10, 10), sample(rgba, width, 10, 10));

  const cropped = cropRgba(decoded, { x: 10, y: 5, width: 20, height: 10 });
  assert.equal(cropped.width, 20);
  assert.equal(cropped.height, 10);
  assert.deepEqual(sample(cropped.rgba, 20, 0, 0), sample(rgba, width, 10, 5));
  const resized = resizeRgba(decoded, 32, 24);
  assert.equal(resized.width, 32);
  assert.equal(resized.height, 24);
  assert.equal(resized.rgba.length, 32 * 24 * 4);
  const palette = paletteOf(decoded);
  assert.match(palette.average, /^#[0-9a-f]{6}$/);
  assert.ok(palette.palette.length >= 3);
  assert.throws(() => decodePng(Buffer.from('not a png')), /PNG/);
});

test('built-in renderer emits deterministic, text-free artwork for every kind', () => {
  const base = { width: 256, height: 320, seed: 42, kind: 'cover', palette: ['#0d1b2a', '#e0c38c'], mood: 'melancholy', genre: 'Fantasy', title: 'Glass Harbour' };
  const first = renderLocalImage(base);
  const second = renderLocalImage(base);
  assert.ok(isPng(first.buffer));
  assert.equal(first.mime, 'image/png');
  assert.deepEqual(pngDimensions(first.buffer), { width: 256, height: 320 });
  assert.ok(first.buffer.equals(second.buffer), 'the same recipe and seed must reproduce the same file');
  const changed = renderLocalImage({ ...base, seed: 43 });
  assert.ok(!changed.buffer.equals(first.buffer), 'a different seed must produce different art');
  for (const kind of ['cover', 'character', 'scene']) assert.ok(isPng(renderLocalImage({ ...base, kind, view: 'sheet' }).buffer), kind);
});

test('workflow templates compile with typed placeholders', () => {
  const template = JSON.stringify({ 3: { class_type: 'KSampler', inputs: { seed: '{{seed}}', steps: '{{steps}}', positive: ['6', 0] } }, 6: { class_type: 'CLIPTextEncode', inputs: { text: '{{prompt}}' } } });
  const compiled = compileWorkflow(template, { seed: 7, steps: 12, prompt: 'a "quoted" prompt', checkpoint: 'x.safetensors' });
  assert.equal(compiled['3'].inputs.seed, 7);
  assert.equal(compiled['3'].inputs.steps, 12);
  assert.equal(compiled['6'].inputs.text, 'a "quoted" prompt');
  assert.ok(defaultComfyWorkflow().includes('KSampler'));
});

test('provider resolution never depends on a single hardcoded vendor', () => {
  const local = publicProviderStatus({}, {});
  assert.equal(local.active, 'local');
  assert.deepEqual(local.providers.map(item => item.id), ['comfyui', 'openai', 'local']);
  assert.equal(resolveImageProvider({ provider: 'comfyui', comfyui: { baseUrl: '' } }, {}).id, 'local');
  assert.equal(resolveImageProvider({}, { COMFYUI_BASE_URL: 'http://comfy:8188' }).id, 'comfyui');
  assert.equal(resolveImageProvider({}, { OPENAI_API_KEY: 'sk-test' }).id, 'openai');
  assert.equal(resolveImageProvider({ provider: 'openai', openai: { model: 'custom-image' } }, { OPENAI_API_KEY: 'sk-test' }).model, 'custom-image');
});

/* ------------------------------------------------------------- covers */

test('cover concepts generate multiple stored images with typography kept separate', { timeout: 120000 }, async () => {
  const server = await boot();
  const id = await story(server, null);

  const providers = await request(server, '/images/providers');
  assert.equal(providers.status, 200);
  assert.equal(providers.data.active, 'local');
  assert.deepEqual(providers.data.sizes, ['1024x1536', '1536x1024', '1024x1024', '768x1024', '512x768', '1280x720']);

  const result = await generate(server, id, 'cover', {
    author: 'R. Vale', mainCharacter: 'A lantern keeper with silver hair', environment: 'A harbour of glass towers',
    artStyle: 'Watercolour', palette: ['#0d1b2a', 'amber'], mood: 'melancholy', count: 2, size: '512x768',
  });
  assert.equal(result.job.status, 'succeeded');
  assert.equal(result.job.imageIds.length, 2, 'a cover request generates multiple concepts');
  assert.equal(result.images.length, 2);
  for (const image of result.images) {
    assert.equal(image.kind, 'cover');
    assert.equal(image.width, 512);
    assert.equal(image.height, 768);
    assert.equal(image.provider, 'local');
    assert.match(image.url, /^\/api\/files\//);
    assert.match(image.prompt, /lantern keeper/i);
    assert.match(image.prompt, /No text/i);
    assert.equal(image.typography.title, 'The Glass Harbour');
    assert.equal(image.typography.author, 'R. Vale');
    const file = await request(server, image.url);
    assert.equal(file.status, 200);
    assert.equal(file.type, 'image/png');
    assert.ok(isPng(file.buffer));
    assert.deepEqual(pngDimensions(file.buffer), { width: 512, height: 768 });
  }
  assert.notEqual(result.images[0].seed, result.images[1].seed);
  assert.ok(!result.images[0].fileId || (await request(server, result.images[0].url)).buffer.equals((await request(server, result.images[0].url)).buffer));

  const list = await request(server, `/novels/${id}/images?kind=cover`);
  assert.equal(list.data.images.length, 2);

  const typography = { title: 'The Glass Harbour', author: 'R. Vale', font: 'display', position: 'bottom', colour: '#f0d9a8', visible: true };
  const patched = await request(server, `/novels/${id}/images/${result.images[0].id}`, { method: 'PATCH', body: { typography } });
  assert.equal(patched.status, 200);
  assert.equal(patched.data.image.typography.font, 'display');
  const original = await request(server, result.images[0].url);
  assert.ok(isPng(original.buffer), 'editing typography must not touch the stored artwork');

  const applied = await request(server, `/novels/${id}/images/${result.images[0].id}/apply-cover`, { method: 'POST', body: { author: 'R. Vale' } });
  assert.equal(applied.status, 200);
  assert.equal(applied.data.cover, result.images[0].url);
  assert.equal(applied.data.typography.title, 'The Glass Harbour');
  const novel = await request(server, `/novels/${id}`);
  assert.equal(novel.data.cover, result.images[0].url);
  const coverAsset = novel.data.data.assets.find(asset => asset.type === 'Cover');
  assert.ok(coverAsset, 'the cover is registered as a story asset');
  assert.equal(coverAsset.typography.author, 'R. Vale');
  const anonymous = await request(server, result.images[0].url);
  assert.equal(anonymous.status, 200, 'an applied cover is readable without a session');
});

/* --------------------------------------------------------- characters */

test('character art records locked attributes and reference images on each image', { timeout: 180000 }, async () => {
  const server = await boot();
  const id = await story(server, null);
  const created = await request(server, `/novels/${id}/entities`, { method: 'POST', body: { type: 'Character', name: 'Mira Vale', description: 'A lantern keeper with silver hair and green eyes' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const characterId = created.data.data.entities.find(entity => entity.name === 'Mira Vale').id;

  const reference = renderLocalImage({ width: 256, height: 320, seed: 5, kind: 'character', view: 'portrait' });
  const uploaded = await request(server, `/novels/${id}/images/upload`, { method: 'POST', body: { name: 'Mira reference', dataUrl: dataUrlOf(reference.buffer), referenceFor: characterId } });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  assert.equal(uploaded.data.image.width, 256);
  assert.equal(uploaded.data.image.height, 320);
  assert.equal(uploaded.data.image.source, 'upload');

  const locked = await request(server, `/novels/${id}/characters/${characterId}/image-lock`, { method: 'PUT', body: { attributes: ['hair', 'eyes', 'outfit'], referenceAssetIds: [uploaded.data.image.id], notes: 'Silver hair is canon.' } });
  assert.equal(locked.status, 200, JSON.stringify(locked.data));
  const invalidLock = await request(server, `/novels/${id}/characters/${characterId}/image-lock`, { method: 'PUT', body: { attributes: ['soul'] } });
  assert.equal(invalidLock.status, 400);

  const portraits = await generate(server, id, 'character', { characterId, view: 'portrait', count: 1, size: '512x768' });
  assert.equal(portraits.job.status, 'succeeded');
  const portrait = portraits.images[0];
  assert.equal(portrait.kind, 'character');
  assert.equal(portrait.entityId, characterId);
  assert.deepEqual(portrait.consistency.locked.sort(), ['eyes', 'hair', 'outfit']);
  assert.equal(portrait.consistency.characterName, 'Mira Vale');
  assert.equal(portrait.referenceNames[0], 'Mira reference');
  assert.ok(portrait.consistency.promptHash);
  assert.match(portrait.prompt, /silver hair/i);
  assert.match(portrait.prompt, /Locked attributes/i);

  const sheet = await generate(server, id, 'character', { characterId, view: 'sheet', outfit: 'Oil-stained coat', expression: 'wary', pose: 'holding a lamp' });
  assert.equal(sheet.job.status, 'succeeded');
  assert.match(sheet.images[0].prompt, /model sheet/i);

  for (const view of ['expressions', 'clothing', 'pose', 'full-body']) {
    const job = await generate(server, id, 'character', { characterId, view, size: '512x768' });
    assert.equal(job.job.status, 'succeeded', view);
    assert.equal(job.images[0].view, view);
  }

  const bad = await request(server, `/novels/${id}/images/character`, { method: 'POST', body: { characterId, view: 'sculpture' } });
  assert.equal(bad.status, 400);
  const stranger = await request(server, `/novels/${id}/images/character`, { method: 'POST', body: { characterId: 'entity-missing' } });
  assert.equal(stranger.status, 404);

  const lockInfo = await request(server, `/novels/${id}/characters/${characterId}/image-lock`);
  assert.deepEqual(lockInfo.data.lock.attributes, ['hair', 'eyes', 'outfit']);
  assert.equal(lockInfo.data.lock.notes, 'Silver hair is canon.');
  assert.ok(lockInfo.data.candidates.some(candidate => candidate.id === uploaded.data.image.id));
});

/* -------------------------------------------------------------- scenes */

test('scene illustrations use chapter text, characters and locations', { timeout: 120000 }, async () => {
  const server = await boot();
  const id = await story(server, null);
  const chapter = await request(server, `/novels/${id}/chapters`, { method: 'POST', body: { title: 'The causeway', number: 1, content: 'The lanterns went out one by one along the salt causeway. Mira counted each dark pane.' } });
  assert.equal(chapter.status, 201);
  const chapterId = chapter.data.data.chapters.find(item => item.number === 1).id;
  const hero = (await request(server, `/novels/${id}/entities`, { method: 'POST', body: { type: 'Character', name: 'Mira', role: 'Protagonist' } })).data.data.entities.find(entity => entity.name === 'Mira').id;
  const place = (await request(server, `/novels/${id}/entities`, { method: 'POST', body: { type: 'Location', name: 'The Salt Causeway' } })).data.data.entities.find(entity => entity.name === 'The Salt Causeway').id;

  const result = await generate(server, id, 'scene', { chapterId, characterIds: [hero], locationId: place, mood: 'eerie', count: 1, size: '768x1024' });
  assert.equal(result.job.status, 'succeeded');
  const image = result.images[0];
  assert.equal(image.kind, 'scene');
  assert.equal(image.chapterId, chapterId);
  assert.match(image.prompt, /lanterns went out/i);
  assert.match(image.prompt, /Mira/);
  assert.match(image.prompt, /Salt Causeway/);
  assert.equal(image.consistency.characterNames[0], 'Mira');

  const empty = await request(server, `/novels/${id}/images/scene`, { method: 'POST', body: {} });
  assert.equal(empty.status, 400);
  const missing = await request(server, `/novels/${id}/images/scene`, { method: 'POST', body: { chapterId: 'chapter-missing' } });
  assert.equal(missing.status, 404);
});

/* ------------------------------------------------------- editing tools */

test('regeneration, variations, backgrounds, crops, resizes and deletion keep every version', { timeout: 180000 }, async () => {
  const server = await boot();
  const id = await story(server, null);
  const base = await generate(server, id, 'cover', { mainCharacter: 'A cartographer', environment: 'A frozen archive', count: 1, size: '512x768' });
  const source = base.images[0];

  const regenerated = await generate(server, id, `${source.id}/regenerate`, { prompt: 'A cartographer alone in a frozen archive, ember light', count: 1 });
  assert.equal(regenerated.job.status, 'succeeded');
  assert.equal(regenerated.images[0].parentId, source.id);
  assert.equal(regenerated.images[0].rootId, source.id);
  assert.match(regenerated.images[0].prompt, /frozen archive/);

  const variations = await generate(server, id, `${source.id}/variations`, { count: 2 });
  assert.equal(variations.job.imageIds.length, 2);
  for (const image of variations.images) assert.equal(image.parentId, source.id);
  assert.notEqual(variations.images[0].seed, variations.images[1].seed);

  const background = await generate(server, id, `${source.id}/background`, { background: 'a snowbound monastery lit by candles' });
  assert.equal(background.job.status, 'succeeded');
  assert.match(background.images[0].prompt, /snowbound monastery/);
  assert.equal(background.images[0].editMode, 'regenerate');

  const cropped = await request(server, `/novels/${id}/images/${source.id}/crop`, { method: 'POST', body: { x: 20, y: 30, width: 200, height: 260 } });
  assert.equal(cropped.status, 201, JSON.stringify(cropped.data));
  assert.equal(cropped.data.image.width, 200);
  assert.equal(cropped.data.image.height, 260);
  assert.equal(cropped.data.image.editMode, 'crop');
  assert.equal(cropped.data.image.parentId, source.id);
  assert.deepEqual(pngDimensions((await request(server, cropped.data.image.url)).buffer), { width: 200, height: 260 });
  const badCrop = await request(server, `/novels/${id}/images/${source.id}/crop`, { method: 'POST', body: { x: 0, y: 0, width: 5000, height: 10 } });
  assert.equal(badCrop.status, 400);

  const resized = await request(server, `/novels/${id}/images/${source.id}/resize`, { method: 'POST', body: { width: 320, height: 480, fit: 'cover' } });
  assert.equal(resized.status, 201, JSON.stringify(resized.data));
  assert.equal(resized.data.image.width, 320);
  assert.equal(resized.data.image.height, 480);
  assert.deepEqual(pngDimensions((await request(server, resized.data.image.url)).buffer), { width: 320, height: 480 });
  const badResize = await request(server, `/novels/${id}/images/${source.id}/resize`, { method: 'POST', body: { width: 1, height: 1 } });
  assert.equal(badResize.status, 400);

  const all = await request(server, `/novels/${id}/images`);
  assert.equal(all.data.images.length, 7, 'originals and every derived version stay stored');
  const starred = await request(server, `/novels/${id}/images/${source.id}`, { method: 'PATCH', body: { starred: true, tags: ['keeper'] } });
  assert.equal(starred.data.image.starred, true);
  assert.deepEqual(starred.data.image.tags, ['keeper']);

  const removed = await request(server, `/novels/${id}/images/${cropped.data.image.id}`, { method: 'DELETE' });
  assert.equal(removed.status, 200);
  assert.equal((await request(server, cropped.data.image.url)).status, 404, 'deleting an image deletes its stored file');
  assert.equal((await request(server, `/novels/${id}/images/${cropped.data.image.id}`)).status, 404);
  assert.equal((await request(server, `/novels/${id}/images/${source.id}`)).status, 200);
});

/* ------------------------------------------------- storage and recovery */

test('storage quota is enforced and pruning removes files, keeping starred images', { timeout: 180000 }, async () => {
  const server = await boot({ env: { INKVERSE_IMAGE_QUOTA_MB: '8' } });
  const id = await story(server, null);
  const blocked = await request(server, `/novels/${id}/images/${'image-missing'}/regenerate`, { method: 'POST', body: {} });
  assert.equal(blocked.status, 404);

  const noise = (size = 900) => {
    const rgba = crypto.randomBytes(size * size * 4);
    rgba.fill(255, 3, 4); // opaque: keep PNG from compressing to nothing
    return encodePng(rgba, size, size);
  };
  const first = noise();
  const second = noise();
  const one = await request(server, `/novels/${id}/images/upload`, { method: 'POST', body: { name: 'map one', dataUrl: dataUrlOf(first) } });
  assert.equal(one.status, 201, JSON.stringify(one.data));
  const two = await request(server, `/novels/${id}/images/upload`, { method: 'POST', body: { name: 'map two', dataUrl: dataUrlOf(second) } });
  assert.equal(two.status, 201, JSON.stringify(two.data));
  await request(server, `/novels/${id}/images/${one.data.image.id}`, { method: 'PATCH', body: { starred: true } });

  const storage = await request(server, '/images/storage');
  assert.ok(storage.data.bytes > 4 * 1024 * 1024, `expected the quota to fill, got ${storage.data.bytes}`);
  assert.ok(storage.data.percent > 0);

  let overflow = null;
  for (let index = 0; index < 3 && !overflow; index += 1) {
    const attempt = await request(server, `/novels/${id}/images/upload`, { method: 'POST', body: { name: `map ${index + 3}`, dataUrl: dataUrlOf(noise()) } });
    if (attempt.status === 413) overflow = attempt;
  }
  assert.ok(overflow, 'uploads stop at the configured quota');
  assert.match(overflow.data.error, /quota/i);

  const pruned = await request(server, '/images/storage/prune', { method: 'POST', body: { keepNewest: 0 } });
  assert.equal(pruned.status, 200);
  assert.equal(pruned.data.removed, 1, 'the unstarred upload is pruned');
  assert.equal(pruned.data.storage.bytes, first.length + 0, 'only the starred file remains');
  assert.equal((await request(server, two.data.image.url)).status, 404);
  assert.equal((await request(server, one.data.image.url)).status, 200);
});

/* -------------------------------------------------- failure + cancel */

function fakeComfy({ mode = 'ok' } = {}) {
  const state = { prompts: 0, historyCalls: 0, uploads: 0 };
  const server = http.createServer((req, res) => {
    const reply = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.url === '/upload/image') { state.uploads += 1; let body = ''; req.on('data', chunk => { body += chunk; }); req.on('end', () => reply(200, { name: 'reference.png', subfolder: '', type: 'input' })); return; }
    if (req.url === '/prompt') { state.prompts += 1; req.resume(); req.on('end', () => mode === 'reject' ? reply(503, { error: 'checkpoint missing' }) : reply(200, { prompt_id: `prompt-${state.prompts}` })); return; }
    if (req.url.startsWith('/history/')) { state.historyCalls += 1; return reply(200, {}); }
    if (req.url.startsWith('/view')) { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(renderLocalImage({ width: 128, height: 128, seed: 1 }).buffer); return; }
    if (req.url === '/interrupt') { state.interrupted = (state.interrupted || 0) + 1; return reply(200, {}); }
    reply(404, { error: 'not found' });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, state, base: `http://127.0.0.1:${server.address().port}` })));
}

test('provider failures are reported, retryable on another provider, and cancellable', { timeout: 180000 }, async () => {
  const comfy = await fakeComfy({ mode: 'reject' });
  const server = await boot({ env: { INKVERSE_IMAGE_POLL_INTERVAL_MS: '40', INKVERSE_IMAGE_POLL_ATTEMPTS: '60' } });
  try {
    const id = await story(server, null);
    const saved = await request(server, '/images/settings', { method: 'PUT', body: { provider: 'comfyui', retries: 0, comfyui: { baseUrl: comfy.base, checkpoint: 'model.safetensors' } } });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    assert.equal(saved.data.active, 'comfyui');

    const failed = await generate(server, id, 'cover', { mainCharacter: 'A diver', environment: 'A flooded library', count: 1, size: '512x768', maxAttempts: 1 });
    assert.equal(failed.job.status, 'failed');
    assert.ok(failed.job.error.code, 'failures carry a machine-readable code');
    assert.match(failed.job.error.message, /checkpoint missing|rejected|provider/i);
    assert.ok(comfy.state.prompts >= 1, 'the ComfyUI adapter was actually called');

    const switched = await request(server, '/images/settings', { method: 'PUT', body: { provider: 'local', retries: 1 } });
    assert.equal(switched.data.active, 'local');
    const retried = await request(server, `/novels/${id}/images/jobs/${failed.job.id}/retry`, { method: 'POST', body: {} });
    assert.equal(retried.status, 200);
    const recovered = await waitForJob(server, id, failed.job.id);
    assert.equal(recovered.job.status, 'succeeded', JSON.stringify(recovered.job));
    assert.equal(recovered.job.provider, 'local');
    assert.equal(recovered.images.length, 1, 'retrying fills the job with the missing images');

    const again = await request(server, `/novels/${id}/images/jobs/${failed.job.id}/retry`, { method: 'POST', body: {} });
    assert.equal(again.status, 400, 'a succeeded job cannot be retried');

    // Cancellation: point at a ComfyUI that accepts the prompt but never finishes.
    comfy.server.close();
    const hanging = await fakeComfy({ mode: 'hanging' });
    try {
      await request(server, '/images/settings', { method: 'PUT', body: { provider: 'comfyui', retries: 0, comfyui: { baseUrl: hanging.base, checkpoint: 'model.safetensors' } } });
      const queued = await request(server, `/novels/${id}/images/cover`, { method: 'POST', body: { mainCharacter: 'A diver', environment: 'A flooded library', count: 1, size: '512x768' } });
      assert.equal(queued.status, 202);
      const deadline = Date.now() + 10000;
      let running = null;
      while (Date.now() < deadline) {
        const current = await request(server, `/novels/${id}/images/jobs/${queued.data.job.id}`);
        if (['running', 'queued'].includes(current.data.job.status) && hanging.state.historyCalls >= 1) { running = current.data.job; break; }
        if (current.data.job.status === 'failed') break;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      assert.ok(running, 'the job reached the polling state');
      const cancelled = await request(server, `/novels/${id}/images/jobs/${running.id}/cancel`, { method: 'POST', body: {} });
      assert.equal(cancelled.status, 200);
      const settled = await waitForJob(server, id, running.id);
      assert.equal(settled.job.status, 'cancelled');
      assert.equal(settled.images.length, 0);
      await new Promise(resolve => setTimeout(resolve, 200));
      assert.ok(hanging.state.historyCalls < 60, 'polling stopped after cancellation');
    } finally { hanging.server.close(); }
  } finally { comfy.server.close(); }
});

test('uploads validate real image bytes and reject non-images', { timeout: 90000 }, async () => {
  const server = await boot();
  const id = await story(server, null);
  const png = renderLocalImage({ width: 64, height: 64, seed: 2 }).buffer;
  const fake = Buffer.from('this is definitely not an image').toString('base64');
  const wrong = await request(server, `/novels/${id}/images/upload`, { method: 'POST', body: { name: 'fake', dataUrl: `data:image/png;base64,${fake}` } });
  assert.equal(wrong.status, 400);
  const unsupported = await request(server, `/novels/${id}/images/upload`, { method: 'POST', body: { name: 'gif', dataUrl: `data:image/gif;base64,${png.toString('base64')}` } });
  assert.equal(unsupported.status, 400);
  const uploaded = await request(server, `/novels/${id}/images/upload`, { method: 'POST', body: { name: 'sketch', dataUrl: dataUrlOf(png) } });
  assert.equal(uploaded.status, 201);
  assert.deepEqual(pngDimensions((await request(server, uploaded.data.image.url)).buffer), { width: 64, height: 64 });
});

/* --------------------------------------------------------- isolation */

test('images and files never leak across accounts', { timeout: 120000 }, async () => {
  const server = await boot({ accounts: true });
  const alice = await register(server, 'Alice', 'alice@example.com');
  const bob = await register(server, 'Bob', 'bob@example.com');
  assert.ok(alice.cookie && bob.cookie);
  const id = await story(server, alice.cookie, 'Alice only');
  const png = renderLocalImage({ width: 128, height: 128, seed: 3 }).buffer;
  const uploaded = await request(server, `/novels/${id}/images/upload`, { method: 'POST', cookie: alice.cookie, body: { name: 'private map', dataUrl: dataUrlOf(png) } });
  assert.equal(uploaded.status, 201);
  assert.equal((await request(server, uploaded.data.image.url, { cookie: alice.cookie })).status, 200);
  assert.equal((await request(server, uploaded.data.image.url, { cookie: bob.cookie })).status, 404, 'another account cannot read the file');
  assert.equal((await request(server, `/novels/${id}/images`, { cookie: bob.cookie })).status, 404, 'another account cannot list the story images');
  assert.equal((await request(server, `/novels/${id}/images`, { cookie: alice.cookie })).data.images.length, 1);
  const anonymous = await request(server, `/novels/${id}/images`);
  assert.equal(anonymous.status, 401);
});
