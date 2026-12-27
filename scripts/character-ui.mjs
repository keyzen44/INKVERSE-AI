/**
 * Phase 3 UI verification — the Character Lab end to end.
 *
 * Runs the production build against a real server. It fills the identity sheet,
 * generates and edits a psychological profile, adds a vault secret with
 * knowers/suspects and a related timeline event, predicts a character's
 * behaviour, evolves a relationship across the timeline and checks the graph at
 * two chapters, uploads a portrait, and verifies the reference prompt — then
 * scans the page with axe at 1440 px and 390 px.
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

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-character-ui-'));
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
  const timer = setTimeout(() => reject(new Error(`Character lab server did not start: ${logs}`)), 25000);
  server.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
  server.once('exit', code => { clearTimeout(timer); reject(new Error(`Character lab server exited ${code}: ${logs}`)); });
});

const api = async (url, options = {}) => {
  const response = await fetch(`${base}/api${url}`, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) } });
  return { status: response.status, data: await response.json().catch(() => ({})) };
};

/* ------------------------------------------------------------- seed data */
const novel = (await api('/novels', { method: 'POST', body: JSON.stringify({ title: 'Harbour of Salt', genre: 'Literary', description: 'A harbour town trades in borrowed memories.' }) })).data;
const seeded = (await api(`/novels/${novel.id}/chapters`, { method: 'POST', body: JSON.stringify({ title: 'The late tide', content: 'Mira waited at the harbour wall. The tide was late.' }) })).data;
const second = (await api(`/novels/${novel.id}/chapters`, { method: 'POST', body: JSON.stringify({ title: 'The ledger', content: 'Sera found the ledger and said nothing.' }) })).data;
const chapters = second.data.chapters.map(chapter => chapter.id);
assert.equal(chapters.length, 2);
const mira = (await api(`/novels/${novel.id}/entities`, { method: 'POST', body: JSON.stringify({ type: 'Character', name: 'Mira Vale', role: 'Protagonist' }) })).data.data.entities.find(entity => entity.name === 'Mira Vale').id;
const sera = (await api(`/novels/${novel.id}/entities`, { method: 'POST', body: JSON.stringify({ type: 'Character', name: 'Sera Vale', role: 'Antagonist' }) })).data.data.entities.find(entity => entity.name === 'Sera Vale').id;
const event = (await api(`/novels/${novel.id}/events`, { method: 'POST', body: JSON.stringify({ title: 'The night the tide took the quay', chapter: 1 }) })).data.data.timeline.find(item => item.title === 'The night the tide took the quay');
await api(`/novels/${novel.id}/relationships`, { method: 'POST', body: JSON.stringify({ from: mira, to: sera, label: 'Sisters', kind: 'family', fromChapter: 1 }) });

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

await page.goto(`${base}/#lab`, { waitUntil: 'networkidle' });
await page.getByRole('heading', { level: 1, name: 'Character lab', exact: true }).waitFor();
assert.equal(await page.getByRole('tab').count(), 6, 'six character lab tabs');

/* ------------------------------------------------------------- identity */
const identity = {
  'Character name': 'Mira Vale',
  'Story role': 'Protagonist',
  Age: '34',
  Species: 'Human',
  Gender: 'Woman',
  Occupation: 'Harbour healer',
  'Physical appearance': 'Tall, sun-worn, a burn scar across the left wrist.',
  Personality: 'Patient, watchful, quietly stubborn; deflects with dry humour.',
  Background: 'Trained in the Lantern Order, left after the night the tide took the lower quay.',
  Family: 'Estranged sister, Sera; a father everyone claims is dead.',
  Skills: 'Herbal medicine; reading weather; suturing wounds by lamplight.',
  Abilities: 'Can hold a fever dream steady long enough to ask it a question.',
  Weaknesses: 'Will not ask for help until the situation is already lost.',
  Goals: 'Keep the harbour alive through the winter.',
  Motivations: 'Debt to the people who carried her when she had nothing.',
  Beliefs: 'A debt unpaid becomes a different kind of wound.',
  Habits: 'Counts the boats at dusk; drinks tea she has let go cold.',
  'Speech patterns': 'Plain sentences, one question at a time, dry humour at the worst moment.',
};
await page.getByRole('tab', { name: 'Identity', exact: true }).click();
for (const [label, value] of Object.entries(identity)) await page.getByLabel(label, { exact: true }).fill(value);
await page.getByRole('button', { name: 'Save identity', exact: true }).click();
await page.getByRole('status').filter({ hasText: 'Character identity saved' }).waitFor();
const savedIdentity = (await api(`/novels/${novel.id}/characters/${mira}/lab`)).data.identity;
assert.equal(savedIdentity.occupation, 'Harbour healer');
assert.equal(savedIdentity.speechPatterns, identity['Speech patterns']);
await page.screenshot({ path: 'artifacts/character-identity.png', fullPage: true });

/* ----------------------------------------------------------- psychology */
await page.getByRole('tab', { name: 'Psychology', exact: true }).click();
await page.getByRole('button', { name: 'Generate profile', exact: true }).click();
await page.waitForFunction(() => (document.querySelector('textarea[aria-label="Fears"]')?.value || '').length > 20);
const generatedFears = await page.getByLabel('Fears', { exact: true }).inputValue();
assert.match(generatedFears, /Mira|harbour|father|help/i);
const analysis = await page.getByLabel('Personality analysis', { exact: true }).inputValue();
assert.match(analysis, /Mira/, 'analysis is grounded in the identity');
await page.getByLabel('Fears', { exact: true }).fill('Losing the harbour to a decision she made alone.');
await page.getByRole('button', { name: 'Save profile', exact: true }).click();
await page.getByRole('status').filter({ hasText: 'Psychological profile saved' }).waitFor();
const savedPsychology = (await api(`/novels/${novel.id}/characters/${mira}/lab`)).data.psychology;
assert.equal(savedPsychology.fears, 'Losing the harbour to a decision she made alone.');
assert.ok(savedPsychology.moralBoundaries.length > 10, 'other generated fields persist');
await page.screenshot({ path: 'artifacts/character-psychology.png', fullPage: true });

/* ---------------------------------------------------------------- vault */
await page.getByRole('tab', { name: 'Secret vault', exact: true }).click();
await page.getByRole('button', { name: 'New secret', exact: true }).click();
await page.getByLabel('Secret title', { exact: true }).fill('Mira opened the sea gate');
await page.getByLabel('Secret type', { exact: true }).selectOption('Hidden past');
await page.getByLabel('Secret description', { exact: true }).fill('She opened the gate to save one boat and drowned the lower quay.');
await page.getByLabel('Reveal conditions', { exact: true }).fill('Sera finds the gate ledger with Mira’s initials.');
await page.getByLabel('Reveal chapter', { exact: true }).fill('9');
await page.getByRole('checkbox', { name: /The night the tide took the quay/ }).check();
await page.getByLabel(`What ${'Sera Vale'} knows`, { exact: true }).selectOption('Suspects');
await page.getByRole('button', { name: 'Add to vault', exact: true }).click();
await page.getByRole('status').filter({ hasText: 'Secret added to the vault' }).waitFor();
const vault = (await api(`/novels/${novel.id}/vault`)).data;
assert.equal(vault.secrets.length, 1);
assert.equal(vault.secrets[0].kind, 'Hidden past');
assert.equal(vault.secrets[0].revealChapter, 9);
assert.deepEqual(vault.secrets[0].suspects.map(person => person.name), ['Sera Vale']);
assert.deepEqual(vault.secrets[0].relatedEvents.map(item => item.title), ['The night the tide took the quay']);
await page.reload({ waitUntil: 'networkidle' });
await page.getByRole('tab', { name: 'Secret vault', exact: true }).click();
await page.getByRole('button', { name: /Mira opened the sea gate/ }).waitFor();
await page.screenshot({ path: 'artifacts/character-vault.png', fullPage: true });

/* ------------------------------------------------------------- simulate */
await page.getByRole('tab', { name: 'Simulate', exact: true }).click();
await page.getByRole('button', { name: 'What would you do if your best friend betrayed you?', exact: true }).click();
await page.locator('.cl-answer').waitFor();
await page.waitForFunction(() => (document.querySelector('.cl-answer-body')?.textContent || '').length > 80);
const answer = await page.locator('.cl-answer-body').innerText();
assert.match(answer, /Mira/, 'the prediction names the character');
assert.ok(await page.locator('.cl-grounding li').count() >= 4, 'grounding lists the fields used');
assert.match(await page.locator('.cl-answer').innerText(), /Offline reasoning/);
await page.getByRole('button', { name: 'What do you want most?', exact: true }).last().click();
await page.waitForFunction(() => document.querySelectorAll('.cl-message.character').length > 0, null, { timeout: 20000 });
await page.screenshot({ path: 'artifacts/character-simulate.png', fullPage: true });

/* -------------------------------------------------------- relationships */
await page.getByRole('tab', { name: 'Relationships', exact: true }).click();
await page.locator('.cl-edge-row').first().waitFor();
await page.locator('.cl-edge-row').first().click();
await page.getByLabel('Evolution chapter', { exact: true }).fill('7');
await page.getByLabel('Evolution kind', { exact: true }).selectOption('betrayal');
await page.getByLabel('Evolution label', { exact: true }).fill('Sisters, betrayed');
await page.getByLabel('Evolution note', { exact: true }).fill('Sera sells the ledger to the harbour council.');
await page.getByRole('button', { name: 'Save evolution', exact: true }).click();
await page.getByRole('status').filter({ hasText: 'Relationship updated at that chapter' }).waitFor();
await page.waitForFunction(() => document.querySelector('.cl-edge-row')?.textContent?.includes('betrayal'));

await page.getByLabel('Chapter to view', { exact: true }).selectOption('1');
await page.waitForFunction(() => document.querySelector('.cl-edge-row')?.textContent?.includes('family'));
assert.match(await page.locator('.cl-edge-row').first().innerText(), /Sisters/, 'earlier chapters keep the original label');
await page.getByLabel('Chapter to view', { exact: true }).selectOption('');
await page.waitForFunction(() => document.querySelector('.cl-edge-row')?.textContent?.includes('betrayal'));
assert.match(await page.locator('.cl-edge-row').first().innerText(), /Sisters, betrayed/);
const graph = (await api(`/novels/${novel.id}/relationship-graph?chapter=1`)).data;
assert.equal(graph.edges[0].kind, 'family');
await page.screenshot({ path: 'artifacts/character-graph.png', fullPage: true });

/* -------------------------------------------------------------- visual */
await page.getByRole('tab', { name: 'Visual identity', exact: true }).click();
await page.getByLabel('Hairstyles', { exact: true }).fill('Dark hair, pinned back with a bone comb.');
await page.getByLabel('Clothing references', { exact: true }).fill('Faded green healer’s coat over oilskin.');
await page.getByLabel('Facial expressions', { exact: true }).fill('Wry half-smile; flat stare when frightened.');
await page.getByLabel('Body proportions', { exact: true }).fill('Tall, long-limbed, slightly stooped.');
await page.getByRole('button', { name: 'Save visual identity', exact: true }).click();
await page.getByRole('status').filter({ hasText: 'Visual identity saved' }).waitFor();
await page.waitForFunction(() => (document.querySelector('.cl-reference pre')?.textContent || '').includes('bone comb'));
const prompt = await page.getByLabel('Character reference prompt', { exact: true }).innerText();
assert.match(prompt, /Mira Vale/);
assert.match(prompt, /Faded green healer’s coat/);
assert.match(prompt, /keep the face/i);

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const uploadPath = path.join(directory, 'portrait.png');
fs.writeFileSync(uploadPath, png);
await page.getByLabel('Upload portrait', { exact: true }).setInputFiles(uploadPath);
await page.waitForFunction(() => Boolean(document.querySelector('.cl-portrait-frame img')));
const visual = (await api(`/novels/${novel.id}/characters/${mira}/lab`)).data.visual;
assert.match(visual.portrait, /^data:image\/png;base64,/, 'the uploaded portrait is stored');
assert.equal(visual.hairstyle, 'Dark hair, pinned back with a bone comb.');
await page.screenshot({ path: 'artifacts/character-visual.png', fullPage: true });

/* ------------------------------------------------------- accessibility */
await axeScan('character lab');
await page.setViewportSize({ width: 390, height: 900 });
await page.waitForTimeout(400);
for (const tab of ['Identity', 'Psychology', 'Secret vault', 'Simulate', 'Relationships', 'Visual identity']) {
  await page.getByRole('tab', { name: tab, exact: true }).click();
  await page.waitForTimeout(250);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `${tab} overflows horizontally at 390 px (${overflow}px)`);
}
await page.screenshot({ path: 'artifacts/character-mobile.png', fullPage: true });

assert.deepEqual(errors, [], `page errors: ${errors.join(' | ')}`);

await page.close();
await context.close();
await browser.close();
server.kill('SIGTERM');
await new Promise(resolve => { const timer = setTimeout(resolve, 5000); server.once('exit', () => { clearTimeout(timer); resolve(); }); });
fs.rmSync(directory, { recursive: true, force: true });
console.log('Character lab UI suite passed.');
