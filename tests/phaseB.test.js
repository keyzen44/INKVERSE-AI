/*
 * Phase B (3D experience) backend verification: saved character models
 * (upload validation, object-storage round trip, project isolation, design
 * preservation, replace/delete lifecycle) and scene element visibility.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const servers = [];
async function start() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-phaseb-'));
  const port = await new Promise(resolve => { const p = net.createServer(); p.listen(0, '127.0.0.1', () => { const n = p.address().port; p.close(() => resolve(n)); }); });
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env, PORT: String(port), NODE_ENV: 'production',
      INKVERSE_DATA_FILE: path.join(directory, 'store.json'),
      INKVERSE_UPLOAD_DIR: path.join(directory, 'uploads'),
      INKVERSE_AUTH_MODE: 'accounts', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '',
      OPENAI_API_KEY: '', INKVERSE_TEXT_PROVIDER: 'local', INKVERSE_JOBS: 'off',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', c => logs += c); child.stderr.on('data', c => logs += c);
  await new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error(logs)), 30000); child.stdout.on('data', c => { if (c.toString().includes('Inkverse AI is ready')) { clearTimeout(t); resolve(); } }); });
  const server = { base: `http://127.0.0.1:${port}/api`, child, directory };
  servers.push(server);
  return server;
}
async function request(server, url, { method = 'GET', cookie, body } = {}) {
  const response = await fetch(`${server.base}${url}`, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  const setCookie = response.headers.get('set-cookie');
  return { status: response.status, data, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}
async function raw(server, url, { method = 'GET', cookie, buffer, headers = {} } = {}) {
  return fetch(`${server.base}${url}`, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: buffer });
}
const register = async (server, name, email) => (await request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password', role: 'both' } })).cookie;
const makeNovel = async (server, cookie, title) => {
  const created = await request(server, '/novels', { method: 'POST', cookie, body: { title, genre: 'Fantasy' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  return created.data.id;
};
const addEntity = async (server, cookie, novelId, body) => {
  const res = await request(server, `/novels/${novelId}/entities`, { method: 'POST', cookie, body });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.data.entities.at(-1);
};
test.after(async () => { for (const s of servers) s.child?.kill?.('SIGTERM'); });

function glbBytes(generator) {
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0', generator } }), 'utf8');
  const pad = (4 - (json.length % 4)) % 4;
  const jsonChunk = Buffer.concat([json, Buffer.alloc(pad, 0x20)]);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'latin1'); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + jsonChunk.length, 8);
  const chunkHead = Buffer.alloc(8);
  chunkHead.writeUInt32LE(jsonChunk.length, 0); chunkHead.writeUInt32LE(0x4e4f534a, 4);
  return Buffer.concat([header, chunkHead, jsonChunk]);
}
const modelUrl = (novel, characterId) => `/novels/${novel}/characters/${characterId}/design/model`;
const upload = (server, novel, characterId, cookie, buffer, name) => raw(server, modelUrl(novel, characterId), {
  method: 'POST', cookie, buffer,
  headers: { 'Content-Type': 'application/octet-stream', 'x-model-name': encodeURIComponent(name) },
});

test('saved character models: validation, round trip, isolation, lifecycle', async () => {
  const server = await start();
  const alice = await register(server, 'Alice Model', 'alice-models@example.com');
  const bob = await register(server, 'Bob Model', 'bob-models@example.com');
  const novel = await makeNovel(server, alice, 'Model Story');
  const hero = await addEntity(server, alice, novel, { name: 'Kael', type: 'Character', description: 'Scout.' });

  // No model yet: download + delete are clean 404s.
  let res = await raw(server, modelUrl(novel, hero.id), { cookie: alice });
  assert.equal(res.status, 404);
  res = await request(server, modelUrl(novel, hero.id), { method: 'DELETE', cookie: alice, body: {} });
  assert.equal(res.status, 404);

  // Garbage bytes and a truncated GLB header are rejected.
  res = await upload(server, novel, hero.id, alice, Buffer.from('not a model at all'), 'fake.glb');
  assert.equal(res.status, 400);
  const truncated = glbBytes('trunc'); truncated.writeUInt32LE(9999, 8);
  res = await upload(server, novel, hero.id, alice, truncated, 'broken.glb');
  assert.equal(res.status, 400);

  // Oversize (>25 MB) is a 413 even with a valid header.
  const oversize = Buffer.alloc(25 * 1024 * 1024 + 1);
  oversize.write('glTF', 0, 'latin1'); oversize.writeUInt32LE(2, 4); oversize.writeUInt32LE(oversize.length, 8);
  res = await upload(server, novel, hero.id, alice, oversize, 'huge.glb');
  assert.equal(res.status, 413);

  // Valid GLB uploads; metadata is public but the storage key never leaks.
  const v1 = glbBytes('v1');
  const up = await upload(server, novel, hero.id, alice, v1, 'kael-scene.glb');
  assert.equal(up.status, 201);
  const upData = await up.json();
  assert.equal(upData.model.name, 'kael-scene.glb');
  assert.equal(upData.model.format, 'glb');
  assert.equal(upData.model.size, v1.length);
  assert.ok(!JSON.stringify(upData).includes('model-m-'), 'storage key must not leak');
  assert.ok(!JSON.stringify(upData).includes('uploads'), 'storage path must not leak');

  // Bytes round-trip byte-for-byte through the authenticated route.
  res = await raw(server, modelUrl(novel, hero.id), { cookie: alice });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /model\/gltf-binary/);
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(v1));

  // Another user cannot read Alice's novel model (project isolation).
  res = await raw(server, modelUrl(novel, hero.id), { cookie: bob });
  assert.equal(res.status, 404);

  // Design reads expose meta; a params PUT preserves the saved model.
  const design = await request(server, `/novels/${novel}/characters/${hero.id}/design`, { cookie: alice });
  assert.equal(design.data.design.model.name, 'kael-scene.glb');
  assert.ok(!JSON.stringify(design.data).includes('model-m-'));
  const put = await request(server, `/novels/${novel}/characters/${hero.id}/design`, { method: 'PUT', cookie: alice, body: { label: 'taller', height: 1.83 } });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  assert.equal(put.data.design.model.name, 'kael-scene.glb');
  res = await raw(server, modelUrl(novel, hero.id), { cookie: alice });
  assert.equal(res.status, 200);

  // Replacement: new bytes win, metadata updates.
  const v2 = glbBytes('v2-with-more-bytes');
  const up2 = await upload(server, novel, hero.id, alice, v2, 'kael-scene-v2.glb');
  assert.equal(up2.status, 201);
  res = await raw(server, modelUrl(novel, hero.id), { cookie: alice });
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(v2));

  // .gltf JSON with external references is rejected; embedded data URIs pass.
  const external = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'https://example.com/evil.bin', byteLength: 4 }] }));
  res = await upload(server, novel, hero.id, alice, external, 'external.gltf');
  assert.equal(res.status, 400);
  const embedded = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'data:application/octet-stream;base64,AA==', byteLength: 1 }] }));
  const up3 = await upload(server, novel, hero.id, alice, embedded, 'embedded.gltf');
  assert.equal(up3.status, 201);
  assert.equal((await up3.json()).model.format, 'gltf');

  // Delete clears the reference and the bytes.
  const del = await request(server, modelUrl(novel, hero.id), { method: 'DELETE', cookie: alice, body: {} });
  assert.equal(del.status, 200);
  assert.equal(del.data.design.model, null);
  res = await raw(server, modelUrl(novel, hero.id), { cookie: alice });
  assert.equal(res.status, 404);
});

test('scene composer: hidden flags persist for cast and props', async () => {
  const server = await start();
  const alice = await register(server, 'Alice Scenes', 'alice-scenes@example.com');
  const novel = await makeNovel(server, alice, 'Scene Story');
  const hero = await addEntity(server, alice, novel, { name: 'Lyra', type: 'Character', description: 'Scout.' });

  const created = await request(server, `/novels/${novel}/scenes3d`, {
    method: 'POST', cookie: alice,
    body: {
      name: 'Hidden test', lighting: 'stage',
      camera: { preset: 'wide', azimuth: 10, elevation: 12, distance: 9, focusIndex: 0 },
      characters: [{ entityId: hero.id, x: 0, z: 0, rotY: 20, pose: 'stand', expression: 'neutral', hidden: true }],
      objects: [{ kind: 'table', label: 'Table', x: 1, z: 1, rotY: 45, scale: 1, hidden: true }],
      dialogue: [],
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.scene.characters[0].hidden, true);
  assert.equal(created.data.scene.objects[0].hidden, true);
  assert.equal(created.data.scene.objects[0].rotY, 45);

  const patched = await request(server, `/novels/${novel}/scenes3d/${created.data.scene.id}`, {
    method: 'PATCH', cookie: alice,
    body: { characters: [{ entityId: hero.id, x: 0, z: 0, rotY: 20, pose: 'stand', expression: 'neutral', hidden: false }] },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  assert.equal(patched.data.scene.characters[0].hidden, false);
});
