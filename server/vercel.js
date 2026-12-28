/*
 * Vercel Functions adapter.
 *
 * Vercel's rewrite sends every /api/* request to one Node function. Rewrites
 * do not reliably preserve req.url across every routing mode, so vercel.json
 * rewrites to /api?__path=<rest>; this module restores the original /api URL
 * before Express sees it. The restore is deliberately strict: a crafted value
 * must not escape /api or introduce path traversal.
 */
import os from 'node:os';
import path from 'node:path';
import { log } from './log.js';
import { demoEnabled } from './demo.js';

const API_PREFIX = '/api';
const MARKERS = ['__path', '__p'];

export function prepareVercelEnvironment(env = process.env) {
  env.NODE_ENV ||= 'production';
  env.INKVERSE_DATA_FILE ||= path.join(os.tmpdir(), 'inkverse', 'store.json');
  env.INKVERSE_UPLOAD_DIR ||= path.join(os.tmpdir(), 'inkverse', 'uploads');
  env.INKVERSE_JOBS ||= 'off';
  // A Hobby deployment without a database/auth has no durable backing store.
  // Run it as a clearly labelled, browser-backed demo instead of returning a
  // 503. Real databases and auth always win; see server/demo.js.
  if (demoEnabled(env)) {
    env.INKVERSE_DEMO_MODE = 'true';
    env.INKVERSE_ALLOW_EPHEMERAL = 'true';
    env.INKVERSE_ALLOW_EPHEMERAL_STORAGE = 'true';
    env.INKVERSE_STORAGE_PROVIDER = 'local';
  }
  // Vercel sanitises X-Forwarded-For at its edge. One trusted hop makes
  // req.ip and the AI rate limiter see the real caller instead of the
  // platform's internal address.
  env.INKVERSE_TRUST_PROXY ||= '1';
  env.INKVERSE_LOG_FORMAT ||= 'json';
  return env;
}

const has = (env, ...names) => names.some(name => Boolean(String(env[name] || '').trim()));

export function deploymentChecks(env = process.env) {
  // A Hobby deployment with no database/auth is served as a clearly labelled
  // browser-backed demo. It still returns the normal 503 for a deployment that
  // has auth/database but is missing another required setting.
  if (demoEnabled(env)) {
    return {
      ok: true,
      mode: 'demo',
      demo: true,
      missing: [],
      warnings: [
        'Demo mode: the seeded stories live in a temporary function instance and a browser-local snapshot. This is not cloud persistence; edits can reset when Vercel sleeps or scales a new instance.',
        ...(env.INKVERSE_COOKIE_SECURE !== 'true' ? ['INKVERSE_COOKIE_SECURE is not true; demo mode has no accounts.'] : []),
        ...(!has(env, 'INKVERSE_APP_URL') ? ['INKVERSE_APP_URL is not set; recovery emails are unavailable in demo mode.'] : []),
      ],
      checks: {
        mode: 'demo (no database or auth configured)',
        database: 'ephemeral demo (/tmp)',
        auth: 'disabled demo workspace',
        journalKey: 'ephemeral demo',
        storage: 'ephemeral demo (browser snapshot for stories)',
        cron: 'unavailable in demo mode (CRON_SECRET unset)',
      },
    };
  }
  const database = has(env, 'DATABASE_URL', 'INKVERSE_DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_PRISMA_URL', 'POSTGRES_URL_NON_POOLING');
  const auth = env.INKVERSE_AUTH_MODE === 'accounts' || has(env, 'INKVERSE_API_TOKEN', 'INKVERSE_PROJECT_TOKENS');
  const journalKey = has(env, 'INKVERSE_JOURNAL_KEY');
  const s3 = Boolean(env.INKVERSE_S3_BUCKET && (env.INKVERSE_S3_ACCESS_KEY_ID || env.AWS_ACCESS_KEY_ID));
  const storageChoice = String(env.INKVERSE_STORAGE_PROVIDER || 'auto').toLowerCase();
  const postgresStorage = storageChoice === 'postgres' || (storageChoice === 'auto' && database);
  const storage = s3 || postgresStorage || env.INKVERSE_ALLOW_EPHEMERAL_STORAGE === 'true';
  const allowEphemeral = env.INKVERSE_ALLOW_EPHEMERAL === 'true';
  const missing = [];
  if (!database && !allowEphemeral) missing.push('DATABASE_URL (or POSTGRES_URL)');
  if (!auth) missing.push('INKVERSE_AUTH_MODE=accounts (or INKVERSE_API_TOKEN)');
  if (!journalKey) missing.push('INKVERSE_JOURNAL_KEY');
  if (!storage) missing.push('INKVERSE_STORAGE_PROVIDER=postgres, an S3 bucket, or INKVERSE_ALLOW_EPHEMERAL_STORAGE=true');
  const warnings = [];
  if (env.INKVERSE_COOKIE_SECURE !== 'true') warnings.push('INKVERSE_COOKIE_SECURE is not true; secure cookies rely on X-Forwarded-Proto.');
  if (!has(env, 'CRON_SECRET')) warnings.push('CRON_SECRET is missing; scheduled jobs will not run until it is set.');
  if (!has(env, 'INKVERSE_APP_URL')) warnings.push('INKVERSE_APP_URL is not set; recovery emails need the public origin.');
  return {
    ok: missing.length === 0,
    missing,
    warnings,
    checks: {
      database: database ? 'configured' : allowEphemeral ? 'ephemeral (explicitly allowed)' : 'missing',
      auth: auth ? 'configured' : 'missing',
      journalKey: journalKey ? 'configured' : 'missing',
      storage: s3 ? 's3' : postgresStorage ? 'postgres' : env.INKVERSE_ALLOW_EPHEMERAL_STORAGE === 'true' ? 'ephemeral (explicitly allowed)' : 'missing',
      cron: has(env, 'CRON_SECRET') ? 'configured' : 'missing',
    },
  };
}

function invalidPath() {
  const error = new Error('Invalid API path.');
  error.status = 400;
  return error;
}

/**
 * Rebuild the URL Express should route. Supports both Vercel's direct
 * (unrewritten req.url) behaviour and the explicit __path query form.
 * Exported for unit tests.
 */
export function restoreApiUrl(req) {
  const raw = typeof req.url === 'string' && req.url ? req.url : '/api';
  let parsed;
  try { parsed = new URL(raw, 'https://inkverse.invalid'); } catch { throw invalidPath(); }
  const marker = MARKERS.find(name => parsed.searchParams.has(name));
  if (marker) {
    const value = parsed.searchParams.get(marker) || '';
    let decoded;
    try { decoded = decodeURIComponent(value); } catch { throw invalidPath(); }
    // Vercel may deliver the rewritten suffix with encoded slashes. Decode
    // once, then validate the actual path Express will route: no traversal,
    // control characters, backslashes, scheme/host injection or markup.
    if (/[\u0000-\u001f\\]|<|>/.test(decoded) || /(^|\/)\.\.(\/|$)/.test(decoded)) throw invalidPath();
    // Percent signs are rejected after one decode: Express/Node must not get a
    // second chance to turn a double-encoded traversal into a real path.
    if (!/^[A-Za-z0-9._~/-]*$/.test(decoded)) throw invalidPath();
    const suffix = decoded.replace(/^\/+/, '');
    parsed.searchParams.delete(marker);
    const query = parsed.searchParams.toString();
    req.url = `${API_PREFIX}${suffix ? `/${suffix}` : ''}${query ? `?${query}` : ''}`;
    return req.url;
  }
  // Some Vercel routing modes expose the function file path. Map it back to
  // the API root, but never rewrite a genuine /api/... request.
  if (parsed.pathname === '/api/index' || parsed.pathname === '/api/index.js') {
    req.url = `${API_PREFIX}${parsed.search}`;
  } else if (parsed.pathname !== API_PREFIX && !parsed.pathname.startsWith(`${API_PREFIX}/`)) {
    throw invalidPath();
  }
  return req.url;
}

function sendJson(res, status, body) {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.end(JSON.stringify(body));
}

let application = null;

export default async function handler(req, res) {
  prepareVercelEnvironment();
  try { restoreApiUrl(req); } catch (error) {
    return sendJson(res, error.status || 400, { error: error.message });
  }
  const configuration = deploymentChecks();
  if (!configuration.ok) {
    // No database/session/AI secret is echoed; only configuration names are
    // reported so an operator can fix the Vercel environment.
    return sendJson(res, 503, {
      error: 'Inkverse AI is not configured for this deployment. Add the missing Vercel environment variables and redeploy.',
      code: 'deployment_unconfigured',
      missing: configuration.missing,
      checks: configuration.checks,
    });
  }
  try {
    application ||= await import('./index.js');
    await application.ensureReady();
    return application.app(req, res);
  } catch (error) {
    log.error('Vercel API request failed', { message: String(error?.message || error).slice(0, 300) });
    return sendJson(res, 503, {
      error: 'The Inkverse API could not start. Check the deployment logs and Vercel environment variables.',
      code: 'startup_failed',
    });
  }
}
