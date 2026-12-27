/**
 * Phase 5 UI verification — the AI image generation studio end to end.
 *
 * Runs the production build against a real server with the built-in renderer:
 * generates cover concepts, edits typography separately from the artwork,
 * applies a cover, locks character attributes with a reference image, renders a
 * character sheet and a scene from a chapter, then edits images in the library
 * (variations, background, crop, resize, upload, delete). Scans axe at 1440 px
 * and checks every tab for horizontal overflow at 390 px.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { launchBrowser } from './browser.mjs';
import { renderLocalImage } from '../server/image-local.js';

const require = createRequire(import.meta.url);
fs.mkdirSync('artifacts', { recursive: true });
const freePort = () => new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-images-ui-'));
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['server/index.js'], {
  cwd: process.cwd(),
  env: {
    ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: path.join(directory, 'store.json'),
    INKVERSE_AUTH_MODE: 'local', INKVERSE_TEXT_PROVIDER: 'local', OLLAMA_BASE_URL: '', OPENAI_API_KEY: '',
    INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', INKVERSE_IMAGE_QUOTA_MB: '64',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
server.stdout.on('data', chunk => { logs += chunk; });
server.stderr.on('data', chunk => { logs += chunk; });
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`Image studio server did not start: ${logs}`)), 30000);
  server.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
  server.once('exit', code => { clearTimeout(timer); reject(new Error(`Image studio server exited ${code}: ${logs}`)); });
});

const api = async (url, options = {}) => {
  const response = await fetch(`${base}/api${url}`, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) } });
  return { status: response.status, data: await response.json().catch(() => ({})) };
};

/* ------------------------------------------------------------- seed data */
const novel = (await api('/novels', { method: 'POST', body: JSON.stringify({ title: 'The Glass Harbour', genre: 'Fantasy' }) })).data;
const chapter = (await api(`/novels/${novel.id}/chapters`, { method: 'POST', body: JSON.stringify({ title: 'The causeway', number: 1, content: 'The lanterns went out one by one along the salt causeway. Mira counted each dark pane.' }) })).data;
const chapterId = chapter.data.chapters.find(item => item.number === 1).id;
const hero = (await api(`/novels/${novel.id}/entities`, { method: 'POST', body: JSON.stringify({ type: 'Character', name: 'Mira Vale', description: 'A lantern keeper with silver hair and green eyes' }) })).data.data.entities.find(entity => entity.name === 'Mira Vale').id;
const reference = renderLocalImage({ width: 256, height: 320, seed: 11, kind: 'character', view: 'portrait' });
const referenceFile = path.join(directory, 'mira-reference.png');
fs.writeFileSync(referenceFile, reference.buffer);
const referenceUpload = await api(`/novels/${novel.id}/images/upload`, { method: 'POST', body: JSON.stringify({ name: 'Mira reference', dataUrl: `data:image/png;base64,${reference.buffer.toString('base64')}`, referenceFor: hero }) });
assert.equal(referenceUpload.status, 201, JSON.stringify(referenceUpload.data));
const uploadFile = path.join(directory, 'old-map.png');
fs.writeFileSync(uploadFile, renderLocalImage({ width: 320, height: 320, seed: 12, kind: 'scene' }).buffer);

const images = async () => (await api(`/novels/${novel.id}/images`)).data.images;
const latestJob = async () => (await api(`/novels/${novel.id}/images/jobs`)).data.jobs[0];
const waitForJob = async () => {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const job = await latestJob();
    if (job && ['succeeded', 'failed', 'cancelled'].includes(job.status)) { assert.equal(job.status, 'succeeded', JSON.stringify(job)); return job; }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`job did not finish: ${JSON.stringify(await latestJob())}`);
};

const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 1440, height: 1600 }, deviceScaleFactor: 1 });
await context.addInitScript(id => { try { localStorage.setItem('inkverse.novel', id); } catch { /* storage disabled */ } }, novel.id);
const page = await context.newPage();
page.setDefaultTimeout(25000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
page.on('dialog', dialog => dialog.accept());

const axeScan = async label => {
  if (!await page.evaluate(() => Boolean(window.axe))) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Runtime.evaluate', { expression: fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8') });
  }
  const result = await page.evaluate(async () => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }));
  assert.deepEqual(result.violations.map(violation => `${violation.id} (${violation.nodes.length})`), [], `axe violations on ${label}: ${result.violations.map(violation => violation.nodes.map(node => node.html).join(' ~ ')).join(' || ')}`);
};
const toast = async text => page.getByRole('status').filter({ hasText: text }).last().waitFor();

await page.goto(`${base}/#imageStudio`, { waitUntil: 'networkidle' });
await page.getByRole('heading', { level: 1, name: 'AI image generation', exact: true }).waitFor();
assert.equal(await page.getByRole('tab').count(), 5, 'five studio sections');

/* ---------------------------------------------------------- cover concepts */
await page.getByLabel('Author', { exact: true }).fill('R. Vale');
await page.getByLabel('Synopsis', { exact: true }).fill('A lantern keeper discovers the harbour lights are memories bought from the drowned.');
await page.getByLabel('Main character', { exact: true }).fill('A lantern keeper with silver hair');
await page.getByLabel('Environment', { exact: true }).fill('A harbour of glass towers');
await page.getByLabel('Art style', { exact: true }).fill('Watercolour');
await page.getByLabel('Mood', { exact: true }).fill('melancholy');
await page.getByLabel('Concepts', { exact: true }).selectOption('2');
await page.getByRole('button', { name: 'Generate cover concepts', exact: true }).click();
await toast('queued');
await page.locator('.imagestudio-jobs .badge').filter({ hasText: 'succeeded' }).first().waitFor({ timeout: 40000 });
await page.locator('.imagestudio-gallery .imagestudio-thumb').first().waitFor();
assert.ok((await page.locator('.imagestudio-gallery .imagestudio-thumb').count()) >= 2, 'multiple cover concepts are shown');
const coverJob = await latestJob();
assert.equal(coverJob.kind, 'cover');
assert.equal(coverJob.imageIds.length, 2);
const coverImages = (await images()).filter(image => image.kind === 'cover');
assert.equal(coverImages.length, 2);
assert.match(coverImages[0].prompt, /lantern keeper/i);

await page.locator('.imagestudio-gallery .imagestudio-thumb').first().click();
await page.locator('.imagestudio-detail').waitFor();
await page.getByLabel('Author text', { exact: true }).fill('R. Vale');
await page.getByRole('button', { name: 'Save typography', exact: true }).click();
await toast('Typography saved.');
await page.getByRole('button', { name: 'Use as story cover', exact: true }).click();
await toast('Cover applied');
await page.waitForFunction(() => document.querySelector('.imagestudio-preview')?.getAttribute('src')?.startsWith('/api/files/'));
const applied = (await api(`/novels/${novel.id}`)).data;
assert.match(applied.cover, /^\/api\/files\//);
const coverAsset = applied.data.assets.find(asset => asset.type === 'Cover');
assert.equal(coverAsset.typography.author, 'R. Vale');
assert.match(coverAsset.typography.title, /Glass Harbour/);
const storedCover = await fetch(`${base}${applied.cover}`);
assert.equal(storedCover.status, 200);
assert.equal(storedCover.headers.get('content-type'), 'image/png');
await page.screenshot({ path: 'artifacts/image-cover.png', fullPage: true });

/* --------------------------------------------------------- character art */
await page.getByRole('tab', { name: 'Character art', exact: true }).click();
await page.getByLabel('Character', { exact: true }).selectOption({ label: 'Mira Vale' });
await page.getByLabel('View', { exact: true }).selectOption('sheet');
await page.getByLabel('Outfit', { exact: true }).fill('Oil-stained coat and harbour boots');
await page.getByRole('checkbox', { name: 'hair', exact: true }).check();
await page.getByRole('checkbox', { name: 'eyes', exact: true }).check();
await page.getByRole('checkbox', { name: 'Mira reference', exact: true }).check();
await page.getByRole('button', { name: 'Save visual lock', exact: true }).click();
await toast('Visual lock saved.');
await page.getByRole('button', { name: 'Generate character art', exact: true }).click();
await toast('queued');
await page.locator('.imagestudio-gallery .imagestudio-thumb').first().waitFor({ timeout: 40000 });
const characterJob = await latestJob();
assert.equal(characterJob.kind, 'character');
const characterImage = (await images()).find(image => image.id === characterJob.imageIds[0]);
assert.deepEqual(characterImage.consistency.locked.sort(), ['eyes', 'hair']);
assert.equal(characterImage.consistency.characterName, 'Mira Vale');
assert.ok(characterImage.referenceNames.includes('Mira reference'));
assert.match(characterImage.prompt, /model sheet/i);
await page.screenshot({ path: 'artifacts/image-character.png', fullPage: true });

/* ---------------------------------------------------------------- scenes */
await page.getByRole('tab', { name: 'Scene illustrations', exact: true }).click();
await page.getByLabel('Chapter', { exact: true }).selectOption({ label: 'Ch. 1 · The causeway' });
await page.getByRole('checkbox', { name: 'Mira Vale', exact: true }).check();
await page.getByLabel('Mood', { exact: true }).fill('eerie');
await page.getByRole('button', { name: 'Generate scene', exact: true }).click();
await toast('queued');
await page.locator('.imagestudio-gallery .imagestudio-thumb').first().waitFor({ timeout: 40000 });
const sceneJob = await waitForJob();
const sceneImage = (await images()).find(image => image.id === sceneJob.imageIds[0]);
assert.match(sceneImage.prompt, /lanterns went out/i);
assert.equal(sceneImage.consistency.characterNames[0], 'Mira Vale');
await page.screenshot({ path: 'artifacts/image-scene.png', fullPage: true });

/* -------------------------------------------------------- library editing */
await page.getByRole('tab', { name: 'Library & editing', exact: true }).click();
const before = (await images()).length;
assert.ok(before >= 4, 'generated images are listed');
await page.locator('.imagestudio-thumb').first().click();
await page.locator('.imagestudio-detail').waitFor();

await page.getByLabel('Variations count', { exact: true }).selectOption('1');
await page.getByRole('button', { name: 'Variations (1)', exact: true }).click();
await toast('Variations');
await waitForJob();
assert.equal((await images()).length, before + 1);

await page.getByLabel('New background', { exact: true }).fill('a snowbound monastery lit by candles');
await page.getByRole('button', { name: 'Change background', exact: true }).click();
await toast('Background change queued.');
const backgroundJob = await waitForJob();
const backgroundImage = (await images()).find(image => image.id === backgroundJob.imageIds[0]);
assert.match(backgroundImage.prompt, /snowbound monastery/i);

await page.getByLabel('Crop width', { exact: true }).fill('200');
await page.getByLabel('Crop height', { exact: true }).fill('260');
await page.getByRole('button', { name: 'Crop image', exact: true }).click();
await toast('Crop saved');
const cropped = (await images()).find(image => image.editMode === 'crop');
assert.equal(cropped.width, 200);
assert.equal(cropped.height, 260);

await page.getByLabel('Resize width', { exact: true }).fill('320');
await page.getByLabel('Resize height', { exact: true }).fill('480');
await page.getByRole('button', { name: 'Resize image', exact: true }).click();
await toast('Resized copy saved.');
const resized = (await images()).find(image => image.editMode === 'resize');
assert.equal(resized.width, 320);
assert.equal(resized.height, 480);

await page.locator('#imagestudio-library-upload').setInputFiles(uploadFile);
await toast('Upload stored.');
assert.ok((await images()).some(image => image.source === 'upload' && image.name === 'old-map.png'));

const countBeforeDelete = (await images()).length;
await page.getByRole('button', { name: 'Delete', exact: true }).click();
await toast('Image deleted.');
assert.equal((await images()).length, countBeforeDelete - 1);
await page.screenshot({ path: 'artifacts/image-library.png', fullPage: true });

/* --------------------------------------------------------------- engine */
await page.getByRole('tab', { name: 'Providers & storage', exact: true }).click();
assert.equal(await page.locator('.imagestudio-provider').count(), 3, 'ComfyUI, OpenAI-compatible and the built-in renderer are listed');
assert.ok(await page.getByText('ComfyUI', { exact: false }).count() > 0);
await page.getByLabel('Automatic retries', { exact: true }).selectOption('2');
await page.getByRole('button', { name: 'Save provider settings', exact: true }).click();
await toast('Active provider');
await page.locator('.imagestudio-storage .progress').waitFor();
await page.screenshot({ path: 'artifacts/image-engine.png', fullPage: true });

/* ------------------------------------------------------- accessibility */
await page.getByRole('tab', { name: 'Cover concepts', exact: true }).click();
await axeScan('image studio cover');
await page.getByRole('tab', { name: 'Library & editing', exact: true }).click();
await axeScan('image studio library');
await page.getByRole('tab', { name: 'Providers & storage', exact: true }).click();
await axeScan('image studio engine');

await page.setViewportSize({ width: 390, height: 900 });
await page.waitForTimeout(500);
for (const tab of ['Cover concepts', 'Character art', 'Scene illustrations', 'Library & editing', 'Providers & storage']) {
  await page.getByRole('tab', { name: tab, exact: true }).click();
  await page.waitForTimeout(350);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `${tab} overflows horizontally at 390 px (${overflow}px)`);
}
await page.screenshot({ path: 'artifacts/image-mobile.png', fullPage: true });

assert.deepEqual(errors, [], `page errors: ${errors.join(' | ')}`);

await page.close();
await context.close();
await browser.close();
server.kill('SIGTERM');
await new Promise(resolve => { const timer = setTimeout(resolve, 5000); server.once('exit', () => { clearTimeout(timer); resolve(); }); });
fs.rmSync(directory, { recursive: true, force: true });
console.log('Image studio UI suite passed.');
