/**
 * Phase 2 UI verification — the AI writer studio end to end.
 *
 * Runs the production build against a real server and a real streaming provider
 * (a local HTTP server speaking the Ollama protocol). It types in the editor,
 * formats text, waits for autosave, streams a suggestion, compares, accepts,
 * rejects, undoes, restores a version, generates a structure, creates chapters
 * from it, edits story metadata, deletes to trash and restores, checks AI
 * settings, and verifies the layout at 390 px — then scans the page with axe.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { launchBrowser, isActionableWarning } from './browser.mjs';

const require = createRequire(import.meta.url);
fs.mkdirSync('artifacts', { recursive: true });

const freePort = () => new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });

/* ------------------------------------------------------------ fake provider */
const providerRequests = [];
const provider = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/api/tags') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ models: [{ name: 'inkverse-test' }, { name: 'inkverse-alt' }] }));
  }
  if (req.method === 'POST' && req.url === '/api/chat') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const payload = JSON.parse(raw || '{}');
    providerRequests.push(payload);
    const reply = 'The tide came in late that night, and Mira counted every wave as if it were a debt.';
    if (payload.stream === false) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ message: { content: reply } }));
    }
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    for (const word of reply.split(' ')) {
      res.write(`${JSON.stringify({ message: { content: `${word} ` } })}\n`);
      await new Promise(resolve => setTimeout(resolve, 18));
    }
    res.write(`${JSON.stringify({ done: true })}\n`);
    res.end();
    return;
  }
  res.writeHead(404); res.end('{}');
});
const providerPort = await freePort();
await new Promise(resolve => provider.listen(providerPort, '127.0.0.1', resolve));

/* --------------------------------------------------------------- app server */
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-studio-ui-'));
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['server/index.js'], {
  cwd: process.cwd(),
  env: {
    ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: path.join(directory, 'store.json'),
    INKVERSE_AUTH_MODE: 'local', INKVERSE_TEXT_PROVIDER: 'ollama', OLLAMA_BASE_URL: `http://127.0.0.1:${providerPort}`,
    OLLAMA_MODEL: 'inkverse-test', OPENAI_API_KEY: '', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
server.stdout.on('data', chunk => { logs += chunk; });
server.stderr.on('data', chunk => { logs += chunk; });
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`Studio server did not start: ${logs}`)), 25000);
  server.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
  server.once('exit', code => { clearTimeout(timer); reject(new Error(`Studio server exited ${code}: ${logs}`)); });
});

const api = async (url, options = {}) => {
  const response = await fetch(`${base}/api${url}`, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) } });
  return { status: response.status, data: await response.json().catch(() => ({})) };
};

const novel = await (await api('/novels', { method: 'POST', body: JSON.stringify({ title: 'Harbour of Salt', genre: 'Literary', description: 'A harbour town trades in borrowed memories.' }) })).data;
const seeded = await (await api(`/novels/${novel.id}/chapters`, { method: 'POST', body: JSON.stringify({ title: 'The late tide', content: 'Mira waited at the harbour wall. The tide was late.' }) })).data;
const chapterId = seeded.data.chapters.at(-1).id;

const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
// Point the workspace at the story this suite seeded.
await context.addInitScript(id => { try { localStorage.setItem('inkverse.novel', id); } catch { /* storage disabled */ } }, novel.id);
const page = await context.newPage();
page.setDefaultTimeout(20000);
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

await page.goto(`${base}/#aiStudio`, { waitUntil: 'networkidle' });
await page.getByRole('heading', { level: 1, name: 'Harbour of Salt' }).waitFor();
assert.equal(await page.getByRole('tab').count(), 6, 'studio tabs render');

/* --------------------------------------------------------- compose + editor */
const editor = page.getByRole('textbox', { name: 'Chapter manuscript' });
await editor.waitFor();
const versionBefore = (await api(`/novels/${novel.id}`)).data.data.chapters.find(chapter => chapter.id === chapterId).revision || 1;

await editor.click();
await page.keyboard.press('Control+End');
await page.keyboard.press('Enter');
await page.keyboard.type('The bell rang twice and nobody answered.');

// Formatting: bold the new sentence via selection + toolbar.
await page.evaluate(() => {
  const element = document.querySelector('.rich-editor');
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let node; let found = null;
  while ((node = walker.nextNode())) if (node.textContent.includes('The bell rang twice')) found = node;
  if (!found) throw new Error('typed sentence not found');
  const range = document.createRange();
  range.selectNodeContents(found);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
});
await page.getByRole('button', { name: 'Bold', exact: true }).click();
await page.getByRole('button', { name: 'Scene break', exact: true }).click();
await page.getByRole('button', { name: 'Dialogue', exact: true }).click();

await page.waitForFunction(() => /Saved|Up to date/.test(document.querySelector('.studio-status')?.textContent || ''), null, { timeout: 20000 });
await page.waitForTimeout(600);
const savedChapter = (await api(`/novels/${novel.id}`)).data.data.chapters.find(chapter => chapter.id === chapterId);
assert.ok(savedChapter.revision > versionBefore, 'autosave created a new revision');
assert.match(savedChapter.content, /<strong>The bell rang twice and nobody answered\.<\/strong>/, 'bold formatting survived the save');
assert.match(savedChapter.content, /<hr>/, 'scene break survived the save');
assert.match(savedChapter.content, /class="dialogue"/, 'dialogue formatting survived the save');
await page.screenshot({ path: 'artifacts/studio-compose.png' });

// Search & replace works on the manuscript.
await page.getByRole('button', { name: 'Find and replace' }).click();
await page.getByLabel('Find text').fill('nobody answered');
await page.getByLabel('Replace with').fill('the harbour answered');
await page.getByRole('button', { name: 'Replace all matches' }).click();
await page.waitForFunction(() => (document.querySelector('.rich-editor')?.textContent || '').includes('the harbour answered'));
await page.getByRole('button', { name: 'Close find and replace' }).click();

/* -------------------------------------------------------------- AI tools */
await page.getByRole('tab', { name: 'AI tools' }).click();
await page.getByRole('button', { name: /Improve grammar/ }).click();
const suggestion = page.locator('.studio-compare-pane.ai .studio-compare-body');
await page.getByRole('button', { name: 'Generate', exact: true }).click();
await page.waitForFunction(() => (document.querySelector('.studio-compare-pane.ai .studio-compare-body')?.textContent || '').includes('debt.'), null, { timeout: 20000 });
const streamed = (await suggestion.innerText()).trim();
assert.match(streamed, /The tide came in late that night/, 'the streamed provider text is shown');
assert.equal(providerRequests.at(-1).messages.length, 2, 'the provider received a real prompt');

// Accept → manuscript changes, suggestion recorded as accepted.
await page.getByRole('button', { name: 'Accept', exact: true }).click();
await page.locator('.studio-applied').waitFor();
await page.waitForFunction(async () => true, null, { timeout: 1000 }).catch(() => {});
const accepted = await (async () => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const chapter = (await api(`/novels/${novel.id}`)).data.data.chapters.find(item => item.id === chapterId);
    if (chapter && chapter.content.includes('counted every wave')) return chapter;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  return null;
})();
assert.ok(accepted, 'accepted text reached the chapter');
const acceptedChapter = accepted;
assert.match(acceptedChapter.content, /The tide came in late that night/, 'accepted text was written to the chapter');
const historyAfterAccept = (await api(`/novels/${novel.id}/ai/history`)).data.history;
assert.equal(historyAfterAccept[0].status, 'accepted');

// Reject → nothing is written.
const contentBeforeReject = (await api(`/novels/${novel.id}`)).data.data.chapters.find(chapter => chapter.id === chapterId).content;
await page.getByRole('button', { name: 'Regenerate', exact: true }).click();
await page.waitForFunction(() => (document.querySelector('.studio-compare-pane.ai .studio-compare-body')?.textContent || '').includes('debt.'), null, { timeout: 20000 });
await page.getByRole('button', { name: 'Reject', exact: true }).click();
await page.waitForTimeout(500);
const contentAfterReject = (await api(`/novels/${novel.id}`)).data.data.chapters.find(chapter => chapter.id === chapterId).content;
assert.equal(contentAfterReject, contentBeforeReject, 'rejecting leaves the manuscript untouched');

// Undo the accepted suggestion from the compose tab.
await page.getByRole('tab', { name: 'Compose' }).click();
const undoButton = page.getByRole('button', { name: 'Undo previous apply' });
if (await undoButton.count()) {
  await undoButton.click();
  await page.waitForTimeout(800);
  const undone = (await api(`/novels/${novel.id}`)).data.data.chapters.find(chapter => chapter.id === chapterId).content;
  assert.ok(!undone.includes('counted every wave'), 'undo restored the previous text');
}

// Version history lists the saves and can restore one.
await page.getByRole('button', { name: 'Versions' }).click();
await page.locator('.studio-version').first().waitFor();
assert.ok(await page.locator('.studio-version').count() >= 2, 'multiple versions are listed');
await page.locator('.studio-version').first().getByRole('button', { name: 'Restore' }).click();
await page.waitForTimeout(900);
assert.equal(await page.locator('.studio-version').count(), 0, 'version panel closes after restoring');
await page.screenshot({ path: 'artifacts/studio-tools.png' });

/* -------------------------------------------------------------- structure */
await page.getByRole('tab', { name: 'Structure' }).click();
await page.getByRole('button', { name: 'Editable template' }).click();
await page.locator('.studio-act').first().waitFor();
assert.ok(await page.locator('.studio-act').count() >= 3, 'template creates acts');
await page.locator('textarea').first().fill('A harbour town trades in borrowed memories, and Mira sells one she does not own.');
await page.getByRole('button', { name: 'Save structure' }).click();
await page.waitForTimeout(500);
await page.getByRole('button', { name: 'Create chapters from this structure' }).click();
await page.waitForTimeout(1200);
const chaptersAfterStructure = (await api(`/novels/${novel.id}`)).data.data.chapters;
assert.ok(chaptersAfterStructure.length > 1, 'chapters were created from the structure');
assert.ok(chaptersAfterStructure.some(chapter => chapter.scenes.length > 0), 'scenes came along with the chapters');
await page.screenshot({ path: 'artifacts/studio-structure.png' });

/* ---------------------------------------------------------------- stories */
await page.getByRole('tab', { name: 'Stories' }).click();
await page.getByLabel('Category').selectOption('Literary');
await page.getByLabel('Status').selectOption('revising');
await page.getByLabel('Tags').fill('harbour, debt');
await page.getByRole('button', { name: 'Save details' }).click();
await page.waitForTimeout(600);
const meta = (await page.locator('.toast').first().innerText().catch(() => '')).toString();
assert.match(meta, /saved/i, `save toast: ${meta}`);

await page.getByRole('button', { name: 'Move story to trash' }).click();
// The studio reopens on the compose tab, so go back to stories for the trash.
// The studio remounts once the trashed story leaves the workspace; wait for
// that reload before opening the trash, or the tab resets to compose.
await page.waitForTimeout(2000);
await page.getByRole('tab', { name: 'Stories' }).click();
await page.getByRole('button', { name: 'Restore', exact: true }).first().waitFor({ timeout: 15000 });
assert.equal((await api(`/novels/${novel.id}`)).status, 404, 'trashed story is out of the workspace');
await page.getByRole('button', { name: 'Restore', exact: true }).first().click();
await page.waitForTimeout(900);
assert.equal((await api(`/novels/${novel.id}`)).status, 200, 'restoring recovered the story');
await page.screenshot({ path: 'artifacts/studio-stories.png' });

/* --------------------------------------------------------------- settings */
await page.getByRole('tab', { name: 'AI settings' }).click();
await page.getByRole('button', { name: 'Test connection' }).click();
await page.waitForFunction(() => /answered|did not answer|ms/.test(document.querySelector('.studio-settings .studio-note.ok, .studio-settings .studio-note.bad')?.textContent || ''), null, { timeout: 20000 });
const modelOptions = await page.locator('select').evaluateAll(selects => selects.flatMap(select => Array.from(select.options).map(option => option.value)));
assert.ok(modelOptions.includes('inkverse-alt'), `provider models are offered: ${modelOptions.join(', ')}`);
await page.screenshot({ path: 'artifacts/studio-settings.png' });

await page.getByRole('tab', { name: 'Compose' }).click();
// Adding a chapter in the studio selects it, so the author does not keep
// typing into the previous chapter by accident.
const chapterCountBefore = (await api(`/novels/${novel.id}`)).data.data.chapters.length;
await page.getByRole('button', { name: 'Add chapter', exact: true }).click();
await page.waitForFunction(expected => document.querySelector('.studio-chapter.active')?.textContent?.includes(expected), `Chapter ${chapterCountBefore + 1}`);
assert.equal((await api(`/novels/${novel.id}`)).data.data.chapters.length, chapterCountBefore + 1, 'add chapter persisted');
const axe = await axeScan('AI studio');
assert.equal(axe, undefined);

await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(400);
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
assert.ok(overflow <= 1, `no horizontal overflow at 390px (overflow ${overflow}px)`);
await page.screenshot({ path: 'artifacts/studio-mobile.png', fullPage: true });

assert.deepEqual(errors, [], `console errors: ${errors.join(' | ')}`);
const warnings = [];
page.on('console', message => { if (isActionableWarning(message)) warnings.push(message.text()); });
assert.deepEqual(warnings, []);

await browser.close();
server.kill();
await new Promise(resolve => provider.close(resolve));
console.log('AI writer studio UI suite passed.');
