import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { CONTROL_KEYS } from './seed.js';
import { accountAccess } from './accounts.js';

export const requestContext = new AsyncLocalStorage();

export const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });
const digest = value => crypto.createHash('sha256').update(value).digest();
const equal = (left, right) => typeof left === 'string' && typeof right === 'string' && crypto.timingSafeEqual(digest(left), digest(right));
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
export const safeId = value => typeof value === 'string' && idPattern.test(value) && !['constructor', 'prototype', '__proto__', 'tostring', 'valueof', 'hasownproperty', 'isprototypeof', 'propertyisenumerable'].includes(value.toLowerCase());

export function securityConfig(env = process.env) {
  const admin = env.INKVERSE_API_TOKEN?.trim() || '';
  let projects = {};
  if (env.INKVERSE_PROJECT_TOKENS) {
    try { projects = JSON.parse(env.INKVERSE_PROJECT_TOKENS); } catch { throw new Error('INKVERSE_PROJECT_TOKENS must be a JSON object.'); }
    if (!projects || Array.isArray(projects) || typeof projects !== 'object') throw new Error('INKVERSE_PROJECT_TOKENS must be a JSON object.');
    for (const [id, tokens] of Object.entries(projects)) {
      if (!safeId(id) || !(typeof tokens === 'string' || (Array.isArray(tokens) && tokens.every(t => typeof t === 'string')))) throw new Error('INKVERSE_PROJECT_TOKENS contains an invalid project or token.');
      if ((Array.isArray(tokens) ? tokens : [tokens]).some(t => !t.trim() || t.length > 4096)) throw new Error('INKVERSE_PROJECT_TOKENS contains an empty or oversized token.');
    }
  }
  const seen = new Set(admin ? [admin] : []);
  for (const tokens of Object.values(projects)) for (const token of Array.isArray(tokens) ? tokens : [tokens]) { if (seen.has(token)) throw new Error('Access tokens must be unique across projects and the workspace.'); seen.add(token); }
  const accounts = env.INKVERSE_AUTH_MODE === 'accounts';
  const configured = Boolean(admin || Object.keys(projects).length);
  const required = configured || accounts || env.INKVERSE_REQUIRE_AUTH === 'true' || env.INKVERSE_PUBLIC === 'true';
  if (required && !configured && !accounts) throw new Error('Public or required authentication needs INKVERSE_API_TOKEN or INKVERSE_PROJECT_TOKENS, or INKVERSE_AUTH_MODE=accounts.');
  const origins = (env.INKVERSE_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  return { admin, projects, required, origins, accounts };
}

const projectId = req => { const match = /^\/api\/novels\/([^/]+)/.exec(req.path); if (!match) return null; try { return decodeURIComponent(match[1]); } catch { return match[1]; } };
const isLoopback = host => /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host || '');
export function sameOrigin(req, origin, configured = []) {
  if (!origin) return true;
  if (origin === 'null') return false;
  try {
    const parsed = new URL(origin);
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;
    if (configured.includes(parsed.origin)) return true;
    const host = req.get('host') || '';
    if (parsed.host.toLowerCase() === host.toLowerCase()) return true;
    const forwarded = req.get('x-forwarded-host')?.split(',')[0]?.trim();
    if (isLoopback(host) && forwarded && parsed.host.toLowerCase() === forwarded.toLowerCase()) return true;
    return isLoopback(parsed.host) && isLoopback(host);
  } catch { return false; }
}

export function securityMiddleware(config, store) {
  return (req, res, next) => requestContext.run({ identity: 'local' }, () => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    if (!req.path.startsWith('/api')) return next();
    res.setHeader('Cache-Control', 'no-store');
    if (req.secure || req.get('x-forwarded-proto') === 'https') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    const origin = req.get('origin');
    if (origin && config.origins.includes(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization'); res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS'); }
    if (req.method === 'OPTIONS' && sameOrigin(req, origin, config.origins)) return res.sendStatus(204);
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) && (!sameOrigin(req, origin, config.origins) || req.get('sec-fetch-site') === 'cross-site')) return next(fail(403, 'Cross-origin requests are not allowed.'));
    const normalized = req.path.replace(/\/+$/, '');
    if (['/api/health', '/api/health/ready', '/api/options', '/api/account/status', '/api/account/register', '/api/account/login', '/api/account/recover', '/api/account/reset', '/api/account/verify'].includes(normalized)) return next();
    // Vercel Cron proves ownership with CRON_SECRET inside the handler; it has
    // no user session, so the account/bearer gate must not run first.
    if (normalized === '/api/cron/jobs' && ['GET', 'POST'].includes(req.method)) return next();
    // Reader projections and individual files are public reads: attach the
    // caller when a session exists (so private files stay owner-only) but do
    // not require authentication for public files or published manga.
    const publicRead = (normalized === '/api/reader' || ((normalized.startsWith('/api/reader/') || normalized.startsWith('/api/files/')) && ['GET', 'HEAD'].includes(req.method)) || (normalized.startsWith('/api/reader/') && normalized.endsWith('/share') && req.method === 'POST'));
    const authorization = req.get('authorization');
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (authorization && (!token || token.length > 4096)) return next(fail(401, 'A valid bearer token is required.'));
    const admin = config.admin && equal(config.admin, token);
    const projects = Object.entries(config.projects).filter(([, tokens]) => (Array.isArray(tokens) ? tokens : [tokens]).some(value => equal(value, token))).map(([id]) => id);
    const account = config.accounts && store ? accountAccess(store, req) : null;
    req.inkverseAuth = { admin: !config.required || Boolean(admin), projects: account ? account.projects : projects, identity: account?.identity || (config.required && token ? digest(token).toString('hex').slice(0, 16) : 'local'), user: account?.user || null };
    const activeContext = requestContext.getStore(); if (activeContext) activeContext.identity = req.inkverseAuth.identity;
    if (publicRead) return next();
    if (normalized === '/api/account' && req.method === 'GET') return next();
    if (normalized === '/api/account/logout' && req.method === 'POST') return next();
    if (config.required && !admin && !projects.length && !account) { res.setHeader('WWW-Authenticate', 'Bearer'); return next(fail(401, 'A valid bearer token is required.')); }
    if (config.required && token && !admin && !projects.length && !account) { res.setHeader('WWW-Authenticate', 'Bearer'); return next(fail(401, 'A valid bearer token is required.')); }
    const project = projectId(req);
    if (project && !req.inkverseAuth.admin && !req.inkverseAuth.projects.includes(project)) return next(fail(404, 'Story not found.'));
    if (normalized === '/api/novels' && req.method === 'POST' && !req.inkverseAuth.admin && !account) return next(fail(403, 'Creating stories requires workspace access.'));
    // Writer/Reader/Both is a *preference*, not a permission: it never gates
    // access. Authorisation is ownership-based (project tokens above, plus
    // canAccessNovel/visible() checks inside each module).
    next();
    });
}

const positive = (value, fallback, max = 1000000) => { const parsed = Number(value); return Number.isInteger(parsed) && parsed > 0 && parsed <= max ? parsed : fallback; };
export function aiGuard(env = process.env) {
  const limit = positive(env.INKVERSE_AI_RATE_LIMIT, 20, 1000);
  const concurrency = positive(env.INKVERSE_AI_CONCURRENCY, 2, 100);
  const globalConcurrency = positive(env.INKVERSE_AI_GLOBAL_CONCURRENCY, 4, 100);
  const windowMs = positive(env.INKVERSE_AI_WINDOW_MS, 60000, 3600000);
  const dedupMs = env.INKVERSE_AI_DEDUP_MS === '0' ? 0 : positive(env.INKVERSE_AI_DEDUP_MS, 3000, 60000);
  const users = new Map();
  const recent = new Map();
  const inFlight = new Set();
  let active = 0;
  const cleanup = now => { for (const [key, value] of users) if (now >= value.reset) users.delete(key); for (const [key, value] of recent) if (now >= value.until) recent.delete(key); };
  return (req, res, next) => {
    if (!['/generate', '/chat', '/suggestions'].some(suffix => req.route.path.endsWith(suffix)) || req.method !== 'POST') return next();
    const now = Date.now(); cleanup(now);
    const identity = req.inkverseAuth?.identity || req.ip || 'local';
    const key = identity === 'local' ? `local:${req.ip || 'local'}` : identity;
    let user = users.get(key);
    if (!user) { user = { hits: 0, reset: now + windowMs, active: 0 }; users.set(key, user); }
    if (user.hits >= limit) { res.setHeader('Retry-After', Math.ceil((user.reset - now) / 1000)); res.setHeader('X-RateLimit-Limit', limit); res.setHeader('X-RateLimit-Remaining', 0); return next(fail(429, 'Too many AI requests. Please try again shortly.')); }
    const fields = req.route.path.endsWith('/generate') ? [req.body.prompt || req.body.input, req.body.style || 'Literary', req.body.customStyle || '', Object.fromEntries(CONTROL_KEYS.map(name => [name, req.body.controls?.[name] ?? 60]))] : req.route.path.endsWith('/chat') ? [req.body.characterId, req.body.message, req.body.mode || 'In Character'] : [];
    const canonical = value => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value;
    if (fields[3]) fields[3] = canonical(fields[3]);
    const requestKey = `${key}:${req.params.id}:${req.inkverseBranchId || req.body.branchId || req.query.branchId || ''}:${req.route.path}:${JSON.stringify(fields)}`;
    const hash = digest(requestKey).toString('hex');
    if (inFlight.has(hash) || recent.has(hash)) { res.setHeader('Retry-After', Math.max(1, Math.ceil(((recent.get(hash)?.until || now + 1000) - now) / 1000))); return next(fail(409, 'An identical AI request was just submitted. Please wait before retrying.')); }
    if (user.active >= concurrency || active >= globalConcurrency) { res.setHeader('Retry-After', '1'); return next(fail(429, 'Too many AI requests are running. Please try again shortly.')); }
    user.hits++; user.active++; active++; inFlight.add(hash);
    if (dedupMs) recent.set(hash, { until: now + dedupMs });
    res.setHeader('X-RateLimit-Limit', limit); res.setHeader('X-RateLimit-Remaining', Math.max(0, limit - user.hits)); res.setHeader('X-RateLimit-Reset', Math.ceil(user.reset / 1000));
    let released = false;
    const release = (success = res.statusCode < 400) => { if (released) return; released = true; user.active--; active--; inFlight.delete(hash); if (!success) recent.delete(hash); else if (dedupMs) recent.set(hash, { until: Date.now() + dedupMs }); else recent.delete(hash); };
    req.inkverseAiRelease = release; res.once('finish', release);
    next();
  };
}

const safeCode = code => typeof code === 'string' && /^[a-z][a-z0-9_]{2,39}$/.test(code) ? code : '';
export function safeError(error, _req, res, _next) {
  const status = error.status || error.statusCode || 500;
  // Machine-readable reason codes let the client act on failures (provider
  // unconfigured, invalid JSON, cancelled…) without parsing prose. Only
  // lowercase identifiers are echoed — Node/Express codes never leak.
  const code = safeCode(error.code);
  const withCode = body => code ? { ...body, code } : body;
  if (status >= 500) { if (error.expose && status !== 500) return res.status(status).json(withCode({ error: error.message })); console.error('Inkverse request failed.'); return res.status(500).json({ error: 'Something went wrong. Please try again.' }); }
  const secrets = [process.env.OPENAI_API_KEY, process.env.INKVERSE_API_TOKEN].filter(Boolean);
  const known = (error.expose || (error.status && !error.code && !error.type)) && !(error instanceof URIError) && !secrets.some(secret => error.message?.includes(secret));
  // Parser-level rejections get a neutral message; deliberate domain limits
  // (image quota, file size) keep their actionable explanation.
  const message = error.type === 'entity.parse.failed' || error instanceof URIError ? 'Invalid request.' : status === 413 && error.type ? 'Request body is too large.' : status === 415 && error.type ? 'Use application/json for request bodies.' : known ? error.message : status === 400 ? 'Invalid request.' : status === 404 ? 'Not found.' : 'The request could not be completed.';
  res.status(status).json(withCode({ error: message }));
}
