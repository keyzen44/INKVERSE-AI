/**
 * Phase 1 UI verification — dashboard, navigation, role preference, preferences
 * persistence and responsive layout.
 *
 * Runs against a real server in accounts mode (production build), registers an
 * account through the API, signs the browser in with that session cookie and
 * then drives the dashboard like a user would. Every assertion below maps to a
 * Phase 1 requirement; nothing is asserted from mocked data.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { launchBrowser, isActionableWarning } from './browser.mjs';

const require = createRequire(import.meta.url);
fs.mkdirSync('artifacts', { recursive: true });

const external = process.env.INKVERSE_URL;
let server; let base = external;
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-dashboard-'));
const cookieJar = { value: '' };

if (!external) {
  const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: path.join(directory, 'store.json'), INKVERSE_AUTH_MODE: 'accounts', OPENAI_API_KEY: '', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  server.stdout.on('data', chunk => { logs += chunk; });
  server.stderr.on('data', chunk => { logs += chunk; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Dashboard server did not start: ${logs}`)), 20000);
    server.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
    server.once('exit', code => { clearTimeout(timer); reject(new Error(`Dashboard server exited ${code}: ${logs}`)); });
  });
}

const api = async (url, options = {}) => {
  const response = await fetch(`${base}/api${url}`, {
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(cookieJar.value ? { Cookie: cookieJar.value } : {}), ...(options.headers || {}) },
  });
  return { status: response.status, data: await response.json().catch(() => ({})), cookie: response.headers.get('set-cookie') };
};

const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await context.newPage();
page.setDefaultTimeout(15000);
const errors = [];
const warnings = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); if (isActionableWarning(message)) warnings.push(message.text()); });

const noOverflow = async label => {
  const result = await page.evaluate(() => ({
    width: innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    offenders: [...document.querySelectorAll('body *')].filter(element => element.getBoundingClientRect().right > innerWidth + 2).slice(0, 6).map(element => `${element.tagName}.${element.className}`),
  }));
  assert.ok(result.document <= result.width + 1 && result.body <= result.width + 1, `${label} overflows: ${JSON.stringify(result)}`);
};

const axeScan = async label => {
  if (!await page.evaluate(() => Boolean(window.axe))) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Runtime.evaluate', { expression: fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8') });
    await cdp.detach();
  }
  const result = await page.evaluate(async () => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }));
  assert.deepEqual(result.violations.map(violation => `${violation.id} (${violation.nodes.length})`), [], `axe violations on ${label}: ${result.violations.map(violation => violation.nodes.map(node => node.html).join(' ~ ')).join(' || ')}`);
  return result.violations.length;
};

try {
  // ---- account + session bootstrap -------------------------------------
  const registration = await api('/account/register', { method: 'POST', body: JSON.stringify({ name: 'Nova Inkwell', email: 'nova@example.com', password: 'a-phase-one-password', role: 'both' }) });
  assert.equal(registration.status, 201, 'registration must succeed');
  assert.ok(registration.cookie, 'registration must set a session cookie');
  cookieJar.value = registration.cookie.split(';')[0];
  const [cookieName, cookieValue] = cookieJar.value.split('=');
  await context.addCookies([{ name: cookieName, value: cookieValue, url: base, httpOnly: true, sameSite: 'Lax' }]);

  // ---- dashboard first render ------------------------------------------
  await page.goto(`${base}/#dashboard`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Everything you are writing, in one place.', exact: true }).waitFor();
  assert.equal(await page.locator('.dash-stat').count(), 6, 'six workspace totals render');
  assert.equal(await page.locator('.dash-quick-item').count(), 4, 'four quick creation actions render');
  await page.getByText('No stories yet. Your first chapter is one click away.', { exact: false }).waitFor();
  await page.getByRole('heading', { name: /Private journal/i }).waitFor();
  await page.getByRole('heading', { name: /Notifications/i }).waitFor();
  await page.getByText('Writer + Reader', { exact: false }).first().waitFor();
  await page.screenshot({ path: 'artifacts/dashboard-empty.png', fullPage: false, animations: 'disabled' });
  await noOverflow('dashboard (empty)');
  console.log('Dashboard empty state + axe:', await axeScan('dashboard (empty)'));

  // ---- create a story from the dashboard -------------------------------
  await page.getByRole('button', { name: 'New story', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await page.getByPlaceholder('The Lantern That Remembered').fill('Dashboard Made This');
  await page.getByRole('button', { name: 'Create story', exact: true }).click();
  await page.locator('.sidebar').waitFor();
  await page.locator('.breadcrumb-home').waitFor();
  assert.match(page.url(), /#overview/, 'creating a story opens the workspace overview');
  const createdCookie = cookieJar.value;
  const stories = await api('/novels', { headers: { Cookie: createdCookie } });
  assert.equal(stories.status, 200);
  assert.equal(stories.data.length, 1);
  assert.equal(stories.data[0].title, 'Dashboard Made This');
  console.log('Story created from dashboard and persisted server-side.');

  // ---- dashboard reflects the new work ---------------------------------
  await page.goto(`${base}/#dashboard`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: /Continue writing/i }).waitFor();
  await page.getByText('Dashboard Made This', { exact: false }).first().waitFor();
  const statsAfter = await page.locator('.dash-stat strong').first().innerText();
  assert.equal(statsAfter, '1', 'story total updates');
  await page.screenshot({ path: 'artifacts/dashboard-populated.png', fullPage: false, animations: 'disabled' });
  await page.screenshot({ path: 'artifacts/dashboard-full.png', fullPage: true, animations: 'disabled' });

  // Continue-writing action opens the writing studio.
  await page.locator('.dash-continue').click();
  await page.locator('.main-shell .main-content').waitFor();
  assert.match(page.url(), /#writing/, 'continue writing opens the writing studio');

  // ---- role preference is not a permission -----------------------------
  await page.goto(`${base}/#account`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Account settings', exact: true }).waitFor();
  await page.getByLabel('Workspace preference').selectOption('reader');
  await page.getByRole('button', { name: 'Save account', exact: true }).click();
  await page.getByText('Account settings saved.', { exact: false }).waitFor();
  const preferenceApi = await api('/preferences');
  assert.equal(preferenceApi.status, 200);
  const storyAttempt = await api('/novels', { method: 'POST', body: JSON.stringify({ title: 'A reader who writes' }) });
  assert.equal(storyAttempt.status, 201, 'a Reader preference must never block writing');
  await page.goto(`${base}/#dashboard`, { waitUntil: 'networkidle' });
  await page.getByText('Reader', { exact: false }).first().waitFor();
  await page.getByRole('button', { name: 'New story', exact: true }).first().waitFor();

  // ---- preferences persist and reach the dashboard ---------------------
  await page.goto(`${base}/#account`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: /Preferences/i }).waitFor();
  await page.getByText('This device', { exact: false }).first().waitFor();
  const goalField = page.getByLabel('Daily word goal');
  await goalField.fill('1200');
  await page.getByRole('button', { name: 'Save preferences', exact: true }).click();
  await page.getByText('Preferences saved.', { exact: false }).waitFor();
  const prefsApi = await api('/preferences');
  assert.equal(prefsApi.data.preferences.writing.dailyGoal, 1200);
  assert.equal(prefsApi.data.preferences.theme, 'dark');
  await page.goto(`${base}/#dashboard`, { waitUntil: 'networkidle' });
  await page.getByText('of 1,200 words today', { exact: false }).waitFor();

  // ---- dashboard navigation -------------------------------------------
  await page.locator('.dash-quick-item', { hasText: 'Write in your journal' }).click();
  await page.waitForFunction(() => location.hash.startsWith('#journal'));
  await page.getByRole('main').waitFor();
  await page.goto(`${base}/#dashboard`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.locator('.sidebar').waitFor();
  assert.match(page.url(), /#overview/, 'Workspace link re-enters the studio shell');

  // ---- responsive ------------------------------------------------------
  await page.goto(`${base}/#dashboard`, { waitUntil: 'networkidle' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  await noOverflow('dashboard (390px)');
  const columns = await page.evaluate(() => getComputedStyle(document.querySelector('.dash-grid')).gridTemplateColumns.split(' ').length);
  assert.equal(columns, 1, 'panels stack into one column on mobile');
  await page.screenshot({ path: 'artifacts/dashboard-mobile.png', fullPage: false, animations: 'disabled' });
  await page.screenshot({ path: 'artifacts/dashboard-mobile-full.png', fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.waitForTimeout(200);
  await noOverflow('dashboard (768px)');
  console.log('Responsive checks passed at 390px and 768px.');

  assert.deepEqual(errors, [], `browser errors: ${errors.join(' | ')}`);
  assert.deepEqual(warnings, [], `browser warnings: ${warnings.join(' | ')}`);
  console.log('Dashboard UI suite passed.');
} finally {
  await context.close().catch(() => {});
  await browser.close().catch(() => {});
  if (server) { server.kill('SIGTERM'); }
}
