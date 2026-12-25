/*
 * Advanced 3D Evolution S1–S5 server verification: facial/limb design
 * params + skeleton pose sanitisation, scene prop tracks/particles/world
 * link/prop locking, asset prefabs + tags, OBJ model acceptance, world
 * seed/vegetation settings, and cross-user isolation.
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
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-evo2-'));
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
test.after(async () => { for (const s of servers) s.child?.kill?.('SIGTERM'); });

test('evolution2: facial, limb, tuning and skeletonPose sanitise + clamp', async () => {
  const server = await start();
  const cookie = await register(server, 'Evo2 Face', 'evo2-face@example.com');
  const novel = await makeNovel(server, cookie, 'Evo2 Face Story');
  const hero = await addCharacter(server, cookie, novel, 'Chiselled Hero');

  const saved = await request(server, `/novels/${novel}/characters/${hero.id}/design`, {
    method: 'PUT', cookie,
    body: {
      noseSize: 1.25, earSize: 0.8, jawWidth: 1.1, chinLength: 1.3, eyeScale: 0.75,
      armLength: 1.1, legLength: 0.9, muscle: 0.85, roughness: 0.4, metalness: 0.3,
      skeletonPose: { Hips: { x: 10, y: -20, z: 5 }, Spine: { x: 999 }, '': { x: 1 }, Bad: 'nope' },
    },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const current = saved.data.design.current;
  assert.equal(current.noseSize, 1.25);
  assert.equal(current.muscle, 0.85);
  assert.equal(current.roughness, 0.4);
  assert.deepEqual(current.skeletonPose.Hips, { x: 10, y: -20, z: 5 });
  assert.deepEqual(current.skeletonPose.Spine, { x: 180, y: 0, z: 0 }); // clamped
  assert.ok(!('' in current.skeletonPose), 'empty bone names are dropped');
  assert.ok(!('Bad' in current.skeletonPose), 'non-object rotations are dropped');

  const clamped = await request(server, `/novels/${novel}/characters/${hero.id}/design`, {
    method: 'PUT', cookie, body: { noseSize: 5, muscle: 2 },
  });
  // Validation bounds facial factors to 0.7-1.4 and muscle to 0-1.
  assert.equal(clamped.status, 400);
});

test('evolution2: scene prop tracks, particles, world link and prop locks persist', async () => {
  const server = await start();
  const cookie = await register(server, 'Evo2 Cine', 'evo2-cine@example.com');
  const novel = await makeNovel(server, cookie, 'Evo2 Cine Story');
  const world = await request(server, `/novels/${novel}/worlds3d`, { method: 'POST', cookie, body: { name: 'Backdrop Vale' } });
  assert.equal(world.status, 201, JSON.stringify(world.data));
  const worldId = world.data.world.id;

  const created = await request(server, `/novels/${novel}/scenes3d`, {
    method: 'POST', cookie,
    body: {
      name: 'Animated Props',
      worldId,
      particles: { kind: 'sparks', density: 5 },
      objects: [{ kind: 'landmark', label: 'Gate', x: 1, z: 2, rotY: 30, scale: 1, locked: true }],
      propTracks: [{ propIndex: 0, keys: [{ t: 4, x: 3, z: -2, rotY: 90 }, { t: 0, x: 0, z: 0, rotY: 0 }] }],
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const scene = created.data.scene;
  assert.equal(scene.worldId, worldId);
  assert.equal(scene.particles.kind, 'sparks');
  assert.equal(scene.particles.density, 1); // clamped
  assert.equal(scene.objects[0].locked, true);
  assert.deepEqual(scene.propTracks[0].keys.map(k => k.t), [0, 4]); // sorted

  const bad = await request(server, `/novels/${novel}/scenes3d/${scene.id}`, {
    method: 'PATCH', cookie, body: { propTracks: [{ propIndex: 0, keys: [] }, 'nope'] },
  });
  assert.equal(bad.status, 400);

  const cleared = await request(server, `/novels/${novel}/scenes3d/${scene.id}`, {
    method: 'PATCH', cookie, body: { worldId: null, particles: { kind: 'bogus' } },
  });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.data));
  assert.equal(cleared.data.scene.worldId, null);
  assert.equal(cleared.data.scene.particles.kind, 'none'); // unknown kinds fall back safely
});

test('evolution2: world seed + vegetation settings persist', async () => {
  const server = await start();
  const cookie = await register(server, 'Evo2 World', 'evo2-world@example.com');
  const novel = await makeNovel(server, cookie, 'Evo2 World Story');
  const created = await request(server, `/novels/${novel}/worlds3d`, { method: 'POST', cookie, body: { name: 'Seeded Wilds' } });
  const worldId = created.data.world.id;
  const patched = await request(server, `/novels/${novel}/worlds3d/${worldId}`, {
    method: 'PATCH', cookie, body: { seed: 123456, vegetation: { density: 0.65 } },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  assert.equal(patched.data.world.settings.seed, 123456);
  assert.deepEqual(patched.data.world.settings.vegetation, { density: 0.65 });
});

test('evolution2: prefabs + tags persist, OBJ uploads validate, isolation holds', async () => {
  const server = await start();
  const cookie = await register(server, 'Evo2 Prefab', 'evo2-prefab@example.com');
  const other = await register(server, 'Evo2 Outsider', 'evo2-outsider@example.com');
  const novel = await makeNovel(server, cookie, 'Evo2 Prefab Story');

  const prefab = await request(server, `/novels/${novel}/assets3d`, {
    method: 'POST', cookie,
    body: {
      name: 'Gatehouse set', category: 'world', kind: 'prefab', tags: ['castle', 'stone'],
      prefab: { objects: [{ kind: 'building', name: 'Keep', x: 2, z: -3, rotY: 45, scale: 1.5 }, { kind: 'bogus-kind', name: 'Mystery', x: 0, z: 0 }] },
    },
  });
  assert.equal(prefab.status, 201, JSON.stringify(prefab.data));
  assert.equal(prefab.data.asset.kind, 'prefab');
  assert.equal(prefab.data.asset.prefab.objects[0].name, 'Keep');
  assert.equal(prefab.data.asset.prefab.objects[1].kind, 'custom'); // unknown kinds normalise
  assert.deepEqual(prefab.data.asset.tags, ['castle', 'stone']);

  const badPrefab = await request(server, `/novels/${novel}/assets3d`, {
    method: 'POST', cookie, body: { name: 'Broken', category: 'world', kind: 'prefab', prefab: { objects: 'nope' } },
  });
  assert.equal(badPrefab.status, 400);

  // OBJ text model is accepted; lookalike prose is not.
  const objText = Buffer.from('# cube\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvn 0 0 1\nf 1 2 3\n', 'utf8');
  const uploaded = await raw(server, `/novels/${novel}/assets3d/model`, {
    method: 'POST', cookie, buffer: objText,
    headers: { 'Content-Type': 'application/octet-stream', 'x-asset-name': encodeURIComponent('cube.obj'), 'x-asset-category': 'prop', 'x-asset-tags': 'toy, cube' },
  });
  assert.equal(uploaded.status, 201);
  const uploadedData = await uploaded.json();
  assert.equal(uploadedData.asset.format, 'obj');
  assert.deepEqual(uploadedData.asset.tags, ['toy', 'cube']);

  const prose = await raw(server, `/novels/${novel}/assets3d/model`, {
    method: 'POST', cookie, buffer: Buffer.from('Once upon a time there was a vertex shader.', 'utf8'),
    headers: { 'Content-Type': 'application/octet-stream', 'x-asset-name': encodeURIComponent('story.obj'), 'x-asset-category': 'prop' },
  });
  assert.equal(prose.status, 400);

  const foreign = await request(server, `/novels/${novel}/assets3d`, { cookie: other });
  assert.equal(foreign.status, 404);
});
