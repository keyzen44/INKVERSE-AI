/*
 * Manga reader + manga studio publishing QA.
 *
 * Runs against a live Inkverse server (INKVERSE_URL or a local temporary
 * server) and drives the real UI: discovery filters, the public manga
 * reader (page + continuous modes, zoom, keyboard), and the studio's
 * publish/export controls. Screenshots land in artifacts/.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { launchBrowser, isActionableWarning } from './browser.mjs';

fs.mkdirSync('artifacts', { recursive: true });
const external = process.env.INKVERSE_URL;
let server; let directory; let base = external;
const api = (url, method = 'GET', body) => fetch(`${base}/api${url}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }).then(async response => ({ status: response.status, data: await response.json().catch(() => ({})) }));

if (!external) {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-manga-ui-'));
  const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), NODE_ENV: fs.existsSync('dist/index.html') ? 'production' : 'development', INKVERSE_DATA_FILE: path.join(directory, 'store.json'), OPENAI_API_KEY: '', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', INKVERSE_REQUIRE_AUTH: '', INKVERSE_PUBLIC: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; server.stdout.on('data', chunk => logs += chunk); server.stderr.on('data', chunk => logs += chunk);
  await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(logs)), 20000); server.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } }); });
}

/** Seed one published manga chapter so the reader has something real to show. */
const novel = await api('/novels/last-ember');
const chapter = novel.data.data.chapters[0];
const storyboard = await api('/novels/last-ember/manga/storyboard', 'POST', { chapterId: chapter.id, style: 'Japanese manga', layout: 'page', maxPanels: 4 });
const project = storyboard.data.project;
const artwork = ['/assets/originals/city-beneath-rain.jpg', '/assets/lyra.jpg', '/assets/kael.jpg', '/assets/originals/silent-portrait.jpg'];
for (const [index, panel] of project.panels.entries()) {
  const line = panel.source.split(/(?<=[.!?])\s+/)[0]?.slice(0, 110) || 'The rain kept its own counsel.';
  await api(`/novels/last-ember/manga/${project.id}/panels/${panel.id}`, 'PATCH', { image: artwork[index % artwork.length], bubbleSlot: ['left', 'right', 'top', 'bottom'][index % 4], speech: [{ speaker: panel.characters?.[0]?.name || 'Narrator', text: line, kind: index === 1 ? 'thought' : index === 2 ? 'narration' : 'speech' }] });
}
await api('/novels/last-ember/publication', 'PATCH', { visibility: 'public', chapters: { [chapter.id]: { published: true } } });
assert.equal((await api(`/novels/last-ember/manga/${project.id}/publication`, 'PATCH', { published: true, synopsis: 'A rain-drowned harbour and the price of remembering.', readingDirection: 'rtl' })).status, 200);

const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1 });
page.setDefaultTimeout(15000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); if (isActionableWarning(message)) errors.push(message.text()); });
const networkLog = [];
page.on('response', async response => {
  if (!/\/manga|\/progress|reader-manga-library/.test(response.url())) return;
  const entry = `${response.status()} ${response.request().method()} ${response.url().replace(base, '')}`;
  networkLog.push(entry);
  if (response.status() >= 400) networkLog.push(`  ↳ ${(await response.text().catch(() => '')).slice(0, 200)}`);
});

const noOverflow = async label => {
  const result = await page.evaluate(() => ({ width: innerWidth, document: document.documentElement.scrollWidth, offenders: [...document.querySelectorAll('body *')].filter(element => element.getBoundingClientRect().right > innerWidth + 2).slice(0, 6).map(element => `${element.tagName}.${element.className}`) }));
  assert.ok(result.document <= result.width + 1, `${label} overflows: ${JSON.stringify(result.offenders)}`);
};

try {
  // --- Discovery: manga format filter -------------------------------------------------
  await page.goto(`${base}/#reader`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Discover stories', exact: true }).waitFor();
  await page.getByLabel('Format').selectOption('manga');
  await page.getByRole('button', { name: /The Last Ember/ }).first().waitFor();
  assert.equal(await page.locator('.reader-manga-badge').count(), 1, 'manga badge should mark the story');
  await page.screenshot({ path: 'artifacts/manga-discovery.png' });
  await noOverflow('discovery');

  // --- Story page: manga section ------------------------------------------------------
  await page.getByRole('button', { name: /The Last Ember/ }).first().click();
  await page.getByRole('heading', { name: 'Read the manga', exact: true }).waitFor();
  await page.screenshot({ path: 'artifacts/manga-story-section.png', fullPage: false });

  // --- Public manga reader ------------------------------------------------------------
  await page.locator('.reader-manga-tile').first().click();
  await page.locator('.manga-reader-shell').waitFor();
  await page.locator('.manga-panel img').first().waitFor();
  const natural = await page.evaluate(() => [...document.querySelectorAll('.manga-panel img')].map(image => image.naturalWidth));
  assert.ok(natural.every(width => width > 0), `all manga panels must decode: ${natural}`);
  assert.ok(await page.locator('.manga-page-view .manga-bubble').count() >= 1, 'bubble overlays render as text in page mode');
  await page.screenshot({ path: 'artifacts/manga-reader-page.png' });

  await page.getByRole('button', { name: 'Next panel' }).click();
  await page.getByText(/panel 2 of/i).waitFor();
  await page.waitForTimeout(700); // debounce window for the progress save
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByText('125%', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Continuous' }).click();
  await page.locator('.manga-strip .manga-panel').nth(3).waitFor();
  assert.equal(await page.locator('.manga-strip .manga-panel').count(), project.panels.length);
  assert.ok(await page.locator('.manga-strip .manga-bubble').count() >= 3, 'every panel keeps its bubble in continuous mode');
  assert.ok(await page.locator('.manga-strip .manga-bubble.thought').count() >= 1, 'thought bubbles keep their own style');
  assert.ok(await page.locator('.manga-strip .manga-bubble.narration').count() >= 1, 'narration captions keep their own style');
  await page.screenshot({ path: 'artifacts/manga-reader-continuous.png' });
  await noOverflow('manga reader');

  // Keyboard paging is direction-aware.
  await page.getByRole('button', { name: 'Page by page' }).click();
  const before = await page.locator('.manga-page-view .manga-bubble').allTextContents();
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(900); // let the progress debounce settle
  const after = await page.locator('.manga-page-view .manga-bubble').allTextContents();
  assert.notDeepEqual(before, after, 'right-to-left mode: ArrowLeft advances the panel');
  const settled = /panel (\d+) of (\d+)/i.exec(await page.locator('.manga-reader-title small').innerText());
  assert.ok(settled, 'reader shows its panel counter');

  // Progress saved by the reader surfaces in the reader dashboard and resumes in place.
  await page.goto(`${base}/#reader`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Reader Dashboard', exact: true }).click();
  await page.getByRole('heading', { name: 'Continue manga', exact: true }).waitFor().catch(async error => {
    console.log('Dashboard headings:', await page.locator('h2').allTextContents());
    console.log('Manga API traffic:', networkLog);
    console.log('Library state:', JSON.stringify(await api('/reader-manga-library')));
    throw error;
  });
  await page.screenshot({ path: 'artifacts/manga-dashboard.png' });
  await page.getByRole('button', { name: 'Resume manga', exact: true }).first().click();
  await page.locator('.manga-reader-shell').waitFor();
  await page.getByText(new RegExp(`panel ${settled[1]} of ${settled[2]}`, 'i')).waitFor();
  await page.getByRole('button', { name: 'Back to story', exact: true }).click();
  await page.getByRole('heading', { name: 'Read the manga', exact: true }).waitFor();
  assert.ok(networkLog.some(entry => entry.includes('/progress')), `reading progress must persist: ${networkLog.join(' | ')}`);

  // --- Studio: saved storyboard, publish state, export formats ------------------------
  await page.goto(`${base}/#assets`, { waitUntil: 'networkidle' });
  await page.getByRole('main').getByRole('button', { name: 'Manga studio', exact: true }).click();
  await page.getByLabel('Open a storyboard').selectOption(project.id);
  // Wait for the control itself: the static help copy also contains "Published",
  // so waiting for that text would race the freshly loaded publish state.
  const unpublish = page.getByRole('button', { name: /^unpublish$/i });
  await unpublish.first().waitFor({ timeout: 15000 });
  assert.equal(await unpublish.count(), 1, 'a published chapter offers Unpublish');
  const formats = await page.getByLabel('Export format').locator('option').allTextContents();
  assert.deepEqual(formats, ['PNG pages (multi-page → ZIP)', 'JPEG pages (multi-page → ZIP)', 'Chapter PDF', 'Webtoon strip']);
  assert.ok(await page.getByLabel('Bubble type').count() === 1);
  assert.ok(await page.getByLabel('Panel emphasis').count() === 1);
  await page.screenshot({ path: 'artifacts/manga-studio-publish.png', fullPage: true });

  assert.deepEqual(errors, [], `browser errors: ${errors.join(' | ')}`);
  console.log('Manga reader + studio QA passed.');
} finally {
  await browser.close();
  server?.kill();
  if (directory) fs.rmSync(directory, { recursive: true, force: true });
}
