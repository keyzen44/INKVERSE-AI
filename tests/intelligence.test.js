/*
 * Phase 1 (intelligence) verification: memory manager + retrieval
 * isolation, consistency engine lifecycle and fix application, AI
 * co-author actions (local fallbacks + provider path via a stub Ollama),
 * and the plot architect (derive, pacing heuristics, AI outline parse).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';

const servers = [];
async function freePort() {
  return new Promise(resolve => { const p = net.createServer(); p.listen(0, '127.0.0.1', () => { const n = p.address().port; p.close(() => resolve(n)); }); });
}
async function start(extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-intel-'));
  const port = await freePort();
  const file = path.join(directory, 'store.json');
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: file, INKVERSE_AUTH_MODE: 'accounts', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', OPENAI_API_KEY: '', INKVERSE_TEXT_PROVIDER: 'local', INKVERSE_JOBS: 'off', INKVERSE_DEV_VERIFY: 'true', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', c => logs += c); child.stderr.on('data', c => logs += c);
  await new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error(logs)), 30000); child.stdout.on('data', c => { if (c.toString().includes('Inkverse AI is ready')) { clearTimeout(t); resolve(); } }); });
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
const register = async (server, name, email) => (await request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password', role: 'both' } })).cookie;
const makeNovel = async (server, cookie, title) => {
  const created = await request(server, '/novels', { method: 'POST', cookie, body: { title, genre: 'Fantasy' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  return created.data.id;
};
const addChapter = async (server, cookie, novelId, title, number, content) => {
  const res = await request(server, `/novels/${novelId}/chapters`, { method: 'POST', cookie, body: { title, number, content, status: 'Draft' } });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.data.chapters.find(c => c.title === title) || res.data.data.chapters.at(-1);
};
const addEntity = async (server, cookie, novelId, body) => {
  const res = await request(server, `/novels/${novelId}/entities`, { method: 'POST', cookie, body });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.data.entities.at(-1);
};

const stubs = [];
test.after(async () => { for (const s of servers) s.child?.kill?.('SIGTERM'); for (const stub of stubs) await new Promise(r => stub.close(r)); });

/* ---------------------------------------------------------- unit: memory utils */

test('memory retrieval ranks relevance, importance and pinned first', async () => {
  const { retrieveMemories, extractiveSummary, mechanicalFix } = await import('../server/memory.js');
  const memories = [
    { id: 'a', kind: 'fact', title: 'Harbor wages', body: 'Dockworkers earn three shells a week in Silverpine.', importance: 2 },
    { id: 'b', kind: 'rule', title: 'Ember Pact', body: 'Magic always costs a memory willingly given.', importance: 5, pinned: true },
    { id: 'c', kind: 'style', title: 'Voice', body: 'Terse sentences. No adverbs when tired.', importance: 4 },
    { id: 'd', kind: 'fact', title: 'Weather', body: 'It rains in autumn.', importance: 1, status: 'suggested' },
  ];
  const ranked = retrieveMemories(memories, 'how does ember magic cost work', { limit: 3 });
  assert.equal(ranked[0].memory.id, 'b');
  assert.ok(ranked.some(r => r.memory.id === 'a'));
  assert.ok(!ranked.some(r => r.memory.id === 'd'), 'suggested memories never enter context');
  const summary = extractiveSummary('Cats sleep all day. Dogs bark at mail carriers. Birds migrate south in winter. Fish swim in deep blue rivers. Quantum computers use qubits.', 2);
  assert.ok(['Cats sleep all day', 'Dogs bark at mail carriers', 'Birds migrate south in winter', 'Fish swim in deep blue rivers'].some(part => summary.includes(part)), summary);
  assert.ok(summary.split('.').filter(Boolean).length <= 3);
  assert.equal(mechanicalFix('i dont know  this , really'), 'I don’t know this, really');
});

/* ---------------------------------------------------------- unit: analyzer */

test('consistency analyzer detects age/ability drift, death mentions, duplicate facts', async () => {
  const { analyzeConsistency, mergeIssues, issueSummary } = await import('../server/consistency.js');
  const novel = {
    id: 'n1',
    memories: [
      { id: 'm1', kind: 'fact', title: 'The river is wide', body: 'The river runs wide and slow past the mill.', importance: 3, status: 'active' },
      { id: 'm2', kind: 'fact', title: 'The river is wide and slow', body: 'The river runs wide and slow past the old mill.', importance: 2, status: 'active' },
    ],
  };
  const data = {
    chapters: [
      { id: 'c1', number: 1, title: 'Begin', content: 'Mara crossed the river.' },
      { id: 'c2', number: 2, title: 'Fall', content: 'Mara fell from the bridge.' },
      { id: 'c3', number: 3, title: 'After', content: 'Mara laughed at sunrise and ran home.' },
    ],
    entities: [
      { id: 'mara', type: 'Character', name: 'Mara', profile: {}, stateHistory: [
        { chapter: 1, age: 20, physicalCondition: 90, abilities: ['climb'] },
        { chapter: 2, age: 31, physicalCondition: 0, abilities: ['climb', 'swim'] },
      ] },
    ],
    relationships: [], secrets: [], timeline: [], mangaProjects: [], dismissedConflicts: [], memory: [],
  };
  const issues = analyzeConsistency(novel, data, 'main');
  const kinds = new Set(issues.map(i => i.kind));
  assert.ok(kinds.has('age-inconsistency'), [...kinds].join(','));
  assert.ok(kinds.has('ability-change'));
  assert.ok(kinds.has('apparent-death-mention'));
  assert.ok(kinds.has('duplicate-memory'));

  // Lifecycle merge: author decisions survive re-analysis; vanished issues resolve.
  novel.consistencyIssues = [];
  mergeIssues(novel, issues);
  const age = novel.consistencyIssues.find(i => i.kind === 'age-inconsistency');
  age.status = 'ignored';
  mergeIssues(novel, issues);
  assert.equal(novel.consistencyIssues.find(i => i.id === age.id).status, 'ignored');
  mergeIssues(novel, []);
  const summary = issueSummary(novel.consistencyIssues);
  assert.equal(summary.open, 0);
  assert.ok(summary.resolved >= 1);
});

/* ---------------------------------------------------------- HTTP: memories */

test('memory manager: CRUD, version history, retrieval preview, cross-project isolation', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-mem@example.com');
  const bob = await register(server, 'Bob', 'bob-mem@example.com');
  const novelA = await makeNovel(server, alice, 'Memory Story A');
  const novelB = await makeNovel(server, alice, 'Memory Story B');
  const chapter = await addChapter(server, alice, novelA, 'Opening', 1, 'The harbor woke before dawn.');

  const created = await request(server, `/novels/${novelA}/memories`, { method: 'POST', cookie: alice, body: { kind: 'rule', title: 'Ember Pact', body: 'Magic costs a memory, willingly given or taken.', importance: 5, pinned: true, chapterId: chapter.id } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const memoryId = created.data.memory.id;
  assert.equal(created.data.memory.status, 'active');

  const fact = await request(server, `/novels/${novelA}/memories`, { method: 'POST', cookie: alice, body: { kind: 'fact', title: 'Harbor wages', body: 'Dockworkers earn three shells a week.', importance: 2 } });
  assert.equal(fact.status, 201);

  const patched = await request(server, `/novels/${novelA}/memories/${memoryId}`, { method: 'PATCH', cookie: alice, body: { body: 'Magic costs a memory. The giver chooses which one.' } });
  assert.equal(patched.status, 200);
  assert.equal(patched.data.memory.versions.length, 1);
  assert.match(patched.data.memory.versions[0].body, /willingly given or taken/);

  const search = await request(server, `/novels/${novelA}/memories?q=wages`, { cookie: alice });
  assert.equal(search.data.memories.length, 1);
  assert.equal(search.data.memories[0].title, 'Harbor wages');

  const preview = await request(server, `/novels/${novelA}/memory-context?text=${encodeURIComponent('what does magic cost in this world')}`, { cookie: alice });
  assert.equal(preview.data.used[0].id, memoryId);
  assert.match(preview.data.memories[0].body, /giver chooses/);

  // Isolation: other project of same user is empty; other user's project is invisible.
  const otherProject = await request(server, `/novels/${novelB}/memories`, { cookie: alice });
  assert.equal(otherProject.data.memories.length, 0);
  const bobNovel = await makeNovel(server, bob, 'Bob Story');
  assert.equal((await request(server, `/novels/${bobNovel}/memories`, { cookie: alice })).status, 404);
  assert.equal((await request(server, `/novels/${novelA}/memories`, { cookie: bob })).status, 404);
});

/* ---------------------------------------------------------- HTTP: suggestions */

test('memory suggestions mine recurring names and stay inactive until accepted', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-suggest@example.com');
  const novel = await makeNovel(server, alice, 'Suggestion Story');
  await addChapter(server, alice, novel, 'One', 1, 'The ferry left Silverpine Harbor at dawn. Silverpine Harbor was quiet.');
  await addChapter(server, alice, novel, 'Two', 2, 'By noon Silverpine Harbor filled with gulls. The ferry returned to Silverpine Harbor slowly.');
  const suggested = await request(server, `/novels/${novel}/memories/suggest`, { method: 'POST', cookie: alice, body: {} });
  assert.equal(suggested.status, 201, JSON.stringify(suggested.data));
  const found = suggested.data.created.find(m => m.title === 'Silverpine Harbor');
  assert.ok(found, JSON.stringify(suggested.data.created.map(m => m.title)));
  assert.equal(found.status, 'suggested');

  const previewBefore = await request(server, `/novels/${novel}/memory-context?text=Silverpine`, { cookie: alice });
  assert.ok(!previewBefore.data.used.some(u => u.id === found.id));

  const accepted = await request(server, `/novels/${novel}/memories/${found.id}`, { method: 'PATCH', cookie: alice, body: { status: 'active', body: 'Silverpine Harbor: the ferry port where the story opens.' } });
  assert.equal(accepted.data.memory.status, 'active');
  const previewAfter = await request(server, `/novels/${novel}/memory-context?text=Silverpine`, { cookie: alice });
  assert.ok(previewAfter.data.used.some(u => u.id === found.id));
});

/* ---------------------------------------------------------- HTTP: consistency */

test('consistency engine: seeded contradictions detected, lifecycle respected, fix renumbers chapter', async () => {
  // Duplicate chapter numbers cannot be created through the API (rightly
  // rejected), so seed a legacy/imported-style store directly.
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-intel-fixture-'));
  const file = path.join(directory, 'store.json');
  const entity = (id, name) => ({ id, type: 'Character', name, role: 'Lead', description: `${name} of the harbor.`, color: '#7dd3fc', x: 100, y: 100, featured: false, notes: [], psychology: {}, state: {}, stateHistory: [] });
  const chapter = (id, number, title, content) => ({ id, number, title, content, status: 'Draft', revision: 1, versions: [], scenes: [], updated: '2026-12-24T00:00:00.000Z' });
  const novel = {
    id: 'novel-consistency', title: 'Consistency Story', genre: 'Fantasy', description: '', cover: '/assets/cover.jpg',
    publication: { visibility: 'private', chapters: {}, warnings: [] },
    mainBranchId: 'main', activeBranchId: 'main', updated: '2026-12-24T00:00:00.000Z',
    memories: [], consistencyIssues: [], plotVersions: [],
    branches: [{ id: 'main', name: 'Main storyline', description: '', status: 'main', forkChapter: 0, created: '2026-12-24T00:00:00.000Z', consequences: [], data: {
      entities: [entity('kael', 'Kael Voss'), entity('lyra', 'Lyra Ashford')],
      relationships: [
        { id: 'r1', from: 'kael', to: 'lyra', label: 'Trusts', status: 'approved', description: '' },
        { id: 'r2', from: 'kael', to: 'lyra', label: 'Distrusts', status: 'approved', description: '' },
      ],
      secrets: [{ id: 'secret-deed', title: 'The stolen deed', description: 'The deed was forged.', entityId: 'kael', knowledge: { kael: 'Knows', lyra: 'Does not know' }, plannedChapter: 5, actualChapter: null, consequences: '', notes: '', revealedAt: { kael: 2 } }],
      chapters: [
        chapter('c1', 1, 'Start', 'Kael arrived in Silverpine.'),
        chapter('c2', 2, 'Middle A', 'They argued about the map.'),
        chapter('c3', 2, 'Middle B', 'The duplicate chapter.'),
        chapter('c4', 4, 'Later', 'Kael left at dawn.'),
      ],
      timeline: [{ id: 'e1', title: 'Future battle', chapter: 99, date: '', description: 'Not yet written.', entityIds: ['kael'], type: 'Planned' }],
      chats: {}, notes: [], memory: [], dismissedConflicts: [], assets: [], mangaProjects: [],
    } }],
  };
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 5, novels: [novel], accounts: [], sessions: [], passwordResets: [], emailVerifications: [], files: [], journals: [], reading: [], community: [], notifications: [], aiUsage: {} }));
  const port = await freePort();
  const env = { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: file, OPENAI_API_KEY: '', INKVERSE_JOBS: 'off' };
  delete env.INKVERSE_AUTH_MODE; delete env.INKVERSE_API_TOKEN; delete env.INKVERSE_PROJECT_TOKENS;
  const child = spawn(process.execPath, ['server/index.js'], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', c => logs += c); child.stderr.on('data', c => logs += c);
  await new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error(logs)), 30000); child.stdout.on('data', c => { if (c.toString().includes('Inkverse AI is ready')) { clearTimeout(t); resolve(); } }); });
  servers.push({ child });
  const base = `http://127.0.0.1:${port}/api`;
  const call = async (url, method = 'GET', body) => { const r = await fetch(`${base}${url}`, { method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; };

  const analyzed = await call(`/novels/${novel.id}/consistency/analyze`, 'POST', {});
  assert.equal(analyzed.status, 200, JSON.stringify(analyzed.data));
  const kinds = new Set(analyzed.data.issues.map(i => i.kind));
  for (const expected of ['duplicate-chapter-number', 'chapter-number-gap', 'secret-known-early', 'relationship-conflict', 'event-unknown-chapter']) {
    assert.ok(kinds.has(expected), `${expected} missing from ${[...kinds].join(',')}`);
  }
  assert.ok(analyzed.data.summary.critical >= 2, JSON.stringify(analyzed.data.summary));

  // Ignore is sticky across re-analysis (never auto-reopened).
  const conflict = analyzed.data.issues.find(i => i.kind === 'relationship-conflict');
  const ignored = await call(`/novels/${novel.id}/consistency/${conflict.id}`, 'PATCH', { status: 'ignored', note: 'They fall out later; intentional.' });
  assert.equal(ignored.data.issue.status, 'ignored');
  const reanalyzed = await call(`/novels/${novel.id}/consistency/analyze`, 'POST', {});
  assert.equal(reanalyzed.data.issues.find(i => i.id === conflict.id).status, 'ignored');

  // Accept-fix renumbers the duplicate chapter (author-approved only).
  const dup = reanalyzed.data.issues.find(i => i.kind === 'duplicate-chapter-number');
  assert.ok(dup.fix);
  const fixed = await call(`/novels/${novel.id}/consistency/${dup.id}/accept-fix`, 'POST', {});
  assert.equal(fixed.status, 200, JSON.stringify(fixed.data));
  assert.equal(fixed.data.issue.status, 'resolved');
  const snapshot = (await call(`/novels/${novel.id}`)).data.data;
  const numbers = snapshot.chapters.map(c => c.number).sort((a, b) => a - b);
  assert.equal(new Set(numbers).size, numbers.length, `duplicate remains: ${numbers}`);
});

/* ---------------------------------------------------------- HTTP: co-author */

test('co-author: local summarise/grammar work without a provider; other actions honestly 503; manuscript untouched', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-coauthor@example.com');
  const novel = await makeNovel(server, alice, 'Coauthor Story');
  const chapter = await addChapter(server, alice, novel, 'Draft', 1, 'Kael packed his bag. i dont know  why he stayed , really. The ferry horn sounded twice over the harbor.');

  const summary = await request(server, `/novels/${novel}/coauthor`, { method: 'POST', cookie: alice, body: { action: 'summarise', chapterId: chapter.id } });
  assert.equal(summary.status, 200, JSON.stringify(summary.data));
  assert.equal(summary.data.provider, 'local-extractive');
  assert.match(summary.data.suggestion, /ferry|Kael/);

  const grammar = await request(server, `/novels/${novel}/coauthor`, { method: 'POST', cookie: alice, body: { action: 'fix-grammar', text: 'i dont know  this , really' } });
  assert.equal(grammar.status, 200);
  assert.match(grammar.data.suggestion, /don’t/);

  const rewrite = await request(server, `/novels/${novel}/coauthor`, { method: 'POST', cookie: alice, body: { action: 'rewrite', text: 'Kael walked to the door.' } });
  assert.equal(rewrite.status, 503, JSON.stringify(rewrite.data));
  assert.match(rewrite.data.error, /configured AI provider/);

  const after = (await request(server, `/novels/${novel}`, { cookie: alice })).data.data.chapters.find(c => c.id === chapter.id);
  assert.equal(after.content, chapter.content, 'co-author suggestions must never modify the manuscript on their own');
});

/* ---------------------------------------------------------- HTTP: provider path (stub Ollama) */

async function startOllamaStub(content) {
  const seen = [];
  const stub = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      seen.push(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: { content }, prompt_eval_count: 42, eval_count: 17 }));
    });
  });
  await new Promise(r => stub.listen(0, '127.0.0.1', r));
  return { stub, port: stub.address().port, seen };
}

test('co-author + plot generate use the configured provider with project memory in context', async () => {
  const { stub, port, seen } = await startOllamaStub('A richer, rewritten passage.');
  stubs.push(stub);
  const server = await start({ INKVERSE_TEXT_PROVIDER: 'ollama', OLLAMA_BASE_URL: `http://127.0.0.1:${port}` });
  const alice = await register(server, 'Alice', 'alice-provider@example.com');
  const novel = await makeNovel(server, alice, 'Provider Story');
  await addChapter(server, alice, novel, 'One', 1, 'Kael reached the harbor as the fog lifted.');
  await request(server, `/novels/${novel}/memories`, { method: 'POST', cookie: alice, body: { kind: 'style', title: 'Voice', body: 'Terse sentences. Magic costs a memory.', importance: 5 } });

  const rewritten = await request(server, `/novels/${novel}/coauthor`, { method: 'POST', cookie: alice, body: { action: 'rewrite', text: 'Kael went to the harbor.' } });
  assert.equal(rewritten.status, 200, JSON.stringify(rewritten.data));
  assert.equal(rewritten.data.suggestion, 'A richer, rewritten passage.');
  assert.equal(rewritten.data.provider, 'ollama');
  assert.ok(rewritten.data.contextUsed.length >= 1);
  assert.ok(seen.some(body => body.includes('Magic costs a memory')), 'project memory reached the provider prompt');

  // Generation also receives retrieved project memories.
  seen.length = 0;
  const generated = await request(server, `/novels/${novel}/generate`, { method: 'POST', cookie: alice, body: { prompt: 'Kael uses magic at the harbor to calm the storm' } });
  assert.equal(generated.status, 200, JSON.stringify(generated.data));
  assert.ok(seen.some(body => body.includes('Magic costs a memory')), 'generation context includes project memory');
});

test('AI usage is attributed to the acting account', async () => {
  const { stub, port } = await startOllamaStub('Attributed passage.');
  stubs.push(stub);
  const server = await start({ INKVERSE_TEXT_PROVIDER: 'ollama', OLLAMA_BASE_URL: `http://127.0.0.1:${port}` });
  const alice = await register(server, 'Alice Attr', 'alice-attribution@example.com');
  const bob = await register(server, 'Bob Attr', 'bob-attribution@example.com');
  const novel = await makeNovel(server, alice, 'Attribution Story');
  await addChapter(server, alice, novel, 'One', 1, 'Kael reached the harbor as the fog lifted.');
  const rewritten = await request(server, `/novels/${novel}/coauthor`, { method: 'POST', cookie: alice, body: { action: 'rewrite', text: 'Kael went to the harbor.' } });
  assert.equal(rewritten.status, 200, JSON.stringify(rewritten.data));
  const status = await request(server, '/providers/status', { cookie: alice });
  assert.equal(status.status, 200, JSON.stringify(status.data));
  assert.ok(status.data.yourUsage, 'caller usage recorded');
  assert.equal(status.data.yourUsage.requests, 1);
  assert.ok(status.data.yourUsage.inputTokens >= 42, `expected stub prompt tokens attributed, got ${status.data.yourUsage.inputTokens}`);
  const bobStatus = await request(server, '/providers/status', { cookie: bob });
  assert.equal(bobStatus.data.yourUsage, null, 'usage is not shared across accounts');
});

test('plot architect: versions, nodes, connections, derive skeleton, pacing analysis', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-plot@example.com');
  const novel = await makeNovel(server, alice, 'Plot Story');
  const long = 'word '.repeat(300);
  await addChapter(server, alice, novel, 'Opening', 1, 'A quiet morning in the harbor town. ' + long);
  await addChapter(server, alice, novel, 'Rising', 2, 'word '.repeat(320));
  await addChapter(server, alice, novel, 'Dawn', 3, 'Short. Very short chapter.');
  await addChapter(server, alice, novel, 'Finale', 4, long + ' But then the bell rang twice?');

  const versionRes = await request(server, `/novels/${novel}/plot`, { method: 'POST', cookie: alice, body: { name: 'Main outline' } });
  assert.equal(versionRes.status, 201, JSON.stringify(versionRes.data));
  const versionId = versionRes.data.version.id;

  const derived = await request(server, `/novels/${novel}/plot/${versionId}/derive`, { method: 'POST', cookie: alice, body: {} });
  assert.equal(derived.status, 200, JSON.stringify(derived.data));
  const nodes = derived.data.version.nodes;
  assert.ok(nodes.length >= 3);
  assert.equal(nodes[0].beat, 'beginning');
  assert.equal(nodes.at(-1).beat, 'resolution');
  assert.ok(nodes[0].connectsTo.length === 1);

  const nodeRes = await request(server, `/novels/${novel}/plot/${versionId}/nodes`, { method: 'POST', cookie: alice, body: { beat: 'twist', title: 'The deed is forged', summary: 'Everything reframes.' } });
  assert.equal(nodeRes.status, 201, JSON.stringify(nodeRes.data));
  const twistId = nodeRes.data.node.id;
  const connected = await request(server, `/novels/${novel}/plot/${versionId}/nodes/${nodes[0].id}/connect`, { method: 'POST', cookie: alice, body: { targetNodeId: twistId } });
  assert.ok(connected.data.version.nodes.find(n => n.id === nodes[0].id).connectsTo.includes(twistId));

  const pacing = await request(server, `/novels/${novel}/plot-analysis`, { cookie: alice });
  assert.equal(pacing.status, 200);
  assert.ok(pacing.data.warnings.some(w => w.type === 'short-chapter' && w.chapter === 3), JSON.stringify(pacing.data.warnings));
  assert.equal(pacing.data.cliffhanger.signal, 'strong');

  // Local generate falls back to a derived skeleton, honestly labelled.
  const generated = await request(server, `/novels/${novel}/plot/generate`, { method: 'POST', cookie: alice, body: { premise: 'A ferryman discovers the tide returns memories.' } });
  assert.equal(generated.status, 201, JSON.stringify(generated.data));
  assert.equal(generated.data.provider, 'local-skeleton');

  // Unknown fields / invalid beats rejected by validation.
  const bad = await request(server, `/novels/${novel}/plot/${versionId}/nodes`, { method: 'POST', cookie: alice, body: { beat: 'banana', title: 'Nope' } });
  assert.equal(bad.status, 400);
});
