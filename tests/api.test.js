import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const port = 5188;
const base = `http://127.0.0.1:${port}/api`;
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-test-'));
let server;
const request = async (url, method = 'GET', body) => { const response = await fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: response.status, data: await response.json() }; };

await new Promise((resolve, reject) => {
  server = spawn(process.execPath, ['server/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), NODE_ENV: 'production', OPENAI_API_KEY: '', INKVERSE_DATA_FILE: path.join(directory, 'store.json') }, stdio: ['ignore', 'pipe', 'pipe'] });
  const timer = setTimeout(() => reject(new Error('Test server did not start.')), 10000);
  server.stdout.on('data', data => { if (data.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
  server.on('exit', code => { if (code) { clearTimeout(timer); reject(new Error(`Test server exited: ${code}`)); } });
});

process.on('exit', () => { server?.kill(); fs.rmSync(directory, { recursive: true, force: true }); });

test('API keeps graph suggestions, knowledge, drafts, and branches connected', async t => {
  await t.test('loads a structured story and detects conflicts', async () => {
    const { status, data } = await request('/novels/last-ember');
    assert.equal(status, 200); assert.equal(data.stats.entities, 12); assert.equal(data.conflicts.length, 3);
  });
  await t.test('manual entities and connections are persisted; suggestions require approval', async () => {
    const created = await request('/novels/last-ember/entities', 'POST', { name: 'The Glass Key', type: 'Object', description: 'A key that remembers doors.' });
    assert.equal(created.status, 201); const id = created.data.data.entities.find(e => e.name === 'The Glass Key').id;
    const relation = await request('/novels/last-ember/relationships', 'POST', { from: 'kael', to: id, label: 'Owns' });
    assert.equal(relation.status, 201); assert.ok(relation.data.data.relationships.some(r => r.from === 'kael' && r.to === id && r.status === 'approved'));
    const suggestion = relation.data.data.relationships.find(r => r.status === 'suggested');
    const approved = await request(`/novels/last-ember/relationships/${suggestion.id}`, 'PATCH', { status: 'approved' });
    assert.equal(approved.data.data.relationships.find(r => r.id === suggestion.id).status, 'approved');
  });
  await t.test('knowledge changes update conflict detection', async () => {
    const result = await request('/novels/last-ember/secrets/secret-brother', 'PATCH', { characterId: 'lyra', knowledge: 'Knows', chapter: 4 });
    assert.equal(result.data.data.secrets.find(s => s.id === 'secret-brother').knowledge.lyra, 'Knows');
    assert.ok(!result.data.conflicts.some(c => c.type === 'Knowledge'));
  });
  await t.test('generation does not mutate chapters and roleplay is exploratory until canon', async () => {
    const before = (await request('/novels/last-ember')).data.data.chapters.length;
    const generated = await request('/novels/last-ember/generate', 'POST', { prompt: 'Kael and Lyra search the citadel.', style: 'Mystery' });
    assert.equal(generated.status, 200); assert.equal(generated.data.stages.length, 8);
    assert.equal((await request('/novels/last-ember')).data.data.chapters.length, before);
    const chat = await request('/novels/last-ember/chat', 'POST', { characterId: 'kael', message: 'What do you want most?', mode: 'In Character' });
    assert.equal(chat.status, 200); assert.equal(chat.data.reply.canon, false);
    const saved = await request(`/novels/last-ember/chat/${chat.data.reply.id}/notes`, 'POST', { characterId: 'kael' });
    assert.equal(saved.data.data.entities.find(e => e.id === 'kael').notes.length, 1);
    const canon = await request(`/novels/last-ember/chat/${chat.data.reply.id}/canon`, 'POST', { characterId: 'kael' });
    assert.ok(canon.data.data.memory.some(m => m.type === 'Canonical character note'));
  });
  await t.test('branches isolate state, compare, merge, and preserve a promotion backup', async () => {
    const main = (await request('/novels/last-ember')).data;
    const created = await request('/novels/last-ember/branches', 'POST', { name: 'What if the friend was safe?', description: 'The friend was never in danger.', forkChapter: 2 });
    assert.equal(created.status, 201); const id = created.data.branchId;
    const changed = await request('/novels/last-ember/characters/kael/state', 'POST', { branchId: id, chapter: 2, state: { confidence: 12 } });
    assert.equal(changed.data.data.entities.find(e => e.id === 'kael').state.confidence, 12);
    assert.equal((await request('/novels/last-ember?branchId=main')).data.data.entities.find(e => e.id === 'kael').state.confidence, main.data.entities.find(e => e.id === 'kael').state.confidence);
    const comparison = await request(`/novels/last-ember/compare?left=main&right=${id}`);
    assert.equal(comparison.data.right.branchId, id);
    const merged = await request(`/novels/last-ember/branches/${id}/merge`, 'POST', { targetId: 'main', ideas: ['A safer path reveals a deeper mystery.'] });
    assert.ok(merged.data.data.memory.some(m => m.text === 'A safer path reveals a deeper mystery.'));
    const promoted = await request(`/novels/last-ember/branches/${id}/promote`, 'POST', {});
    assert.equal(promoted.data.mainBranchId, id); assert.equal(promoted.data.branches.find(b => b.id === 'main').status, 'archived');
  });
  await t.test('invalid input is rejected', async () => {
    const result = await request('/novels/last-ember/entities', 'POST', { name: '', type: 'Character' });
    assert.equal(result.status, 400);
  });
});

test.after(() => { server.kill(); fs.rmSync(directory, { recursive: true, force: true }); });
