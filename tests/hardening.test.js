import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const servers = [];
async function start(extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-hardening-'));
  const port = await new Promise(resolve => { const p = net.createServer(); p.listen(0, '127.0.0.1', () => { const n = p.address().port; p.close(() => resolve(n)); }); });
  const file = path.join(directory, 'store.json');
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: file, INKVERSE_AUTH_MODE: 'accounts', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', OPENAI_API_KEY: '', INKVERSE_TEXT_PROVIDER: 'local', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', c => logs += c); child.stderr.on('data', c => logs += c);
  await new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error(logs)), 30000); child.stdout.on('data', c => { if (c.toString().includes('Inkverse AI is ready')) { clearTimeout(t); resolve(); } }); });
  const server = { base: `http://127.0.0.1:${port}/api`, child, directory, file };
  servers.push(server);
  return server;
}
async function request(server, url, { method = 'GET', cookie, body, raw = false } = {}) {
  const response = await fetch(`${server.base}${url}`, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = raw ? Buffer.from(await response.arrayBuffer()) : await response.json().catch(() => ({}));
  const setCookie = response.headers.get('set-cookie');
  return { status: response.status, data, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}
const register = async (server, name, email, extra = {}) => request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password', role: 'both', ...extra } });

test('email verification lifecycle: dev token verifies once and unlocks the account', async () => {
  const server = await start({ NODE_ENV: 'development', INKVERSE_DEV_VERIFY: 'true' });
  const alice = await register(server, 'Alice', 'alice-verify@example.com', { penName: 'A. Ember' });
  assert.equal(alice.status, 201, JSON.stringify(alice.data));
  assert.equal(alice.data.user.verified, false);
  assert.equal(alice.data.user.penName, 'A. Ember');
  assert.ok(alice.data.developmentVerificationToken);
  assert.ok(!JSON.stringify(alice.data).includes('password'));
  const token = alice.data.developmentVerificationToken;
  assert.equal((await request(server, '/account/verify', { method: 'POST', cookie: alice.cookie, body: { token: '0'.repeat(64) } })).status, 400);
  const verified = await request(server, '/account/verify', { method: 'POST', cookie: alice.cookie, body: { token } });
  assert.equal(verified.status, 200);
  assert.equal(verified.data.verified, true);
  assert.equal((await request(server, '/account/verify', { method: 'POST', cookie: alice.cookie, body: { token } })).status, 400);
  const me = await request(server, '/account', { cookie: alice.cookie });
  assert.equal(me.data.user.verified, true);
  // pen name updates are reflected publicly
  assert.equal((await request(server, '/account', { method: 'PATCH', cookie: alice.cookie, body: { penName: 'Ember A.' } })).data.user.penName, 'Ember A.');
  // resend on verified account is a no-op success
  assert.equal((await request(server, '/account/resend-verification', { method: 'POST', cookie: alice.cookie, body: {} })).status, 200);
});

test('verified-login enforcement when INKVERSE_REQUIRE_VERIFIED=true', async () => {
  const server = await start({ NODE_ENV: 'development', INKVERSE_DEV_VERIFY: 'true', INKVERSE_REQUIRE_VERIFIED: 'true' });
  const bob = await register(server, 'Bob', 'bob-verify@example.com');
  assert.equal(bob.status, 201);
  await request(server, '/account/logout', { method: 'POST', cookie: bob.cookie, body: {} });
  const blocked = await request(server, '/account/login', { method: 'POST', body: { email: 'bob-verify@example.com', password: 'a-secure-password' } });
  assert.equal(blocked.status, 403);
  assert.equal((await request(server, '/account/verify', { method: 'POST', body: { token: bob.data.developmentVerificationToken } })).status, 200);
  const allowed = await request(server, '/account/login', { method: 'POST', body: { email: 'bob-verify@example.com', password: 'a-secure-password' } });
  assert.equal(allowed.status, 200);
});

test('session listing, revocation, and logout-all', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-sessions@example.com');
  const second = await request(server, '/account/login', { method: 'POST', body: { email: 'alice-sessions@example.com', password: 'a-secure-password' } });
  assert.equal(second.status, 200);
  const list = await request(server, '/account/sessions', { cookie: second.cookie });
  assert.equal(list.status, 200);
  assert.ok(list.data.sessions.length >= 2);
  assert.ok(list.data.sessions.some(s => s.current));
  assert.ok(list.data.sessions.every(s => s.hashPrefix.length >= 8 && !('password' in s)));
  const other = list.data.sessions.find(s => !s.current);
  assert.equal((await request(server, '/account/sessions/revoke', { method: 'POST', cookie: second.cookie, body: { hashPrefix: other.hashPrefix } })).status, 200);
  const afterRevoke = await request(server, '/account/sessions', { cookie: second.cookie });
  assert.equal(afterRevoke.data.sessions.length, list.data.sessions.length - 1);
  assert.equal((await request(server, '/account/sessions/revoke', { method: 'POST', cookie: second.cookie, body: { hashPrefix: 'deadbeef' } })).status, 404);
  const out = await request(server, '/account/logout-all', { method: 'POST', cookie: second.cookie, body: {} });
  assert.equal(out.status, 200);
  assert.equal((await request(server, '/account', { cookie: second.cookie })).data.user, null);
  assert.equal((await request(server, '/account/sessions', { cookie: alice.cookie })).data.user, undefined);
});


/* ---------------- Phase 3: file storage ---------------- */

import { createStorage, signS3Request, detectImageMime } from '../server/storage.js';

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

test('local storage round-trips bytes and rejects traversal keys', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-storage-'));
  try {
    const storage = createStorage({ INKVERSE_STORAGE_PROVIDER: 'local', INKVERSE_UPLOAD_DIR: dir });
    assert.equal(storage.provider, 'local');
    await storage.put('user-1/a.png', Buffer.from(PNG_1PX, 'base64'));
    assert.equal(await storage.exists('user-1/a.png'), true);
    assert.equal(detectImageMime(await storage.get('user-1/a.png')), 'image/png');
    await assert.rejects(storage.put('../escape.png', Buffer.from('x')));
    await storage.delete('user-1/a.png');
    assert.equal(await storage.exists('user-1/a.png'), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('S3 signing is deterministic and the client uses signed PUT/GET/DELETE', async () => {
  const now = new Date('2026-12-24T10:00:00Z');
  const url = 'https://bucket.s3.us-east-1.amazonaws.com/user-1/a.png';
  const signed = signS3Request({ method: 'PUT', url, body: Buffer.from('abc'), accessKeyId: 'AKID', secretAccessKey: 'secret', region: 'us-east-1', now });
  assert.match(signed.Authorization, /^AWS4-HMAC-SHA256 Credential=AKID\/20261224\/us-east-1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[a-f0-9]{64}$/);
  const calls = [];
  const fetchImpl = async (target, options) => {
    calls.push({ target: String(target), method: options.method, auth: options.headers.Authorization });
    if (options.method === 'GET') return new Response(Buffer.from(PNG_1PX, 'base64'), { status: 200 });
    return new Response('', { status: 200 });
  };
  const storage = createStorage({
    INKVERSE_STORAGE_PROVIDER: 's3', INKVERSE_S3_BUCKET: 'inkverse-test', INKVERSE_S3_ACCESS_KEY_ID: 'AKID', INKVERSE_S3_SECRET_ACCESS_KEY: 'secret', INKVERSE_S3_REGION: 'us-east-1',
  }, { fetchImpl });
  assert.equal(storage.provider, 's3');
  await storage.put('user-1/a.png', Buffer.from('abc'));
  assert.equal(detectImageMime(await storage.get('user-1/a.png')), 'image/png');
  await storage.delete('user-1/a.png');
  assert.deepEqual(calls.map(c => c.method), ['PUT', 'GET', 'DELETE']);
  assert.ok(calls.every(c => c.auth.startsWith('AWS4-HMAC-SHA256')));
  assert.ok(calls[0].target.startsWith('https://inkverse-test.s3.us-east-1.amazonaws.com/user-1/a.png'));
});

test('HTTP: files are owner-private by default, public only when chosen, validated', async () => {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-uploads-'));
  const server = await start({ INKVERSE_UPLOAD_DIR: uploadDir });
  try {
    const alice = await register(server, 'Alice', 'alice-files@example.com');
    const bob = await register(server, 'Bob', 'bob-files@example.com');
    const svg = await request(server, '/files', { method: 'POST', cookie: alice.cookie, body: { name: 'x.svg', dataUrl: `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}` } });
    assert.equal(svg.status, 400);
    const bad = await request(server, '/files', { method: 'POST', cookie: alice.cookie, body: { name: 'x.png', dataUrl: 'data:image/png;base64,not*valid*base64' } });
    assert.equal(bad.status, 400);
    const created = await request(server, '/files', { method: 'POST', cookie: alice.cookie, body: { name: 'cover.png', dataUrl: `data:image/png;base64,${PNG_1PX}` } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const fileId = created.data.file.id;
    const own = await fetch(`${server.base}/files/${fileId}`, { headers: { Cookie: alice.cookie } });
    assert.equal(own.status, 200);
    assert.equal(detectImageMime(Buffer.from(await own.arrayBuffer())), 'image/png');
    assert.equal((await request(server, `/files/${fileId}`, { cookie: bob.cookie })).status, 404);
    // path traversal probe cannot escape the store
    assert.equal((await request(server, '/files/..%2F..%2Fstore.json', { cookie: alice.cookie })).status, 404);
    const list = await request(server, '/files', { cookie: alice.cookie });
    assert.equal(list.data.files.length, 1);
    assert.equal((await request(server, `/files/${fileId}`, { method: 'DELETE', cookie: bob.cookie })).status, 404);
    assert.equal((await request(server, `/files/${fileId}`, { method: 'DELETE', cookie: alice.cookie })).status, 200);
    assert.equal((await request(server, `/files/${fileId}`, { cookie: alice.cookie })).status, 404);
    // public files are readable by other signed-in users
    const pub = await request(server, '/files', { method: 'POST', cookie: alice.cookie, body: { name: 'pub.png', public: true, dataUrl: `data:image/png;base64,${PNG_1PX}` } });
    assert.equal(pub.status, 201);
    assert.equal((await request(server, `/files/${pub.data.file.id}`, { cookie: bob.cookie })).status, 200);
  } finally { fs.rmSync(uploadDir, { recursive: true, force: true }); }
});


/* ---------------- Phase 4: moderation, notifications, portraits, manga consistency ---------------- */

import { buildStoryboard as buildStoryboardPhase4 } from '../server/manga.js';
import { makeSeed as makeSeedPhase4 } from '../server/seed.js';

test('manga panels carry character appearance locks and dialogue attribution', () => {
  const data = makeSeedPhase4().branches[0].data;
  const kael = data.entities.find(e => e.id === 'kael');
  kael.profile = { appearance: 'scarred left hand, ash-dark coat' };
  data.chapters = [{ id: 'cx', number: 5, title: 'Gate', content: 'Kael gripped the gate. “We leave now,” Lyra said.\n\nLyra lit the lantern.' }];
  const project = buildStoryboardPhase4(data, { chapterId: 'cx', style: 'Japanese manga' });
  const dialogue = project.panels.find(p => p.speech.length);
  assert.ok(dialogue);
  assert.equal(dialogue.speech[0].speaker, 'Lyra Ashford');
  assert.ok(dialogue.characters.some(c => c.id === 'kael' && c.appearance.includes('scarred left hand')));
  assert.ok(dialogue.prompt.includes('consistent character appearance'), dialogue.prompt);
  assert.ok(project.consistencyRefs.some(c => c.id === 'kael'));
  assert.equal(dialogue.camera, 'Two-shot');
});

test('HTTP: moderation queue, notification management, portrait errors, reference images', async () => {
  const server = await start();
  const alice = await register(server, 'Alice Mod', 'alice-mod@example.com');
  const bob = await register(server, 'Bob Reader', 'bob-mod@example.com');
  const novel = await request(server, '/novels', { method: 'POST', cookie: alice.cookie, body: { title: 'Mod Story' } });
  const id = novel.data.id;
  const chapter = await request(server, `/novels/${id}/chapters`, { method: 'POST', cookie: alice.cookie, body: { title: 'One', content: 'Public words.' } });
  const chapterId = chapter.data.data.chapters[0].id;
  assert.equal((await request(server, `/novels/${id}/publication`, { method: 'PATCH', cookie: alice.cookie, body: { visibility: 'public', chapters: { [chapterId]: { published: true } } } })).status, 200);
  const comment = await request(server, `/reader/${id}/community`, { method: 'POST', cookie: bob.cookie, body: { type: 'comment', text: 'A comment worth moderating.' } });
  assert.equal(comment.status, 200);
  const community = await request(server, `/reader/${id}/community`);
  const item = community.data[0];
  assert.ok(item?.id);
  // notifications: alice notified, bob sees none of alice's
  const unread = await request(server, '/notifications?unread=1', { cookie: alice.cookie });
  assert.ok(unread.data.some(n => n.message.includes('Mod Story')));
  assert.equal((await request(server, '/notifications', { cookie: bob.cookie })).data.length, 0);
  const readAll = await request(server, '/notifications/read-all', { method: 'PATCH', cookie: alice.cookie, body: {} });
  assert.equal(readAll.status, 200);
  assert.ok(readAll.data.updated >= 1);
  assert.equal((await request(server, '/notifications?unread=1', { cookie: alice.cookie })).data.length, 0);
  const all = await request(server, '/notifications', { cookie: alice.cookie });
  const first = all.data[0];
  assert.equal((await request(server, `/notifications/${first.id}`, { method: 'DELETE', cookie: bob.cookie })).status, 404);
  assert.equal((await request(server, `/notifications/${first.id}`, { method: 'DELETE', cookie: alice.cookie })).status, 200);
  // moderation queue lifecycle
  assert.equal((await request(server, '/reader/moderation', { cookie: alice.cookie })).data.total, 0);
  assert.equal((await request(server, `/reader/${id}/report`, { method: 'POST', cookie: bob.cookie, body: { itemId: item.id } })).status, 200);
  const queue = await request(server, '/reader/moderation', { cookie: alice.cookie });
  assert.equal(queue.data.total, 1);
  assert.equal(queue.data.items[0].reports, 1);
  assert.equal((await request(server, '/reader/moderation', { cookie: bob.cookie })).data.total, 0);
  assert.equal((await request(server, `/reader/${id}/moderate/${item.id}`, { method: 'PATCH', cookie: alice.cookie, body: { hidden: true } })).status, 200);
  assert.equal((await request(server, `/reader/${id}/community`)).data.length, 0);
  assert.equal((await request(server, `/reader/${id}/moderate/${item.id}`, { method: 'PATCH', cookie: alice.cookie, body: { hidden: false } })).status, 200);
  assert.equal((await request(server, `/reader/${id}/community`)).data.length, 1);
  // character portrait without a configured provider fails honestly
  const withChar = await request(server, `/novels/${id}/entities`, { method: 'POST', cookie: alice.cookie, body: { name: 'Kael', type: 'Character' } });
  const cid = withChar.data.data.entities.at(-1).id;
  const portrait = await request(server, `/novels/${id}/characters/${cid}/portrait`, { method: 'POST', cookie: alice.cookie, body: {} });
  assert.equal(portrait.status, 503);
  assert.match(portrait.data.error, /not configured|COMFYUI|OPENAI/);
  // reference images: attach asset, list with role, sheet includes it, detach
  const assetRes = await request(server, `/novels/${id}/assets`, { method: 'POST', cookie: alice.cookie, body: { name: 'Kael ref', type: 'Reference', url: '/assets/kael.jpg', entityId: cid } });
  assert.equal(assetRes.status, 201, JSON.stringify(assetRes.data));
  const assetId = assetRes.data.data.assets.at(-1).id;
  assert.equal((await request(server, `/novels/${id}/characters/${cid}/references`, { method: 'POST', cookie: alice.cookie, body: { assetId, role: 'turnaround' } })).status, 200);
  const images = await request(server, `/novels/${id}/characters/${cid}/images`, { cookie: alice.cookie });
  assert.equal(images.data.images.length, 1);
  assert.equal(images.data.images[0].role, 'turnaround');
  const sheet = await request(server, `/novels/${id}/characters/${cid}/reference-sheet`, { cookie: alice.cookie });
  assert.equal(sheet.data.sheet.referenceImages[0].role, 'turnaround');
  assert.equal((await request(server, `/novels/${id}/characters/${cid}/references/${assetId}`, { method: 'DELETE', cookie: alice.cookie })).status, 200);
  const sheet2 = await request(server, `/novels/${id}/characters/${cid}/reference-sheet`, { cookie: alice.cookie });
  assert.equal(sheet2.data.sheet.referenceImages.length, 0);
});


/* ---------------- Phase 5: provider retry/stream/usage/connection ---------------- */

import { providerChat as chatPhase5, providerChatStream, providerConnectionTest, resetProviderStats as resetPhase5, providerUsage as usagePhase5, setUsageSink, estimateCostUsd } from '../server/providers.js';

test('provider chat records token usage, cost estimates, and fires the usage sink', async () => {
  resetPhase5();
  const seen = [];
  setUsageSink(entry => seen.push(entry));
  const fetchImpl = async () => new Response(JSON.stringify({ choices: [{ message: { content: 'Prose.' } }], usage: { prompt_tokens: 1000, completion_tokens: 500 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const env = { OPENAI_API_KEY: 'k', OPENAI_BASE_URL: 'https://api.example.test/v1', INKVERSE_AI_INPUT_COST_PER_1K: '0.01', INKVERSE_AI_OUTPUT_COST_PER_1K: '0.03' };
  const result = await chatPhase5([{ role: 'user', content: 'hi' }], { env, fetchImpl });
  assert.equal(result.candidate, 'Prose.');
  assert.deepEqual(result.usage.inputTokens, 1000);
  assert.equal(result.usage.estimatedCostUsd, 0.025);
  assert.equal(estimateCostUsd(1000, 500, env), 0.025);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].provider, 'openai');
  assert.equal(usagePhase5().openai.inputTokens, 1000);
  setUsageSink(null);
});

test('provider chat retries transient failures once by default and honors INKVERSE_AI_RETRIES=0', async () => {
  let calls = 0;
  const flaky = async () => { calls += 1; if (calls === 1) return new Response('err', { status: 500 }); return new Response(JSON.stringify({ choices: [{ message: { content: 'Recovered.' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }); };
  const env = { OPENAI_API_KEY: 'k', OPENAI_BASE_URL: 'https://api.example.test/v1' };
  const recovered = await chatPhase5([{ role: 'user', content: 'hi' }], { env, fetchImpl: flaky, sleepImpl: async () => {}, retryDelayMs: 1 });
  assert.equal(recovered.candidate, 'Recovered.');
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(chatPhase5([{ role: 'user', content: 'hi' }], { env: { ...env, INKVERSE_AI_RETRIES: '0' }, fetchImpl: flaky, sleepImpl: async () => {} }), /unavailable/);
  assert.equal(calls, 1);
});

test('streaming parses OpenAI SSE and Ollama ndjson deltas', async () => {
  const sse = 'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: [DONE]\n\n';
  const openaiFetch = async () => new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  const deltas = [];
  const openaiResult = await providerChatStream([{ role: 'user', content: 'hi' }], { env: { OPENAI_API_KEY: 'k', OPENAI_BASE_URL: 'https://api.example.test/v1' }, fetchImpl: openaiFetch, onToken: d => deltas.push(d) });
  assert.equal(openaiResult.candidate, 'Hello');
  assert.deepEqual(deltas, ['Hel', 'lo']);
  const ndjson = '{"message":{"content":"Lo"}}\n{"message":{"content":"cal"},"prompt_eval_count":10,"eval_count":4}\n';
  const ollamaFetch = async () => new Response(ndjson, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
  const ollamaResult = await providerChatStream([{ role: 'user', content: 'hi' }], { env: { INKVERSE_TEXT_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'http://localhost:11434' }, fetchImpl: ollamaFetch, onToken: () => {} });
  assert.equal(ollamaResult.candidate, 'Local');
  assert.equal(ollamaResult.usage.inputTokens, 10);
  assert.equal(ollamaResult.usage.outputTokens, 4);
});

test('provider connection test probes models and degrades gracefully offline', async () => {
  const ollamaFetch = async () => new Response(JSON.stringify({ models: [{ name: 'llama3.1' }, { name: 'mistral' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const local = await providerConnectionTest({ env: { INKVERSE_TEXT_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'http://localhost:11434', OLLAMA_MODEL: 'llama3.1' }, fetchImpl: ollamaFetch });
  assert.equal(local.text.ok, true);
  assert.equal(local.text.modelAvailable, true);
  assert.deepEqual(local.text.models, ['llama3.1', 'mistral']);
  assert.equal(local.image.ok, false);
  const none = await providerConnectionTest({ env: {}, fetchImpl: async () => { throw new Error('down'); } });
  assert.equal(none.text.provider, 'local');
  assert.equal(none.text.ok, true);
  const failing = await providerConnectionTest({ env: { OPENAI_API_KEY: 'k', OPENAI_BASE_URL: 'https://api.example.test/v1' }, fetchImpl: async () => new Response('no', { status: 503 }) });
  assert.equal(failing.text.ok, false);
});

test('HTTP: providers/test and streaming generation endpoint (local engine)', async () => {
  const server = await start();
  const alice = await register(server, 'Alice Stream', 'alice-stream@example.com');
  const tested = await request(server, '/providers/test', { method: 'POST', cookie: alice.cookie, body: {} });
  assert.equal(tested.status, 200, JSON.stringify(tested.data));
  assert.equal(tested.data.text.provider, 'local');
  assert.equal(tested.data.text.ok, true);
  assert.equal(tested.data.image.ok, false);
  const novel = await request(server, '/novels', { method: 'POST', cookie: alice.cookie, body: { title: 'Stream Story' } });
  const id = novel.data.id;
  const response = await fetch(`${server.base}/novels/${id}/generate/stream`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: alice.cookie }, body: JSON.stringify({ prompt: 'Kael entered the citadel at dawn.', mode: 'Scene Expansion' }) });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /text\/event-stream/);
  assert.equal(response.headers.get('content-encoding'), null, 'SSE must not be buffered through the compressor');
  const body = await response.text();
  assert.match(body, /event: done/);
  assert.match(body, /"provider":"local"/);
  assert.match(body, /Kael/);
  // unauthenticated streaming is rejected by the auth middleware
  const anon = await fetch(`${server.base}/novels/${id}/generate/stream`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: 'x' }) });
  assert.equal(anon.status, 401);
});


/* ---------------- Background jobs: pruning + scheduled publishing ---------------- */

import { runDueJobs } from '../server/jobs.js';

test('runDueJobs prunes expired credentials and notifies followers once per scheduled chapter', () => {
  const now = new Date('2026-12-24T12:00:00Z');
  const store = {
    saved: false,
    save() { this.saved = true; },
    data: {
      sessions: [{ hash: 'old', userId: 'u1', expires: now.getTime() - 1000 }, { hash: 'live', userId: 'u1', expires: now.getTime() + 100000 }],
      passwordResets: [{ hash: 'r1', userId: 'u1', expires: now.getTime() - 5 }],
      emailVerifications: [{ hash: 'v1', userId: 'u1', expires: now.getTime() + 5000 }],
      notifications: [],
      community: [{ id: 'f1', type: 'follow', userId: 'reader-1', authorId: 'author-1' }],
      novels: [{
        id: 'n1', title: 'Scheduled Story', ownerId: 'author-1', mainBranchId: 'main',
        publication: { visibility: 'public', chapters: { c1: { published: true, publishAt: '2026-12-24T10:00:00Z' }, c2: { published: true, publishAt: '2027-01-01T00:00:00Z' } } },
        branches: [{ id: 'main', data: { chapters: [{ id: 'c1', number: 1, title: 'Due Chapter' }, { id: 'c2', number: 2, title: 'Future Chapter' }] } }],
      }],
    },
  };
  const first = runDueJobs(store, now);
  assert.equal(first.prunedSessions, 1);
  assert.equal(first.prunedTokens, 1);
  assert.deepEqual(first.publishedDue, ['n1:c1']);
  assert.equal(first.notificationsCreated, 1);
  assert.equal(store.saved, true);
  assert.match(store.data.notifications[0].message, /Due Chapter/);
  const second = runDueJobs(store, now);
  assert.equal(second.notificationsCreated, 0);
  assert.deepEqual(second.publishedDue, []);
});

test.after(async () => {
  for (const server of servers) {
    if (server.child.exitCode === null && server.child.signalCode === null) { server.child.kill(); await new Promise(resolve => server.child.once('exit', resolve)); }
    fs.rmSync(server.directory, { recursive: true, force: true });
  }
});

/* ---------------- Phase 2: PostgreSQL mirror + backup/restore ---------------- */

import { listMigrations, syncRelationalMirror, backupToFile, restoreFromFile } from '../server/postgres.js';
import { makeNovel } from '../server/seed.js';

class FakePool {
  constructor({ failOn = null, doc = null } = {}) { this.queries = []; this.failOn = failOn; this.doc = doc; this.applied = new Set(); }
  async query(text, params = []) {
    this.queries.push({ text: String(text), params });
    if (this.failOn && String(text).includes(this.failOn)) throw new Error('simulated failure');
    if (String(text).startsWith('SELECT version FROM inkverse_migrations')) return { rows: [...this.applied].map(version => ({ version })) };
    if (String(text).startsWith('INSERT INTO inkverse_migrations')) { this.applied.add(params[0]); return { rows: [] }; }
    if (String(text).startsWith('SELECT data')) return { rows: this.doc ? [{ data: this.doc, schema_version: this.doc.schemaVersion || 4, updated_at: null }] : [] };
    return { rows: [] };
  }
  async connect() { const pool = this; return { query: (t, p) => pool.query(t, p), release() {} }; }
  async end() {}
}

function mirrorFixture() {
  const novel = makeNovel('Mirror Story', 'Fantasy');
  novel.ownerId = 'user-1';
  const branch = novel.branches[0];
  branch.data.entities.push({ id: 'c1', name: 'Kael', type: 'Character' });
  branch.data.chapters.push({ id: 'ch1', number: 1, title: 'One', status: 'Draft', revision: 2, content: 'Words.' });
  return {
    schemaVersion: 4, novels: [novel],
    accounts: [], community: [{ id: 'cm1', novelId: novel.id, userId: 'user-2', authorId: 'user-1', type: 'comment', text: 'Nice', hidden: false, created: '2026-12-24T00:00:00Z' }],
    notifications: [{ id: 'n1', userId: 'user-1', message: 'Hello', read: false, created: '2026-12-24T00:00:00Z' }],
    reading: [{ userId: 'user-2', novelId: novel.id, chapterId: 'ch1', progress: 40, bookmarked: true }],
    files: [{ id: 'f1', ownerId: 'user-1', name: 'cover.png', mime: 'image/png', size: 123, storageKey: 'user-1/f1.png', public: false, created: '2026-12-24T00:00:00Z' }],
  };
}

test('migration 003 normalizes branches/chapters/characters/comments/notifications/files with FKs', () => {
  const migrations = listMigrations();
  assert.deepEqual(migrations.map(m => m.version), ['001_core', '002_indexes', '003_normalize', '004_intelligence', '005_phase2', '006_phase3', '007_foundation', '008_writing_studio', '009_world_intelligence', '010_image_studio', '011_file_objects']);
  const sql = migrations[2].sql;
  for (const table of ['branches', 'chapters', 'characters', 'comments', 'notifications', 'files']) assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`));
  assert.match(sql, /REFERENCES novels\(id\) ON DELETE CASCADE/);
});

test('relational mirror sync writes all tables in one transaction', async () => {
  const pool = new FakePool();
  const data = mirrorFixture();
  await syncRelationalMirror(pool, data);
  const texts = pool.queries.map(q => q.text);
  assert.equal(texts[0], 'BEGIN');
  assert.equal(texts.at(-1), 'COMMIT');
  for (const marker of ['INSERT INTO novels', 'INSERT INTO branches', 'INSERT INTO chapters', 'INSERT INTO characters', 'INSERT INTO comments', 'INSERT INTO notifications', 'INSERT INTO reading_progress', 'INSERT INTO files']) {
    assert.ok(texts.some(t => t.includes(marker)), marker);
  }
});

test('relational mirror rolls back on failure', async () => {
  const pool = new FakePool({ failOn: 'INSERT INTO chapters' });
  await assert.rejects(syncRelationalMirror(pool, mirrorFixture()), /simulated failure/);
  const texts = pool.queries.map(q => q.text);
  assert.ok(texts.includes('ROLLBACK'));
  assert.ok(!texts.includes('COMMIT'));
});

test('backup and restore round-trip through the Postgres document', async () => {
  const data = mirrorFixture();
  const source = new FakePool({ doc: data });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-backup-'));
  const target = path.join(dir, 'backup.json');
  try {
    const backed = await backupToFile(source, target);
    assert.equal(backed.novels, 1);
    const manifest = JSON.parse(fs.readFileSync(target, 'utf8'));
    assert.equal(manifest.kind, 'inkverse-backup');
    assert.equal(manifest.data.novels[0].title, 'Mirror Story');
    const dest = new FakePool();
    const restored = await restoreFromFile(dest, target);
    assert.equal(restored.novels, 1);
    assert.ok(dest.queries.some(q => q.text.includes('INSERT INTO inkverse_store')));
    assert.ok(dest.queries.some(q => q.text.includes('INSERT INTO chapters')));
    await assert.rejects(restoreFromFile(dest, path.join(dir, 'missing.json')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
