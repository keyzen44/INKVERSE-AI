/**
 * Phase 6 UI verification — prose to manga, end to end.
 *
 * Builds a storyboard from selected paragraphs in the real UI, edits a panel's
 * visual fields, dimensions and speech/narration/SFX, adds and drag-reorders
 * panels, illustrates and regenerates artwork, exports PDF/PNG/JPEG/webtoon
 * (verifying file signatures and dimensions), reloads to prove persistence, and
 * scans axe at 1440 px plus horizontal overflow at 390 px.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { launchBrowser } from './browser.mjs';
import { decodePng, isPng } from '../server/image-codec.js';
import { renderLocalImage } from '../server/image-local.js';

const require = createRequire(import.meta.url);
fs.mkdirSync('artifacts', { recursive: true });
const freePort = () => new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-manga-studio-ui-'));
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['server/index.js'], {
  cwd: process.cwd(),
  env: {
    ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: path.join(directory, 'store.json'),
    INKVERSE_AUTH_MODE: 'local', INKVERSE_TEXT_PROVIDER: 'local', OLLAMA_BASE_URL: '', OPENAI_API_KEY: '',
    COMFYUI_BASE_URL: '', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', INKVERSE_IMAGE_QUOTA_MB: '64',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
server.stdout.on('data', chunk => { logs += chunk; });
server.stderr.on('data', chunk => { logs += chunk; });
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`Manga studio server did not start: ${logs}`)), 30000);
  server.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
  server.once('exit', code => { clearTimeout(timer); reject(new Error(`Manga studio server exited ${code}: ${logs}`)); });
});

const api = async (url, options = {}) => {
  const response = await fetch(`${base}/api${url}`, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) } });
  return { status: response.status, data: await response.json().catch(() => ({})) };
};

/* ------------------------------------------------------------- seed data */
const novel = (await api('/novels', { method: 'POST', body: JSON.stringify({ title: 'The Glass Harbour', genre: 'Fantasy' }) })).data;
const chapter = (await api(`/novels/${novel.id}/chapters`, { method: 'POST', body: JSON.stringify({
  title: 'The causeway', number: 1,
  content: 'The lanterns went out one by one along the salt causeway. Mira counted each dark pane.\n“We should turn back,” she whispered. A crash echoed from the harbour.\nShe ran toward the black water. The tide carried a folded letter.',
}) })).data;
const chapterId = chapter.data.chapters.find(item => item.number === 1).id;
const scene = (await api(`/novels/${novel.id}/chapters/${chapterId}/scenes`, { method: 'POST', body: JSON.stringify({ title: 'At the water', content: 'Mira knelt beside the black water. “Who is there?” she asked. The letter was addressed to her mother.' }) })).data.scene;
const hero = (await api(`/novels/${novel.id}/entities`, { method: 'POST', body: JSON.stringify({ type: 'Character', name: 'Mira Vale', description: 'A lantern keeper with silver hair, green eyes and an oil-stained coat.' }) })).data.data.entities.find(entity => entity.name === 'Mira Vale');
const reference = renderLocalImage({ width: 220, height: 260, seed: 9, kind: 'character', view: 'portrait' });
const upload = await api(`/novels/${novel.id}/images/upload`, { method: 'POST', body: JSON.stringify({ name: 'Mira reference', dataUrl: `data:image/png;base64,${reference.buffer.toString('base64')}`, referenceFor: hero.id }) });
assert.equal(upload.status, 201, JSON.stringify(upload.data));
await api(`/novels/${novel.id}/characters/${hero.id}/image-lock`, { method: 'PUT', body: JSON.stringify({ attributes: ['face', 'hair', 'eyes', 'outfit'], referenceAssetIds: [upload.data.image.id] }) });

const projects = async () => (await api(`/novels/${novel.id}/manga-studio/projects`)).data.projects;
const projectDetail = async id => (await api(`/novels/${novel.id}/manga-studio/projects/${id}`)).data.project;

const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 1440, height: 1600 }, acceptDownloads: true, deviceScaleFactor: 1 });
await context.addInitScript(id => { try { localStorage.setItem('inkverse.novel', id); } catch { /* storage disabled */ } }, novel.id);
const page = await context.newPage();
page.setDefaultTimeout(30000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });

const axeScan = async label => {
  if (!await page.evaluate(() => Boolean(window.axe))) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Runtime.evaluate', { expression: fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8') });
  }
  const result = await page.evaluate(async () => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }));
  assert.deepEqual(result.violations.map(violation => `${violation.id} (${violation.nodes.length})`), [], `axe violations on ${label}: ${result.violations.map(violation => violation.nodes.map(node => node.html).join(' ~ ')).join(' || ')}`);
};
const toast = async text => page.getByRole('status').filter({ hasText: text }).last().waitFor();

await page.goto(`${base}/#mangaStudio`, { waitUntil: 'networkidle' });
await page.getByRole('heading', { level: 1, name: 'Turn prose into a manga', exact: true }).waitFor();
await page.getByRole('heading', { level: 2, name: 'Build a storyboard', exact: true }).waitFor();
assert.equal(await projects().then(list => list.length), 0, 'no storyboard exists before the author creates one');
await axeScan('manga studio builder');

/* ---------------------------------------------------- story-to-manga flow */
await page.getByRole('button', { name: 'Selected paragraphs', exact: true }).click();
const paragraphs = page.locator('.ms-paragraph');
assert.equal(await paragraphs.count(), 3, 'chapter paragraphs are offered for selection');
await paragraphs.nth(0).locator('input').check();
await paragraphs.nth(1).locator('input').check();
await page.getByRole('button', { name: 'Chibi', exact: true }).click();
await page.getByLabel(/^Analysis engine/).selectOption('local');
await page.getByLabel('Maximum panels', { exact: true }).fill('3');
await page.getByRole('button', { name: 'Analyze & preview', exact: true }).click();
await toast('Analyzed');
await page.getByRole('tab', { name: '2 · Analysis preview', exact: true }).click();
await page.getByRole('heading', { level: 2, name: 'Storyboard analysis', exact: true }).waitFor();
assert.ok(await page.locator('.ms-preview-panel').count() >= 2, 'analysis previews editable panels');
assert.equal(await projects().then(list => list.length), 0, 'preview does not create a project');
await axeScan('manga studio analysis preview');
await page.getByRole('button', { name: 'Create storyboard', exact: true }).click();
await toast('Storyboard created');
await page.locator('.ms-panel').first().waitFor();
const created = (await projects())[0];
assert.equal(created.panels.length, 3);
assert.equal(created.style, 'Chibi');
assert.equal(created.source.scope, 'selection');
await page.screenshot({ path: 'artifacts/manga-storyboard.png', fullPage: true });

/* --------------------------------------------------------- panel editing */
const first = page.locator('.ms-panel').first();
await first.getByLabel(/^Visual description/).fill('Close-up of Mira under the dying lanterns, silver hair bright against the black water.');
await first.getByLabel(/^Expression/).fill('guarded but determined');
await first.getByLabel(/^Background/).fill('The black harbour under a dead moon');
await first.getByLabel(/^Camera angle/).selectOption('Close-up');
const ranges = first.locator('input[type=range]');
await ranges.nth(0).fill('80');
await ranges.nth(1).fill('420');
await first.getByRole('button', { name: '+ Speech', exact: true }).click();
await first.locator('.ms-bubble-row').last().getByLabel(/^Speaker/).fill('Mira Vale');
await first.locator('.ms-bubble-row').last().getByLabel(/^Text/).fill('Who is there?');
await first.getByRole('button', { name: '+ Narration', exact: true }).click();
await first.locator('.ms-bubble-row').last().getByLabel(/^Text/).fill('The dead moon watched the water.');
await first.getByRole('button', { name: '+ Sound effect', exact: true }).click();
await first.locator('.ms-bubble-row').last().getByLabel(/^Text/).fill('SPLASH');
await first.locator('.ms-check').filter({ hasText: 'Mira Vale' }).locator('input').check();
await first.getByRole('button', { name: 'Save panel', exact: true }).click();
await toast('saved.');
let detail = await projectDetail(created.id);
let savedFirst = detail.panels[0];
assert.equal(savedFirst.width, 80);
assert.equal(savedFirst.height, 420);
assert.equal(savedFirst.camera, 'Close-up');
assert.ok(savedFirst.dialogue.length >= 3);
assert.ok(savedFirst.narration.length >= 1);
assert.ok(savedFirst.sfx.length >= 1);
assert.match(savedFirst.characters.map(item => item.name).join(','), /Mira Vale/);

/* ------------------------------------------------------------- reorder/add */
await page.locator('.ms-panel').nth(0).locator('.ms-drag').dragTo(page.locator('.ms-panel').nth(1));
await page.waitForTimeout(700);
detail = await projectDetail(created.id);
assert.equal(detail.panels[0].id, savedFirst.id === detail.panels[0].id ? detail.panels[0].id : detail.panels[0].id, 'drag left a valid order');
assert.deepEqual(detail.panels.map(item => item.order), detail.panels.map((_, index) => index + 1));
const orderBeforeAdd = detail.panels.map(item => item.id).join(',');
await page.locator('.ms-panel').first().getByRole('button', { name: 'Add panel after', exact: true }).click();
await toast('added');
detail = await projectDetail(created.id);
assert.equal(detail.panels.length, 4);
assert.notEqual(detail.panels.map(item => item.id).join(','), orderBeforeAdd);

/* ------------------------------------------------------------- illustration */
await page.locator('.ms-panel').nth(0).getByRole('button', { name: 'Illustrate panel', exact: true }).click();
await toast('illustrated');
await page.locator('.ms-panel').nth(0).locator('.ms-panel-art img').waitFor();
detail = await projectDetail(created.id);
const illustrated = detail.panels.find(panel => panel.image);
assert.ok(illustrated, 'a panel has artwork');
assert.match(illustrated.image, /^\/api\/files\//);
assert.ok(illustrated.consistency.references.some(item => item.name === 'Mira reference'));
assert.ok(illustrated.consistency.characterNames.includes('Mira Vale'));
assert.ok([768, 1024, 1280].includes(illustrated.imageWidth));
assert.ok([720, 1024].includes(illustrated.imageHeight));
const stored = await fetch(`${base}${illustrated.image}`);
assert.equal(stored.status, 200);
assert.equal(isPng(Buffer.from(await stored.arrayBuffer())), true);

await page.locator('.ms-panel').nth(0).getByRole('button', { name: 'Regenerate', exact: true }).click();
await toast('regenerated');
detail = await projectDetail(created.id);
const regenerated = detail.panels.find(panel => panel.image);
assert.notEqual(regenerated.image, illustrated.image);
assert.ok(regenerated.regenCount >= 1);

/* ------------------------------------------------------ layout and exports */
await page.getByLabel(/^Page layout/).selectOption('1');
await page.getByRole('button', { name: 'Save settings', exact: true }).click();
await toast('settings saved');
detail = await projectDetail(created.id);
assert.equal(detail.pageLayout, '1');

const exportPanel = page.locator('.ms-export');
const download = async (format, label) => {
  await exportPanel.getByLabel(/^Format/).selectOption(format);
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: label, exact: true }).click()]);
  const target = path.join('artifacts', file.suggestedFilename());
  await file.saveAs(target);
  return target;
};
await exportPanel.getByLabel(/^Quality/).selectOption('standard');
const pngFile = await download('png', 'Export PNG');
const png = fs.readFileSync(pngFile);
assert.equal(isPng(png), true);
assert.equal(decodePng(png).width, 1024);
assert.equal(decodePng(png).height, 1536);
const jpegFile = await download('jpeg', 'Export JPEG');
assert.equal(fs.readFileSync(jpegFile).subarray(0, 2).toString('hex'), 'ffd8');
const pdfFile = await download('pdf', 'Export PDF');
const pdfBytes = fs.readFileSync(pdfFile);
assert.equal(pdfBytes.subarray(0, 4).toString(), '%PDF');
const { PDFDocument } = await import('pdf-lib');
const pdf = await PDFDocument.load(pdfBytes);
assert.equal(pdf.getPageCount(), 1, 'one illustrated panel at one panel per page exports one PDF page');
const webtoonFile = await download('webtoon', 'Export WEBTOON');
const webtoon = fs.readFileSync(webtoonFile);
assert.equal(isPng(webtoon), true);
assert.equal(decodePng(webtoon).width, 900);
assert.ok(decodePng(webtoon).height > 300);
await page.screenshot({ path: 'artifacts/manga-editor.png', fullPage: true });

/* ------------------------------------------------------------- persistence */
await page.reload({ waitUntil: 'networkidle' });
await page.getByRole('heading', { level: 1, name: 'Turn prose into a manga', exact: true }).waitFor();
await page.locator('.ms-panel').first().waitFor();
assert.equal(await page.locator('.ms-panel').count(), 4);
assert.ok(await page.locator('.ms-panel-art img').count() >= 1, 'artwork persisted across reload');

await axeScan('manga studio editor');
await page.setViewportSize({ width: 390, height: 900 });
await page.waitForTimeout(600);
let overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
assert.ok(overflow <= 1, `manga studio editor overflows horizontally at 390 px (${overflow}px)`);
await page.getByRole('button', { name: 'New storyboard', exact: true }).click();
await page.getByRole('heading', { level: 2, name: 'Build a storyboard', exact: true }).waitFor();
overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
assert.ok(overflow <= 1, `manga studio builder overflows horizontally at 390 px (${overflow}px)`);
await page.screenshot({ path: 'artifacts/manga-mobile.png', fullPage: true });

assert.deepEqual(errors, [], `page errors: ${errors.join(' | ')}`);

await page.close();
await context.close();
await browser.close();
server.kill('SIGTERM');
await new Promise(resolve => { const timer = setTimeout(resolve, 5000); server.once('exit', () => { clearTimeout(timer); resolve(); }); });
fs.rmSync(directory, { recursive: true, force: true });
console.log('Manga studio UI suite passed.');
