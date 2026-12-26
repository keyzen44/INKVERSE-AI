/*
 * Advanced 3D Evolution server verification: terrain/environment settings,
 * world-object materials, character design extensions (proportions, joint
 * map, IK target) + shared presets, cinematic scene camera modes/shots/
 * lighting rig, and the reusable asset library (upload validation,
 * thumbnails, apply-to-character, cross-user isolation).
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
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-evo-'));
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
const addCharacter = async (server, cookie, novelId, name) => {
  const res = await request(server, `/novels/${novelId}/entities`, { method: 'POST', cookie, body: { name, type: 'Character', description: 'Test hero.' } });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.data.entities.at(-1);
};
function glbBytes(generator) {
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0', generator }, scenes: [{ nodes: [] }], scene: 0 }), 'utf8');
  const pad = (4 - (json.length % 4)) % 4;
  const jsonChunk = Buffer.concat([json, Buffer.alloc(pad, 0x20)]);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'latin1'); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + jsonChunk.length, 8);
  const chunkHead = Buffer.alloc(8);
  chunkHead.writeUInt32LE(jsonChunk.length, 0); chunkHead.writeUInt32LE(0x4e4f534a, 4);
  return Buffer.concat([header, chunkHead, jsonChunk]);
}
test.after(async () => { for (const s of servers) s.child?.kill?.('SIGTERM'); });

test('evolution: terrain + environment settings persist and validate', async () => {
  const server = await start();
  const cookie = await register(server, 'Evo World', 'evo-world@example.com');
  const novel = await makeNovel(server, cookie, 'Evo World Story');
  const created = await request(server, `/novels/${novel}/worlds3d`, { method: 'POST', cookie, body: { name: 'Sculpted Vale' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const worldId = created.data.world.id;

  const terrain = new Array(1089).fill(0); terrain[544] = 60; // centre peak, 3.0m at 0.05 steps
  const patched = await request(server, `/novels/${novel}/worlds3d/${worldId}`, {
    method: 'PATCH', cookie,
    body: { terrain: terrain.join(','), terrainPaint: '0'.repeat(1089), timeOfDay: 7.5, dayCycle: true, weather: 'rain', wind: 1.4, clouds: true },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  assert.equal(patched.data.world.settings.terrain, terrain.join(','));
  assert.equal(patched.data.world.settings.weather, 'rain');
  assert.equal(patched.data.world.settings.timeOfDay, 7.5);
  assert.equal(patched.data.world.settings.clouds, true);

  const badTerrain = await request(server, `/novels/${novel}/worlds3d/${worldId}`, { method: 'PATCH', cookie, body: { terrain: '1,2,3' } });
  assert.equal(badTerrain.status, 400);
  const badPaint = await request(server, `/novels/${novel}/worlds3d/${worldId}`, { method: 'PATCH', cookie, body: { terrainPaint: '0123' } });
  assert.equal(badPaint.status, 400);
  const badWeather = await request(server, `/novels/${novel}/worlds3d/${worldId}`, { method: 'PATCH', cookie, body: { weather: 'hail' } });
  assert.equal(badWeather.status, 400);

  // Object material finish persists; invalid finishes are rejected.
  const obj = await request(server, `/novels/${novel}/worlds3d/${worldId}/objects`, { method: 'POST', cookie, body: { kind: 'landmark', name: 'Bronze Gate', material: 'metallic' } });
  assert.equal(obj.status, 201, JSON.stringify(obj.data));
  assert.equal(obj.data.object.material, 'metallic');
  const badObj = await request(server, `/novels/${novel}/worlds3d/${worldId}/objects`, { method: 'POST', cookie, body: { kind: 'landmark', name: 'Chrome Gate', material: 'chrome' } });
  assert.equal(badObj.status, 400);
});

test('evolution: design extensions sanitise and presets are shared per novel', async () => {
  const server = await start();
  const cookie = await register(server, 'Evo Char', 'evo-char@example.com');
  const other = await register(server, 'Evo Other', 'evo-other@example.com');
  const novel = await makeNovel(server, cookie, 'Evo Char Story');
  const hero = await addCharacter(server, cookie, novel, 'Sculpted Hero');

  const saved = await request(server, `/novels/${novel}/characters/${hero.id}/design`, {
    method: 'PUT', cookie,
    body: {
      height: 1.82, headScale: 1.2, breadth: 0.9, materialFinish: 'glossy',
      poseJoints: { armRz: 33, headYaw: -15, bogusJoint: 999 },
      ikTarget: { x: 0.4, y: -0.3 },
    },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const current = saved.data.design.current;
  assert.equal(current.headScale, 1.2);
  assert.equal(current.materialFinish, 'glossy');
  assert.deepEqual(current.poseJoints, { armRz: 33, headYaw: -15 });
  assert.deepEqual(current.ikTarget, { x: 0.4, y: -0.3 });

  const clamped = await request(server, `/novels/${novel}/characters/${hero.id}/design`, {
    method: 'PUT', cookie, body: { poseJoints: { armLz: 5000 }, ikTarget: { x: 5, y: 5 } },
  });
  assert.equal(clamped.status, 200);
  assert.deepEqual(clamped.data.design.current.poseJoints, { armLz: 180 });
  assert.deepEqual(clamped.data.design.current.ikTarget, { x: 0.8, y: 0.2 });

  const preset = await request(server, `/novels/${novel}/character-presets`, {
    method: 'POST', cookie, body: { name: 'Weathered scout', params: { height: 1.9, poseJoints: { headYaw: 20 }, materialFinish: 'metallic' } },
  });
  assert.equal(preset.status, 201, JSON.stringify(preset.data));
  const list = await request(server, `/novels/${novel}/character-presets`, { cookie });
  assert.equal(list.data.presets.length, 1);
  assert.equal(list.data.presets[0].params.materialFinish, 'metallic');
  const foreign = await request(server, `/novels/${novel}/character-presets`, { cookie: other });
  assert.equal(foreign.status, 404);
  const removed = await request(server, `/novels/${novel}/character-presets/${preset.data.preset.id}`, { method: 'DELETE', cookie, body: {} });
  assert.equal(removed.status, 200);
  assert.equal(removed.data.presets.length, 0);
});

test('evolution: scene camera modes, shots and lighting rig persist', async () => {
  const server = await start();
  const cookie = await register(server, 'Evo Cine', 'evo-cine@example.com');
  const novel = await makeNovel(server, cookie, 'Evo Cine Story');

  const created = await request(server, `/novels/${novel}/scenes3d`, {
    method: 'POST', cookie,
    body: {
      name: 'Shot Sequence',
      camera: { preset: 'custom', azimuth: 10, elevation: 12, distance: 5, focusIndex: 0, mode: 'orthographic', fov: 35 },
      shots: [{ name: 'Opening', duration: 999, transition: 'dissolve', camera: { preset: 'wide', azimuth: 0, elevation: 20, distance: 10, focusIndex: 0, mode: 'cinematic', fov: 40 } }],
      lightingRig: { key: 2.2, fill: 0.4, rim: 1.6, spot: 2.5, exposure: 1.25, grade: 'warm' },
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const scene = created.data.scene;
  assert.equal(scene.camera.mode, 'orthographic');
  assert.equal(scene.camera.fov, 35);
  assert.equal(scene.shots.length, 1);
  assert.equal(scene.shots[0].duration, 30); // clamped
  assert.equal(scene.shots[0].camera.mode, 'cinematic');
  assert.equal(scene.lightingRig.spot, 2.5);
  assert.equal(scene.lightingRig.grade, 'warm');

  const patched = await request(server, `/novels/${novel}/scenes3d/${scene.id}`, {
    method: 'PATCH', cookie,
    body: { camera: { preset: 'custom', azimuth: 1, elevation: 2, distance: 3, focusIndex: 0, mode: 'telescopic', fov: 500 }, shots: [] },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  assert.equal(patched.data.scene.camera.mode, 'orbit'); // unknown mode falls back safely
  assert.equal(patched.data.scene.camera.fov, 100); // clamped
  assert.deepEqual(patched.data.scene.shots, []);
});

test('evolution: asset library upload, thumbnail, apply-to-character and isolation', async () => {
  const server = await start();
  const cookie = await register(server, 'Evo Assets', 'evo-assets@example.com');
  const other = await register(server, 'Evo Peeker', 'evo-peeker@example.com');
  const novel = await makeNovel(server, cookie, 'Evo Asset Story');
  const hero = await addCharacter(server, cookie, novel, 'Asset Hero');

  // Material preset via JSON.
  const material = await request(server, `/novels/${novel}/assets3d`, {
    method: 'POST', cookie, body: { name: 'Brushed bronze', category: 'material', material: { color: '#b08d57', roughness: 0.45, metalness: 0.8 } },
  });
  assert.equal(material.status, 201, JSON.stringify(material.data));
  assert.equal(material.data.asset.kind, 'material');
  assert.equal(material.data.asset.material.color, '#b08d57');

  // Model upload is category-gated and validated.
  const badCategory = await raw(server, `/novels/${novel}/assets3d/model`, {
    method: 'POST', cookie, buffer: glbBytes('evo'),
    headers: { 'Content-Type': 'application/octet-stream', 'x-asset-name': encodeURIComponent('nope.glb'), 'x-asset-category': 'material' },
  });
  assert.equal(badCategory.status, 400);
  const junk = await raw(server, `/novels/${novel}/assets3d/model`, {
    method: 'POST', cookie, buffer: Buffer.from('<script>alert(1)</script>'),
    headers: { 'Content-Type': 'application/octet-stream', 'x-asset-name': encodeURIComponent('evil.glb'), 'x-asset-category': 'prop' },
  });
  assert.equal(junk.status, 400);

  const bytes = glbBytes('evo-asset');
  const uploaded = await raw(server, `/novels/${novel}/assets3d/model`, {
    method: 'POST', cookie, buffer: bytes,
    headers: { 'Content-Type': 'application/octet-stream', 'x-asset-name': encodeURIComponent('../../traversal.glb'), 'x-asset-category': 'character' },
  });
  assert.equal(uploaded.status, 201);
  const uploadedData = await uploaded.json();
  assert.equal(uploadedData.asset.name, 'traversal.glb');
  assert.equal(uploadedData.asset.category, 'character');
  assert.ok(!('key' in uploadedData.asset), 'storage key must not leak');
  const assetId = uploadedData.asset.id;

  // Thumbnail round-trip + validation.
  const thumb = await request(server, `/novels/${novel}/assets3d/${assetId}/thumbnail`, {
    method: 'POST', cookie, body: { thumbnail: `data:image/jpeg;base64,${Buffer.from('fake-jpeg').toString('base64')}` },
  });
  assert.equal(thumb.status, 200, JSON.stringify(thumb.data));
  assert.ok(thumb.data.asset.thumbnail.startsWith('data:image/jpeg'));
  const badThumb = await request(server, `/novels/${novel}/assets3d/${assetId}/thumbnail`, {
    method: 'POST', cookie, body: { thumbnail: 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==' },
  });
  assert.equal(badThumb.status, 400);

  // File download is byte-identical and sandboxed.
  const file = await raw(server, `/novels/${novel}/assets3d/${assetId}/file`, { cookie });
  assert.equal(file.status, 200);
  assert.match(file.headers.get('content-security-policy') || '', /sandbox/);
  assert.ok(Buffer.from(await file.arrayBuffer()).equals(bytes));

  // Apply to a character copies the model into their design slot.
  const applied = await request(server, `/novels/${novel}/assets3d/${assetId}/apply-character`, {
    method: 'POST', cookie, body: { characterId: hero.id },
  });
  assert.equal(applied.status, 200, JSON.stringify(applied.data));
  assert.equal(applied.data.design.model.name, 'traversal.glb');
  assert.equal(applied.data.design.model.format, 'glb');

  // Cross-user isolation + delete lifecycle.
  const foreign = await request(server, `/novels/${novel}/assets3d`, { cookie: other });
  assert.equal(foreign.status, 404);
  const removed = await request(server, `/novels/${novel}/assets3d/${assetId}`, { method: 'DELETE', cookie, body: {} });
  assert.equal(removed.status, 200);
  const gone = await raw(server, `/novels/${novel}/assets3d/${assetId}/file`, { cookie });
  assert.equal(gone.status, 404);
});
