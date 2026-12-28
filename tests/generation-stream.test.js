/*
 * The original /novels/:id/generate/stream route ignored client disconnects and
 * forwarded raw Error.message values to the browser. This test uses a real
 * streaming provider and aborts mid-response, then checks a handler error is
 * reduced to the generic sanitised payload.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { makeSeed } from '../server/seed.js';

const servers = [];
const providers = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const freePort = () => new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });

async function startProvider() {
  const state = { closed: 0, finished: false };
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) { res.writeHead(404); res.end('{}'); return; }
    for await (const _chunk of req) { /* drain */ }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.on('close', () => { if (!state.finished) state.closed += 1; });
    for (const chunk of ['The door ', 'opened ', 'onto rain.']) {
      if (res.destroyed) return;
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`);
      await sleep(120);
    }
    state.finished = true;
    res.write('data: [DONE]\n\n');
    res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  providers.push(server);
  return { server, state, base: `http://127.0.0.1:${server.address().port}/v1` };
}

async function start(provider) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-stream-'));
  const file = path.join(directory, 'store.json');
  const valid = makeSeed();
  const malformed = makeSeed();
  malformed.id = 'broken-stream-story';
  malformed.branches[0].data = {};
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 11, novels: [valid, malformed] }));
  const port = await freePort();
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: file,
      INKVERSE_AUTH_MODE: 'local', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '',
      OPENAI_API_KEY: 'stream-secret-marker', OPENAI_BASE_URL: provider.base,
      INKVERSE_TEXT_PROVIDER: 'openai', INKVERSE_JOBS: 'off',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; }); child.stderr.on('data', chunk => { logs += chunk; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server did not start: ${logs}`)), 15000);
    child.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${logs}`)); });
  });
  const server = { child, directory, file, logs: () => logs, base: `http://127.0.0.1:${port}/api` };
  servers.push(server);
  return server;
}

test.after(async () => {
  for (const server of servers) {
    if (server.child.exitCode === null && server.child.signalCode === null) {
      server.child.kill();
      await new Promise(resolve => server.child.once('exit', resolve));
    }
    fs.rmSync(server.directory, { recursive: true, force: true });
  }
  for (const provider of providers) if (provider.listening) await new Promise(resolve => provider.close(resolve));
});

test('stream generation cancels the provider on disconnect and never sends raw error text', { timeout: 120000 }, async () => {
  const provider = await startProvider();
  const server = await start(provider);
  const controller = new AbortController();
  const response = await fetch(`${server.base}/novels/${makeSeed().id}/generate/stream`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'A slow streamed scene' }), signal: controller.signal,
  });
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  while (!text.includes('event: token')) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  assert.match(text, /event: token/);
  controller.abort();
  await reader.cancel().catch(() => {});
  await sleep(350);
  assert.ok(provider.state.closed >= 1, 'aborting the browser request aborts the upstream provider request');

  const blank = await fetch(`${server.base}/novels/broken-stream-story/generate/stream`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: 'A valid prompt for a broken story' }),
  });
  assert.equal(blank.status, 200);
  const payload = await blank.text();
  assert.match(payload, /event: error/);
  assert.doesNotMatch(payload, /Add a rough scene idea|stream-secret-marker|provider-secret/);
  assert.match(payload, /Generation failed\. Please try again\./);
});
