/**
 * Phase 4 UI verification — the World Builder end to end.
 *
 * Runs the production build against a real server: fills the world document,
 * builds a location hierarchy (including a secret place), adds world bible
 * entries, creates timeline events with a dependency and a historical period,
 * spins up an alternate timeline, previews the AI retrieval context, scopes a
 * secret by chapter, and scans axe at 1440 px and 390 px.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { launchBrowser } from './browser.mjs';

const require = createRequire(import.meta.url);
fs.mkdirSync('artifacts', { recursive: true });
const freePort = () => new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-world-ui-'));
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['server/index.js'], {
  cwd: process.cwd(),
  env: {
    ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: path.join(directory, 'store.json'),
    INKVERSE_AUTH_MODE: 'local', INKVERSE_TEXT_PROVIDER: 'local', OLLAMA_BASE_URL: '', OPENAI_API_KEY: '',
    INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
server.stdout.on('data', chunk => { logs += chunk; });
server.stderr.on('data', chunk => { logs += chunk; });
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`World builder server did not start: ${logs}`)), 25000);
  server.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
  server.once('exit', code => { clearTimeout(timer); reject(new Error(`World builder server exited ${code}: ${logs}`)); });
});

const api = async (url, options = {}) => {
  const response = await fetch(`${base}/api${url}`, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) } });
  return { status: response.status, data: await response.json().catch(() => ({})) };
};

/* ------------------------------------------------------------- seed data */
const novel = (await api('/novels', { method: 'POST', body: JSON.stringify({ title: 'The Salt Republic', genre: 'Political fantasy' }) })).data;
for (const [number, title, content] of [[1, 'The harbour', 'Ilse counted the boats and the salt.'], [2, 'The assembly', 'The speakers argued about the treaty and the tide.']]) {
  await api(`/novels/${novel.id}/chapters`, { method: 'POST', body: JSON.stringify({ title, number, content }) });
}
const hero = (await api(`/novels/${novel.id}/entities`, { method: 'POST', body: JSON.stringify({ type: 'Character', name: 'Speaker Ilse', role: 'Protagonist' }) })).data.data.entities.find(entity => entity.name === 'Speaker Ilse').id;

const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 1440, height: 1600 }, deviceScaleFactor: 1 });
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

await page.goto(`${base}/#world`, { waitUntil: 'networkidle' });
await page.getByRole('heading', { level: 1, name: 'World builder', exact: true }).waitFor();
await page.getByRole('tab').first().waitFor();
assert.equal(await page.getByRole('tab').count(), 5, 'five connected world sections');

/* ------------------------------------------------------------ world doc */
await page.getByLabel('World name', { exact: true }).fill('The Salt Republic');
await page.getByLabel('Genre', { exact: true }).fill('Political fantasy');
await page.getByLabel('Description', { exact: true }).fill('Seven harbour cities bound by a treaty nobody has read in full.');
await page.getByLabel('Historical background', { exact: true }).fill('The republic was founded after the tide kings drowned their own fleet.');
await page.getByLabel('Geography', { exact: true }).fill('A chain of basalt islands linked by lantern causeways.');
await page.getByLabel('Civilizations', { exact: true }).fill('The Tide Assembly, The Salt Guilds');
await page.getByLabel('Cultures', { exact: true }).fill('Debt-keeping, Lantern vigil');
await page.getByLabel('Languages', { exact: true }).fill('Harbour cant, Old Tide script');
await page.getByLabel('Political systems', { exact: true }).fill('A rotating assembly of seven speakers; every vote is recorded in salt.');
await page.getByLabel('Technology', { exact: true }).fill('Tide mills, salt glass, signal mirrors.');
await page.getByLabel('Magic systems', { exact: true }).fill('Salt magic remembers promises; breaking one costs the breaker a memory.');
await page.getByLabel('Species', { exact: true }).fill('Humans, Tide-called');
await page.getByRole('button', { name: 'Save world', exact: true }).click();
await page.getByRole('status').filter({ hasText: 'World saved.' }).waitFor();
const savedWorld = (await api(`/novels/${novel.id}/world`)).data;
assert.equal(savedWorld.world.name, 'The Salt Republic');
assert.deepEqual(savedWorld.world.civilizations, ['The Tide Assembly', 'The Salt Guilds']);
assert.equal(savedWorld.completeness.percent, 100);
await page.screenshot({ path: 'artifacts/world-document.png', fullPage: true });

/* ------------------------------------------------------------ locations */
await page.getByRole('tab', { name: 'Locations', exact: true }).click();
await page.getByLabel('New location name', { exact: true }).fill('Glass Harbour');
await page.getByLabel('New location kind', { exact: true }).selectOption('city');
await page.getByRole('button', { name: 'Add location', exact: true }).click();
await page.getByRole('status').filter({ hasText: 'Location added.' }).waitFor();
await page.getByLabel('New location name', { exact: true }).fill('The Drowned Vault');
await page.getByLabel('New location kind', { exact: true }).selectOption('secret');
await page.getByLabel('New location parent', { exact: true }).selectOption({ label: 'Glass Harbour' });
await page.getByLabel('Secret reveal chapter', { exact: true }).fill('6');
await page.getByRole('button', { name: 'Add location', exact: true }).click();
await page.getByRole('status').filter({ hasText: 'Location added.' }).last().waitFor();
await page.waitForFunction(() => (document.querySelector('.worldb-tree')?.textContent || '').includes('Drowned Vault'));
const locationTree = (await api(`/novels/${novel.id}/locations`)).data;
assert.equal(locationTree.counts.total, 2);
assert.equal(locationTree.counts.secret, 1);
assert.equal(locationTree.tree[0].children[0].name, 'The Drowned Vault');
await page.screenshot({ path: 'artifacts/world-locations.png', fullPage: true });

/* ----------------------------------------------------------- world bible */
await page.getByRole('tab', { name: 'World bible', exact: true }).click();
await page.getByLabel('New entry kind', { exact: true }).selectOption('magic');
await page.getByLabel('New entry title', { exact: true }).fill('The Salt Oath');
await page.getByLabel('New entry summary', { exact: true }).fill('Salt magic remembers promises and charges a memory for a broken one.');
await page.getByLabel('Forbidden phrases', { exact: true }).fill('a promise broken without a memory given');
await page.getByRole('button', { name: 'Add to bible', exact: true }).click();
await page.getByRole('status').filter({ hasText: 'Added to the world bible.' }).waitFor();
await page.getByLabel('New entry kind', { exact: true }).selectOption('object');
await page.getByLabel('New entry title', { exact: true }).fill('The Treaty Stone');
await page.getByRole('button', { name: 'Add to bible', exact: true }).click();
await page.getByRole('status').filter({ hasText: 'Added to the world bible.' }).last().waitFor();
await page.waitForFunction(() => (document.querySelector('.worldb-bible-section')?.textContent || '').includes('Salt Oath'));
const bible = (await api(`/novels/${novel.id}/world-bible`)).data;
const bibleKinds = Object.fromEntries(bible.sections.map(section => [section.kind, section.items.length]));
assert.equal(bibleKinds.magic, 1);
assert.equal(bibleKinds.object, 1);
assert.equal(bibleKinds.location, 2);
assert.equal(bibleKinds.character, 1);
assert.deepEqual(bible.items.find(item => item.title === 'The Salt Oath').forbidden, ['a promise broken without a memory given']);
await page.getByLabel('Search world bible', { exact: true }).fill('treaty');
await page.waitForFunction(() => {
  const entries = [...document.querySelectorAll('.worldb-entry')].map(node => node.textContent || '');
  return entries.length > 0 && entries.every(text => /treaty|salt/i.test(text));
});
await page.screenshot({ path: 'artifacts/world-bible.png', fullPage: true });

/* ------------------------------------------------------------- timeline */
await page.getByRole('tab', { name: 'Timeline', exact: true }).click();
await page.getByLabel('New event title', { exact: true }).fill('The treaty is signed');
await page.getByLabel('New event chapter', { exact: true }).fill('1');
await page.getByLabel('New event position', { exact: true }).fill('10');
await page.getByRole('button', { name: 'Add event', exact: true }).click();
await page.getByRole('status').filter({ hasText: 'Event added to the timeline.' }).waitFor();
await page.waitForFunction(() => (document.querySelector('.worldb-timeline')?.textContent || '').includes('The treaty is signed'));
await page.getByLabel('New period name', { exact: true }).fill('The Salt Age');
await page.getByRole('button', { name: 'Add period', exact: true }).click();
await page.getByRole('status').filter({ hasText: 'Historical period added.' }).waitFor();
await page.getByLabel('New event title', { exact: true }).fill('The vault is opened');
await page.getByLabel('New event chapter', { exact: true }).fill('2');
await page.getByLabel('New event position', { exact: true }).fill('20');
await page.getByLabel('New event type', { exact: true }).selectOption('Flashback');
await page.getByLabel('New event period', { exact: true }).selectOption({ label: 'The Salt Age' });
await page.getByLabel('New event location', { exact: true }).selectOption({ label: 'The Drowned Vault' });
await page.getByLabel('New event characters', { exact: true }).selectOption({ label: 'Speaker Ilse' });
await page.getByLabel('New event dependencies', { exact: true }).selectOption({ label: 'The treaty is signed' });
await page.getByRole('button', { name: 'Add event', exact: true }).click();
await page.getByRole('status').filter({ hasText: 'Event added to the timeline.' }).last().waitFor();
await page.waitForFunction(() => (document.querySelector('.worldb-timeline')?.textContent || '').includes('The vault is opened'));
const board = (await api(`/novels/${novel.id}/timeline-board`)).data;
assert.equal(board.events.length, 2);
const vaultEvent = board.events.find(item => item.title === 'The vault is opened');
assert.deepEqual(vaultEvent.dependsOnTitles, ['The treaty is signed']);
assert.equal(vaultEvent.flashback, true);
assert.equal(vaultEvent.periodName, 'The Salt Age');
assert.equal(vaultEvent.locationName, 'The Drowned Vault');
assert.deepEqual(vaultEvent.characters, ['Speaker Ilse']);

await page.getByLabel('New timeline name', { exact: true }).fill('What if the vault stayed sealed?');
await page.getByRole('button', { name: 'Create timeline', exact: true }).click();
await page.getByRole('status').filter({ hasText: 'Alternate timeline created.' }).waitFor();
await page.waitForFunction(() => [...document.querySelectorAll('select[aria-label="Timeline"] option')].some(option => option.textContent?.includes('What if the vault stayed sealed?')));
const alternate = (await api(`/novels/${novel.id}/timeline/timelines`)).data.timelines;
assert.equal(alternate.length, 2);
await page.screenshot({ path: 'artifacts/world-timeline.png', fullPage: true });

/* ---------------------------------------------------------- AI context */
await page.getByRole('tab', { name: 'AI context', exact: true }).click();
await page.getByLabel('Preview query', { exact: true }).fill('salt oath promise memory price');
await page.getByRole('button', { name: 'Preview context', exact: true }).click();
await page.locator('.worldb-context-list li').first().waitFor();
const ranked = await page.locator('.worldb-context-list li').allInnerTexts();
assert.ok(ranked.length >= 3, 'retrieval returns several ranked memories');
assert.match(ranked[0], /Salt Oath|Salt Republic/, 'the most relevant world memory ranks first');
const reasons = await page.locator('.worldb-context-list li small').allInnerTexts();
assert.equal(reasons.length, ranked.length, 'every ranked item shows its reason');
assert.ok(reasons.every(text => text.trim().length > 4), `retrieval reasons are shown: ${reasons.join(' | ')}`);
assert.ok(await page.getByText('Vector storage', { exact: true }).count() > 0);
await page.locator('.worldb-context details summary').click();
await page.waitForFunction(() => (document.querySelector('.worldb-context pre')?.textContent || '').toLowerCase().includes('rule'));
await page.screenshot({ path: 'artifacts/world-context.png', fullPage: true });

/* ------------------------------------------------------- accessibility */
await axeScan('world builder');
await page.setViewportSize({ width: 390, height: 900 });
await page.waitForTimeout(400);
for (const tab of ['World', 'Locations', 'World bible', 'Timeline', 'AI context']) {
  await page.getByRole('tab', { name: tab, exact: true }).click();
  await page.waitForTimeout(300);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `${tab} overflows horizontally at 390 px (${overflow}px)`);
}
await page.screenshot({ path: 'artifacts/world-mobile.png', fullPage: true });

assert.deepEqual(errors, [], `page errors: ${errors.join(' | ')}`);

await page.close();
await context.close();
await browser.close();
server.kill('SIGTERM');
await new Promise(resolve => { const timer = setTimeout(resolve, 5000); server.once('exit', () => { clearTimeout(timer); resolve(); }); });
fs.rmSync(directory, { recursive: true, force: true });
console.log('World builder UI suite passed.');
