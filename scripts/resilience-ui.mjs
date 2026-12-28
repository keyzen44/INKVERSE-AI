#!/usr/bin/env node
/*
 * Phase 10 UI resilience checks: the states that a happy-path screenshot
 * suite never reaches. Drives the production build in headless Chromium with
 * request interception for loading, API failure and empty-library states.
 * Every other request goes to the real temporary server.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { launchBrowser } from './browser.mjs';

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`); };
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-resilience-'));
const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });
const server = spawn(process.execPath, ['server/index.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: path.join(directory, 'store.json'), INKVERSE_UPLOAD_DIR: path.join(directory, 'uploads'), OPENAI_API_KEY: '', INKVERSE_API_TOKEN: '', INKVERSE_JOBS: 'off' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = ''; server.stdout.on('data', chunk => logs += chunk); server.stderr.on('data', chunk => logs += chunk);
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`server did not start: ${logs}`)), 20000);
  server.stdout.on('data', chunk => { if (String(chunk).includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
  server.once('exit', code => reject(new Error(`server exited ${code}: ${logs}`)));
});
const base = `http://127.0.0.1:${port}`;
const browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors = []; page.on('pageerror', error => pageErrors.push(error.message));

  // Static-host failure: Vercel serves index.html for unknown paths. A frontend-only
  // deployment must explain that the API is missing instead of showing a generic error.
  await page.route('**/api/health', route => route.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html><title>404: NOT_FOUND</title><h1>404: NOT_FOUND</h1>' }));
  await page.goto(`${base}/#overview`, { waitUntil: 'domcontentloaded' });
  const missingApi = page.getByText('The Inkverse server is not reachable from this page.', { exact: false });
  await missingApi.waitFor({ timeout: 20000 }).catch(() => {});
  check('static-only deployment explains the missing API', await missingApi.isVisible().catch(() => false), (await missingApi.textContent().catch(() => '')) || 'message not shown');
  check('static-only deployment offers a retry action', await page.getByRole('button', { name: 'Try again', exact: true }).isVisible().catch(() => false));
  await page.unroute('**/api/health');

  // A serverless deployment with missing secrets must name the configuration
  // fields in the UI instead of only showing a generic "not configured" line.
  await page.route('**/api/account', route => route.fulfill({
    status: 503,
    contentType: 'application/json',
    body: JSON.stringify({
      error: 'Inkverse AI is not configured for this deployment. Add the missing Vercel environment variables and redeploy.',
      code: 'deployment_unconfigured',
      missing: ['DATABASE_URL (or POSTGRES_URL)', 'INKVERSE_JOURNAL_KEY'],
    }),
  }));
  await page.goto(`${base}/#overview`, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const configError = page.getByText('Missing: DATABASE_URL (or POSTGRES_URL), INKVERSE_JOURNAL_KEY.', { exact: false });
  await configError.waitFor({ timeout: 20000 }).catch(() => {});
  check('deployment configuration error names the missing variables', await configError.isVisible().catch(() => false), (await configError.textContent().catch(() => '')) || 'message not shown');
  await page.unroute('**/api/account');

  // Account status must not be reported as "disabled" when the API is unreachable.
  await page.route('**/api/account/status', route => route.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html><title>404: NOT_FOUND</title>' }));
  await page.goto(`${base}/#account`, { waitUntil: 'domcontentloaded' });
  const accountUnavailable = page.getByText('Account server unavailable.', { exact: false });
  await accountUnavailable.waitFor({ timeout: 20000 }).catch(() => {});
  check('account page reports an unreachable server', await accountUnavailable.isVisible().catch(() => false));
  check('account page does not claim accounts are disabled when the API is missing', (await page.getByText('Accounts are disabled in this local workspace.', { exact: false }).count()) === 0);
  await page.unroute('**/api/account/status');

  // A failed discovery request must not be presented as an empty library.
  await page.route('**/api/reader?*', route => route.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html><title>404: NOT_FOUND</title>' }));
  await page.goto(`${base}/#reader`, { waitUntil: 'domcontentloaded' });
  await page.getByText('The Inkverse server is not reachable from this page.', { exact: false }).first().waitFor({ timeout: 20000 }).catch(() => {});
  check('failed reader request shows the API error', await page.getByText('The Inkverse server is not reachable from this page.', { exact: false }).first().isVisible().catch(() => false));
  check('failed reader request does not claim the library is empty', (await page.getByText('No stories found', { exact: false }).count()) === 0);
  await page.unroute('**/api/reader?*');

  // Loading state: hold the story list, then verify the app explains itself.
  await page.route('**/api/novels', async route => { await new Promise(resolve => setTimeout(resolve, 900)); await route.continue(); });
  await page.goto(`${base}/#overview`, { waitUntil: 'domcontentloaded' });
  const loadingVisible = await page.locator('.loading-screen').first().isVisible().catch(() => false) && await page.getByText(/Connecting your imagination/).isVisible().catch(() => false);
  check('loading state is visible while the workspace loads', loadingVisible);
  await page.getByRole('heading', { name: 'The Last Ember', exact: true }).waitFor({ timeout: 20000 });
  await page.unroute('**/api/novels');

  // Error state: a failed list request must show an actionable retry, not a blank page.
  await page.route('**/api/novels', route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Simulated outage for QA.' }) }));
  await page.reload({ waitUntil: 'networkidle' });
  const errorVisible = await page.getByText('Simulated outage for QA.', { exact: false }).isVisible().catch(() => false);
  const retryVisible = await page.getByRole('button', { name: 'Try again', exact: true }).isVisible().catch(() => false);
  check('API error shows a readable message', errorVisible);
  check('API error offers a retry action', retryVisible);
  await page.setViewportSize({ width: 390, height: 844 });
  const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  check('error state does not overflow a mobile viewport', noOverflow);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.unroute('**/api/novels');
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await page.getByRole('heading', { name: 'The Last Ember', exact: true }).waitFor({ timeout: 20000 });
  check('retry recovers without a reload', true);

  // Empty library: no invented placeholder story, an explicit creation prompt.
  await page.route('**/api/novels', route => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.reload({ waitUntil: 'networkidle' });
  const emptyCopy = await page.getByText('Create your first story to begin.', { exact: false }).isVisible().catch(() => false);
  const emptyForm = await page.getByLabel('First story title', { exact: true }).isVisible().catch(() => false);
  check('empty library shows an honest creation prompt', emptyCopy);
  check('empty library exposes the create-story form', emptyForm);
  check('no uncaught page errors in resilience flows', pageErrors.length === 0, pageErrors.slice(0, 2).join('; '));
} finally {
  await browser.close().catch(() => {});
  server.kill();
  await new Promise(resolve => { const timer = setTimeout(resolve, 3000); server.once('exit', () => { clearTimeout(timer); resolve(); }); });
  fs.rmSync(directory, { recursive: true, force: true });
}
const failed = results.filter(item => !item.ok);
console.log(`${results.length - failed.length}/${results.length} resilience checks passed`);
process.exit(failed.length ? 1 : 0);
