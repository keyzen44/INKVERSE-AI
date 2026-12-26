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
  await t.test('asset links, avatar cleanup, and destructive backups stay consistent', async () => {
    const base = '/novels/last-ember';
    const unlink = await request(`${base}/assets/a2`, 'PATCH', { entityId: '' });
    assert.equal(unlink.status, 200); assert.equal(unlink.data.data.entities.find(e => e.id === 'kael').avatar, undefined); assert.equal(unlink.data.data.assets.find(a => a.id === 'a2').entityId, null);
    const relink = await request(`${base}/assets/a2`, 'PATCH', { entityId: 'kael' });
    assert.equal(relink.data.data.entities.find(e => e.id === 'kael').avatar, '/assets/kael.jpg');
    const removed = await request(`${base}/assets/a2`, 'DELETE');
    assert.equal(removed.status, 200); assert.equal(removed.data.data.entities.find(e => e.id === 'kael').avatar, undefined); assert.ok(!removed.data.data.assets.some(a => a.id === 'a2'));
    assert.ok(fs.existsSync(path.join(directory, 'store.json.bak')));
    const restored = await request(`${base}/assets`, 'POST', { name: 'Kael portrait restored', type: 'Character portrait', url: '/assets/kael.jpg', entityId: 'kael' });
    assert.equal(restored.status, 201); assert.equal(restored.data.data.entities.find(e => e.id === 'kael').avatar, '/assets/kael.jpg');
    const secret = await request(`${base}/secrets`, 'POST', { title: 'Temporary linked secret', entityId: 'crown' });
    const secretId = secret.data.data.secrets.find(s => s.title === 'Temporary linked secret').id;
    const deletedSecret = await request(`${base}/secrets/${secretId}`, 'DELETE');
    assert.ok(deletedSecret.data.data.entities.some(e => e.id === 'crown'));
  });
  await t.test('entity deletion cleans relationships, events, assets, and secret knowledge', async () => {
    const base = '/novels/last-ember';
    const entity = await request(`${base}/entities`, 'POST', { name: 'Temporary character', type: 'Character' });
    const id = entity.data.data.entities.find(e => e.name === 'Temporary character').id;
    await request(`${base}/relationships`, 'POST', { from: id, to: 'kael', label: 'Temporary link' });
    await request(`${base}/events`, 'POST', { title: 'Temporary event', entityIds: [id] });
    await request(`${base}/assets`, 'POST', { name: 'Temporary portrait', url: '/assets/kael.jpg', entityId: id });
    await request(`${base}/secrets/secret-brother`, 'PATCH', { characterId: id, knowledge: 'Knows', chapter: 2 });
    const removed = await request(`${base}/entities/${id}`, 'DELETE');
    assert.equal(removed.status, 200); assert.ok(!removed.data.data.relationships.some(r => r.from === id || r.to === id)); assert.ok(!removed.data.data.timeline.some(e => e.entityIds.includes(id))); assert.ok(!removed.data.data.assets.some(a => a.entityId === id)); assert.equal(removed.data.data.secrets.find(s => s.id === 'secret-brother').knowledge[id], undefined); assert.equal(removed.data.data.secrets.find(s => s.id === 'secret-brother').revealedAt[id], undefined);
  });
  await t.test('graph positions persist and reset restores defaults without changing branches', async () => {
    const base = '/novels/last-ember';
    const moved = await request(`${base}/entities/kael`, 'PATCH', { x: 120, y: 140, branchId: 'main' });
    assert.equal(moved.status, 200); assert.equal(moved.data.data.entities.find(e => e.id === 'kael').x, 120);
    const persisted = await request(`${base}?branchId=main`); assert.equal(persisted.data.data.entities.find(e => e.id === 'kael').y, 140);
    const reset = await request(`${base}/graph/reset`, 'POST', { branchId: 'main' });
    assert.equal(reset.status, 200); const kael = reset.data.data.entities.find(e => e.id === 'kael'); assert.equal(kael.x, 365); assert.equal(kael.y, 160);
    assert.equal((await request(`${base}?branchId=branch-late`)).data.data.entities.find(e => e.id === 'kael').x, 365);
    const branchOnly = await request(`${base}/entities`, 'POST', { branchId: 'branch-late', name: 'Late-only entity', type: 'Object' });
    const branchOnlyId = branchOnly.data.data.entities.find(e => e.name === 'Late-only entity').id;
    assert.equal((await request(`${base}/relationships`, 'POST', { branchId: 'main', from: 'kael', to: branchOnlyId, label: 'Invalid cross-branch' })).status, 404);
    assert.ok(!(await request(`${base}?branchId=main`)).data.data.entities.some(e => e.id === branchOnlyId));
  });
  await t.test('generation does not mutate chapters and roleplay is exploratory until canon', async () => {
    const before = (await request('/novels/last-ember')).data.data.chapters.length;
    const generated = await request('/novels/last-ember/generate', 'POST', { prompt: 'Kael and Lyra search the citadel.', style: 'Mystery' });
    assert.equal(generated.status, 200); assert.equal(generated.data.stages.length, 8);
    assert.equal((await request('/novels/last-ember')).data.data.chapters.length, before);
    const chat = await request('/novels/last-ember/chat', 'POST', { characterId: 'kael', message: 'What do you want most?', mode: 'In Character' });
    assert.equal(chat.status, 200); assert.equal(chat.data.reply.canon, false);
    assert.equal((await request(`/novels/last-ember/chat/${chat.data.reply.id}/notes`, 'POST', { characterId: 'lyra' })).status, 404);
    const saved = await request(`/novels/last-ember/chat/${chat.data.reply.id}/notes`, 'POST', { characterId: 'kael' });
    assert.equal(saved.data.data.entities.find(e => e.id === 'kael').notes.length, 1);
    const savedAgain = await request(`/novels/last-ember/chat/${chat.data.reply.id}/notes`, 'POST', { characterId: 'kael' });
    assert.equal(savedAgain.data.data.entities.find(e => e.id === 'kael').notes.length, 1);
    const canon = await request(`/novels/last-ember/chat/${chat.data.reply.id}/canon`, 'POST', { characterId: 'kael' });
    assert.ok(canon.data.data.memory.some(m => m.type === 'Canonical character note'));
    const canonAgain = await request(`/novels/last-ember/chat/${chat.data.reply.id}/canon`, 'POST', { characterId: 'kael' });
    assert.equal(canonAgain.data.data.memory.filter(m => m.type === 'Canonical character note').length, 1);
  });
  await t.test('branches isolate state, compare, merge, and preserve a promotion backup', async () => {
    const main = (await request('/novels/last-ember')).data;
    const created = await request('/novels/last-ember/branches', 'POST', { name: 'What if the friend was safe?', description: 'The friend was never in danger.', forkChapter: 2 });
    assert.equal(created.status, 201); const id = created.data.branchId;
    assert.equal(created.data.data.chapters.length, 2); assert.equal(created.data.data.secrets.find(s => s.id === 'secret-crown').knowledge.kael, 'Does not know'); assert.equal(created.data.data.secrets.find(s => s.id === 'secret-crown').revealedAt.kael, undefined);
    assert.equal((await request('/novels/last-ember?branchId=main')).data.data.secrets.find(s => s.id === 'secret-crown').knowledge.kael, 'Knows');
    assert.equal((await request('/novels/last-ember/branches', 'POST', { name: 'What if the friend was safe?', forkChapter: 2 })).status, 409);
    const changed = await request('/novels/last-ember/characters/kael/state', 'POST', { branchId: id, chapter: 2, state: { confidence: 12 } });
    assert.equal(changed.data.data.entities.find(e => e.id === 'kael').state.confidence, 12);
    assert.equal((await request('/novels/last-ember?branchId=main')).data.data.entities.find(e => e.id === 'kael').state.confidence, main.data.entities.find(e => e.id === 'kael').state.confidence);
    const comparison = await request(`/novels/last-ember/compare?left=main&right=${id}`);
    assert.equal(comparison.data.right.branchId, id);
    const merged = await request(`/novels/last-ember/branches/${id}/merge`, 'POST', { targetId: 'main', ideas: ['A safer path reveals a deeper mystery.'] });
    assert.ok(merged.data.data.memory.some(m => m.text === 'A safer path reveals a deeper mystery.'));
    const mergedAgain = await request(`/novels/last-ember/branches/${id}/merge`, 'POST', { targetId: 'main', ideas: ['A safer path reveals a deeper mystery.'] });
    assert.equal(mergedAgain.data.data.memory.filter(m => m.text === 'A safer path reveals a deeper mystery.').length, 1);
    const archived = await request(`/novels/last-ember/branches/${id}/archive`, 'POST', {}); assert.equal(archived.data.branches.find(b => b.id === id).status, 'archived');
    const restored = await request(`/novels/last-ember/branches/${id}/archive`, 'POST', {}); assert.equal(restored.data.branches.find(b => b.id === id).status, 'active');
    assert.equal((await request('/novels/last-ember/branches/main/archive', 'POST', {})).status, 400);
    const promoted = await request(`/novels/last-ember/branches/${id}/promote`, 'POST', {});
    assert.equal(promoted.data.mainBranchId, id); assert.equal(promoted.data.branches.find(b => b.id === 'main').status, 'archived');
  });
  await t.test('invalid input is rejected', async () => {
    const result = await request('/novels/last-ember/entities', 'POST', { name: '', type: 'Character' });
    assert.equal(result.status, 400);
  });
});

test.after(() => { server.kill(); fs.rmSync(directory, { recursive: true, force: true }); });

test('cover assets can be applied as the story cover and reset', async () => {
  const base = '/novels/last-ember';
  const tiny = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  const created = await request(`${base}/assets`, 'POST', { name: 'Attribution cover', type: 'Cover', url: tiny });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.ok(created.data.createdAsset?.id, 'created asset returned to the caller');
  const applied = await request(base, 'PATCH', { coverAssetId: created.data.createdAsset.id });
  assert.equal(applied.status, 200, JSON.stringify(applied.data));
  assert.equal(applied.data.cover, tiny);
  const bogus = await request(base, 'PATCH', { coverAssetId: 'asset-nope' });
  assert.equal(bogus.status, 400);
  const reset = await request(base, 'PATCH', { coverAssetId: null });
  assert.equal(reset.status, 200, JSON.stringify(reset.data));
  assert.equal(reset.data.cover, '/assets/cover.jpg');
});
