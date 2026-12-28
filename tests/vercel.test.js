/*
 * Vercel deployment contract tests.
 *
 * These verify the routing/path restoration, the deployment configuration and
 * that the exported Express app can serve API requests through the Vercel
 * handler without starting a second HTTP listener. They deliberately run the
 * handler with an explicit ephemeral test store; production readiness is
 * separately gated by DATABASE_URL, auth and storage checks.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { deploymentChecks, prepareVercelEnvironment, restoreApiUrl } from '../server/vercel.js';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-vercel-'));
process.env.VERCEL = '1';
process.env.NODE_ENV = 'production';
process.env.INKVERSE_ALLOW_EPHEMERAL = 'true';
process.env.INKVERSE_ALLOW_EPHEMERAL_STORAGE = 'true';
process.env.INKVERSE_AUTH_MODE = 'accounts';
process.env.INKVERSE_JOURNAL_KEY = 'a'.repeat(64);
process.env.INKVERSE_DATA_FILE = path.join(directory, 'store.json');
process.env.INKVERSE_UPLOAD_DIR = path.join(directory, 'uploads');
process.env.INKVERSE_JOBS = 'off';
process.env.INKVERSE_LOG_FORMAT = 'text';

test('Vercel config routes all API paths to one function and keeps SPA fallback', () => {
  const config = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(config.buildCommand, 'npm run build');
  assert.equal(config.outputDirectory, 'dist');
  assert.equal(config.functions['api/index.js'].includeFiles, '{content/**,server/db/migrations/**}');
  assert.equal(config.rewrites[0].source, '/api/:path*');
  assert.equal(config.rewrites[0].destination, '/api?__path=:path*');
  assert.equal(config.rewrites.at(-1).destination, '/index.html');
  assert.ok(Object.keys(config.functions).every(key => !key.includes('[')), 'function patterns must not use glob brackets');
  assert.equal(config.crons[0].path, '/api/cron/jobs');
});

test('restoreApiUrl rebuilds encoded and plain Vercel rewrite paths', () => {
  const plain = { url: '/api?__path=reader&page=2' };
  assert.equal(restoreApiUrl(plain), '/api/reader?page=2');
  const encoded = { url: '/api?__path=novels%2Fabc%2Fchapters&page=1' };
  assert.equal(restoreApiUrl(encoded), '/api/novels/abc/chapters?page=1');
  const direct = { url: '/api/health?x=1' };
  assert.equal(restoreApiUrl(direct), '/api/health?x=1');
  const functionPath = { url: '/api/index?x=1' };
  assert.equal(restoreApiUrl(functionPath), '/api?x=1');
});

test('restoreApiUrl rejects traversal and non-API escapes', () => {
  for (const url of [
    '/api?__path=../data/store.json',
    '/api?__path=..%2Fdata%2Fstore.json',
    '/api?__path=%2e%2e%2Fdata',
    '/api?__path=%2e%2e/data',
    '/api?__path=%00',
    '/api?__path=%252e%252e%252fdata',
    '/api?__path=..\\data',
    '/api?__path=%5c..%5cdata',
    '/api?__path=<script>',
    '/totally/not/api',
  ]) assert.throws(() => restoreApiUrl({ url }), /Invalid API path/);
});

test('deploymentChecks names missing configuration without exposing values', () => {
  const result = deploymentChecks({});
  assert.equal(result.ok, false);
  assert.ok(result.missing.some(item => item.includes('DATABASE_URL')));
  assert.ok(result.missing.some(item => item.includes('INKVERSE_AUTH_MODE')));
  assert.ok(result.missing.some(item => item.includes('INKVERSE_JOURNAL_KEY')));
  assert.equal(JSON.stringify(result).includes('postgres://'), false);
  const configured = deploymentChecks({
    DATABASE_URL: 'postgres://user:pass@example/db',
    INKVERSE_AUTH_MODE: 'accounts',
    INKVERSE_JOURNAL_KEY: 'a'.repeat(64),
    INKVERSE_STORAGE_PROVIDER: 'postgres',
  });
  assert.equal(configured.ok, true);
  assert.equal(configured.checks.database, 'configured');
  assert.equal(JSON.stringify(configured).includes('postgres://'), false);
  const auto = deploymentChecks({
    POSTGRES_URL: 'postgres://user:pass@example/db',
    INKVERSE_AUTH_MODE: 'accounts',
    INKVERSE_JOURNAL_KEY: 'a'.repeat(64),
    INKVERSE_STORAGE_PROVIDER: 'auto',
  });
  assert.equal(auto.ok, true);
  assert.equal(auto.checks.storage, 'postgres');
});

test('Hobby deployments without persistence are explicitly classified as demo', () => {
  const demo = deploymentChecks({ VERCEL: '1' });
  assert.equal(demo.ok, true);
  assert.equal(demo.mode, 'demo');
  assert.equal(demo.demo, true);
  assert.deepEqual(demo.missing, []);
  assert.match(JSON.stringify(demo), /not cloud persistence/i);

  const optedOut = deploymentChecks({ VERCEL: '1', INKVERSE_DEMO_MODE: 'false' });
  assert.equal(optedOut.ok, false);
  assert.ok(optedOut.missing.some(item => item.includes('DATABASE_URL')));

  const databaseWithoutAuth = deploymentChecks({ VERCEL: '1', DATABASE_URL: 'postgres://user:pass@example/db' });
  assert.equal(databaseWithoutAuth.ok, false);
  assert.ok(databaseWithoutAuth.missing.some(item => item.includes('INKVERSE_AUTH_MODE')));
});

test('prepareVercelEnvironment uses /tmp, disables jobs and trusts the Vercel proxy', () => {
  const env = {};
  prepareVercelEnvironment(env);
  assert.equal(env.NODE_ENV, 'production');
  assert.match(env.INKVERSE_DATA_FILE, /temp|tmp/i);
  assert.match(env.INKVERSE_UPLOAD_DIR, /temp|tmp/i);
  assert.equal(env.INKVERSE_JOBS, 'off');
  assert.equal(env.INKVERSE_TRUST_PROXY, '1');
});

test('Vercel handler serves the existing API without listening on import', async (t) => {
  const { default: handler } = await import('../api/index.js');
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const health = await fetch(`${base}/api/health`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).ok, true);
  const ready = await fetch(`${base}/api/health/ready`);
  assert.equal(ready.status, 200);
  const marker = await fetch(`${base}/api?__path=options`);
  assert.equal(marker.status, 200);
  assert.ok((await marker.json()).entityTypes.length > 0);
  const blocked = await fetch(`${base}/api/novels`);
  assert.equal(blocked.status, 401);
  const traversal = await fetch(`${base}/api?__path=..%2Fdata%2Fstore.json`);
  assert.equal(traversal.status, 400);
});

test('PostgreSQL-backed object storage persists bytes and enforces key safety', { timeout: 180000 }, async (t) => {
  let PGlite;
  try { ({ PGlite } = await import('@electric-sql/pglite')); } catch { t.skip('@electric-sql/pglite not installed'); return; }
  const db = new PGlite();
  t.after(() => db.close());
  const query = async (text, params) => {
    if (params && params.length) return db.query(text, params);
    const stripped = text.replace(/--[^\n]*/g, '');
    if (stripped.split(';').map(s => s.trim()).filter(Boolean).length > 1) { await db.exec(text); return { rows: [] }; }
    return db.query(text);
  };
  const pool = { query, connect: async () => ({ query, release() {} }), end: () => db.close() };
  const { runMigrations } = await import('../server/postgres.js');
  await runMigrations(pool);
  const { createStorage } = await import('../server/storage.js');
  const storage = createStorage({ VERCEL: '1', INKVERSE_STORAGE_PROVIDER: 'postgres', DATABASE_URL: 'postgres://example' }, { pool });
  assert.equal(storage.provider, 'postgres');
  const bytes = Buffer.from('inkverse-object-storage', 'utf8');
  await storage.put('account/one.bin', bytes);
  assert.deepEqual(await storage.get('account/one.bin'), bytes);
  assert.equal(await storage.exists('account/one.bin'), true);
  await storage.delete('account/one.bin');
  assert.equal(await storage.exists('account/one.bin'), false);
  await assert.rejects(() => storage.put('../escape.bin', bytes), /Invalid storage key/);
});

test('serverless persistence middleware flushes before responding and surfaces failures', async (t) => {
  const express = (await import('express')).default;
  const { persistenceMiddleware } = await import('../server/runtime.js');
  const events = [];
  const store = { postgres: {}, flushPostgres: async () => { await new Promise(r => setTimeout(r, 30)); events.push('flush'); } };
  const app = express();
  app.use(persistenceMiddleware(store));
  app.get('/ok', (_req, res) => { events.push('handler'); res.status(201).json({ ok: true }); });
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}/ok`);
  assert.equal(response.status, 201);
  assert.deepEqual(events, ['handler', 'flush']);

  const failing = { postgres: {}, flushPostgres: async () => { throw new Error('database unavailable'); } };
  const app2 = express();
  app2.use(persistenceMiddleware(failing));
  app2.get('/write', (_req, res) => res.status(201).json({ saved: true }));
  const server2 = http.createServer(app2);
  await new Promise(resolve => server2.listen(0, '127.0.0.1', resolve));
  t.after(() => server2.close());
  const response2 = await fetch(`http://127.0.0.1:${server2.address().port}/write`);
  assert.equal(response2.status, 503);
  assert.equal((await response2.json()).code, 'persistence_unavailable');
});
test('cron handler requires CRON_SECRET and flushes job state', async (t) => {
  const express = (await import('express')).default;
  const { cronJobsHandler } = await import('../server/runtime.js');
  const previous = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  const store = { flushed: 0, data: {}, async flushPostgres() { this.flushed += 1; } };
  const app = express();
  app.get('/cron', cronJobsHandler(store, () => ({ prunedSessions: 2 })));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); if (previous === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = previous; });
  const base = `http://127.0.0.1:${server.address().port}/cron`;
  assert.equal((await fetch(base)).status, 503);
  process.env.CRON_SECRET = 'cron-test-secret';
  assert.equal((await fetch(base, { headers: { Authorization: 'Bearer wrong' } })).status, 401);
  const ok = await fetch(base, { headers: { Authorization: 'Bearer cron-test-secret' } });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).prunedSessions, 2);
  assert.equal(store.flushed, 1);
});
