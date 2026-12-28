/*
 * Public Library / Discover Stories regression suite.
 *
 * Runs the real Node server against a throwaway data store and drives the
 * production bundle. Covers successful loading, card fields, filters, search,
 * pagination metadata, empty results, failed requests and duplicate-error
 * suppression. No story content is hardcoded into the application for tests.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { launchBrowser } from './browser.mjs';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-reader-library-ui-'));
const port = await new Promise(resolve => {
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); });
});
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['server/index.js'], {
  cwd: process.cwd(),
  env: {
    ...process.env, PORT: String(port), NODE_ENV: 'production',
    INKVERSE_DATA_FILE: path.join(directory, 'store.json'),
    OPENAI_API_KEY: '', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '',
    INKVERSE_REQUIRE_AUTH: '', INKVERSE_PUBLIC: '', INKVERSE_AUTH_MODE: '', INKVERSE_JOBS: 'off',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
server.stdout.on('data', chunk => { logs += chunk; });
server.stderr.on('data', chunk => { logs += chunk; });
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`UI server did not start: ${logs}`)), 20000);
  server.stdout.on('data', chunk => { if (String(chunk).includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
  server.once('exit', code => { clearTimeout(timer); reject(new Error(`UI server exited ${code}: ${logs}`)); });
});

const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
page.setDefaultTimeout(15000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); if (!ok) process.exitCode = 1; };
const tiles = () => page.locator('.reader-tile');
const errorBanner = () => page.locator('.reader-error');
const waitForTiles = async (count) => {
  await page.waitForFunction(value => document.querySelectorAll('.reader-tile').length === value, count, { timeout: 20000 });
};

try {
  await page.goto(`${base}/#reader`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Discover stories', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Trending now', exact: true }).waitFor();
  await waitForTiles(10);
  check('successful public-library response renders every seeded story', (await tiles().count()) === 10);
  check('story count reflects the successful response', await page.getByText('10 stories', { exact: true }).isVisible());
  check('all sections load', await page.getByRole('heading', { name: 'Recently published', exact: true }).isVisible());

  const first = tiles().first();
  const firstTitle = (await first.locator('h2').innerText()).trim();
  const firstCover = await first.locator('img').getAttribute('src');
  const firstMeta = (await first.innerText()).replace(/\s+/g, ' ');
  check('story card has a title', firstTitle.length > 0, firstTitle);
  check('story card has a cover', Boolean(firstCover), firstCover || '');
  check('story card has author, genre and description', /by\s/.test(firstMeta) && /Mystery/.test(firstMeta) && firstMeta.length > 40, firstMeta.slice(0, 120));

  await first.click();
  await page.getByRole('heading', { name: firstTitle, exact: true }).first().waitFor();
  check('clicking a story opens its reading page', page.url().includes('story='), page.url());
  await page.getByRole('button', { name: 'Start Reading', exact: true }).click();
  await page.getByRole('heading', { name: 'The Extra Strike', exact: true }).waitFor();
  check('reading page opens the first published chapter', true);
  await page.getByRole('button', { name: 'Back to discovery', exact: true }).click();
  await page.getByRole('heading', { name: 'Discover stories', exact: true }).waitFor();

  await page.getByRole('button', { name: 'Featured Stories', exact: true }).click();
  await page.getByRole('button', { name: 'The Thirteenth Hour', exact: false }).first().waitFor();
  check('featured stories load', (await tiles().count()) === 10, `tiles=${await tiles().count()}`);
  await page.getByRole('button', { name: 'Recently Added', exact: true }).click();
  await page.getByRole('button', { name: 'The Thirteenth Hour', exact: false }).first().waitFor();
  check('recently added stories load', (await tiles().count()) === 10);

  await page.getByLabel('Genre', { exact: true }).selectOption('Supernatural Thriller');
  await waitForTiles(1);
  check('genre filter narrows the catalogue', (await tiles().count()) === 1, (await page.locator('.reader-tile h2').allInnerTexts()).join(', '));
  await page.getByLabel('Genre', { exact: true }).selectOption('');
  await waitForTiles(10);

  await page.getByLabel('Format', { exact: true }).selectOption('Manga');
  await page.getByRole('heading', { name: 'No stories found', exact: true }).waitFor();
  check('format filter returns an honest empty state when no manga is published', (await tiles().count()) === 0 && (await page.getByText('0 stories', { exact: true }).isVisible()));
  await page.getByLabel('Format', { exact: true }).selectOption('');
  await waitForTiles(10);

  await page.waitForFunction(() => !document.body.innerText.includes('Loading stories…'));
  await page.route('**/api/reader?*', async route => { await new Promise(resolve => setTimeout(resolve, 700)); await route.continue(); });
  await page.getByRole('textbox', { name: 'Search public stories' }).fill('garden');
  await page.getByText('Updating stories…', { exact: true }).waitFor();
  check('previous results stay visible while a new query loads', (await tiles().count()) === 10, `tiles=${await tiles().count()}`);
  await page.locator('.reader-tile').filter({ hasText: 'The Garden of Unfinished Dreams' }).waitFor();
  await waitForTiles(1);
  check('search finds a story by title', (await tiles().count()) === 1);
  await page.unroute('**/api/reader?*');
  await page.getByRole('textbox', { name: 'Search public stories' }).fill('zzzz-no-such-story');
  await page.getByRole('heading', { name: 'No stories found', exact: true }).waitFor();
  check('empty search result does not look like an error', (await errorBanner().count()) === 0 && (await page.getByText('0 stories', { exact: true }).isVisible()));
  await page.getByRole('textbox', { name: 'Search public stories' }).fill('');
  await waitForTiles(10);

  await page.route('**/api/reader?*', route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Simulated library outage.' }) }));
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByText('Simulated library outage.', { exact: false }).waitFor();
  check('failed request shows one actionable error', (await errorBanner().count()) === 1);
  check('failed request does not claim the library is empty', (await page.getByText('No stories found', { exact: false }).count()) === 0 && (await page.getByText('0 stories', { exact: false }).count()) === 0);
  await page.unroute('**/api/reader?*');
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await waitForTiles(10);
  check('retry recovers without a reload', (await errorBanner().count()) === 0);

  await page.route('**/api/reader?*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], total: 0, page: 1, limit: 12 }) }));
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'The public library is empty', exact: true }).waitFor();
  check('successful empty response shows the empty state', (await tiles().count()) === 0 && (await errorBanner().count()) === 0);
  await page.unroute('**/api/reader?*');

  // A 200 response with the wrong schema is a failed contract, not an empty library.
  await page.route('**/api/reader?*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], total: 'not-a-number' }) }));
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByText('The story catalog returned an invalid response.', { exact: false }).waitFor();
  check('malformed catalog response is an error, not an empty library', (await errorBanner().count()) === 1 && (await page.getByText('No stories found', { exact: false }).count()) === 0 && (await page.getByText('0 stories', { exact: false }).count()) === 0);
  await page.unroute('**/api/reader?*');
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await waitForTiles(10);
  check('malformed catalog response can be retried', (await errorBanner().count()) === 0);

  // Discovery is independently validated; a malformed section must not crash
  // or blank the valid catalogue that is already on screen.
  await page.route('**/api/reader/discover', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ total: 10, featured: [] }) }));
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByText('The reader universe returned an invalid response.', { exact: false }).waitFor();
  check('malformed discovery shows a contained error alongside the catalogue', (await errorBanner().count()) === 1 && (await tiles().count()) === 10);
  await page.unroute('**/api/reader/discover');
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await page.getByRole('heading', { name: 'Trending now', exact: true }).waitFor();
  check('malformed discovery retry recovers', (await errorBanner().count()) === 0);

  // Both the catalogue and discovery requests fail: the page must show one error.
  await page.route('**/api/reader?*', route => route.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html><title>404: NOT_FOUND</title>' }));
  await page.route('**/api/reader/discover', route => route.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html><title>404: NOT_FOUND</title>' }));
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByText('The Inkverse server is not reachable from this page.', { exact: false }).first().waitFor();
  check('catalogue + discovery failure renders one error, not two', (await errorBanner().count()) === 1);
  check('missing API does not show empty-library copy', (await page.getByText('No stories found', { exact: false }).count()) === 0);
  await page.unroute('**/api/reader?*');
  await page.unroute('**/api/reader/discover');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Discover stories', exact: true }).waitFor();
  await waitForTiles(10);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  check('public library has no horizontal overflow at 390px', !overflow);
  const unexpected = errors.filter(message => !message.includes('Failed to load resource'));
  check('no uncaught page/console errors in the library suite', unexpected.length === 0, unexpected.slice(0, 3).join('; '));

  fs.mkdirSync('artifacts/reader-library', { recursive: true });
  await page.screenshot({ path: 'artifacts/reader-library/mobile.png', fullPage: false });
  fs.writeFileSync('artifacts/reader-library/results.json', JSON.stringify({ errors, base, firstTitle }, null, 2));
} finally {
  await browser.close().catch(() => {});
  if (server.exitCode === null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)); }
  fs.rmSync(directory, { recursive: true, force: true });
}
console.log(process.exitCode ? 'Reader library UI suite FAILED' : 'Reader library UI suite passed');
process.exit(process.exitCode || 0);
