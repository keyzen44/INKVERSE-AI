/**
 * Phase 8 private journal UI verification.
 *
 * Creates an entry with a mood and image attachment, searches it, edits it,
 * exports it, creates a client-encrypted entry, reloads to prove it is locked
 * on the server, unlocks it with the passphrase, and deletes it. The raw JSON
 * store is checked so plaintext journal material never appears on disk.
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
let server; let base = external;
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-journal-ui-'));
const storeFile = path.join(directory, 'store.json');
const cookieJar = { value: '' };

if (!external) {
  const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: storeFile, INKVERSE_AUTH_MODE: 'accounts', OPENAI_API_KEY: '', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; server.stdout.on('data', chunk => { logs += chunk; }); server.stderr.on('data', chunk => { logs += chunk; });
  await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`Journal server did not start: ${logs}`)), 20000); server.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } }); server.once('exit', code => { clearTimeout(timer); reject(new Error(`Journal server exited ${code}: ${logs}`)); }); });
}

const api = async (url, options = {}) => {
  const response = await fetch(`${base}/api${url}`, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(cookieJar.value ? { Cookie: cookieJar.value } : {}), ...(options.headers || {}) } });
  return { status: response.status, data: await response.json().catch(() => ({})), cookie: response.headers.get('set-cookie') };
};

const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const page = await context.newPage();
page.setDefaultTimeout(15000);
const errors = []; const warnings = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); if (isActionableWarning(message)) warnings.push(message.text()); });
page.on('dialog', dialog => dialog.accept());

try {
  const registration = await api('/account/register', { method: 'POST', body: JSON.stringify({ name: 'Journal Tester', email: 'journal-ui@example.com', password: 'a-journal-password', role: 'both' }) });
  assert.equal(registration.status, 201, JSON.stringify(registration.data));
  cookieJar.value = registration.cookie.split(';')[0];
  const [cookieName, cookieValue] = cookieJar.value.split('=');
  await context.addCookies([{ name: cookieName, value: cookieValue, url: base, httpOnly: true, sameSite: 'Lax' }]);

  await page.goto(`${base}/#journal`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Personal journal', exact: true }).waitFor();
  await page.getByText('Journal text is owner-only', { exact: false }).waitFor();

  // ---- create an entry with a mood, tags and an image attachment --------
  await page.getByLabel('Entry title', { exact: true }).fill('QA journal day');
  await page.getByLabel('Journal entry', { exact: true }).fill('A private dragonfly memory.');
  await page.getByRole('button', { name: 'Calm', exact: true }).click();
  await page.getByLabel('Tags (comma separated)', { exact: true }).fill('nature, quiet');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  await page.getByLabel('Attach journal images', { exact: true }).setInputFiles({ name: 'pixel.png', mimeType: 'image/png', buffer: png });
  await page.getByRole('button', { name: 'Remove attachment pixel.png', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Save entry', exact: true }).click();
  await page.getByRole('button', { name: 'QA journal day', exact: false }).waitFor();
  await page.waitForLoadState('networkidle');
  let list = await api('/journal');
  assert.equal(list.status, 200); assert.equal(list.data.length, 1, JSON.stringify(list.data));
  assert.equal(list.data[0].mood, 'Calm'); assert.equal(list.data[0].tags.length, 2); assert.equal(list.data[0].attachments.length, 1);

  // ---- search and calendar ---------------------------------------------
  await page.getByLabel('Search journal', { exact: true }).fill('dragonfly');
  await page.getByRole('button', { name: 'QA journal day', exact: false }).waitFor();
  await page.getByLabel('Search journal', { exact: true }).fill('not in this journal');
  await page.getByText('No entries match this search.', { exact: true }).waitFor();
  await page.getByLabel('Search journal', { exact: true }).fill('');
  const calendarEntry = page.locator('.journal-calendar-day.has-entry').first();
  await calendarEntry.waitFor(); await calendarEntry.click();
  await page.getByRole('button', { name: 'QA journal day', exact: false }).waitFor();

  // ---- edit and export --------------------------------------------------
  await page.getByLabel('Journal entry', { exact: true }).fill('A private dragonfly memory, edited.');
  await page.getByRole('button', { name: 'Save entry', exact: true }).click();
  await page.getByText('Journal entry saved.', { exact: false }).waitFor();
  await page.waitForLoadState('networkidle');
  list = await api('/journal'); assert.match(list.data[0].content, /edited/);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export TXT', exact: true }).click();
  const file = await download; assert.match(file.suggestedFilename(), /qa-journal-day.*\.txt/);

  // ---- client-encrypted entry survives a reload as locked ---------------
  await page.getByRole('button', { name: 'New entry', exact: true }).click();
  await page.getByLabel('Entry title', { exact: true }).fill('QA encrypted day');
  await page.getByLabel('Journal entry', { exact: true }).fill('QA encrypted secret marker.');
  await page.getByLabel(/Also encrypt this entry/, { exact: false }).check();
  await page.getByLabel('Device encryption passphrase', { exact: true }).fill('a-journal-passphrase');
  await page.getByRole('button', { name: 'Save entry', exact: true }).click();
  await page.getByText('Encrypted journal entry saved.', { exact: false }).waitFor();
  await page.waitForLoadState('networkidle');
  const encryptedList = await api('/journal');
  const encrypted = encryptedList.data.find(entry => entry.clientEncrypted);
  assert.ok(encrypted, 'client-encrypted entry is listed'); assert.equal(encrypted.locked, true); assert.equal(encrypted.title, 'Encrypted journal entry'); assert.equal(encrypted.content, '');
  if (!external) {
    const raw = fs.readFileSync(storeFile, 'utf8');
    assert.ok(!raw.includes('QA encrypted secret marker.'), 'client plaintext never reaches the server document');
    assert.ok(!raw.includes('QA journal day'), 'server-entry title is encrypted at rest');
    assert.ok(!raw.includes('A private dragonfly memory'), 'server-entry text is encrypted at rest');
  }

  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Personal journal', exact: true }).waitFor();
  await page.getByRole('button', { name: /Locked entry/, exact: false }).first().click();
  await page.getByText('This entry is encrypted on this device', { exact: true }).waitFor();
  await page.getByLabel('Journal passphrase', { exact: true }).fill('a-journal-passphrase');
  await page.getByRole('button', { name: 'Unlock entries', exact: true }).click();
  await page.getByText('This entry is encrypted on this device', { exact: true }).waitFor({ state: 'detached' });
  assert.equal(await page.getByLabel('Entry title', { exact: true }).inputValue(), 'QA encrypted day');
  assert.equal(await page.getByLabel('Journal entry', { exact: true }).inputValue(), 'QA encrypted secret marker.');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.waitForLoadState('networkidle');
  assert.equal((await api(`/journal/${encrypted.id}`)).status, 404, 'deleted encrypted entry is gone');

  assert.deepEqual(errors, [], `browser errors: ${errors.join(' | ')}`);
  assert.deepEqual(warnings, [], `browser warnings: ${warnings.join(' | ')}`);
  await page.screenshot({ path: 'artifacts/journal.png', fullPage: true, animations: 'disabled' });
  console.log('Private journal UI suite passed.');
} finally {
  await browser.close();
  if (server) server.kill();
}
