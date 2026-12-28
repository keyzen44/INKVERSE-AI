import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { launchBrowser, isActionableWarning } from './browser.mjs';

const require = createRequire(import.meta.url);
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-publishing-ui-'));
const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });
const base = 'http://127.0.0.1:' + port;
const server = spawn(process.execPath, ['server/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: path.join(directory, 'store.json'), OPENAI_API_KEY: '', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', INKVERSE_REQUIRE_AUTH: '', INKVERSE_PUBLIC: '', INKVERSE_AUTH_MODE: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let logs = ''; server.stdout.on('data', chunk => { logs += chunk; }); server.stderr.on('data', chunk => { logs += chunk; });
await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(logs)), 15000); server.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } }); server.once('exit', code => { clearTimeout(timer); reject(new Error(`Server ${code}: ${logs}`)); }); });
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
page.setDefaultTimeout(15000);
const errors = []; const warnings = []; const scans = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); if (isActionableWarning(message)) warnings.push(message.text()); });
const settleAnimations = () => page.evaluate(async () => { await Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))); });
const scan = async label => {
  // Scan the settled dialog, not a modal/toast mid-transition. Windows CI is
  // slow enough that an opacity/transform animation can otherwise change the
  // computed contrast colours and produce a false axe colour-contrast report.
  await settleAnimations();
  if (!await page.evaluate(() => Boolean(window.axe))) { const cdp = await page.context().newCDPSession(page); await cdp.send('Runtime.evaluate', { expression: fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8') }); await cdp.detach(); }
  const result = await page.evaluate(async () => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }));
  scans.push({ label, violations: result.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })) })) });
};
const noOverflow = async () => { const result = await page.evaluate(() => ({ width: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth, broken: [...document.images].filter(image => image.complete && image.naturalWidth === 0).map(image => image.src) })); assert.ok(result.document <= result.width + 1 && result.body <= result.width + 1, JSON.stringify(result)); assert.deepEqual(result.broken, []); };
const openPublishing = async () => {
  await page.goto(`${base}/#overview`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'The Last Ember', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Edit story details', exact: true }).click();
  await page.getByRole('dialog', { name: 'Story settings', exact: true }).waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Publishing', exact: true }).click();
  await page.getByRole('dialog', { name: 'Publish your story', exact: true }).waitFor();
};
try {
  await openPublishing();
  await page.getByRole('button', { name: 'Save publication settings', exact: true }).click();
  await page.getByText('Publication settings saved.', { exact: true }).waitFor();
  await scan('publishing-1440');
  await noOverflow();
  await page.getByRole('button', { name: 'Publish story', exact: true }).click();
  await page.getByText('Story published. Followers receive a new-chapter notification when public chapters are live.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Publish now', exact: true }).first().click();
  await page.getByText('Chapter published.', { exact: true }).waitFor();
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Publish story', exact: true }).click();
  await page.getByText('Story published. Followers receive a new-chapter notification when public chapters are live.', { exact: true }).waitFor();
  await page.waitForLoadState('networkidle');
  const secondChapter = page.locator('.publishing-chapter').filter({ hasText: 'A Debt in Shadows' });
  await secondChapter.getByLabel('Publish date for A Debt in Shadows').fill('2027-01-02T10:00');
  // Register the listener before clicking, match the request regardless of its
  // HTTP status, and report API errors explicitly instead of timing out on 4xx/5xx.
  const [scheduleResponse] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/chapters/ch2/publish') && response.request().method() === 'POST', { timeout: 30000 }),
    secondChapter.getByRole('button', { name: 'Schedule', exact: true }).click()
  ]);
  assert.equal(scheduleResponse.status(), 200, `Scheduling chapter failed: HTTP ${scheduleResponse.status()} ${await scheduleResponse.text()}`);
  await page.getByText('Chapter scheduled.', { exact: true }).waitFor();
  await page.getByText(/Scheduled for/).first().waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();

  await page.goto(`${base}/#reader?story=last-ember`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'The Last Ember', exact: true }).first().waitFor();
  await page.getByRole('button', { name: /^Chapter 1:/ }).first().click();
  await page.getByRole('heading', { name: 'The Ashes Remember', exact: true }).waitFor();

  await openPublishing();
  await page.getByLabel('Chapter title').fill('The Ashes Remember — Revised');
  await page.getByRole('button', { name: 'Save chapter revision', exact: true }).click();
  await page.getByText('Published content updated. Readers see the revision immediately.', { exact: true }).waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await page.goto(`${base}/#reader?story=last-ember`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /^Chapter 1:/ }).first().click();
  await page.getByRole('heading', { name: 'The Ashes Remember — Revised', exact: true }).waitFor();

  await openPublishing();
  await page.getByRole('button', { name: 'Unpublish story', exact: true }).click();
  await page.getByText('Story unpublished. Readers can no longer open it.', { exact: true }).waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  const hidden = await page.request.get(`${base}/api/reader/last-ember`);
  assert.equal(hidden.status(), 404);

  await openPublishing();
  await page.setViewportSize({ width: 390, height: 900 });
  await scan('publishing-390');
  await noOverflow();

  fs.mkdirSync('artifacts/publishing', { recursive: true });
  fs.writeFileSync('artifacts/publishing/publishing-ui.json', JSON.stringify({ scans, errors, warnings }, null, 2));
  console.log(`Publishing UI: ${scans.length} accessibility scans; ${errors.length} browser errors; ${warnings.length} warnings.`);
  assert.deepEqual(errors, []); assert.deepEqual(warnings, []); assert.deepEqual(scans.filter(item => item.violations.length), [], JSON.stringify(scans.filter(item => item.violations.length), null, 2));
} finally {
  await browser.close();
  if (server.exitCode === null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)); }
  fs.rmSync(directory, { recursive: true, force: true });
}
