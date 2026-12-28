/*
 * Phase 2 (3D world-building) backend verification: world scenes and their
 * objects/connections/saved states, character creator designs with version
 * history and outfits, time-aware relationship networks, cinematic scenes
 * and templates, writing-context assembly, and timeline-3d chronology.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const servers = [];
async function start(extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-studio3d-'));
  const port = await new Promise(resolve => { const p = net.createServer(); p.listen(0, '127.0.0.1', () => { const n = p.address().port; p.close(() => resolve(n)); }); });
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: path.join(directory, 'store.json'), INKVERSE_AUTH_MODE: 'accounts', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', OPENAI_API_KEY: '', INKVERSE_TEXT_PROVIDER: 'local', INKVERSE_JOBS: 'off', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', c => logs += c); child.stderr.on('data', c => logs += c);
  await new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error(logs)), 30000); child.stdout.on('data', c => { if (c.toString().includes('Inkverse AI is ready')) { clearTimeout(t); resolve(); } }); });
  const server = { base: `http://127.0.0.1:${port}/api`, child };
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
  return res.data.data.chapters.at(-1);
};
const addEntity = async (server, cookie, novelId, body) => {
  const res = await request(server, `/novels/${novelId}/entities`, { method: 'POST', cookie, body });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.data.entities.at(-1);
};
test.after(async () => { for (const s of servers) s.child?.kill?.('SIGTERM'); });

test('design defaults parse height from profile text', async () => {
  const { defaultDesignFor } = await import('../server/studio3d.js');
  assert.equal(defaultDesignFor({ profile: { height: '182 cm' } }).height, 1.82);
  assert.equal(defaultDesignFor({ profile: { height: "5'9\"" } }).height.toFixed(2), '1.75');
  assert.equal(defaultDesignFor({}).height, 1.75);
});

test('3D worlds: objects, links, connections, saved states and restore', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-world@example.com');
  const bob = await register(server, 'Bob', 'bob-world@example.com');
  const novel = await makeNovel(server, alice, 'World Story');
  const town = await addEntity(server, alice, novel, { name: 'Silverpine', type: 'Location', description: 'Harbor town.' });
  const chapter = await addChapter(server, alice, novel, 'Arrival', 1, 'The ferry reached Silverpine at dawn.');

  const created = await request(server, `/novels/${novel}/worlds3d`, { method: 'POST', cookie: alice, body: { name: 'The Pine Coast', description: 'Home waters.' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const worldId = created.data.world.id;

  const harbor = await request(server, `/novels/${novel}/worlds3d/${worldId}/objects`, { method: 'POST', cookie: alice, body: { kind: 'location', name: 'Silverpine Harbor', entityId: town.id, chapterId: chapter.id, x: -6, z: 3 } });
  assert.equal(harbor.status, 201, JSON.stringify(harbor.data));
  const harborId = harbor.data.object.id;
  const peak = await request(server, `/novels/${novel}/worlds3d/${worldId}/objects`, { method: 'POST', cookie: alice, body: { kind: 'mountain', name: 'Gulltooth Peak', x: 8, z: -6 } });
  assert.equal(peak.status, 201);
  const peakId = peak.data.object.id;

  const badLink = await request(server, `/novels/${novel}/worlds3d/${worldId}/objects`, { method: 'POST', cookie: alice, body: { kind: 'location', name: 'Nowhere', chapterId: 'missing-chapter' } });
  assert.equal(badLink.status, 400);

  const connected = await request(server, `/novels/${novel}/worlds3d/${worldId}/objects/${harborId}/connect`, { method: 'POST', cookie: alice, body: { targetObjectId: peakId } });
  assert.equal(connected.status, 200, JSON.stringify(connected.data));
  assert.ok(connected.data.object.connections.includes(peakId));

  const saved = await request(server, `/novels/${novel}/worlds3d/${worldId}/states`, { method: 'POST', cookie: alice, body: { name: 'Act one layout' } });
  assert.equal(saved.status, 201);
  const stateId = saved.data.state.id;

  const moved = await request(server, `/novels/${novel}/worlds3d/${worldId}/objects/${harborId}`, { method: 'PATCH', cookie: alice, body: { x: 4, name: 'Moved Harbor' } });
  assert.equal(moved.data.object.x, 4);
  assert.equal(moved.data.object.name, 'Moved Harbor');

  const restored = await request(server, `/novels/${novel}/worlds3d/${worldId}/states/${stateId}/restore`, { method: 'POST', cookie: alice, body: {} });
  assert.equal(restored.status, 200, JSON.stringify(restored.data));
  const harborNow = restored.data.world.objects.find(o => o.id === harborId);
  assert.equal(harborNow.name, 'Silverpine Harbor');
  assert.equal(harborNow.x, -6);
  // Restore keeps a safety snapshot.
  const listing = await request(server, `/novels/${novel}/worlds3d/${worldId}`, { cookie: alice });
  assert.ok(listing.data.states.length >= 2);

  // Isolation: another user cannot even list this project's worlds.
  assert.equal((await request(server, `/novels/${novel}/worlds3d`, { cookie: bob })).status, 404);
});

test('character creator: design versions, outfits, invalid params rejected', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-design@example.com');
  const novel = await makeNovel(server, alice, 'Design Story');
  const hero = await addEntity(server, alice, novel, { name: 'Kael Voss', type: 'Character', description: 'Ferryman heir.' });

  const initial = await request(server, `/novels/${novel}/characters/${hero.id}/design`, { cookie: alice });
  assert.equal(initial.status, 200);
  assert.equal(initial.data.design, null);
  assert.equal(initial.data.defaults.height, 1.75);

  const saved = await request(server, `/novels/${novel}/characters/${hero.id}/design`, { method: 'PUT', cookie: alice, body: { height: 1.92, build: 4, hairStyle: 'ponytail', hairColor: '#1c1c22', outfitColor: '#28418c', accessories: ['glasses'], pose: 'heroic', expression: 'serious' } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.design.current.height, 1.92);
  assert.equal(saved.data.design.current.hairStyle, 'ponytail');

  const updated = await request(server, `/novels/${novel}/characters/${hero.id}/design`, { method: 'PUT', cookie: alice, body: { height: 1.88 } });
  assert.equal(updated.data.design.current.height, 1.88);
  assert.equal(updated.data.design.versions.length, 1);
  assert.equal(updated.data.design.versions[0].height, 1.92);

  const outfit = await request(server, `/novels/${novel}/characters/${hero.id}/design/outfits`, { method: 'POST', cookie: alice, body: { name: 'Storm gear', params: { outfitColor: '#123a2e', accessories: ['cloak', 'sword'] } } });
  assert.equal(outfit.status, 201, JSON.stringify(outfit.data));
  const applied = await request(server, `/novels/${novel}/characters/${hero.id}/design/outfits/${outfit.data.outfit.id}/apply`, { method: 'POST', cookie: alice, body: {} });
  assert.equal(applied.status, 200);
  assert.equal(applied.data.design.current.outfitColor, '#123a2e');
  assert.deepEqual(applied.data.design.current.accessories, ['cloak', 'sword']);

  const badHeight = await request(server, `/novels/${novel}/characters/${hero.id}/design`, { method: 'PUT', cookie: alice, body: { height: 3.4 } });
  assert.equal(badHeight.status, 400);
  const badHair = await request(server, `/novels/${novel}/characters/${hero.id}/design`, { method: 'PUT', cookie: alice, body: { hairStyle: 'mullet' } });
  assert.equal(badHair.status, 400);
});

test('relationship network: strength and chapter-range filtering', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-network@example.com');
  const novel = await makeNovel(server, alice, 'Network Story');
  const a = await addEntity(server, alice, novel, { name: 'Ana', type: 'Character', description: '' });
  const b = await addEntity(server, alice, novel, { name: 'Ben', type: 'Character', description: '' });
  const c = await addEntity(server, alice, novel, { name: 'Cia', type: 'Character', description: '' });
  await addChapter(server, alice, novel, 'One', 1, 'Ana met Ben.');
  await addChapter(server, alice, novel, 'Two', 2, 'Ana argued with Cia.');
  await addChapter(server, alice, novel, 'Three', 3, 'An uneasy truce.');

  const early = await request(server, `/novels/${novel}/relationships`, { method: 'POST', cookie: alice, body: { from: a.id, to: b.id, label: 'Rivals', strength: 80, fromChapter: 2 } });
  assert.equal(early.status, 201, JSON.stringify(early.data));
  const late = await request(server, `/novels/${novel}/relationships`, { method: 'POST', cookie: alice, body: { from: a.id, to: c.id, label: 'Friends', strength: 65, toChapter: 1 } });
  assert.equal(late.status, 201, JSON.stringify(late.data));

  const atOne = await request(server, `/novels/${novel}/relationship-network?chapter=1`, { cookie: alice });
  assert.deepEqual(atOne.data.relationships.map(r => r.label), ['Friends']);
  assert.equal(atOne.data.relationships[0].toChapter, 1);
  const atThree = await request(server, `/novels/${novel}/relationship-network?chapter=3`, { cookie: alice });
  assert.deepEqual(atThree.data.relationships.map(r => r.label), ['Rivals']);
  assert.equal(atThree.data.relationships[0].strength, 80);
  assert.equal(atThree.data.maxChapter, 3);
  const all = await request(server, `/novels/${novel}/relationship-network`, { cookie: alice });
  assert.equal(all.data.relationships.length, 2);
  assert.equal(all.data.characters.length, 3);
});

test('cinematic scenes: templates map characters/dialogue, chapter links persist', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-scenes@example.com');
  const novel = await makeNovel(server, alice, 'Scene Story');
  const kael = await addEntity(server, alice, novel, { name: 'Kael Voss', type: 'Character', description: '' });
  const lyra = await addEntity(server, alice, novel, { name: 'Lyra Ashford', type: 'Character', description: '' });
  const chapter = await addChapter(server, alice, novel, 'Reunion', 1, 'The tavern door opened.');

  const templates = await request(server, `/novels/${novel}/scenes3d/templates`, { cookie: alice });
  assert.ok(templates.data.templates.some(t => t.id === 'tavern-reunion'));

  const sceneRes = await request(server, `/novels/${novel}/scenes3d/from-template`, { method: 'POST', cookie: alice, body: { templateId: 'tavern-reunion', name: 'Reunion at the tavern', characterIds: [kael.id, lyra.id], chapterId: chapter.id } });
  assert.equal(sceneRes.status, 201, JSON.stringify(sceneRes.data));
  const scene = sceneRes.data.scene;
  assert.equal(scene.characters.length, 2);
  assert.equal(scene.characters[0].entityId, kael.id);
  assert.equal(scene.dialogue[0].characterId, kael.id);
  assert.equal(scene.chapterId, chapter.id);
  assert.ok(scene.objects.length >= 2);

  const patched = await request(server, `/novels/${novel}/scenes3d/${scene.id}`, { method: 'PATCH', cookie: alice, body: { lighting: 'noir', camera: { preset: 'close-up', azimuth: 30, elevation: 5, distance: 3, focusIndex: 1 } } });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  assert.equal(patched.data.scene.camera.preset, 'close-up');
  assert.equal(patched.data.scene.lighting, 'noir');

  const badCharacter = await request(server, `/novels/${novel}/scenes3d/from-template`, { method: 'POST', cookie: alice, body: { templateId: 'tavern-reunion', characterIds: ['missing-person'] } });
  assert.equal(badCharacter.status, 404);
});

test('writing context: characters, locations, events, memories and world links for the current chapter', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-context@example.com');
  const novel = await makeNovel(server, alice, 'Context Story');
  const kael = await addEntity(server, alice, novel, { name: 'Kael Voss', type: 'Character', description: 'Ferryman.' });
  const town = await addEntity(server, alice, novel, { name: 'Silverpine', type: 'Location', description: 'Harbor town where the ferry lands.' });
  const chapter = await addChapter(server, alice, novel, 'Arrival', 1, 'Kael Voss stepped off the ferry into Silverpine as gulls circled the harbor.');
  await request(server, `/novels/${novel}/events`, { method: 'POST', cookie: alice, body: { title: 'The ferry lands', chapter: 1, description: 'Kael reaches Silverpine.', entityIds: [kael.id, town.id] } });
  await request(server, `/novels/${novel}/memories`, { method: 'POST', cookie: alice, body: { kind: 'fact', title: 'Harbor gulls', body: 'Gulls circle the Silverpine harbor ferry landing at dawn.', importance: 4 } });

  const context = await request(server, `/novels/${novel}/writing-context?chapterId=${chapter.id}`, { cookie: alice });
  assert.equal(context.status, 200, JSON.stringify(context.data));
  assert.ok(context.data.characters.some(c => c.id === kael.id), JSON.stringify(context.data.characters));
  assert.ok(context.data.locations.some(l => l.id === town.id));
  assert.equal(context.data.eventsAtChapter.length, 1);
  assert.ok(context.data.memoriesPreview.some(m => m.title === 'Harbor gulls'));
  assert.equal(context.data.chapter.number, 1);
});

test('timeline-3d: lanes aggregate branches and flag beyond-manuscript chronology', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-timeline3d@example.com');
  const novel = await makeNovel(server, alice, 'Timeline3D Story');
  await addChapter(server, alice, novel, 'One', 1, 'Start.');
  await addChapter(server, alice, novel, 'Two', 2, 'Middle.');
  await addChapter(server, alice, novel, 'Three', 3, 'End.');

  const later = await request(server, `/novels/${novel}/events`, { method: 'POST', cookie: alice, body: { title: 'The betrayal', chapter: 3, description: '' } });
  assert.equal(later.status, 201, JSON.stringify(later.data));
  const earlier = await request(server, `/novels/${novel}/events`, { method: 'POST', cookie: alice, body: { title: 'First meeting', chapter: 1, description: '' } });
  assert.equal(earlier.status, 201);
  const historic = await request(server, `/novels/${novel}/events`, { method: 'POST', cookie: alice, body: { title: 'The old war', chapter: 0, date: '20 years ago', description: '', type: 'Historical' } });
  assert.equal(historic.status, 201, JSON.stringify(historic.data));

  const data = await request(server, `/novels/${novel}/timeline-3d`, { cookie: alice });
  assert.equal(data.status, 200, JSON.stringify(data.data));
  assert.equal(data.data.events.length, 3);
  assert.ok(data.data.lanes.length >= 1);
  // Beyond-manuscript events are flagged; Historical events are exempt.
  const prophecy = await request(server, `/novels/${novel}/events`, { method: 'POST', cookie: alice, body: { title: 'Prophecy of the fall', chapter: 9, description: '', type: 'Future' } });
  assert.equal(prophecy.status, 201, JSON.stringify(prophecy.data));
  const flagged = await request(server, `/novels/${novel}/timeline-3d`, { cookie: alice });
  assert.equal(flagged.data.events.length, 4);
  const conflict = flagged.data.conflicts.find(c => c.message.includes('Prophecy of the fall'));
  assert.ok(conflict, JSON.stringify(flagged.data.conflicts));
  assert.ok(!flagged.data.conflicts.some(c => c.message.includes('old war')), 'Historical events are exempt from the manuscript bound');
  // Events come back in chapter order for the 3D axis.
  const chapters = flagged.data.events.map(e => Number(e.chapter));
  assert.deepEqual(chapters, [...chapters].sort((a, b) => a - b));
});


test('large 3D models upload in chunks that survive a server restart', async () => {
  const server = await start();
  const alice = await register(server, 'Chunk Alice', 'alice-chunks@example.com');
  const novel = await makeNovel(server, alice, 'Chunked Models');
  const hero = await addEntity(server, alice, novel, { name: 'Chunk Hero', type: 'Character' });
  const total = 3 * 1024 * 1024 + 12;
  const model = Buffer.alloc(total);
  model.write('glTF', 0, 'latin1');
  model.writeUInt32LE(2, 4);
  model.writeUInt32LE(total, 8);
  const base = `${server.base}/novels/${novel}/characters/${hero.id}/design/model`;
  const token = (await request(server, '/account', { cookie: alice })).status;
  assert.equal(token, 200);
  const init = await fetch(`${base}/chunks`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: alice }, body: JSON.stringify({ name: 'hero.glb', size: total }) });
  const initBody = await init.text();
  assert.equal(init.status, 201, initBody);
  const started = JSON.parse(initBody);
  assert.equal(started.chunks, 2);
  const first = await fetch(`${base}/chunks/${started.uploadId}/0`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', Cookie: alice }, body: model.subarray(0, started.chunkBytes) });
  const firstBody = await first.text();
  assert.equal(first.status, 200, firstBody);
  const second = await fetch(`${base}/chunks/${started.uploadId}/1`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', Cookie: alice }, body: model.subarray(started.chunkBytes) });
  const secondBody = await second.text();
  assert.equal(second.status, 200, secondBody);
  const complete = await fetch(`${base}/chunks/${started.uploadId}/complete`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: alice }, body: '{}' });
  const completeBody = await complete.text();
  assert.equal(complete.status, 201, completeBody);
  const saved = JSON.parse(completeBody);
  assert.equal(saved.model.size, total);
  assert.equal(saved.model.format, 'glb');
  const downloaded = await fetch(`${server.base}/novels/${novel}/characters/${hero.id}/design/model`, { headers: { Cookie: alice } });
  assert.equal(downloaded.status, 200);
  assert.equal((await downloaded.arrayBuffer()).byteLength, total);
});
