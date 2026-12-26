/*
 * Phase 3 — Character Lab.
 *
 * Runs the real server (and, where AI matters, a real HTTP provider speaking the
 * Ollama wire protocol). Nothing about the AI path is stubbed in-process: the
 * lab makes an HTTP request, parses the answer and falls back to deterministic
 * generation when no provider exists.
 *
 * Covered: identity creation and validation, psychological profile generation
 * (local + provider + unreadable JSON), manual editing of every generated field,
 * simulation (local and provider), the secret vault with knowers/suspects/
 * unaware characters, reveal chapters and related events, vault permissions
 * between two accounts, public reader redaction, the evolving relationship graph
 * and the visual identity / reference prompt.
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
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function startProvider() {
  const state = { jsonReply: 'ok', jsonProfiles: null, requests: [], mode: 'ok' };
  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/api/tags') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ models: [{ name: 'inkverse-lab' }] }));
    }
    if (req.method === 'POST' && req.url === '/api/chat') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      let payload = {};
      try { payload = JSON.parse(raw || '{}'); } catch { /* the malformed-body path is exercised elsewhere */ }
      state.requests.push(payload);
      if (state.mode === 'fail') { res.writeHead(500, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'model crashed' })); }
      const system = payload.messages?.[0]?.content || '';
      const wantsJson = /strict JSON/i.test(system);
      const content = wantsJson ? (state.jsonProfiles ?? 'not json at all') : (state.jsonReply || 'She would not answer quickly.');
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ message: { content }, prompt_eval_count: 10, eval_count: 8 }));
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
  const directory = file ? path.dirname(file) : fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-lab-'));
  const port = await freePort();
  const env = {
    ...process.env, PORT: String(port), NODE_ENV: 'test', INKVERSE_DATA_FILE: file || path.join(directory, 'store.json'),
    INKVERSE_AUTH_MODE: accounts ? 'accounts' : 'local', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '',
    OPENAI_API_KEY: '', OPENAI_BASE_URL: '', OLLAMA_API_KEY: '', INKVERSE_TEXT_PROVIDER: 'local', SMTP_URL: '',
  };
  if (provider) Object.assign(env, { INKVERSE_TEXT_PROVIDER: 'ollama', OLLAMA_BASE_URL: provider.baseUrl, OLLAMA_MODEL: 'inkverse-lab' });
  const child = spawn(process.execPath, ['server/index.js'], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server did not start: ${logs}`)), 15000);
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
  for (const provider of providers) await provider.close().catch(() => {});
});

async function request(server, url, { method = 'GET', cookie, body } = {}) {
  const response = await fetch(`${server.base}${url}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

const register = (server, name, email) => request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password' } });

const IDENTITY = {
  name: 'Mira Vale',
  age: '34',
  species: 'Human',
  gender: 'Woman',
  occupation: 'Harbour healer',
  appearance: 'Tall, sun-worn, a burn scar across the left wrist; keeps her sleeves long.',
  personality: 'Patient, watchful, quietly stubborn; deflects with dry humour.',
  background: 'Trained in the Lantern Order, left after the night the tide took the lower quay.',
  family: 'Estranged sister, Sera; a father everyone claims is dead.',
  skills: 'Herbal medicine; reading weather; suturing wounds by lamplight.',
  abilities: 'Can hold a fever dream steady long enough to ask it a question.',
  weaknesses: 'Will not ask for help until the situation is already lost.',
  goals: 'Keep the harbour alive through the winter and find out what her father buried.',
  motivations: 'Debt to the people who carried her when she had nothing.',
  beliefs: 'A debt unpaid becomes a different kind of wound.',
  habits: 'Counts the boats at dusk; drinks tea she has let go cold.',
  speechPatterns: 'Plain sentences, one question at a time, dry humour at the worst moment.',
};

async function seed(server, cookie, { title = 'Harbour of Salt', characters = 2 } = {}) {
  const novel = await request(server, '/novels', { method: 'POST', cookie, body: { title, genre: 'Literary' } });
  assert.equal(novel.status, 201, JSON.stringify(novel.data));
  const id = novel.data.id;
  const chapter = await request(server, `/novels/${id}/chapters`, { method: 'POST', cookie, body: { title: 'The harbour', content: 'Mira counted the boats and pretended not to count the missing one.' } });
  const chapterId = chapter.data.data.chapters.at(-1).id;
  const people = [];
  for (const [name, role] of [['Mira Vale', 'Protagonist'], ['Sera Vale', 'Antagonist']].slice(0, characters)) {
    const created = await request(server, `/novels/${id}/entities`, { method: 'POST', cookie, body: { type: 'Character', name, role } });
    assert.ok([200, 201].includes(created.status), JSON.stringify(created.data));
    people.push(created.data.data.entities.find(entity => entity.name === name).id);
  }
  return { id, chapterId, characters: people };
}

/* ------------------------------------------------------------- identity */

test('character creation stores every identity field and rejects unknown fields', { timeout: 120000 }, async () => {
  const server = await boot();
  const { id, characters } = await seed(server);
  const [mira] = characters;

  const saved = await request(server, `/novels/${id}/characters/${mira}/lab/identity`, { method: 'PUT', body: IDENTITY });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.identity.name, 'Mira Vale');
  assert.equal(saved.data.identity.speechPatterns, IDENTITY.speechPatterns);

  const lab = await request(server, `/novels/${id}/characters/${mira}/lab`);
  assert.equal(lab.status, 200);
  for (const [key, value] of Object.entries(IDENTITY)) assert.equal(lab.data.identity[key], value, `${key} round-trips`);
  assert.equal(lab.data.identityFields.length, 16, 'sixteen profile fields plus the name');

  // Persisted on the entity so existing surfaces read the same data.
  const story = await request(server, `/novels/${id}`);
  const stored = story.data.data.entities.find(entity => entity.id === mira);
  assert.equal(stored.profile.skills, IDENTITY.skills);
  assert.equal(stored.profile.family, IDENTITY.family);

  assert.equal((await request(server, `/novels/${id}/characters/${mira}/lab/identity`, { method: 'PUT', body: { unknownField: 'x' } })).status, 400);
  assert.equal((await request(server, `/novels/${id}/characters/${mira}/lab/identity`, { method: 'PUT', body: { name: '   ' } })).status, 400);
  const location = await request(server, `/novels/${id}/entities`, { method: 'POST', body: { type: 'Location', name: 'The quay' } });
  const locationId = location.data.data.entities.find(entity => entity.name === 'The quay').id;
  assert.equal((await request(server, `/novels/${id}/characters/${locationId}/lab`)).status, 400, 'only characters have a lab');
});

/* ----------------------------------------------------------- psychology */

test('psychological profile generates locally, is editable, and uses a real provider when asked', { timeout: 120000 }, async () => {
  const provider = await startProvider();
  const server = await boot({ provider });
  const { id, characters } = await seed(server);
  const [mira] = characters;
  await request(server, `/novels/${id}/characters/${mira}/lab/identity`, { method: 'PUT', body: IDENTITY });

  const local = await request(server, `/novels/${id}/characters/${mira}/lab/psychology/generate`, { method: 'POST', body: { mode: 'local' } });
  assert.equal(local.status, 200, JSON.stringify(local.data));
  assert.equal(local.data.mode, 'local');
  const profile = local.data.psychology;
  for (const key of ['personalityAnalysis', 'fears', 'desires', 'insecurities', 'emotionalTriggers', 'moralBoundaries', 'decisionMaking', 'internalConflicts', 'development']) {
    assert.ok(profile[key] && profile[key].length > 20, `${key} is generated`);
  }
  assert.match(profile.personalityAnalysis, /Mira/, 'analysis is grounded in the character');
  assert.match(profile.fears, /winter|help|father/i, 'fears derive from the written fields');
  assert.equal(provider.state.requests.length, 0, 'local generation never calls a provider');

  // Manual edit of every generated detail.
  const edited = await request(server, `/novels/${id}/characters/${mira}/lab/psychology`, {
    method: 'PUT',
    body: { fears: 'Losing the harbour to a decision she made alone.', development: 'From caretaker to someone who accepts being cared for.' },
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.psychology.fears, 'Losing the harbour to a decision she made alone.');
  assert.equal(edited.data.psychology.development, 'From caretaker to someone who accepts being cared for.');
  assert.equal(edited.data.psychology.desires, profile.desires, 'untouched fields are preserved');
  const story = await request(server, `/novels/${id}`);
  const stored = story.data.data.entities.find(entity => entity.id === mira);
  assert.equal(stored.psychology.greatestFear, 'Losing the harbour to a decision she made alone.', 'legacy field stays in sync');

  // Provider path.
  provider.state.jsonProfiles = JSON.stringify({ fears: 'Model fear: being the last one on the quay.', desires: 'Model desire: a winter nobody dies in.' });
  const ai = await request(server, `/novels/${id}/characters/${mira}/lab/psychology/generate`, { method: 'POST', body: { mode: 'ai' } });
  assert.equal(ai.status, 200, JSON.stringify(ai.data));
  assert.equal(ai.data.mode, 'ai');
  assert.equal(ai.data.psychology.fears, 'Model fear: being the last one on the quay.');
  assert.equal(ai.data.psychology.desires, 'Model desire: a winter nobody dies in.');
  assert.ok(ai.data.psychology.insecurities, 'missing model fields fall back to the local draft');
  const prompt = provider.state.requests.at(-1).messages[1].content;
  assert.match(prompt, /Harbour healer/, 'the provider receives the identity fields');
  assert.match(prompt, /strict JSON/i);

  provider.state.jsonProfiles = 'this is not json';
  const broken = await request(server, `/novels/${id}/characters/${mira}/lab/psychology/generate`, { method: 'POST', body: { mode: 'ai' } });
  assert.equal(broken.status, 502);
  assert.equal(broken.data.code, 'provider_invalid_json');
});

test('AI-required paths fail clearly when no provider is configured', { timeout: 120000 }, async () => {
  const server = await boot();
  const { id, characters } = await seed(server);
  const [mira] = characters;
  await request(server, `/novels/${id}/characters/${mira}/lab/identity`, { method: 'PUT', body: IDENTITY });
  const generated = await request(server, `/novels/${id}/characters/${mira}/lab/psychology/generate`, { method: 'POST', body: { mode: 'ai' } });
  assert.equal(generated.status, 503);
  assert.equal(generated.data.code, 'provider_unconfigured');
  const simulated = await request(server, `/novels/${id}/characters/${mira}/lab/simulate`, { method: 'POST', body: { question: 'What if her sister betrayed her?', mode: 'ai' } });
  assert.equal(simulated.status, 503);
  assert.equal(simulated.data.code, 'provider_unconfigured');
  // Auto still works offline.
  const auto = await request(server, `/novels/${id}/characters/${mira}/lab/psychology/generate`, { method: 'POST', body: { mode: 'auto' } });
  assert.equal(auto.status, 200);
  assert.equal(auto.data.mode, 'local');
});

/* ----------------------------------------------------------- simulation */

test('character simulation answers from established material and can use a provider', { timeout: 120000 }, async () => {
  const provider = await startProvider();
  const server = await boot({ provider });
  const { id, characters } = await seed(server);
  const [mira] = characters;
  await request(server, `/novels/${id}/characters/${mira}/lab/identity`, { method: 'PUT', body: IDENTITY });
  await request(server, `/novels/${id}/characters/${mira}/lab/psychology/generate`, { method: 'POST', body: { mode: 'local' } });

  const question = 'What would this character do if their best friend betrayed them?';
  const local = await request(server, `/novels/${id}/characters/${mira}/lab/simulate`, { method: 'POST', body: { question, mode: 'local', chapter: 4 } });
  assert.equal(local.status, 201, JSON.stringify(local.data));
  const simulation = local.data.simulation;
  assert.match(simulation.answer, /Mira/, 'the answer names the character');
  assert.match(simulation.answer, /betrayal|trusted|evidence|confront/i, 'the answer engages with the betrayal scenario');
  assert.ok(simulation.grounding.length >= 4, 'grounding lists the fields used');
  assert.ok(simulation.grounding.some(item => item.label === 'Moral boundaries'));
  assert.ok(simulation.reasoning.length >= 2);
  assert.equal(simulation.mode, 'local');
  assert.equal(simulation.chapter, 4);
  assert.equal(local.data.history.length, 1);

  provider.state.jsonReply = 'Mira would check the ledger before she lets herself feel the wound, then ask one question she already knows the answer to.';
  const ai = await request(server, `/novels/${id}/characters/${mira}/lab/simulate`, { method: 'POST', body: { question, mode: 'ai' } });
  assert.equal(ai.status, 201, JSON.stringify(ai.data));
  assert.equal(ai.data.simulation.mode, 'ai');
  assert.match(ai.data.simulation.answer, /check the ledger/);
  const prompt = provider.state.requests.at(-1).messages[1].content;
  assert.match(prompt, /Harbour healer/, 'the provider sees the identity');
  assert.match(prompt, /Moral boundaries/, 'the provider sees the psychology');
  assert.match(prompt, /best friend betrayed/i, 'the provider sees the question');
  assert.equal(ai.data.history.length, 2, 'simulation history is kept');

  const blank = await request(server, `/novels/${id}/characters/${mira}/lab/simulate`, { method: 'POST', body: { question: '   ' } });
  assert.equal(blank.status, 400);

  // History is capped.
  for (let index = 0; index < 22; index += 1) await request(server, `/novels/${id}/characters/${mira}/lab/simulate`, { method: 'POST', body: { question: `Scenario ${index}?`, mode: 'local' } });
  const lab = await request(server, `/novels/${id}/characters/${mira}/lab`);
  assert.equal(lab.data.simulations.length, 20);
});

/* ---------------------------------------------------------------- vault */

test('secret vault stores kinds, knowers, suspects, reveal metadata and related events', { timeout: 120000 }, async () => {
  const server = await boot();
  const { id, characters } = await seed(server);
  const [mira, sera] = characters;
  const event = await request(server, `/novels/${id}/events`, { method: 'POST', body: { title: 'The night the tide took the quay', chapter: 3 } });
  const eventId = event.data.data.timeline.find(item => item.title === 'The night the tide took the quay').id;

  const created = await request(server, `/novels/${id}/vault`, {
    method: 'POST',
    body: {
      title: 'Mira was the one who opened the sea gate',
      kind: 'Hidden past',
      description: 'She opened the gate to save one boat and drowned the lower quay.',
      revealConditions: 'Sera finds the gate ledger with Mira’s initials and confronts her at the lighthouse.',
      revealChapter: 9,
      storyEvents: [eventId],
      knowledge: { [mira]: 'Knows', [sera]: 'Suspects' },
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const secret = created.data.secret;
  assert.equal(secret.kind, 'Hidden past');
  assert.deepEqual(secret.knowers.map(item => item.name), ['Mira Vale']);
  assert.deepEqual(secret.suspects.map(item => item.name), ['Sera Vale']);
  assert.deepEqual(secret.unaware.map(item => item.name), []);
  assert.equal(secret.revealChapter, 9);
  assert.equal(secret.revealed, false);
  assert.deepEqual(secret.relatedEvents.map(item => item.title), ['The night the tide took the quay']);

  const patched = await request(server, `/novels/${id}/vault/${secret.id}`, {
    method: 'PATCH',
    body: { kind: 'Family secret', revealConditions: 'Sera forgives her instead of exposing her.', revealedChapter: 12, knowledge: { [sera]: 'Knows' } },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  assert.equal(patched.data.secret.kind, 'Family secret');
  assert.deepEqual(patched.data.secret.knowers.map(item => item.name).sort(), ['Mira Vale', 'Sera Vale']);
  assert.equal(patched.data.secret.revealed, true);
  assert.equal(patched.data.secret.revealedChapter, 12);

  const vault = await request(server, `/novels/${id}/vault`);
  assert.equal(vault.status, 200);
  assert.equal(vault.data.secrets.length, 1);
  assert.equal(vault.data.stats.revealed, 1);
  assert.equal(vault.data.characters.length, 2);
  assert.ok(vault.data.events.some(item => item.id === eventId));

  assert.equal((await request(server, `/novels/${id}/vault`, { method: 'POST', body: { title: 'Bad kind', kind: 'Nonsense' } })).status, 400);
  assert.equal((await request(server, `/novels/${id}/vault`, { method: 'POST', body: { title: 'Bad event', storyEvents: ['event-missing'] } })).status, 404);
  assert.equal((await request(server, `/novels/${id}/vault`, { method: 'POST', body: { title: 'Bad knowledge', knowledge: { [mira]: 'Maybe' } } })).status, 400);

  const removed = await request(server, `/novels/${id}/vault/${secret.id}`, { method: 'DELETE' });
  assert.equal(removed.status, 200);
  assert.equal((await request(server, `/novels/${id}/vault`)).data.secrets.length, 0);
});

test('vault and lab data stay private: ownership is enforced by the server and the reader API never exposes them', { timeout: 120000 }, async () => {
  const server = await boot({ accounts: true });
  const alice = await register(server, 'Alice', 'alice@example.com');
  const bob = await register(server, 'Bob', 'bob@example.com');
  assert.equal(alice.status, 201, JSON.stringify(alice.data));
  assert.equal(bob.status, 201, JSON.stringify(bob.data));

  const { id, characters, chapterId } = await seed(server, alice.cookie);
  const [mira] = characters;
  await request(server, `/novels/${id}/characters/${mira}/lab/identity`, { method: 'PUT', cookie: alice.cookie, body: IDENTITY });
  await request(server, `/novels/${id}/characters/${mira}/lab/psychology/generate`, { method: 'POST', cookie: alice.cookie, body: { mode: 'local' } });
  const secret = await request(server, `/novels/${id}/vault`, {
    method: 'POST', cookie: alice.cookie,
    body: { title: 'Her father is alive', kind: 'Secret identity', description: 'The man in the lighthouse is her father.', revealConditions: 'He speaks her childhood name.', revealChapter: 7, knowledge: { [mira]: 'Knows' } },
  });
  assert.equal(secret.status, 201, JSON.stringify(secret.data));

  // Another account cannot read, write or infer the story at all.
  for (const [url, options] of [
    [`/novels/${id}/vault`, {}],
    [`/novels/${id}/characters/${mira}/lab`, {}],
    [`/novels/${id}/characters/${mira}/lab/identity`, { method: 'PUT', body: { name: 'Hijack' } }],
    [`/novels/${id}/characters/${mira}/lab/simulate`, { method: 'POST', body: { question: 'What do they fear?' } }],
    [`/novels/${id}/relationship-graph`, {}],
  ]) {
    const attempt = await request(server, url, { ...options, cookie: bob.cookie });
    assert.equal(attempt.status, 404, `${options.method || 'GET'} ${url} is not Bob's to read (got ${attempt.status})`);
  }
  assert.equal((await request(server, `/novels/${id}/vault`)).status, 401, 'anonymous vault access is refused');
  assert.equal((await request(server, `/novels/${id}/characters/${mira}/lab/simulate`, { method: 'POST', body: { question: 'x' } })).status, 401);

  // Publish the chapter and read the story as a stranger.
  assert.equal((await request(server, `/novels/${id}/publication`, { method: 'PATCH', cookie: alice.cookie, body: { visibility: 'public', chapters: { [chapterId]: { published: true } } } })).status, 200);
  const reader = await request(server, `/reader/${id}`);
  assert.equal(reader.status, 200, JSON.stringify(reader.data));
  const body = JSON.stringify(reader.data);
  assert.ok(!body.includes('Her father is alive'), 'the secret title is not in the public payload');
  assert.ok(!body.includes('lighthouse is her father'), 'the secret description is not in the public payload');
  assert.ok(!body.includes('Moral boundaries'), 'psychology is not in the public payload');
  assert.ok(!('secrets' in reader.data) && !('data' in reader.data), 'no vault document is serialised');
  assert.ok(Array.isArray(reader.data.characters));
  for (const character of reader.data.characters) {
    for (const key of ['lab', 'psychology', 'profile', 'knowledge', 'state']) assert.ok(!(key in character), `reader character omits ${key}`);
  }
});

/* -------------------------------------------------------- relationships */

test('relationship graph evolves across the timeline, including secret connections', { timeout: 120000 }, async () => {
  const server = await boot();
  const { id, characters } = await seed(server);
  const [mira, sera] = characters;

  const link = await request(server, `/novels/${id}/relationships`, { method: 'POST', body: { from: mira, to: sera, label: 'Sisters', kind: 'family', fromChapter: 1 } });
  assert.equal(link.status, 201, JSON.stringify(link.data));
  const relationshipId = link.data.data.relationships.find(item => item.from === mira && item.to === sera).id;

  const evolve = await request(server, `/novels/${id}/relationships/${relationshipId}/evolve`, {
    method: 'POST',
    body: { chapter: 7, kind: 'betrayal', label: 'Sisters, betrayed', note: 'Sera sells the ledger to the harbour council.' },
  });
  assert.equal(evolve.status, 200, JSON.stringify(evolve.data));
  assert.equal(evolve.data.relationship.history.length, 1);

  const early = await request(server, `/novels/${id}/relationship-graph?chapter=3`);
  assert.equal(early.status, 200);
  assert.equal(early.data.nodes.length, 2);
  assert.equal(early.data.edges.length, 1);
  assert.equal(early.data.edges[0].kind, 'family');
  assert.equal(early.data.edges[0].label, 'Sisters');

  const late = await request(server, `/novels/${id}/relationship-graph?chapter=9`);
  assert.equal(late.data.edges[0].kind, 'betrayal');
  assert.equal(late.data.edges[0].label, 'Sisters, betrayed');
  assert.equal(late.data.edges[0].secret, false);
  assert.equal(late.data.edges[0].history.length, 1);

  const hidden = await request(server, `/novels/${id}/relationships`, { method: 'POST', body: { from: sera, to: mira, label: 'Pays a blackmailer', kind: 'secret' } });
  assert.equal(hidden.status, 201);
  const graph = await request(server, `/novels/${id}/relationship-graph`);
  const secretEdge = graph.data.edges.find(edge => edge.kind === 'secret');
  assert.ok(secretEdge?.secret, 'secret connections are flagged for the author view');
  assert.equal(graph.data.kinds.length, 7);

  assert.equal((await request(server, `/novels/${id}/relationships/${relationshipId}/evolve`, { method: 'POST', body: { chapter: 8, kind: 'nonsense' } })).status, 400);
});

/* ------------------------------------------------------------- visuals */

test('visual identity keeps a reusable reference prompt and validates portraits', { timeout: 120000 }, async () => {
  const server = await boot();
  const { id, characters } = await seed(server);
  const [mira] = characters;
  await request(server, `/novels/${id}/characters/${mira}/lab/identity`, { method: 'PUT', body: IDENTITY });

  const saved = await request(server, `/novels/${id}/characters/${mira}/lab/visual`, {
    method: 'PUT',
    body: { portrait: PNG, hairstyle: 'Dark hair, pinned back with a bone comb.', clothing: 'Faded green healer’s coat over oilskin.', expressions: 'Wry half-smile; flat stare when she is frightened.', proportions: 'Tall, long-limbed, slightly stooped from years of leaning over patients.' },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.match(saved.data.referencePrompt, /Mira Vale/);
  assert.match(saved.data.referencePrompt, /bone comb/, 'hairstyle is part of the reference');
  assert.match(saved.data.referencePrompt, /Faded green healer’s coat/, 'clothing is part of the reference');
  assert.match(saved.data.referencePrompt, /long-limbed/);
  assert.match(saved.data.referencePrompt, /keep the face, silhouette/i);
  assert.equal(saved.data.visual.portrait, PNG);

  const lab = await request(server, `/novels/${id}/characters/${mira}/lab`);
  assert.equal(lab.data.referencePrompt, saved.data.referencePrompt, 'the prompt is stable between calls');
  assert.equal(lab.data.visual.hairstyle, 'Dark hair, pinned back with a bone comb.');

  assert.equal((await request(server, `/novels/${id}/characters/${mira}/lab/visual`, { method: 'PUT', body: { portrait: 'data:image/png;base64,not-a-real-png' } })).status, 400);
  assert.equal((await request(server, `/novels/${id}/characters/${mira}/lab/visual`, { method: 'PUT', body: { wingspan: 'wide' } })).status, 400);
});

test('lab identity, psychology and vault survive a server restart', { timeout: 120000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-lab-restart-'));
  const file = path.join(directory, 'store.json');
  const first = await boot({ file });
  const { id, characters } = await seed(first);
  const [mira] = characters;
  await request(first, `/novels/${id}/characters/${mira}/lab/identity`, { method: 'PUT', body: IDENTITY });
  await request(first, `/novels/${id}/characters/${mira}/lab/psychology/generate`, { method: 'POST', body: { mode: 'local' } });
  await request(first, `/novels/${id}/vault`, { method: 'POST', body: { title: 'The lighthouse is not empty', kind: 'False belief', description: 'Everyone believes the lighthouse is empty.', revealChapter: 5 } });
  const simulated = await request(first, `/novels/${id}/characters/${mira}/lab/simulate`, { method: 'POST', body: { question: 'What would she do if the tide came early?', mode: 'local' } });
  assert.equal(simulated.status, 201);
  await stop(first);

  const second = await boot({ file });
  const lab = await request(second, `/novels/${id}/characters/${mira}/lab`);
  assert.equal(lab.status, 200, JSON.stringify(lab.data));
  assert.equal(lab.data.identity.occupation, IDENTITY.occupation);
  assert.equal(lab.data.identity.speechPatterns, IDENTITY.speechPatterns);
  assert.ok(lab.data.psychology.moralBoundaries.length > 10, 'the generated profile was saved');
  assert.equal(lab.data.simulations.length, 1);
  const vault = await request(second, `/novels/${id}/vault`);
  assert.equal(vault.data.secrets.length, 1);
  assert.equal(vault.data.secrets[0].revealChapter, 5);
  await stop(second);
  fs.rmSync(directory, { recursive: true, force: true });
});
