/*
 * Zero-cost Vercel Hobby demo mode.
 *
 * The real application needs a database, authentication, a journal key, and
 * object storage. Those cannot be provisioned for free without an owner
 * action, so a deployment with no database would otherwise refuse to boot.
 * Demo mode is an explicitly labelled, unauthenticated sandbox: it serves the
 * seeded INKVERSE Originals from the function's temporary filesystem and lets
 * the browser keep a local snapshot. It is never presented as cloud storage.
 *
 * Safety rules:
 *  - only activate when no database, auth token, or account mode is configured
 *    (or when INKVERSE_DEMO_MODE=true is set explicitly in such a deployment);
 *  - never read a production database;
 *  - only export/import the public `novels` document, never accounts, sessions,
 *    journals, API tokens, or uploaded files;
 *  - keep all demo routes same-origin and bounded by the normal JSON limit.
 */

import { looksLikeHtml, sanitizeRichHtml } from './richtext.js';

const has = (env, ...names) => names.some(name => Boolean(String(env[name] || '').trim()));

export const hasDatabase = (env = process.env) => has(
  env,
  'DATABASE_URL',
  'INKVERSE_DATABASE_URL',
  'POSTGRES_URL',
  'POSTGRES_PRISMA_URL',
  'POSTGRES_URL_NON_POOLING',
);

const authConfigured = (env = process.env) => Boolean(
  env.INKVERSE_AUTH_MODE === 'accounts'
  || has(env, 'INKVERSE_API_TOKEN', 'INKVERSE_PROJECT_TOKENS')
  || env.INKVERSE_REQUIRE_AUTH === 'true'
  || env.INKVERSE_PUBLIC === 'true',
);

/**
 * Demo mode is opt-out on Vercel Hobby when no real persistence/auth exists.
 * `INKVERSE_DEMO_MODE=false` forces the normal, configured deployment path.
 * A real database or configured auth always disables demo mode so that demo
 * can never bypass an owner's security or hide a missing database.
 */
export function demoEnabled(env = process.env) {
  if (hasDatabase(env) || authConfigured(env)) return false;
  if (env.INKVERSE_DEMO_MODE === 'false') return false;
  if (env.INKVERSE_DEMO_MODE === 'true') return true;
  return Boolean(env.VERCEL);
}

const MAX_NOVELS = 100;
const MAX_SNAPSHOT_BYTES = 2_500_000;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// The demo accepts a document from an unauthenticated browser, so never let it
// bypass the same rich-text normalisation used by the chapter write endpoints.
const cleanRich = value => typeof value === 'string' && looksLikeHtml(value) ? sanitizeRichHtml(value) : value;

function sanitizeChapter(chapter) {
  if (typeof chapter?.content === 'string') chapter.content = cleanRich(chapter.content);
  if (Array.isArray(chapter?.versions)) for (const version of chapter.versions) {
    if (typeof version?.content === 'string') version.content = cleanRich(version.content);
  }
  if (Array.isArray(chapter?.scenes)) for (const scene of chapter.scenes) {
    if (typeof scene?.content === 'string') scene.content = cleanRich(scene.content);
  }
}

function sanitizeNovel(novel) {
  for (const branch of novel.branches) {
    for (const chapter of branch.data.chapters) sanitizeChapter(chapter);
  }
}

function validNovel(novel) {
  return isObject(novel)
    && typeof novel.id === 'string' && novel.id.length > 0 && novel.id.length <= 160
    && typeof novel.title === 'string' && novel.title.length > 0 && novel.title.length <= 300
    && Array.isArray(novel.branches) && novel.branches.length > 0 && novel.branches.length <= 80
    && novel.branches.every(branch => isObject(branch)
      && typeof branch.id === 'string' && branch.id.length > 0 && branch.id.length <= 160
      && isObject(branch.data)
      && Array.isArray(branch.data.entities)
      && Array.isArray(branch.data.chapters));
}

function savedAtOf(store) {
  const times = [
    ...(store.data.demoImportedAt ? [Date.parse(store.data.demoImportedAt)] : []),
    ...store.data.novels.map(novel => Date.parse(novel.updated || '')),
  ].filter(Number.isFinite);
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

/**
 * Demo-only snapshot transfer used by the browser-local backup in `src/demo.ts`.
 * These routes are deliberately unavailable outside demo mode.
 */
export function attachDemo(app, store) {
  if (!demoEnabled()) return;

  app.get('/api/demo/export', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      mode: 'demo',
      savedAt: savedAtOf(store),
      novels: store.data.novels,
    });
  });

  app.post('/api/demo/import', (req, res) => {
    if (!demoEnabled()) return res.status(404).json({ error: 'Demo mode is not enabled.' });
    const novels = req.body?.novels;
    if (!Array.isArray(novels)) return res.status(400).json({ error: 'A demo snapshot must contain a novels array.' });
    if (novels.length < 1 || novels.length > MAX_NOVELS) {
      return res.status(400).json({ error: `A demo snapshot must contain between 1 and ${MAX_NOVELS} stories.` });
    }
    if (!novels.every(validNovel)) return res.status(400).json({ error: 'The demo snapshot is not a valid Inkverse story document.' });
    let size = 0;
    try { size = Buffer.byteLength(JSON.stringify(novels)); } catch { size = Infinity; }
    if (size > MAX_SNAPSHOT_BYTES) return res.status(413).json({ error: 'The demo snapshot is too large.' });

    for (const novel of novels) sanitizeNovel(novel);
    store.data.novels = novels;
    store.data.demoImportedAt = new Date().toISOString();
    store.save();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, mode: 'demo', savedAt: store.data.demoImportedAt, novels: novels.length });
  });
}
