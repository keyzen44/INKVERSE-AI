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
    // Correlate the generic client response with a structured server log.
    // Accept a bounded, safe caller id or mint a UUID; never echo arbitrary
    // header bytes into logs.
    const supplied = req.get('x-request-id');
    const requestId = typeof supplied === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(supplied) ? supplied : crypto.randomUUID();
    req.inkverseRequestId = requestId;
    res.setHeader('X-Request-ID', requestId);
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

/*
 * Every route below can reach a text or image provider. The old suffix test
 * (`endsWith('/generate')`) missed `/generate/stream`, `/creative/critic` and
 * every module route that registered its own wrapper. Keep this list explicit:
 * a new provider-calling route must be added here (and to the table-driven
 * regression test in tests/security.test.js).
 */
const NOVEL = '/api/novels/[^/]+';
export const AI_ROUTE_PATTERNS = [
  new RegExp(`^${NOVEL}/generate$`),
  new RegExp(`^${NOVEL}/generate/stream$`),
  new RegExp(`^${NOVEL}/chat$`),
  new RegExp(`^${NOVEL}/coauthor$`),
  new RegExp(`^${NOVEL}/suggestions$`),
  new RegExp(`^${NOVEL}/visuals/generate$`),
  new RegExp(`^${NOVEL}/plot/generate$`),
  new RegExp(`^${NOVEL}/creative/(?:twists|endings)(?:/generate)?$`),
  new RegExp(`^${NOVEL}/creative/critic$`),
  new RegExp(`^${NOVEL}/creative/dialogue-analysis$`),
  new RegExp(`^${NOVEL}/creative/simulations$`),
  new RegExp(`^${NOVEL}/creative/what-if$`),
  new RegExp(`^${NOVEL}/plot-twists$`),
  new RegExp(`^${NOVEL}/what-if$`),
  new RegExp(`^${NOVEL}/characters/[^/]+/lab/psychology/generate$`),
  new RegExp(`^${NOVEL}/characters/[^/]+/lab/simulate$`),
  new RegExp(`^${NOVEL}/characters/[^/]+/portrait$`),
  new RegExp(`^${NOVEL}/structure/generate$`),
  new RegExp(`^${NOVEL}/rough-work/transform$`),
  new RegExp(`^${NOVEL}/ai/tools/[^/]+$`),
  new RegExp(`^${NOVEL}/images/(?:cover|character|scene)$`),
  new RegExp(`^${NOVEL}/images/[^/]+/(?:regenerate|variations|background)$`),
  new RegExp(`^${NOVEL}/images/jobs/[^/]+/retry$`),
  new RegExp(`^${NOVEL}/manga-studio/analyze$`),
  new RegExp(`^${NOVEL}/manga-studio/projects$`),
  new RegExp(`^${NOVEL}/manga-studio/projects/[^/]+/panels/[^/]+/(?:regenerate|illustrate)$`),
  new RegExp(`^${NOVEL}/manga/storyboard$`),
  /^\/api\/journal\/assistant$/,
  /^\/api\/journal\/[^/]+\/(?:reflect|assist)$/,
  /^\/api\/ai\/runtime\/test$/,
  /^\/api\/providers\/test$/,
];
export function isAiRoute(method, path) {
  if (method !== 'POST' && method !== 'PUT') return false;
  const normalized = String(path || '').split('?')[0].replace(/\/+$/, '');
  return AI_ROUTE_PATTERNS.some(pattern => pattern.test(normalized));
}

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
    const path = String(req.originalUrl || req.url || '').split('?')[0].replace(/\/+$/, '');
    if (!isAiRoute(req.method, path)) return next();
    const now = Date.now(); cleanup(now);
    const identity = req.inkverseAuth?.identity || req.ip || 'local';
    const key = identity === 'local' ? `local:${req.ip || 'local'}` : identity;
    let user = users.get(key);
    if (!user) { user = { hits: 0, reset: now + windowMs, active: 0 }; users.set(key, user); }
    if (user.hits >= limit) { res.setHeader('Retry-After', Math.ceil((user.reset - now) / 1000)); res.setHeader('X-RateLimit-Limit', limit); res.setHeader('X-RateLimit-Remaining', 0); return next(fail(429, 'Too many AI requests. Please try again shortly.')); }
    const isGenerate = /^\/api\/novels\/[^/]+\/generate(?:\/stream)?$/.test(path);
    const isChat = /\/chat$/.test(path);
    // Several module routes advertise a local-only mode that never touches a
    // provider (for example character-lab simulation). Do not spend the AI
    // budget on deterministic local work.
    if (req.body?.mode === 'local' && !isGenerate && !isChat) return next();
    // Duplicate protection is intentionally limited to the generation/chat
    // families. Module endpoints (lab edits, critic, structure templates) are
    // often called repeatedly with the same body while a writer iterates; a
    // 409 there would be surprising and could be mistaken for a conflict in
    // their manuscript. Rate and concurrency budgets still apply to all routes.
    const dedupe = isGenerate || isChat;
    const fields = isGenerate ? [req.body?.prompt || req.body?.input, req.body?.style || 'Literary', req.body?.customStyle || '', Object.fromEntries(CONTROL_KEYS.map(name => [name, req.body?.controls?.[name] ?? 60]))] : isChat ? [req.body?.characterId, req.body?.message, req.body?.mode || 'In Character'] : [];
    const canonical = value => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value;
    if (fields[3]) fields[3] = canonical(fields[3]);
    const requestKey = `${key}:${path}:${JSON.stringify(fields)}`;
    const hash = dedupe ? digest(requestKey).toString('hex') : null;
    if (hash && (inFlight.has(hash) || recent.has(hash))) { res.setHeader('Retry-After', Math.max(1, Math.ceil(((recent.get(hash)?.until || now + 1000) - now) / 1000))); return next(fail(409, 'An identical AI request was just submitted. Please wait before retrying.')); }
    if (user.active >= concurrency || active >= globalConcurrency) { res.setHeader('Retry-After', '1'); return next(fail(429, 'Too many AI requests are running. Please try again shortly.')); }
    user.hits++; user.active++; active++; if (hash) inFlight.add(hash);
    if (hash && dedupMs) recent.set(hash, { until: now + dedupMs });
    res.setHeader('X-RateLimit-Limit', limit); res.setHeader('X-RateLimit-Remaining', Math.max(0, limit - user.hits)); res.setHeader('X-RateLimit-Reset', Math.ceil(user.reset / 1000));
    let released = false;
    const release = (success = res.statusCode < 400) => { if (released) return; released = true; user.active--; active--; if (!hash) return; inFlight.delete(hash); if (!success) recent.delete(hash); else if (dedupMs) recent.set(hash, { until: Date.now() + dedupMs }); else recent.delete(hash); };
    req.inkverseAiRelease = release;
    // Release exactly once when the response finishes or the client goes away
    // mid-stream. Without the close handler an aborted SSE generation holds a
    // concurrency slot until the provider times out.
    res.once('finish', () => release(res.statusCode < 400));
    res.once('close', () => { if (!res.writableEnded) release(false); });
    next();
  };
}

const safeCode = code => typeof code === 'string' && /^[a-z][a-z0-9_]{2,39}$/.test(code) ? code : '';

/** Sanitised SSE error payload: never echo provider errors or prompt text. */
export function safeStreamError(error) {
  const body = { error: 'Generation failed. Please try again.' };
  const code = safeCode(error?.code);
  return code ? { ...body, code } : body;
}
const logRedactionValues = () => Object.entries(process.env)
  .filter(([key, value]) => /(?:KEY|TOKEN|SECRET|PASSWORD|PASS|CREDENTIAL)/i.test(key) && typeof value === 'string' && value.length >= 6)
  .map(([, value]) => value)
  .sort((a, b) => b.length - a.length);

/** Strip the message line (it can contain prompt/story text) and redact secrets. */
function sanitizableStack(error) {
  let stack = String(error?.stack || '').split('\n').slice(1).join('\n');
  for (const secret of logRedactionValues()) stack = stack.split(secret).join('[redacted]');
  return stack.replace(/Bearer\s+[A-Za-z0-9._~+\/-]+/gi, 'Bearer [redacted]').slice(0, 6000);
}

export function safeError(error, req, res, _next) {
  const status = error.status || error.statusCode || 500;
  // Machine-readable reason codes let the client act on failures (provider
  // unconfigured, invalid JSON, cancelled…) without parsing prose. Only
  // lowercase identifiers are echoed — Node/Express codes never leak.
  const code = safeCode(error.code);
  const withCode = body => code ? { ...body, code } : body;
  if (status >= 500) {
    if (error.expose && status !== 500) return res.status(status).json(withCode({ error: error.message }));
    const requestId = req?.inkverseRequestId || req?.get?.('x-request-id') || crypto.randomUUID();
    if (res?.setHeader) res.setHeader('X-Request-ID', requestId);
    const method = req?.method || 'UNKNOWN';
    const route = req?.route?.path || req?.path || String(req?.originalUrl || '').split('?')[0] || 'unknown';
    // Never log the request body, query string, error message or full stack:
    // either can contain manuscript text or a provider key. The frame list
    // plus request metadata is enough to locate a 500 without retaining prose.
    console.error(`[${requestId}] ${method} ${route} -> ${status} ${error.name || 'Error'}${code ? ` (${code})` : ''}\n${sanitizableStack(error) || '  (no stack)'}`);
    return res.status(500).json(withCode({ error: 'Something went wrong. Please try again.' }));
  }
  const secrets = [process.env.OPENAI_API_KEY, process.env.INKVERSE_API_TOKEN].filter(Boolean);
  const known = (error.expose || (error.status && !error.code && !error.type)) && !(error instanceof URIError) && !secrets.some(secret => error.message?.includes(secret));
  // Parser-level rejections get a neutral message; deliberate domain limits
  // (image quota, file size) keep their actionable explanation.
  const message = error.type === 'entity.parse.failed' || error instanceof URIError ? 'Invalid request.' : status === 413 && error.type ? 'Request body is too large.' : status === 415 && error.type ? 'Use application/json for request bodies.' : known ? error.message : status === 400 ? 'Invalid request.' : status === 404 ? 'Not found.' : 'The request could not be completed.';
  res.status(status).json(withCode({ error: message }));
}
