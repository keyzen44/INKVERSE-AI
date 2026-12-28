import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { makeSeed } from '../server/seed.js';
import { characterReply, generateNarrative } from '../server/engine.js';
import { AI_ROUTE_PATTERNS, isAiRoute, safeError, securityConfig } from '../server/security.js';

const freePort = () => new Promise(resolve => { const server = net.createServer(); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });
const servers = [];
const providers = [];
process.env.OPENAI_API_KEY = '';
async function start(env = {}, data) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-security-'));
  const file = path.join(directory, 'store.json');
  if (data) fs.writeFileSync(file, JSON.stringify(data));
  const port = await freePort();
  const child = spawn(process.execPath, ['server/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), NODE_ENV: 'production', OPENAI_API_KEY: '', INKVERSE_DATA_FILE: file, INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', INKVERSE_REQUIRE_AUTH: '', INKVERSE_PUBLIC: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; }); child.stderr.on('data', chunk => { logs += chunk; });
  await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`Server did not start: ${logs}`)), 10000); const ready = chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } }; child.stdout.on('data', ready); child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${logs}`)); }); });
  const instance = { child, directory, file, port, base: `http://127.0.0.1:${port}/api`, logs: () => logs };
  servers.push(instance); return instance;
}
const request = async (server, url, { method = 'GET', token, body, raw, headers = {} } = {}) => { const response = await fetch(`${server.base}${url}`, { method, headers: { ...(body !== undefined || raw !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined }); const text = await response.text(); let data; try { data = JSON.parse(text); } catch { data = text; } return { status: response.status, data, headers: response.headers }; };
const story = id => ({ ...makeSeed(), id, title: id === 'private-two' ? 'Private two' : 'Private one' });
const data = { novels: [story('private-one'), story('private-two')] };

test('authentication protects projects and sensitive operations without exposing tokens', async () => {
  const server = await start({ INKVERSE_API_TOKEN: 'workspace-admin', INKVERSE_PROJECT_TOKENS: JSON.stringify({ 'private-one': 'project-one-token', 'private-two': ['project-two-token'] }) }, data);
  assert.equal((await request(server, '/health')).status, 200);
  assert.equal((await request(server, '/options')).status, 200);
  assert.equal((await request(server, '/novels')).status, 401);
  assert.equal((await request(server, '/novels', { token: 'wrong' })).status, 401);
  const list = await request(server, '/novels', { token: 'project-one-token' });
  assert.deepEqual(list.data.map(n => n.id), ['private-one']);
  assert.equal((await request(server, '/novels/private-two', { token: 'project-one-token' })).status, 404);
  assert.equal((await request(server, '/novels/private-two/export', { token: 'project-one-token' })).status, 404);
  assert.equal((await request(server, '/novels/private-two/entities', { method: 'POST', token: 'project-one-token', body: { name: 'Intruder', type: 'Location' } })).status, 404);
  assert.equal((await request(server, '/novels', { method: 'POST', token: 'project-one-token', body: { title: 'Not allowed' } })).status, 403);
  assert.equal((await request(server, '/novels', { token: 'workspace-admin' })).data.length, 2);
  const created = await request(server, '/novels', { method: 'POST', token: 'workspace-admin', body: { title: 'Admin story' } });
  assert.equal(created.status, 201); assert.notEqual(created.data.id, 'private-one');
  assert.equal((await request(server, '/novels/private-one/export', { token: 'project-one-token' })).status, 200);
  const forbidden = await request(server, '/novels/private-one/entities', { method: 'POST', token: 'project-one-token', headers: { Origin: 'https://attacker.example' }, body: { name: 'Intruder', type: 'Location' } });
  assert.equal(forbidden.status, 403);
  assert.ok(!JSON.stringify(forbidden.data).includes('project-one-token'));
});

test('all write families reject malformed values and cross-branch references atomically', async () => {
  const server = await start({}, data);
  const prefix = '/novels/private-one';
  const before = (await request(server, prefix)).data;
  const invalid = [
    ['POST', '/novels', []], ['POST', '/novels', { title: {} }], ['PATCH', prefix, { genre: [] }],
    ['POST', `${prefix}/entities`, { name: 4, type: 'Character' }], ['POST', `${prefix}/entities`, { name: 'Bad', type: 'Unknown' }],
    ['PATCH', `${prefix}/entities/kael`, { x: '4' }], ['PATCH', `${prefix}/entities/kael`, { y: -1 }], ['PATCH', `${prefix}/entities/kael`, { state: { confidence: 101 } }],
    ['POST', `${prefix}/relationships`, { from: 'kael', to: 'kael', label: 'Self' }], ['POST', `${prefix}/relationships`, { from: 'kael', to: 'missing', label: 'Bad' }], ['PATCH', `${prefix}/relationships/r1`, { status: 'invalid' }],
    ['POST', `${prefix}/characters/kael/state`, { chapter: -1, state: {} }], ['POST', `${prefix}/characters/crown/state`, { chapter: 1, state: {} }],
    ['POST', `${prefix}/secrets`, { title: 'Bad', plannedChapter: '2' }], ['PATCH', `${prefix}/secrets/secret-brother`, { knowledgeMap: { missing: 'Knows' } }], ['PATCH', `${prefix}/secrets/secret-brother`, { knowledgeMap: { kael: 'Invalid' } }], ['PATCH', `${prefix}/secrets/secret-brother`, { characterId: 'kael' }],
    ['POST', `${prefix}/chapters`, { title: 'Bad', number: 1 }], ['PATCH', `${prefix}/chapters/ch1`, { status: 'invalid' }],
    ['POST', `${prefix}/generate`, { prompt: '' }], ['POST', `${prefix}/generate`, { prompt: 'A scene', controls: { dialogueDensity: '90' } }], ['POST', `${prefix}/chat`, { characterId: 'crown', message: 'Hello' }], ['POST', `${prefix}/chat`, { characterId: 'kael', message: 'Hello', mode: 'Invalid' }],
    ['POST', `${prefix}/branches`, { name: 'Bad', forkChapter: 99 }], ['POST', `${prefix}/branches/branch-late/merge`, { targetId: 'missing', ideas: ['x'] }], ['POST', `${prefix}/branches/branch-late/merge`, { targetId: 'main', ideas: 'x' }],
    ['POST', `${prefix}/events`, { title: 'Bad', entityIds: ['missing'] }], ['PATCH', `${prefix}/events/t1`, { entityIds: 'kael' }], ['POST', `${prefix}/conflicts/fake/resolve`, {}],
    ['POST', `${prefix}/assets`, { name: 'Bad', url: 'javascript:alert(1)' }], ['POST', `${prefix}/assets`, { name: 'Bad', url: 'data:image/svg+xml;base64,PHN2Zz4=' }], ['POST', `${prefix}/assets`, { name: 'Bad', url: '/assets/../index.html' }], ['PATCH', `${prefix}/assets/a1`, { entityId: 'missing' }],
  ];
  for (const [method, url, body] of invalid) { const result = await request(server, url, { method, body }); assert.ok([400, 404, 409].includes(result.status), `${method} ${url}: ${result.status} ${JSON.stringify(result.data)}`); }
  assert.equal((await request(server, `${prefix}/entities/%2Fbad`, { method: 'PATCH', body: { name: 'Bad' } })).status, 400);
  assert.equal((await request(server, `${prefix}?branchId=missing`)).status, 404);
  assert.equal((await request(server, `${prefix}/compare?left=main&right=main`)).status, 400);
  const malformed = await request(server, `${prefix}/entities`, { method: 'POST', raw: '{"name":"private-marker",' });
  assert.equal(malformed.status, 400); assert.ok(!JSON.stringify(malformed.data).includes('private-marker'));
  const oversized = await request(server, `${prefix}/entities`, { method: 'POST', raw: JSON.stringify({ name: 'x'.repeat(3 * 1024 * 1024) }) });
  assert.equal(oversized.status, 413); assert.equal(oversized.data.error, 'Request body is too large.');
  assert.equal((await request(server, '/not-a-route')).status, 404);
  const after = (await request(server, prefix)).data;
  assert.deepEqual(after.data, before.data);
});

test('AI rate limits, duplicate protection, concurrency, timeout and provider-key redaction', async () => {
  let requests = 0; let delay = 120; let reply = 'A safe provider draft.'; let received; const firstReceived = new Promise(resolve => { received = resolve; });
  const provider = http.createServer((req, res) => { requests++; let raw = ''; req.on('data', chunk => { raw += chunk; }); req.on('end', () => { received(); setTimeout(() => { if (res.destroyed) return; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { content: reply } }] })); }, delay); }); });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve)); providers.push(provider);
  const providerPort = provider.address().port;
  const server = await start({ OPENAI_API_KEY: 'provider-secret-marker', OPENAI_BASE_URL: `http://127.0.0.1:${providerPort}/v1`, INKVERSE_AI_RATE_LIMIT: '4', INKVERSE_AI_CONCURRENCY: '1', INKVERSE_AI_DEDUP_MS: '500', INKVERSE_AI_TIMEOUT_MS: '350' }, data);
  const endpoint = '/novels/private-one/generate';
  const first = request(server, endpoint, { method: 'POST', body: { prompt: 'A distinct safe scene' } });
  await firstReceived;
  assert.equal((await request(server, endpoint, { method: 'POST', body: { prompt: 'A distinct safe scene' } })).status, 409);
  assert.equal((await request(server, endpoint, { method: 'POST', body: { prompt: 'A different safe scene' } })).status, 429);
  assert.equal((await first).status, 200);
  reply = 'provider-secret-marker';
  await new Promise(resolve => setTimeout(resolve, 520));
  const redacted = await request(server, endpoint, { method: 'POST', body: { prompt: 'A distinct safe scene' } });
  assert.equal(redacted.status, 200); assert.equal(redacted.data.provider, 'local'); assert.ok(!JSON.stringify(redacted.data).includes('provider-secret-marker'));
  delay = 800;
  const timed = await request(server, endpoint, { method: 'POST', body: { prompt: 'A timeout scene' } });
  assert.equal(timed.status, 200); assert.equal(timed.data.provider, 'local');
  const limited = await request(server, endpoint, { method: 'POST', body: { prompt: 'A fourth scene' } });
  assert.equal(limited.status, 200);
  const over = await request(server, endpoint, { method: 'POST', body: { prompt: 'A fifth scene' } });
  assert.equal(over.status, 429); assert.ok(over.headers.get('retry-after'));
  assert.ok(requests >= 4); assert.ok(!server.logs().includes('provider-secret-marker'));
  await new Promise(resolve => provider.close(resolve));
});

test('production errors are generic and public mode fails closed without credentials', () => {
  assert.throws(() => securityConfig({ INKVERSE_PUBLIC: 'true' }), /needs INKVERSE_API_TOKEN/);
  assert.throws(() => securityConfig({ INKVERSE_REQUIRE_AUTH: 'true' }), /needs INKVERSE_API_TOKEN/);
  const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.value = value; return this; } };
  const original = console.error; let logged = ''; console.error = (...args) => { logged = args.join(' '); };
  try { safeError(Object.assign(new Error('provider-secret-marker /private/path'), { status: 500 }), {}, response, () => {}); } finally { console.error = original; }
  assert.equal(response.statusCode, 500); assert.deepEqual(response.value, { error: 'Something went wrong. Please try again.' }); assert.ok(!JSON.stringify(response.value).includes('provider-secret-marker')); assert.ok(!logged.includes('provider-secret-marker'));
});

test('generation and roleplay do not disclose unknown facts to a character', async () => {
  const d = makeSeed().branches[0].data;
  d.secrets.push({ id: 'vault', title: 'The hidden vault', description: 'The access code is 7319.', knowledge: { lyra: 'Does not know' }, revealedAt: {} });
  const generated = await generateNarrative(d, { prompt: 'Lyra says The hidden vault and the access code is 7319.' });
  assert.ok(!generated.draft.includes('7319')); assert.ok(!JSON.stringify(generated.plan).includes('7319')); assert.ok(!JSON.stringify(generated.plan).includes('The hidden vault'));
  const reply = await characterReply(d, 'lyra', 'Tell me about The hidden vault and the access code is 7319.');
  assert.ok(!reply.text.includes('7319')); assert.ok(!reply.text.includes('The hidden vault'));
});

test('provider requests omit unknown secret facts and reject unsafe provider output', async () => {
  const captured = [];
  const provider = http.createServer((req, res) => { let raw = ''; req.on('data', chunk => { raw += chunk; }); req.on('end', () => { captured.push(raw); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { content: 'A safe provider response.' } }] })); }); });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve)); providers.push(provider);
  const oldKey = process.env.OPENAI_API_KEY; const oldBase = process.env.OPENAI_BASE_URL;
  process.env.OPENAI_API_KEY = 'provider-secret-marker'; process.env.OPENAI_BASE_URL = `http://127.0.0.1:${provider.address().port}/v1`;
  try {
    const d = makeSeed().branches[0].data;
    d.secrets.push({ id: 'vault', title: 'The hidden vault', description: 'The access code is 7319.', knowledge: { lyra: 'Does not know' }, revealedAt: {} });
    const generated = await generateNarrative(d, { prompt: 'Lyra enters the archive and asks about The hidden vault.' });
    assert.equal(generated.provider, 'openai'); assert.ok(!captured[0].includes('The hidden vault')); assert.ok(!captured[0].includes('7319')); assert.ok(!captured[0].includes('Secretly fears she is repeating'));
    const reply = await characterReply(d, 'lyra', 'Tell me about The hidden vault and the access code is 7319.');
    assert.equal(reply.text, 'A safe provider response.'); assert.ok(!captured[1].includes('The hidden vault')); assert.ok(!captured[1].includes('7319'));
  } finally { process.env.OPENAI_API_KEY = oldKey; process.env.OPENAI_BASE_URL = oldBase; await new Promise(resolve => provider.close(resolve)); }
});

test('development server does not serve the data store over HTTP', async () => {
  const marker = 'AUDIT_SECRET_MARKER_98765';
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-dev-'));
  const file = path.join(directory, 'store.json');
  fs.writeFileSync(file, JSON.stringify({ novels: [story('dev-probe')], marker }));
  const port = await freePort();
  const child = spawn(process.execPath, ['server/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), NODE_ENV: 'development', OPENAI_API_KEY: '', INKVERSE_DATA_FILE: file, INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', INKVERSE_REQUIRE_AUTH: '', INKVERSE_PUBLIC: '', INKVERSE_JOBS: 'off' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; }); child.stderr.on('data', chunk => { logs += chunk; });
  const origin = `http://127.0.0.1:${port}`;
  try {
    // Cold Vite starts are slow on CI runners; poll health with a generous budget.
    const deadline = Date.now() + 90000;
    let up = false;
    while (Date.now() < deadline && !up) {
      try { const r = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(5000) }); up = r.ok; } catch { /* not up yet */ }
      if (!up) await new Promise(resolve => setTimeout(resolve, 500));
      if (child.exitCode !== null) break;
    }
    assert.ok(up, `development server did not become ready: ${logs.slice(-500)}`);
    const fsPath = `/${file.split(path.sep).join('/')}`;
    const viaFs = await fetch(`${origin}/@fs${fsPath}`, { signal: AbortSignal.timeout(30000) });
    const text = await viaFs.text();
    assert.ok(!text.includes(marker), `data store served over HTTP (status ${viaFs.status})`);
    // NB: assert on content, not status — in a fresh checkout there is no
    // local data/store.json and Vite's SPA fallback answers 200 HTML.
    const direct = await fetch(`${origin}/data/store.json`, { signal: AbortSignal.timeout(30000) });
    assert.ok(!(await direct.text()).includes(marker));
  } finally {
    if (child.exitCode === null) { child.kill(); await new Promise(resolve => child.once('exit', resolve)); }
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('trust proxy keys account rate limits by the forwarded client ip', async () => {
  const server = await start({ INKVERSE_AUTH_MODE: 'accounts', INKVERSE_TRUST_PROXY: '1' }, { novels: [], accounts: [], sessions: [], passwordResets: [], emailVerifications: [] });
  const registered = await request(server, '/account/register', { method: 'POST', body: { email: 'proxy-rate@example.com', name: 'Proxy Rate', password: 'correct-horse-42' } });
  assert.equal(registered.status, 201);
  assert.equal((await request(server, '/account/register', { method: 'POST', body: { email: 'proxy-other@example.com', name: 'Proxy Other', password: 'correct-horse-42' } })).status, 201);
  const login = { method: 'POST', body: { email: 'proxy-rate@example.com', password: 'wrong-password-42' } };
  let last;
  for (let i = 0; i < 31; i++) last = await request(server, '/account/login', { ...login, headers: { 'X-Forwarded-For': '203.0.113.7' } });
  assert.equal(last.status, 429);
  const other = await request(server, '/account/login', { method: 'POST', body: { email: 'proxy-other@example.com', password: 'wrong-password-42' }, headers: { 'X-Forwarded-For': '203.0.113.8' } });
  assert.equal(other.status, 401);
});

test('required email verification does not create an authenticated registration session', async () => {
  const server = await start({ INKVERSE_AUTH_MODE: 'accounts', INKVERSE_REQUIRE_VERIFIED: 'true' }, {
    novels: [], accounts: [], sessions: [], passwordResets: [], emailVerifications: [],
  });
  const registered = await request(server, '/account/register', {
    method: 'POST',
    body: { email: 'verify-before-session@example.com', name: 'Verify First', password: 'correct-horse-42' },
  });
  assert.equal(registered.status, 201);
  assert.equal(registered.data.verificationRequired, true);
  assert.equal(registered.headers.get('set-cookie'), null, 'registration must not issue a session cookie');
  assert.equal((await request(server, '/account')).data.user, null, 'unverified registration must remain unauthenticated');
  const login = await request(server, '/account/login', {
    method: 'POST',
    body: { email: 'verify-before-session@example.com', password: 'correct-horse-42' },
  });
  assert.equal(login.status, 403);
  assert.match(login.data.error, /verify your email/i);
});

test('deleting an account removes its file records and stored blobs', async () => {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-uploads-'));
  const server = await start({ INKVERSE_AUTH_MODE: 'accounts', INKVERSE_UPLOAD_DIR: uploadDir }, { novels: [], accounts: [], sessions: [], passwordResets: [], emailVerifications: [], files: [] });
  const registered = await request(server, '/account/register', { method: 'POST', body: { email: 'cleanup@example.com', name: 'Clean Up', password: 'correct-horse-42' } });
  assert.equal(registered.status, 201);
  const cookie = registered.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie?.startsWith('inkverse_session='));
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  const uploaded = await request(server, '/files', { method: 'POST', headers: { Cookie: cookie }, body: { name: 'dot.png', dataUrl: png } });
  assert.equal(uploaded.status, 201);
  const stored = JSON.parse(fs.readFileSync(server.file, 'utf8'));
  assert.equal(stored.files.length, 1);
  const blobPath = path.join(uploadDir, stored.files[0].storageKey);
  assert.ok(fs.existsSync(blobPath));
  const deleted = await request(server, '/account', { method: 'DELETE', headers: { Cookie: cookie }, body: { password: 'correct-horse-42' } });
  assert.equal(deleted.status, 200);
  assert.ok(!fs.existsSync(blobPath));
  const after = JSON.parse(fs.readFileSync(server.file, 'utf8'));
  assert.equal(after.files.length, 0);
  assert.equal(after.accounts.length, 0);
  fs.rmSync(uploadDir, { recursive: true, force: true });
});

test.after(async () => { for (const provider of providers) if (provider.listening) await new Promise(resolve => provider.close(resolve)); for (const server of servers) { if (server.child.exitCode === null && server.child.signalCode === null) { server.child.kill(); await new Promise(resolve => server.child.once('exit', resolve)); } fs.rmSync(server.directory, { recursive: true, force: true }); } });

test('production responses carry a Content-Security-Policy', async () => {
  const server = await start({}, data);
  const health = await fetch(`${server.base}/health`);
  assert.equal(health.status, 200);
  const csp = health.headers.get('content-security-policy') || '';
  assert.ok(csp.includes("default-src 'self'"), csp);
  assert.ok(csp.includes("object-src 'none'"), csp);
  assert.ok(csp.includes("img-src 'self' data: blob:"), csp);
  assert.ok(csp.includes("'wasm-unsafe-eval'"), csp);
  assert.ok(csp.includes("connect-src 'self' blob: data:"), csp);
  assert.ok(csp.includes("media-src 'self' data: blob:"), csp);
});


test('the AI gate covers every provider-calling route, including stream and module routes', { timeout: 120000 }, async () => {
  const routes = [
    '/api/novels/private-one/generate',
    '/api/novels/private-one/generate/stream',
    '/api/novels/private-one/chat',
    '/api/novels/private-one/coauthor',
    '/api/novels/private-one/suggestions',
    '/api/novels/private-one/visuals/generate',
    '/api/novels/private-one/plot/generate',
    '/api/novels/private-one/creative/critic',
    '/api/novels/private-one/creative/twists',
    '/api/novels/private-one/creative/twists/generate',
    '/api/novels/private-one/creative/endings',
    '/api/novels/private-one/creative/endings/generate',
    '/api/novels/private-one/creative/dialogue-analysis',
    '/api/novels/private-one/creative/simulations',
    '/api/novels/private-one/creative/what-if',
    '/api/novels/private-one/what-if',
    '/api/novels/private-one/plot-twists',
    '/api/novels/private-one/characters/kael/lab/psychology/generate',
    '/api/novels/private-one/characters/kael/lab/simulate',
    '/api/novels/private-one/characters/kael/portrait',
    '/api/novels/private-one/structure/generate',
    '/api/novels/private-one/rough-work/transform',
    '/api/novels/private-one/ai/tools/enhance-narration',
    '/api/novels/private-one/images/cover',
    '/api/novels/private-one/images/character',
    '/api/novels/private-one/images/scene',
    '/api/novels/private-one/images/img-1/regenerate',
    '/api/novels/private-one/images/img-1/variations',
    '/api/novels/private-one/images/img-1/background',
    '/api/novels/private-one/images/jobs/job-1/retry',
    '/api/novels/private-one/manga-studio/analyze',
    '/api/novels/private-one/manga-studio/projects',
    '/api/novels/private-one/manga-studio/projects/p1/panels/panel-1/regenerate',
    '/api/novels/private-one/manga-studio/projects/p1/panels/panel-1/illustrate',
    '/api/novels/private-one/manga/storyboard',
    '/api/journal/assistant',
    '/api/journal/j1/reflect',
    '/api/journal/j1/assist',
    '/api/ai/runtime/test',
    '/api/providers/test',
  ];
  for (const path of routes) assert.equal(isAiRoute('POST', path), true, `${path} must be guarded`);
  assert.equal(isAiRoute('POST', '/api/novels/private-one/chapters'), false);
  assert.equal(isAiRoute('GET', '/api/providers/status'), false);
  assert.ok(AI_ROUTE_PATTERNS.length >= 25, 'the exported pattern table is the source of truth');

  // Previously these routes bypassed aiGuard because the matcher only looked
  // at suffixes. Each gets a distinct forwarded client so limit=2 applies per
  // route rather than to the whole test.
  const server = await start({ INKVERSE_AI_RATE_LIMIT: '2', INKVERSE_AI_CONCURRENCY: '4', INKVERSE_AI_DEDUP_MS: '0', INKVERSE_TRUST_PROXY: '1' }, data);
  const probe = ['/novels/private-one/generate/stream', '/novels/private-one/creative/critic', '/novels/private-one/characters/kael/lab/psychology/generate', '/novels/private-one/manga-studio/analyze'];
  for (const [index, path] of probe.entries()) {
    const headers = { 'X-Forwarded-For': `198.51.100.${index + 10}` };
    const body = { prompt: 'A safe test premise', message: 'Hello', text: 'A safe test passage' };
    const first = await request(server, path, { method: 'POST', body, headers });
    const second = await request(server, path, { method: 'POST', body, headers });
    const third = await request(server, path, { method: 'POST', body, headers });
    assert.ok([200, 201, 400, 404, 409, 500, 502, 503].includes(first.status), `${path} first: ${first.status}`);
    assert.ok([200, 201, 400, 404, 409, 500, 502, 503].includes(second.status), `${path} second: ${second.status}`);
    assert.equal(third.status, 429, `${path} must be limited after two requests (got ${third.status})`);
    assert.ok(third.headers.get('retry-after'));
  }
});

test('an aborted AI request releases its concurrency slot immediately', { timeout: 120000 }, async () => {
  let received;
  const providerSawRequest = new Promise(resolve => { received = resolve; });
  const provider = http.createServer((req, res) => {
    let raw = ''; req.on('data', chunk => { raw += chunk; });
    req.on('end', () => { received(); setTimeout(() => { if (!res.destroyed) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { content: 'slow provider answer' } }] })); } }, 900); });
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  providers.push(provider);
  const server = await start({
    OPENAI_API_KEY: 'provider-secret-marker', OPENAI_BASE_URL: `http://127.0.0.1:${provider.address().port}/v1`,
    INKVERSE_AI_CONCURRENCY: '1', INKVERSE_AI_RATE_LIMIT: '20', INKVERSE_AI_DEDUP_MS: '0',
  }, data);

  const controller = new AbortController();
  const first = fetch(`${server.base}/novels/private-one/generate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'A deliberately slow scene' }), signal: controller.signal,
  }).catch(error => error);
  await providerSawRequest;
  controller.abort();
  await first;
  await new Promise(resolve => setTimeout(resolve, 100));
  const second = await request(server, '/novels/private-one/generate', { method: 'POST', body: { prompt: 'A different scene after disconnect' } });
  assert.notEqual(second.status, 429, 'the aborted request must not hold the only concurrency slot');
  assert.ok([200, 201, 500, 502, 503].includes(second.status), JSON.stringify(second.data));
});

test('successful sign-ins never consume the account throttling budget', { timeout: 120000 }, async () => {
  const server = await start({ INKVERSE_AUTH_MODE: 'accounts' }, { novels: [], accounts: [], sessions: [], passwordResets: [], emailVerifications: [] });
  const registered = await request(server, '/account/register', { method: 'POST', body: { email: 'many-logins@example.com', name: 'Many Logins', password: 'correct-horse-42' } });
  assert.equal(registered.status, 201);
  for (let index = 0; index < 35; index++) {
    const logged = await request(server, '/account/login', { method: 'POST', body: { email: 'many-logins@example.com', password: 'correct-horse-42' } });
    assert.equal(logged.status, 200, `successful login ${index + 1} was ${logged.status}`);
  }
});

test('failed logins are limited per email and per IP without punishing other accounts', { timeout: 120000 }, async () => {
  const server = await start({ INKVERSE_AUTH_MODE: 'accounts' }, { novels: [], accounts: [], sessions: [], passwordResets: [], emailVerifications: [] });
  for (const email of ['target-a@example.com', 'target-b@example.com', 'target-c@example.com']) {
    assert.equal((await request(server, '/account/register', { method: 'POST', body: { email, name: 'Target', password: 'correct-horse-42' } })).status, 201);
  }
  const wrong = email => request(server, '/account/login', { method: 'POST', body: { email, password: 'wrong-password-42' } });
  for (let index = 0; index < 10; index++) assert.equal((await wrong('target-a@example.com')).status, 401);
  assert.equal((await wrong('target-a@example.com')).status, 429, 'the email failure budget is exhausted');

  // A different account from the same IP is still usable: the IP budget is
  // separate and looser than the per-email budget.
  const other = await request(server, '/account/login', { method: 'POST', body: { email: 'target-b@example.com', password: 'correct-horse-42' } });
  assert.equal(other.status, 200, 'unrelated account is not locked out by someone else\'s failures');

  // Exhausting several email budgets eventually trips the per-IP failure cap.
  for (const email of ['target-b@example.com', 'target-c@example.com']) {
    for (let index = 0; index < 10; index++) await wrong(email);
  }
  assert.equal((await wrong('target-c@example.com')).status, 429);
  const fourth = await request(server, '/account/register', { method: 'POST', body: { email: 'target-d@example.com', name: 'Fourth', password: 'correct-horse-42' } });
  assert.equal(fourth.status, 201, 'registration has its own loose request ceiling');
  const fourthLogin = await request(server, '/account/login', { method: 'POST', body: { email: 'target-d@example.com', password: 'correct-horse-42' } });
  assert.equal(fourthLogin.status, 429, 'the per-IP failure cap also blocks a fresh account after sustained spraying');
});

test('500 diagnostics log request metadata and a stack without secrets or story text', () => {
  const secret = 'qa-provider-secret-value-1234567890';
  const originalEnv = process.env.INKVERSE_QA_SECRET;
  process.env.INKVERSE_QA_SECRET = secret;
  const response = {
    statusCode: 200, headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.value = value; return this; },
  };
  const error = new Error(`private manuscript sentence ${secret} /private/path`);
  error.stack = `Error: private manuscript sentence ${secret} /private/path\n    at handler (/app/server/index.js:123:45)`;
  const original = console.error;
  let logged = '';
  console.error = (...args) => { logged = args.join(' '); };
  try {
    safeError(error, { method: 'POST', path: '/api/novels/private-one/generate', inkverseRequestId: 'req-qa-123' }, response, () => {});
  } finally {
    console.error = original;
    if (originalEnv === undefined) delete process.env.INKVERSE_QA_SECRET; else process.env.INKVERSE_QA_SECRET = originalEnv;
  }
  assert.equal(response.statusCode, 500);
  assert.deepEqual(response.value, { error: 'Something went wrong. Please try again.' });
  assert.equal(response.headers['X-Request-ID'], 'req-qa-123');
  assert.match(logged, /req-qa-123/);
  assert.match(logged, /POST \/api\/novels\/private-one\/generate/);
  assert.match(logged, /at handler/);
  assert.ok(!logged.includes(secret), 'provider secret is redacted');
  assert.ok(!logged.includes('private manuscript sentence'), 'story/error text is not logged');
});

test('workspace-wide AI usage is visible only to an administrator', { timeout: 120000 }, async () => {
  const server = await start({ INKVERSE_AUTH_MODE: 'accounts', INKVERSE_API_TOKEN: 'qa-admin-token' }, {
    novels: [], accounts: [], sessions: [], passwordResets: [], emailVerifications: [],
    aiUsage: { openai: { requests: 11, inputTokens: 100, outputTokens: 50, estimatedCostUsd: 0.42 } },
    aiUsageByUser: { 'user-qa': { requests: 2, inputTokens: 5, outputTokens: 3, estimatedCostUsd: 0.01 } },
  });
  const registered = await request(server, '/account/register', { method: 'POST', body: { email: 'usage-reader@example.com', name: 'Usage Reader', password: 'correct-horse-42' } });
  assert.equal(registered.status, 201);
  const cookie = registered.headers.get('set-cookie')?.split(';')[0];
  const member = await request(server, '/providers/status', { headers: { Cookie: cookie } });
  assert.equal(member.status, 200);
  assert.equal(member.data.persistedUsage, undefined, 'a signed-in reader never receives workspace spend');
  assert.equal(member.data.yourUsage, null, 'per-user usage remains available');
  const admin = await request(server, '/providers/status', { headers: { Cookie: cookie }, token: 'qa-admin-token' });
  assert.equal(admin.status, 200);
  assert.equal(admin.data.persistedUsage.openai.requests, 11, 'an administrator still receives the operator view');
  assert.equal(admin.data.persistedUsage.openai.estimatedCostUsd, 0.42);
});
