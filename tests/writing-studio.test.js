/*
 * Phase 2 — Advanced AI Writer Studio.
 *
 * These tests run the real server and a real HTTP provider: a local server that
 * speaks the Ollama wire protocol (NDJSON streaming and non-streaming JSON),
 * exactly as a local model would. Nothing about the AI path is mocked in-process
 * — the studio makes an HTTP request, parses a stream, handles cancellation and
 * errors, and persists what happened.
 *
 * Covered: streaming tools, cancellation, provider failure, "no provider"
 * behaviour (AI optional), rough-work analysis and transformation, structure
 * generation (AI + labelled template), structure → chapters, suggestion history
 * with accept/reject, version history and restore, recoverable deletion, story
 * metadata, rich-text sanitisation, runtime model selection, and ownership.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const servers = [];
const providers = [];
const freePort = () => new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** A provider that behaves like Ollama: /api/tags, streaming and non-streaming /api/chat. */
async function startProvider() {
  const state = {
    mode: 'ok', chunks: ['The door ', 'opened ', 'onto rain.'], delayMs: 8, jsonReply: '', requests: [], abandoned: 0,
  };
  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/api/tags') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ models: [{ name: 'inkverse-test' }, { name: 'inkverse-alt' }] }));
    }
    if (req.method === 'POST' && req.url === '/api/chat') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      let payload = {};
      try { payload = JSON.parse(raw || '{}'); } catch { /* malformed bodies are exercised separately */ }
      state.requests.push(payload);
      if (state.mode === 'fail') { res.writeHead(500, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'model crashed' })); }
      if (payload.stream === false) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ message: { content: state.jsonReply || 'ok' }, prompt_eval_count: 11, eval_count: 7 }));
      }
      let finished = false;
      res.on('close', () => { if (!finished) state.abandoned += 1; });
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      for (const chunk of state.chunks) {
        if (res.destroyed) return;
        res.write(`${JSON.stringify({ message: { content: chunk }, done: false })}\n`);
        if (state.delayMs) await sleep(state.delayMs);
      }
      res.write(`${JSON.stringify({ message: { content: '' }, done: true, prompt_eval_count: 12, eval_count: 9 })}\n`);
      finished = true;
      res.end();
      return;
    }
    res.writeHead(404); res.end('{}');
  });
  const port = await freePort();
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  const wrapper = { state, baseUrl: `http://127.0.0.1:${port}`, close: () => new Promise(resolve => server.close(() => resolve())) };
  providers.push(wrapper);
  return wrapper;
}

async function boot({ provider = null, accounts = false, file = null } = {}) {
  const directory = file ? path.dirname(file) : fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-studio-'));
  const dataFile = file || path.join(directory, 'store.json');
  const port = await freePort();
  const env = {
    ...process.env, PORT: String(port), NODE_ENV: 'test', INKVERSE_DATA_FILE: dataFile,
    INKVERSE_AUTH_MODE: accounts ? 'accounts' : 'local', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '',
    OPENAI_API_KEY: '', OPENAI_BASE_URL: '', OLLAMA_API_KEY: '', INKVERSE_TEXT_PROVIDER: 'local',
  };
  if (provider) Object.assign(env, { INKVERSE_TEXT_PROVIDER: 'ollama', OLLAMA_BASE_URL: provider.baseUrl, OLLAMA_MODEL: 'inkverse-test' });
  const child = spawn(process.execPath, ['server/index.js'], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server did not start: ${logs}`)), 15000);
    child.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${logs}`)); });
  });
  const server = { child, directory, file: dataFile, base: `http://127.0.0.1:${port}/api`, logs: () => logs };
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
  for (const provider of providers) await provider.close().catch(() => {});
});

async function request(server, url, { method = 'GET', cookie, body } = {}) {
  const response = await fetch(`${server.base}${url}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data, headers: response.headers, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

/** Parse an SSE response into ordered events. */
async function readSse(response, { onEvent, abortAfterTokens } = {}) {
  const events = [];
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let tokens = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary;
    while ((boundary = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const event = /^event: (.+)$/m.exec(block)?.[1];
      const payloadLine = /^data: (.+)$/m.exec(block)?.[1];
      if (!event) continue;
      const data = payloadLine ? JSON.parse(payloadLine) : null;
      events.push({ event, data });
      if (event === 'token') tokens += 1;
      onEvent?.(event, data, tokens);
    }
  }
  return events;
}

async function streamTool(server, novelId, tool, body, options = {}) {
  const controller = new AbortController();
  const response = await fetch(`${server.base}/novels/${novelId}/ai/tools/${tool}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal,
  });
  if (!response.ok) return { status: response.status, data: await response.json().catch(() => ({})) };
  try {
    const events = await readSse(response, {
      onEvent: (event, data, tokens) => {
        if (options.abortAfterTokens && tokens >= options.abortAfterTokens) controller.abort();
      },
    });
    return { status: response.status, events, aborted: false };
  } catch (error) {
    if (options.abortAfterTokens && error?.name === 'AbortError') return { status: response.status, events: [], aborted: true };
    throw error;
  }
}

async function seedStory(server, cookie, { title = 'Harbour of Salt', chapter = 'Mira waited at the harbour wall. The tide was late.' } = {}) {
  const novel = await request(server, '/novels', { method: 'POST', cookie, body: { title, genre: 'Literary' } });
  assert.equal(novel.status, 201, JSON.stringify(novel.data));
  const id = novel.data.id;
  const created = await request(server, `/novels/${id}/chapters`, { method: 'POST', cookie, body: { title: 'The harbour', content: chapter } });
  assert.ok([200, 201].includes(created.status));
  const chapterId = created.data.data.chapters.at(-1).id;
  return { id, chapterId };
}

const waitFor = async (predicate, { timeout = 8000, interval = 120 } = {}) => {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = await predicate();
    if (value) return value;
    await sleep(interval);
  }
  throw new Error('timed out waiting for condition');
};

/* -------------------------------------------------------------- streaming */

test('AI tools stream real provider tokens, honour model selection and never edit the chapter', { timeout: 120000 }, async () => {
  const provider = await startProvider();
  const server = await boot({ provider });
  const { id, chapterId } = await seedStory(server);

  const original = (await request(server, `/novels/${id}`)).data.data.chapters.find(chapter => chapter.id === chapterId).content;
  const result = await streamTool(server, id, 'enhance-narration', { chapterId, selection: 'Mira waited at the harbour wall.', model: 'inkverse-alt' });
  assert.equal(result.status, 200);
  const types = result.events.map(event => event.event);
  assert.equal(types[0], 'start', `first event was ${types[0]}`);
  assert.ok(types.filter(type => type === 'token').length >= 3, 'tokens stream through to the client');
  assert.equal(types.at(-1), 'done');
  const output = result.events.filter(event => event.event === 'token').map(event => event.data.delta).join('');
  assert.equal(output, 'The door opened onto rain.');
  assert.equal(result.events.at(-1).data.text, 'The door opened onto rain.');

  // The provider saw the real prompt and the selected model.
  const call = provider.state.requests.at(-1);
  assert.equal(call.model, 'inkverse-alt');
  assert.equal(call.stream, true);
  assert.match(call.messages[0].content, /Inkverse/);
  assert.ok(call.messages[1].content.includes('Mira waited at the harbour wall.'), 'selection is sent to the model');
  assert.ok(call.messages[1].content.includes('Harbour of Salt'), 'story context is sent to the model');

  // Nothing was written to the manuscript by the tool itself.
  const after = (await request(server, `/novels/${id}`)).data.data.chapters.find(chapter => chapter.id === chapterId).content;
  assert.equal(after, original);

  const history = await request(server, `/novels/${id}/ai/history`);
  assert.equal(history.status, 200);
  assert.equal(history.data.history.length, 1);
  assert.equal(history.data.history[0].tool, 'enhance-narration');
  assert.equal(history.data.history[0].status, 'suggested');
  assert.equal(history.data.history[0].output, 'The door opened onto rain.');
  assert.equal(history.data.history[0].model, 'inkverse-alt');
});

test('closing the stream cancels the provider request and records a cancelled generation', { timeout: 120000 }, async () => {
  const provider = await startProvider();
  provider.state.chunks = Array.from({ length: 60 }, (_, index) => `word${index} `);
  provider.state.delayMs = 60;
  const server = await boot({ provider });
  const { id, chapterId } = await seedStory(server);

  await streamTool(server, id, 'continue-story', { chapterId }, { abortAfterTokens: 2 });
  const cancelled = await waitFor(async () => {
    const history = await request(server, `/novels/${id}/ai/history`);
    return history.data.history.find(entry => entry.tool === 'continue-story' && entry.status === 'cancelled');
  });
  assert.equal(cancelled.status, 'cancelled');
  assert.ok(provider.state.abandoned >= 1, 'the provider connection was closed, not left running');
  assert.equal((await request(server, `/novels/${id}/ai/history`)).data.history[0].output, '');
});

test('provider failures surface as a streamed error event and an error generation', { timeout: 120000 }, async () => {
  const provider = await startProvider();
  provider.state.mode = 'fail';
  const server = await boot({ provider });
  const { id, chapterId } = await seedStory(server);

  const result = await streamTool(server, id, 'improve-grammar', { chapterId });
  assert.equal(result.status, 200);
  const error = result.events.find(event => event.event === 'error');
  assert.ok(error, 'an error event is sent');
  assert.equal(error.data.code, 'provider_error');
  const history = (await request(server, `/novels/${id}/ai/history`)).data.history;
  assert.equal(history[0].status, 'error');
  assert.match(history[0].error, /provider/i);
});

test('AI is optional: tools refuse cleanly without a provider while manual writing works', { timeout: 120000 }, async () => {
  const server = await boot();
  const { id, chapterId } = await seedStory(server, undefined, { title: 'No Provider Story' });

  const tool = await streamTool(server, id, 'expand-description', { chapterId });
  assert.equal(tool.status, 503);
  assert.equal(tool.data.code, 'provider_unconfigured');

  const transform = await request(server, `/novels/${id}/rough-work/transform`, { method: 'POST', body: { text: 'she runs. rain.' } });
  assert.equal(transform.status, 503);
  assert.equal(transform.data.code, 'provider_unconfigured');

  // Manual editing, analysis, structure templates and chapter generation still work.
  const saved = await request(server, `/novels/${id}/chapters/${chapterId}`, { method: 'PATCH', body: { content: 'Mira waited at the harbour wall, counting the late tide.', expectedRevision: 1 } });
  assert.equal(saved.status, 200);
  assert.match(saved.data.data.chapters.find(chapter => chapter.id === chapterId).content, /counting the late tide/);

  const analysis = await request(server, `/novels/${id}/rough-work/analyze`, { method: 'POST', body: { text: 'Mira waited. The harbour bell rang twice. She was afraid.' } });
  assert.equal(analysis.status, 200);
  assert.equal(analysis.data.analysis.engine, 'heuristic');

  const structure = await request(server, `/novels/${id}/structure/generate`, { method: 'POST', body: { mode: 'template', acts: 3, chaptersPerAct: 2 } });
  assert.equal(structure.status, 200);
  assert.equal(structure.data.structure.source, 'template');
});

/* ------------------------------------------------------------ rough work */

test('rough-work analysis identifies cast, place, conflict, emotion, progression and gaps', { timeout: 120000 }, async () => {
  const server = await boot();
  const { id } = await seedStory(server, undefined, { title: 'Rough Analysis' });
  const rough = [
    '- Mira at the harbour wall, late tide, waiting for Ivo',
    '- Ivo said he would come. He is afraid of the water but he won\'t admit it',
    '- she wants to leave tonight, he refuses',
    '- maybe the lighthouse keeper saw them',
    'rain, salt, the bell ringing twice, cold',
    'they argue, she takes the boat keys, he grabs her wrist',
  ].join('\n');
  const { status, data } = await request(server, `/novels/${id}/rough-work/analyze`, { method: 'POST', body: { text: rough } });
  assert.equal(status, 200);
  const analysis = data.analysis;
  const names = analysis.characters.map(character => character.name);
  assert.ok(names.includes('Mira'), `expected Mira in ${JSON.stringify(names)}`);
  assert.ok(names.includes('Ivo'), `expected Ivo in ${JSON.stringify(names)}`);
  assert.ok(analysis.locations.some(place => /harbour/i.test(place.name)), `expected a harbour location in ${JSON.stringify(analysis.locations)}`);
  assert.ok(analysis.events.length >= 2, 'events are extracted');
  assert.ok(analysis.conflict.length >= 1, 'conflict is detected');
  assert.ok(analysis.emotions.some(item => item.emotion === 'fear'), `expected fear in ${JSON.stringify(analysis.emotions)}`);
  assert.ok(analysis.progression.length >= 1, 'progression stages are assigned');
  assert.ok(analysis.progression[0].stage, 'stages are named');
  assert.ok(analysis.missing.some(item => item.kind === 'dialogue'), 'missing dialogue is reported');
  assert.ok(analysis.missing.some(item => item.kind === 'senses') === false, 'sensory detail was supplied, so it is not reported');
  assert.equal(analysis.stats.bullets, 4, 'bullet lines are counted as notes');
});

test('rough-work transformation streams polished prose grounded in the analysis', { timeout: 120000 }, async () => {
  const provider = await startProvider();
  const server = await boot({ provider });
  const { id } = await seedStory(server, undefined, { title: 'Transform Me' });
  const response = await fetch(`${server.base}/novels/${id}/rough-work/transform`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Mira waits. Ivo is late. she is angry, he is afraid. rain.', instruction: 'Keep it intimate third person.' }),
  });
  assert.equal(response.status, 200);
  const events = await readSse(response);
  assert.equal(events[0].event, 'start');
  assert.equal(events.at(-1).event, 'done');
  const prompt = provider.state.requests.at(-1).messages[1].content;
  assert.match(prompt, /rough notes/i);
  assert.match(prompt, /Analysis — characters: Mira/);
  assert.match(prompt, /Keep it intimate third person/);
});

/* ------------------------------------------------------------- structure */

test('structure generation: AI JSON is parsed and validated; broken JSON fails loudly', { timeout: 120000 }, async () => {
  const provider = await startProvider();
  const server = await boot({ provider });
  const { id } = await seedStory(server, undefined, { title: 'Structured' });

  provider.state.jsonReply = '```json\n' + JSON.stringify({
    premise: 'A harbour town trades in borrowed memories.',
    synopsis: 'Mira sells a memory she does not own.',
    themes: ['ownership', 'memory'],
    subplots: [{ title: 'Ivo\'s debt', summary: 'He owes the lighthouse keeper a year.' }],
    acts: [
      { name: 'The trade', summary: 'Mira makes the sale.', chapters: [{ title: 'Salt price', synopsis: 'The offer.', scenes: [{ title: 'Market', beat: 'A jar of salt changes hands.' }] }] },
      { name: 'The audit', summary: 'The memory is traced.', chapters: [{ title: 'Ledger', synopsis: 'The keeper checks the book.', scenes: [{ title: 'Night watch', beat: 'Two names are erased.' }] }] },
    ],
    climax: { title: 'The return', summary: 'Mira gives the memory back in public.' },
    resolution: { title: 'Quiet water', summary: 'The harbour forgets her.' },
  }) + '\n```';

  const generated = await request(server, `/novels/${id}/structure/generate`, { method: 'POST', body: { mode: 'ai', acts: 2, chaptersPerAct: 1 } });
  assert.equal(generated.status, 200);
  assert.equal(generated.data.source, 'ai');
  assert.equal(generated.data.structure.acts.length, 2);
  assert.equal(generated.data.structure.acts[0].chapters[0].scenes[0].beat, 'A jar of salt changes hands.');

  const stored = await request(server, `/novels/${id}/structure`);
  assert.equal(stored.data.structure.premise, 'A harbour town trades in borrowed memories.');
  assert.equal(stored.data.structure.source, 'ai');

  // Broken JSON is a provider error, not a silent empty structure.
  provider.state.jsonReply = 'I could not decide.';
  const broken = await request(server, `/novels/${id}/structure/generate`, { method: 'POST', body: { mode: 'ai' } });
  assert.equal(broken.status, 502);
  assert.equal(broken.data.code, 'provider_invalid_json');
});

test('an edited structure becomes chapters and scenes exactly once', { timeout: 120000 }, async () => {
  const server = await boot();
  const { id } = await seedStory(server, undefined, { title: 'Chapters From Structure' });
  const structure = {
    premise: 'A cartographer maps rooms that do not exist.',
    synopsis: 'Each map makes a room real.',
    themes: ['obsession'],
    subplots: [],
    acts: [{
      name: 'Act one', summary: 'The first room.',
      chapters: [
        { title: 'The blank page', synopsis: 'Wren draws a room.', scenes: [{ title: 'Desk', beat: 'Ink bleeds through the paper.' }, { title: 'Door', beat: 'The door was not there yesterday.' }] },
        { title: 'The second room', synopsis: 'The map is right.', scenes: [{ title: 'Hall', beat: 'A hallway lengthens.' }] },
      ],
    }],
    climax: { title: 'Climax', summary: 'The house reads the map.' },
    resolution: { title: 'Resolution', summary: 'Wren stops drawing.' },
  };
  const saved = await request(server, `/novels/${id}/structure`, { method: 'PUT', body: { structure } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.structure.source, 'author');

  const created = await request(server, `/novels/${id}/structure/chapters`, { method: 'POST', body: {} });
  assert.equal(created.status, 201);
  assert.equal(created.data.created.length, 2);
  const story = await request(server, `/novels/${id}`);
  const chapters = story.data.data.chapters;
  const blank = chapters.find(chapter => chapter.title === 'The blank page');
  assert.ok(blank, 'chapter created');
  assert.equal(blank.scenes.length, 2, 'scenes carry over');
  assert.equal(blank.status, 'Outline');
  assert.match(blank.content, /Ink bleeds through the paper/);

  const again = await request(server, `/novels/${id}/structure/chapters`, { method: 'POST', body: {} });
  assert.equal(again.status, 200);
  assert.equal(again.data.created.length, 0, 'running it twice does not duplicate chapters');
});

/* -------------------------------------------------------- control & versions */

test('suggestion history tracks accept and reject; the manuscript only changes when the author applies text', { timeout: 120000 }, async () => {
  const provider = await startProvider();
  const server = await boot({ provider });
  const { id, chapterId } = await seedStory(server);

  const first = await streamTool(server, id, 'rewrite-selection', { chapterId, selection: 'The tide was late.' });
  const generationId = first.events.at(-1).data.generationId;
  const second = await streamTool(server, id, 'generate-suspense', { chapterId, selection: 'The tide was late.' });
  const rejectedId = second.events.at(-1).data.generationId;

  const accepted = await request(server, `/novels/${id}/ai/history/${generationId}/status`, { method: 'POST', body: { status: 'accepted' } });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.data.generation.status, 'accepted');
  const rejected = await request(server, `/novels/${id}/ai/history/${rejectedId}/status`, { method: 'POST', body: { status: 'rejected' } });
  assert.equal(rejected.data.generation.status, 'rejected');
  assert.equal((await request(server, `/novels/${id}/ai/history/${generationId}/status`, { method: 'POST', body: { status: 'sideways' } })).status, 400);

  // Accepting a suggestion is bookkeeping; the author (or the editor) applies the text.
  const chapter = (await request(server, `/novels/${id}`)).data.data.chapters.find(item => item.id === chapterId);
  assert.equal(chapter.content, 'Mira waited at the harbour wall. The tide was late.');

  const cleared = await request(server, `/novels/${id}/ai/history`, { method: 'DELETE' });
  assert.equal(cleared.status, 200);
  assert.equal((await request(server, `/novels/${id}/ai/history`)).data.history.length, 0);
});

test('chapter versions snapshot every save and can be restored', { timeout: 120000 }, async () => {
  const server = await boot();
  const { id, chapterId } = await seedStory(server);
  const firstEdit = await request(server, `/novels/${id}/chapters/${chapterId}`, { method: 'PATCH', body: { content: 'Mira waited. The tide was late, and the bell was silent.', expectedRevision: 1 } });
  assert.equal(firstEdit.status, 200);
  const second = await request(server, `/novels/${id}/chapters/${chapterId}`, { method: 'PATCH', body: { content: 'Mira waited. The tide was late, the bell silent, the harbour empty.', expectedRevision: 2 } });
  assert.equal(second.status, 200);

  const versions = await request(server, `/novels/${id}/chapters/${chapterId}/versions`);
  assert.equal(versions.status, 200);
  assert.ok(versions.data.versions.length >= 2, 'each save added a snapshot');
  assert.equal(versions.data.versions[0].content, 'Mira waited. The tide was late, and the bell was silent.');
  assert.ok(versions.data.versions[0].words > 5);

  const restore = await request(server, `/novels/${id}/chapters/${chapterId}/restore`, { method: 'POST', body: { versionId: versions.data.versions[1].id } });
  assert.equal(restore.status, 200);
  assert.equal(restore.data.chapter.content, 'Mira waited at the harbour wall. The tide was late.');
  const afterRestore = await request(server, `/novels/${id}/chapters/${chapterId}/versions`);
  assert.ok(afterRestore.data.versions.length >= 3, 'restoring is itself undoable');
});

/* ------------------------------------------------------------ story admin */

test('story metadata, categories and recoverable deletion with explicit purge', { timeout: 120000 }, async () => {
  const server = await boot();
  const { id } = await seedStory(server, undefined, { title: 'Deletable' });

  const unknown = await request(server, `/novels/${id}/meta`, { method: 'PATCH', body: { category: 'Not a category' } });
  assert.equal(unknown.status, 400);
  const edited = await request(server, `/novels/${id}/meta`, { method: 'PATCH', body: { title: 'Deletable, revised', category: 'Literary', tags: ['harbour', 'quiet'], series: 'Salt Cycle', status: 'revising', description: 'A harbour, a debt, a late tide.' } });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.story.category, 'Literary');
  assert.deepEqual(edited.data.story.tags, ['harbour', 'quiet']);
  assert.equal((await request(server, `/novels/${id}/meta`, { method: 'PATCH', body: { tags: Array.from({ length: 11 }, (_, index) => `t${index}`) } })).status, 400);

  const deleted = await request(server, `/novels/${id}`, { method: 'DELETE' });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.data.trashed, true);
  assert.equal((await request(server, `/novels/${id}`)).status, 404, 'a trashed story is out of the workspace');

  const trash = await request(server, '/trash');
  assert.equal(trash.status, 200);
  assert.ok(trash.data.trash.some(item => item.id === id), 'the story is recoverable from trash');

  const restored = await request(server, `/trash/${id}/restore`, { method: 'POST' });
  assert.equal(restored.status, 200);
  assert.equal((await request(server, `/novels/${id}`)).status, 200, 'restoring brings the story back with its chapters');

  await request(server, `/novels/${id}`, { method: 'DELETE' });
  const unconfirmed = await request(server, `/trash/${id}`, { method: 'DELETE', body: {} });
  assert.equal(unconfirmed.status, 400, 'permanent deletion requires explicit confirmation');
  const purged = await request(server, `/trash/${id}`, { method: 'DELETE', body: { confirm: true } });
  assert.equal(purged.status, 200);
  assert.ok(!(await request(server, '/trash')).data.trash.some(item => item.id === id));
});

test('rich text is sanitised on save and keeps the editor formatting', { timeout: 120000 }, async () => {
  const server = await boot();
  const { id, chapterId } = await seedStory(server);
  const html = '<h2>Act one</h2><p><strong>Bold</strong> and <em>italic</em>.</p><blockquote>A quote.</blockquote><hr><span class="dialogue">“The tide is late,” Mira said.</span><script>alert(1)</script><p onclick="steal()">Safe text.</p><iframe src="https://evil.example"></iframe>';
  const saved = await request(server, `/novels/${id}/chapters/${chapterId}`, { method: 'PATCH', body: { content: html } });
  assert.equal(saved.status, 200);
  const content = saved.data.data.chapters.find(chapter => chapter.id === chapterId).content;
  assert.match(content, /<h2>Act one<\/h2>/);
  assert.match(content, /<strong>Bold<\/strong>/);
  assert.match(content, /<em>italic<\/em>/);
  assert.match(content, /<blockquote>A quote.<\/blockquote>/);
  assert.match(content, /<hr>/);
  assert.match(content, /<span class="dialogue">“The tide is late,” Mira said.<\/span>/);
  assert.ok(!/script|onclick|iframe|evil/i.test(content), `unsafe markup survived: ${content}`);
  assert.match(content, /Safe text\./);
});

/* ---------------------------------------------------------------- runtime */

test('AI runtime lists provider models, saves selection and survives a restart', { timeout: 120000 }, async () => {
  const provider = await startProvider();
  const server = await boot({ provider });
  const runtime = await request(server, '/ai/runtime');
  assert.equal(runtime.status, 200);
  assert.equal(runtime.data.configured, true);
  assert.deepEqual(runtime.data.models, ['inkverse-test', 'inkverse-alt']);
  assert.equal(runtime.data.tools.length, 12, 'every writing tool is advertised');
  assert.ok(runtime.data.tools.some(tool => tool.id === 'chapter-titles'));

  assert.equal((await request(server, '/ai/runtime', { method: 'PUT', body: { temperature: 7 } })).status, 400);
  const saved = await request(server, '/ai/runtime', { method: 'PUT', body: { model: 'inkverse-alt', temperature: 0.4 } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.data.config, { model: 'inkverse-alt', temperature: 0.4 });

  const tested = await request(server, '/ai/runtime/test', { method: 'POST' });
  assert.equal(tested.status, 200);

  const restarted = await boot({ provider, file: server.file });
  const after = await request(restarted, '/ai/runtime');
  assert.equal(after.data.config.model, 'inkverse-alt', 'model selection persists');
  assert.equal(after.data.config.temperature, 0.4);
});

test('a second writer cannot read another story\'s AI history or trash', { timeout: 120000 }, async () => {
  const server = await boot({ accounts: true });
  const register = (name, email) => request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password' } });
  const alice = await register('Alice', 'alice@studio.example');
  const bob = await register('Bob', 'bob@studio.example');
  assert.equal(alice.status, 201);
  const { id } = await seedStory(server, alice.cookie, { title: 'Alice Only' });

  assert.equal((await request(server, `/novels/${id}/ai/history`, { cookie: bob.cookie })).status, 404);
  assert.equal((await request(server, `/novels/${id}/structure`, { cookie: bob.cookie })).status, 404);
  assert.equal((await request(server, `/novels/${id}`, { method: 'DELETE', cookie: bob.cookie })).status, 404);

  await request(server, `/novels/${id}`, { method: 'DELETE', cookie: alice.cookie });
  assert.ok((await request(server, '/trash', { cookie: alice.cookie })).data.trash.some(item => item.id === id));
  assert.equal((await request(server, '/trash', { cookie: bob.cookie })).data.trash.length, 0, 'trash is owner-scoped');
  assert.equal((await request(server, `/trash/${id}/restore`, { method: 'POST', cookie: bob.cookie })).status, 404);
});

test('trash retention is capped per owner, so one writer cannot evict another\'s recoverable story', { timeout: 180000 }, async () => {
  const server = await boot({ accounts: true });
  const register = (name, email) => request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password' } });
  const alice = await register('Alice Trash', 'alice-trash@studio.example');
  const bob = await register('Bob Trash', 'bob-trash@studio.example');
  assert.equal(alice.status, 201);
  assert.equal(bob.status, 201);

  const aliceStory = await request(server, '/novels', { method: 'POST', cookie: alice.cookie, body: { title: 'Alice keeps this' } });
  assert.equal(aliceStory.status, 201);
  assert.equal((await request(server, `/novels/${aliceStory.data.id}`, { method: 'DELETE', cookie: alice.cookie })).status, 200);

  for (let index = 0; index < 50; index++) {
    const story = await request(server, '/novels', { method: 'POST', cookie: bob.cookie, body: { title: `Bob deletes ${index}` } });
    assert.equal(story.status, 201);
    assert.equal((await request(server, `/novels/${story.data.id}`, { method: 'DELETE', cookie: bob.cookie })).status, 200);
  }

  const aliceTrash = await request(server, '/trash', { cookie: alice.cookie });
  assert.equal(aliceTrash.status, 200);
  assert.equal(aliceTrash.data.trash.length, 1, 'Alice retains her only trashed story');
  assert.equal(aliceTrash.data.trash[0].id, aliceStory.data.id);
  assert.equal((await request(server, `/trash/${aliceStory.data.id}/restore`, { method: 'POST', cookie: alice.cookie })).status, 200, 'Alice can restore it');
  const bobTrash = await request(server, '/trash', { cookie: bob.cookie });
  assert.equal(bobTrash.data.trash.length, 50, 'Bob is capped at his own 50 entries');
});
