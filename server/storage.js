import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fail } from './security.js';

/*
 * Persistent file storage abstraction.
 *   - local: files under INKVERSE_UPLOAD_DIR (data/uploads; /tmp on Vercel)
 *   - s3: S3-compatible object storage via signed HTTPS requests
 *     (AWS S3, MinIO, etc.) configured with INKVERSE_S3_BUCKET and either
 *     INKVERSE_S3_ENDPOINT (custom/path-style) or INKVERSE_S3_REGION.
 *   - postgres: bytes in inkverse_file_objects (Vercel + DATABASE_URL)
 * Selection: INKVERSE_STORAGE_PROVIDER=auto|local|s3|postgres. Auto prefers
 * S3 when configured, then PostgreSQL on Vercel, otherwise local. Credentials
 * come from env only.
 */

const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

export function storageConfig(env = process.env) {
  const choice = String(env.INKVERSE_STORAGE_PROVIDER || 'auto').toLowerCase();
  const s3 = {
    id: 's3',
    bucket: env.INKVERSE_S3_BUCKET || '',
    endpoint: String(env.INKVERSE_S3_ENDPOINT || '').replace(/\/$/, ''),
    region: env.INKVERSE_S3_REGION || env.AWS_REGION || 'us-east-1',
    accessKeyId: env.INKVERSE_S3_ACCESS_KEY_ID || env.AWS_ACCESS_KEY_ID || '',
    secretAccessKey: env.INKVERSE_S3_SECRET_ACCESS_KEY || env.AWS_SECRET_ACCESS_KEY || '',
    forcePathStyle: env.INKVERSE_S3_FORCE_PATH_STYLE === 'true' || Boolean(env.INKVERSE_S3_ENDPOINT),
    configured: Boolean(env.INKVERSE_S3_BUCKET && (env.INKVERSE_S3_ACCESS_KEY_ID || env.AWS_ACCESS_KEY_ID)),
  };
  const local = { id: 'local', dir: path.resolve(env.INKVERSE_UPLOAD_DIR || (env.VERCEL ? path.join(os.tmpdir(), 'inkverse', 'uploads') : 'data/uploads')), configured: true };
  const postgres = {
    id: 'postgres',
    configured: Boolean(env.DATABASE_URL || env.INKVERSE_DATABASE_URL || env.POSTGRES_URL || env.POSTGRES_PRISMA_URL || env.POSTGRES_URL_NON_POOLING),
  };
  if (choice === 'local') return local;
  if (choice === 's3') return { ...s3, explicit: true };
  if (choice === 'postgres') return { ...postgres, explicit: true };
  if (s3.configured) return { ...s3, explicit: false };
  // Vercel Functions have an ephemeral filesystem. When a PostgreSQL database
  // is configured, keep object bytes in it rather than silently losing uploads
  // on the next invocation/redeploy.
  if (env.VERCEL && postgres.configured) return { ...postgres, explicit: false };
  return local;
}

function assertSafeKey(key) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._\-/]*$/.test(key) || key.includes('..')) throw new Error('Invalid storage key.');
  return key;
}

function createLocalStorage(config) {
  const root = config.dir;
  const resolve = key => {
    assertSafeKey(key);
    const target = path.resolve(root, key);
    if (target !== root && !target.startsWith(`${root}${path.sep}`)) throw new Error('Invalid storage key.');
    return target;
  };
  return {
    provider: 'local',
    async put(key, buffer) {
      const target = resolve(key);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const tmp = `${target}.tmp-${crypto.randomUUID()}`;
      fs.writeFileSync(tmp, buffer);
      fs.renameSync(tmp, target);
    },
    async get(key) { return fs.readFileSync(resolve(key)); },
    async delete(key) { fs.rmSync(resolve(key), { force: true }); },
    async exists(key) { return fs.existsSync(resolve(key)); },
  };
}

const amzDate = date => date.toISOString().replace(/[:-]|\.\d{3}/g, '');
const dateStamp = date => amzDate(date).slice(0, 8);

/** AWS Signature Version 4 signing (S3). Exported for deterministic tests. */
export function signS3Request({ method, url, body = Buffer.alloc(0), headers = {}, accessKeyId, secretAccessKey, region = 'us-east-1', service = 's3', now = new Date() }) {
  const target = new URL(url);
  const payloadHash = sha256(body);
  const signedHeadersMap = { host: target.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate(now), ...headers };
  const signedHeaderNames = Object.keys(signedHeadersMap).sort();
  const canonicalHeaders = signedHeaderNames.map(name => `${name}:${String(signedHeadersMap[name]).trim()}\n`).join('');
  const canonicalRequest = [method.toUpperCase(), target.pathname, target.searchParams.toString(), canonicalHeaders, signedHeaderNames.join(';'), payloadHash].join('\n');
  const scope = `${dateStamp(now)}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate(now), scope, sha256(canonicalRequest)].join('\n');
  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp(now));
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  return {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate(now),
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaderNames.join(';')}, Signature=${signature}`,
  };
}

function createS3Storage(config, { fetchImpl = fetch } = {}) {
  const objectUrl = key => {
    const encoded = key.split('/').map(encodeURIComponent).join('/');
    if (config.endpoint) return `${config.endpoint}/${config.bucket}/${encoded}`;
    if (config.forcePathStyle) return `https://s3.${config.region}.amazonaws.com/${config.bucket}/${encoded}`;
    return `https://${config.bucket}.s3.${config.region}.amazonaws.com/${encoded}`;
  };
  const request = async (method, key, body = Buffer.alloc(0)) => {
    const url = objectUrl(assertSafeKey(key));
    const headers = signS3Request({ method, url, body, accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, region: config.region });
    const response = await fetchImpl(url, { method, headers, body: method === 'GET' || method === 'DELETE' ? undefined : body, redirect: 'error' });
    return response;
  };
  return {
    provider: 's3',
    async put(key, buffer) {
      const response = await request('PUT', key, buffer);
      if (!response.ok) throw fail(503, 'Object storage rejected the upload.');
    },
    async get(key) {
      const response = await request('GET', key);
      if (response.status === 404) throw fail(404, 'File not found.');
      if (!response.ok) throw fail(503, 'Object storage is unavailable right now.');
      return Buffer.from(await response.arrayBuffer());
    },
    async delete(key) {
      const response = await request('DELETE', key);
      if (!response.ok && response.status !== 404) throw fail(503, 'Object storage could not delete the file.');
    },
    async exists(key) {
      const response = await request('GET', key);
      return response.ok;
    },
  };
}

export function createPostgresStorage(pool) {
  if (!pool || typeof pool.query !== 'function') throw new Error('PostgreSQL object storage needs a database pool.');
  return {
    provider: 'postgres',
    async put(key, buffer) {
      const safe = assertSafeKey(key);
      const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
      await pool.query(
        `INSERT INTO inkverse_file_objects (key, bytes, size, updated_at) VALUES ($1, $2, $3, now())
         ON CONFLICT (key) DO UPDATE SET bytes = EXCLUDED.bytes, size = EXCLUDED.size, updated_at = now()`,
        [safe, bytes, bytes.length],
      );
    },
    async get(key) {
      const { rows } = await pool.query('SELECT bytes FROM inkverse_file_objects WHERE key = $1', [assertSafeKey(key)]);
      if (!rows.length) throw fail(404, 'File not found.');
      return Buffer.isBuffer(rows[0].bytes) ? rows[0].bytes : Buffer.from(rows[0].bytes);
    },
    async delete(key) { await pool.query('DELETE FROM inkverse_file_objects WHERE key = $1', [assertSafeKey(key)]); },
    async exists(key) { const { rows } = await pool.query('SELECT 1 AS present FROM inkverse_file_objects WHERE key = $1', [assertSafeKey(key)]); return rows.length > 0; },
  };
}

/**
 * Storage facade. The PostgreSQL backend can only be attached after the
 * database pool and migrations are ready, while route registrations need the
 * storage object earlier. Delegation keeps that ordering safe and makes a
 * missing backend a clear 503 instead of a lost file.
 */
function createDeferredPostgresStorage(config) {
  let backend = null;
  const invoke = method => async (...args) => {
    if (!backend) throw fail(503, 'File storage is not ready yet. Try again in a moment.');
    return backend[method](...args);
  };
  return {
    provider: 'postgres',
    configured: config.configured !== false,
    attachPool(pool) { backend = createPostgresStorage(pool); return this; },
    put: invoke('put'),
    get: invoke('get'),
    delete: invoke('delete'),
    exists: invoke('exists'),
  };
}

export function createStorage(env = process.env, options = {}) {
  const config = storageConfig(env);
  if (config.id === 'postgres') {
    const storage = createDeferredPostgresStorage(config);
    if (options.pool) storage.attachPool(options.pool);
    return storage;
  }
  return config.id === 's3' ? createS3Storage(config, options) : createLocalStorage(config);
}

/* ---------------- HTTP file API ---------------- */

const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const MAX_BYTES = 3 * 1024 * 1024;

export function detectImageMime(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  const head = buffer.subarray(0, 12).toString('latin1');
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'image/gif';
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

const route = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next);
const identityOf = req => req.inkverseAuth?.user?.id || (process.env.INKVERSE_AUTH_MODE === 'accounts' ? null : 'local');
const publicFile = file => ({ id: file.id, name: file.name, mime: file.mime, size: file.size, public: file.public === true, created: file.created, url: `/api/files/${file.id}` });

function decodeUpload(body) {
  let mime = body.mime || '';
  let base64 = body.contentBase64 || '';
  if (typeof body.dataUrl === 'string') {
    const match = /^data:([a-z0-9.+\/-]+);base64,(.*)$/s.exec(body.dataUrl.trim());
    if (!match) throw fail(400, 'Send the file as a base64 data URL or contentBase64.');
    mime = match[1]; base64 = match[2];
  }
  if (typeof base64 !== 'string' || !/^[A-Za-z0-9+/=\s]+$/.test(base64)) throw fail(400, 'Invalid file content.');
  const buffer = Buffer.from(base64.replace(/\s/g, ''), 'base64');
  if (!buffer.length) throw fail(400, 'The file is empty.');
  if (buffer.length > MAX_BYTES) throw fail(413, 'Files are limited to 3 MB (base64 uploads must also fit the Vercel 4.5 MB request limit).');
  const detected = detectImageMime(buffer);
  if (!detected) throw fail(400, 'Only PNG, JPEG, WebP, or GIF images are supported.');
  if (mime && mime !== detected) throw fail(400, 'File content does not match its declared type.');
  return { buffer, mime: detected };
}

export function attachFiles(app, store, storage = createStorage()) {
  store.data.files ||= [];
  const findFile = (req, id) => {
    const file = (store.data.files || []).find(f => f.id === id);
    const identity = identityOf(req);
    if (!file || (!file.public && file.ownerId !== identity && !req.inkverseAuth?.admin)) throw fail(404, 'File not found.');
    return file;
  };
  app.post('/api/files', route(async (req, res) => {
    const identity = identityOf(req);
    if (!identity) throw fail(401, 'Sign in to upload files.');
    const body = req.body || {};
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 160) throw fail(400, 'Give the file a name (1–160 characters).');
    const { buffer, mime } = decodeUpload(body);
    const id = crypto.randomUUID();
    const storageKey = `${identity}/${id}.${EXTENSIONS[mime]}`;
    await storage.put(storageKey, buffer);
    const file = { id, ownerId: identity, name: path.basename(body.name.trim()).slice(0, 160), mime, size: buffer.length, storageKey, public: body.public === true, created: new Date().toISOString() };
    store.data.files.push(file);
    store.save();
    res.status(201).json({ file: publicFile(file) });
  }));
  app.get('/api/files', route((req, res) => {
    const identity = identityOf(req);
    if (!identity) throw fail(401, 'Sign in to list your files.');
    res.json({ files: (store.data.files || []).filter(f => f.ownerId === identity || req.inkverseAuth?.admin).map(publicFile) });
  }));
  app.get('/api/files/:id', route(async (req, res) => {
    const file = findFile(req, req.params.id);
    let buffer;
    try { buffer = await storage.get(file.storageKey); } catch (error) { if (error.status === 404) throw fail(404, 'File not found.'); throw error; }
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Cache-Control', file.public ? 'public, max-age=31536000, immutable' : 'private, max-age=300');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(buffer);
  }));
  app.delete('/api/files/:id', route(async (req, res) => {
    const file = (store.data.files || []).find(f => f.id === req.params.id);
    const identity = identityOf(req);
    if (!file || (file.ownerId !== identity && !req.inkverseAuth?.admin)) throw fail(404, 'File not found.');
    await storage.delete(file.storageKey).catch(() => {});
    store.data.files = store.data.files.filter(f => f.id !== file.id);
    store.save();
    res.json({ ok: true });
  }));
}
