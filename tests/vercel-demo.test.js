/*
 * Hobby demo contract: a Vercel deployment with no database/auth must still
 * serve the labelled demo, and its snapshot endpoint must expose stories only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-demo-'));
for (const name of ['DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_PRISMA_URL', 'POSTGRES_URL_NON_POOLING', 'INKVERSE_DATABASE_URL', 'INKVERSE_AUTH_MODE', 'INKVERSE_API_TOKEN', 'INKVERSE_PROJECT_TOKENS', 'INKVERSE_REQUIRE_AUTH', 'INKVERSE_DEMO_MODE', 'INKVERSE_ALLOW_EPHEMERAL', 'INKVERSE_ALLOW_EPHEMERAL_STORAGE']) delete process.env[name];
process.env.VERCEL = '1';
process.env.NODE_ENV = 'production';
process.env.INKVERSE_DATA_FILE = path.join(directory, 'store.json');
process.env.INKVERSE_UPLOAD_DIR = path.join(directory, 'uploads');
process.env.INKVERSE_JOBS = 'off';
process.env.INKVERSE_LOG_FORMAT = 'text';

const { default: handler } = await import('../api/index.js');
const server = http.createServer(handler);
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

const call = async (route, options) => {
  const response = await fetch(`${base}${route}`, options);
  return { status: response.status, body: await response.json() };
};

test('demo health, account status and workspace are available without configuration', async () => {
  const health = await call('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.mode, 'demo');
  assert.equal(health.body.demo, true);
  const ready = await call('/api/health/ready');
  assert.equal(ready.status, 200);
  assert.equal(ready.body.checks.mode, 'demo');
  const account = await call('/api/account/status');
  assert.equal(account.status, 200);
  assert.equal(account.body.enabled, false);
  const novels = await call('/api/novels');
  assert.equal(novels.status, 200);
  assert.ok(Array.isArray(novels.body));
});

test('demo snapshot exposes stories only and can be restored', async () => {
  const exported = await call('/api/demo/export');
  assert.equal(exported.status, 200);
  assert.deepEqual(Object.keys(exported.body).sort(), ['mode', 'novels', 'savedAt']);
  assert.ok(exported.body.novels.length > 0);
  assert.equal(JSON.stringify(exported.body).includes('"accounts"'), false);
  assert.equal(JSON.stringify(exported.body).includes('"sessions"'), false);

  const changed = structuredClone(exported.body.novels);
  changed[0].title = `${changed[0].title} (browser demo)`;
  const imported = await call('/api/demo/import', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ novels: changed }),
  });
  assert.equal(imported.status, 200);
  assert.equal(imported.body.ok, true);
  const restored = await call('/api/demo/export');
  assert.equal(restored.body.novels.find(novel => novel.id === changed[0].id).title, changed[0].title);
});

test('demo snapshot rejects malformed documents', async () => {
  const invalid = await call('/api/demo/import', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ novels: [{ id: 'x' }] }),
  });
  assert.equal(invalid.status, 400);
});
