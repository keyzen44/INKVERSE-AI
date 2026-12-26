/*
 * Phase D security verification: anonymous/cross-user denial on the 3D
 * studio surfaces, model-upload hardening (script payloads, path-traversal
 * names, javascript: URIs in .gltf), download response headers, and the
 * JSON-only body guard regression.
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
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-phased-'));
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
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0', generator }, scenes: [{ nodes: [] }], scene: 0 }), 'utf8');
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

test('security: anonymous and cross-user access denied on studio surfaces', async () => {
  const server = await start();
  const alice = await register(server, 'Alice Guard', 'alice-guard@example.com');
  const bob = await register(server, 'Bob Guard', 'bob-guard@example.com');
  const novel = await makeNovel(server, alice, 'Guarded Story');
  const hero = await addEntity(server, alice, novel, { name: 'Kael', type: 'Character', description: 'Scout.' });
  const bobNovel = await makeNovel(server, bob, 'Bob Story');
  const bobHero = await addEntity(server, bob, bobNovel, { name: 'Intruder Bait', type: 'Character', description: 'Not yours.' });

  // Anonymous: nothing under /novels is reachable without a session.
  let res = await request(server, '/novels', {});
  assert.equal(res.status, 401);
  res = await raw(server, modelUrl(novel, hero.id), {});
  assert.equal(res.status, 401);

  // Cross-user: Bob cannot read, write, or upload into Alice's novel.
  res = await request(server, `/novels/${novel}/characters/${hero.id}/design`, { cookie: bob });
  assert.equal(res.status, 404);
  res = await request(server, `/novels/${novel}/characters/${hero.id}/design`, { method: 'PUT', cookie: bob, body: { label: 'hijacked' } });
  assert.equal(res.status, 404);
  const up = await upload(server, novel, hero.id, bob, glbBytes('bob'), 'bob.glb');
  assert.equal(up.status, 404);
  res = await request(server, `/novels/${novel}/worlds3d`, { method: 'POST', cookie: bob, body: { name: 'Bob World' } });
  assert.equal(res.status, 404);

  // A character from another novel is not addressable inside Alice's novel.
  const cross = await upload(server, novel, bobHero.id, alice, glbBytes('cross'), 'cross.glb');
  assert.equal(cross.status, 404);
});

test('security: model upload hardening and download headers', async () => {
  const server = await start();
  const alice = await register(server, 'Alice Upload', 'alice-upload@example.com');
  const novel = await makeNovel(server, alice, 'Upload Story');
  const hero = await addEntity(server, alice, novel, { name: 'Lyra', type: 'Character', description: 'Archivist.' });

  // Script payloads disguised as models fail the magic-byte check.
  let res = await upload(server, novel, hero.id, alice, Buffer.from('<script>alert(1)</script>'), 'evil.glb');
  assert.equal(res.status, 400);
  res = await upload(server, novel, hero.id, alice, Buffer.from('console.log("pwned")'), 'evil.gltf');
  assert.equal(res.status, 400);

  // javascript: URIs in .gltf resources are external references -> rejected.
  const jsUri = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, images: [{ uri: 'javascript:alert(1)' }] }));
  res = await upload(server, novel, hero.id, alice, jsUri, 'sneaky.gltf');
  assert.equal(res.status, 400);

  // Path-traversal filenames are reduced to a basename; storage stays put.
  const good = glbBytes('traversal-test');
  const up = await upload(server, novel, hero.id, alice, good, '../../etc/passwd.glb');
  assert.equal(up.status, 201);
  const upData = await up.json();
  assert.equal(upData.model.name, 'passwd.glb');
  assert.ok(!upData.model.name.includes('/'));

  // Downloads carry sandbox CSP + private caching, and bytes round-trip.
  const dl = await raw(server, modelUrl(novel, hero.id), { cookie: alice });
  assert.equal(dl.status, 200);
  assert.match(dl.headers.get('content-security-policy') || '', /sandbox/);
  assert.match(dl.headers.get('cache-control') || '', /private/);
  assert.ok(Buffer.from(await dl.arrayBuffer()).equals(good));

  // The JSON-only guard still rejects non-JSON bodies elsewhere (415),
  // while the model route remains the single raw-byte exception.
  const plain = await fetch(`${server.base}/novels`, { method: 'POST', headers: { 'Content-Type': 'text/plain', Cookie: alice }, body: 'title=Nope' });
  assert.equal(plain.status, 415);
});
