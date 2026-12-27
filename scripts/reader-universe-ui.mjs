import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { launchBrowser, isActionableWarning } from './browser.mjs';

const require = createRequire(import.meta.url);
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-reader-universe-ui-'));
const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['server/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: path.join(directory, 'store.json'), OPENAI_API_KEY: '', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', INKVERSE_REQUIRE_AUTH: '', INKVERSE_PUBLIC: '', INKVERSE_AUTH_MODE: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let logs = ''; server.stdout.on('data', chunk => { logs += chunk; }); server.stderr.on('data', chunk => { logs += chunk; });
await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(logs)), 15000); server.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } }); server.once('exit', code => { clearTimeout(timer); reject(new Error(`Server ${code}: ${logs}`)); }); });
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
page.setDefaultTimeout(15000);
const errors = []; const warnings = []; const scans = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); if (isActionableWarning(message)) warnings.push(message.text()); });
const scan = async label => {
  if (!await page.evaluate(() => Boolean(window.axe))) { const cdp = await page.context().newCDPSession(page); await cdp.send('Runtime.evaluate', { expression: fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8') }); await cdp.detach(); }
  const result = await page.evaluate(async () => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }));
  scans.push({ label, violations: result.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })) })) });
};
const noOverflow = async () => { const result = await page.evaluate(() => ({ width: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth, broken: [...document.images].filter(image => image.complete && image.naturalWidth === 0).map(image => image.src) })); assert.ok(result.document <= result.width + 1 && result.body <= result.width + 1, JSON.stringify(result)); assert.deepEqual(result.broken, []); };
try {
  await page.goto(`${base}/#reader`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Discover stories', exact: true }).waitFor();
  for (const heading of ['Trending now', 'Categories & genres', 'Recommended for you', 'Popular authors', 'Recently published']) await page.getByRole('heading', { name: heading, exact: true }).waitFor();
  await scan('discovery-1440');
  await noOverflow();

  await page.getByRole('button', { name: /^Mystery/ }).first().click();
  await page.getByRole('button', { name: 'Clear category: Mystery', exact: true }).click();
  await page.getByRole('button', { name: 'The Thirteenth Hour', exact: false }).first().click();
  await page.getByRole('heading', { name: 'The Thirteenth Hour', exact: true }).first().waitFor();
  await page.getByRole('button', { name: 'Start Reading', exact: true }).click();
  await page.getByRole('heading', { name: 'The Extra Strike', exact: true }).waitFor();

  const progress = page.getByRole('progressbar', { name: /Reading progress in The Thirteenth Hour/ });
  assert.equal(await progress.getAttribute('aria-valuenow'), '13');
  await page.getByRole('button', { name: 'Focus mode', exact: true }).click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.readerFocus), 'true');
  assert.equal(await page.locator('.public-shell > header').isVisible(), false);
  await page.getByRole('button', { name: 'Exit focus mode', exact: true }).click();
  assert.equal(await page.locator('.public-shell > header').isVisible(), true);
  await scan('reading-1440');
  await noOverflow();

  await page.getByRole('button', { name: '4★', exact: true }).click();
  await page.getByText('Rated 4 out of 5.').waitFor();
  await page.getByRole('button', { name: 'Next chapter', exact: true }).click();
  await page.getByRole('heading', { name: 'The People Between Minutes', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Back to discovery', exact: true }).click();
  await page.getByRole('button', { name: 'Reader Dashboard', exact: true }).click();
  await page.getByRole('heading', { name: 'Reading history', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Reading lists', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Resume', exact: true }).first().waitFor();
  await noOverflow();

  // Create a named reading list and add a story from its detail page.
  const create = page.getByRole('button', { name: 'Create reading list', exact: true });
  await page.getByLabel('New reading list').last().fill('Weekend shelf');
  await create.click();
  await page.getByText('Weekend shelf', { exact: true }).first().waitFor();
  await page.getByRole('button', { name: 'Explore Stories', exact: true }).click();
  await page.getByRole('button', { name: 'The Thirteenth Hour', exact: false }).first().click();
  await page.getByRole('heading', { name: 'The Thirteenth Hour', exact: true }).first().waitFor();
  await page.getByLabel('Add to reading list').selectOption({ label: 'Weekend shelf (0)' });
  await page.getByRole('button', { name: 'Add to list', exact: true }).click();
  await page.getByText('Added to your reading list.').waitFor();
  await page.getByRole('button', { name: 'Back to discovery', exact: true }).click();
  await page.getByRole('button', { name: 'My Library', exact: true }).click();
  await page.getByText('1 story', { exact: true }).first().waitFor();

  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(`${base}/#reader`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Discover stories', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Explore Stories', exact: true }).click();
  await page.getByRole('heading', { name: 'Trending now', exact: true }).waitFor();
  await scan('discovery-390');
  await noOverflow();
  await page.goto(`${base}/#reader?story=original-thirteenth-hour`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'The Thirteenth Hour', exact: true }).first().waitFor();
  await page.getByRole('button', { name: 'Resume reading', exact: true }).click();
  await page.getByRole('heading', { name: 'The People Between Minutes', exact: true }).waitFor();
  await scan('reading-390');
  await noOverflow();

  fs.mkdirSync('artifacts/reader-universe', { recursive: true });
  fs.writeFileSync('artifacts/reader-universe/reader-universe-ui.json', JSON.stringify({ scans, errors, warnings }, null, 2));
  console.log(`Reader universe UI: ${scans.length} accessibility scans; ${errors.length} browser errors; ${warnings.length} warnings.`);
  assert.deepEqual(errors, []); assert.deepEqual(warnings, []); assert.deepEqual(scans.filter(item => item.violations.length), []);
} finally {
  await browser.close();
  if (server.exitCode === null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)); }
  fs.rmSync(directory, { recursive: true, force: true });
}
