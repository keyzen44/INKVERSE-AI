/* Human-perspective UX audit screenshots.
 * Usage: node scripts/ux-audit.mjs before|after
 * Boots the production server against an isolated store, walks the public
 * landing page + workspace + 3D studios at desktop/tablet/mobile widths,
 * and saves JPEG evidence into docs/ux-<mode>/ for the UX reports.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { launchBrowser } from './browser.mjs';

const mode = process.argv[2] || 'before';
const outDir = path.join('docs', `ux-${mode}`);
fs.mkdirSync(outDir, { recursive: true });

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-uxaudit-'));
const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const p = probe.address().port; probe.close(() => resolve(p)); }); });
const server = spawn(process.execPath, ['server/index.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: path.join(directory, 'store.json'), INKVERSE_UPLOAD_DIR: path.join(directory, 'uploads'), OPENAI_API_KEY: '', INKVERSE_API_TOKEN: '', INKVERSE_JOBS: 'off' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = ''; server.stdout.on('data', c => logs += c); server.stderr.on('data', c => logs += c);
await new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error(`server did not start: ${logs}`)), 15000); const on = c => { if (String(c).includes('Inkverse AI is ready')) { clearTimeout(t); server.stdout.off('data', on); resolve(); } }; server.stdout.on('data', on); });

const shot = async (page, name) => {
  await page.screenshot({ path: path.join(outDir, `${name}.jpg`), type: 'jpeg', quality: 68 });
  console.log('shot', name);
};

const browser = await launchBrowser();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${port}`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Every Universe Begins With a Thought.', exact: true }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(2500); // let the hero 3D settle
  await shot(page, 'landing-1440');
  // Worlds showcase (the CSS-tilt demo) at desktop width.
  await page.locator('#worlds').scrollIntoViewIfNeeded();
  await page.waitForTimeout(900);
  await shot(page, 'landing-worlds-1440');
  // Enter the workspace through the advertised flow.
  await page.getByRole('button', { name: 'Transform example', exact: true }).click().catch(() => undefined);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('button', { name: 'Explore Stories', exact: true }).click().catch(() => undefined);
  await page.getByRole('button', { name: 'Workspace', exact: true }).click().catch(() => undefined);
  await page.getByRole('heading', { name: 'The Last Ember', exact: true }).waitFor({ timeout: 20000 }).catch(() => undefined);
  await page.waitForTimeout(1800);
  await shot(page, 'overview-1440');

  // 3D studios (hash navigation keeps the suite's advertised ids).
  const gotoStudio = async (hash, ready) => {
    await page.evaluate(h => { window.location.hash = h; window.scrollTo(0, 0); }, hash);
    await page.waitForTimeout(600);
    await ready();
    await page.waitForTimeout(1800);
  };
  await gotoStudio('worlds3d', async () => {
    await page.locator('.scene-viewport canvas').first().waitFor({ state: 'attached', timeout: 20000 }).catch(() => undefined);
    await page.getByLabel('New world name', { exact: false }).fill('Audit Coast').catch(() => undefined);
    await page.getByRole('button', { name: 'Create world', exact: true }).click().catch(() => undefined);
    await page.waitForTimeout(1200);
  });
  await shot(page, 'worlds3d-1440');
  await gotoStudio('characters3d', async () => {
    await page.locator('.scene-viewport canvas').first().waitFor({ state: 'attached', timeout: 20000 }).catch(() => undefined);
  });
  await shot(page, 'characters3d-1440');
  await gotoStudio('scenes3d', async () => {
    await page.getByRole('heading', { name: 'Cinematic scene composer', exact: true }).waitFor({ timeout: 20000 }).catch(() => undefined);
  });
  await shot(page, 'scenes3d-1440');
  await gotoStudio('assets3d', async () => {
    await page.getByRole('heading', { name: '3D asset library', exact: true }).waitFor({ timeout: 20000 }).catch(() => undefined);
  });
  await shot(page, 'assets3d-1440');
  await gotoStudio('timeline3d', async () => {
    await page.locator('.scene-viewport canvas').first().waitFor({ state: 'attached', timeout: 20000 }).catch(() => undefined);
  });
  await shot(page, 'timeline3d-1440');

  // Tablet width.
  await page.setViewportSize({ width: 834, height: 1112 });
  await page.evaluate(() => { window.location.hash = 'landing'; });
  await page.waitForTimeout(1800);
  await shot(page, 'landing-834');
  await page.evaluate(() => { window.location.hash = 'overview'; });
  await page.waitForTimeout(1500);
  await shot(page, 'overview-834');

  // Mobile widths.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { window.location.hash = 'landing'; });
  await page.waitForTimeout(1800);
  await shot(page, 'landing-390');
  await page.locator('#worlds').scrollIntoViewIfNeeded().catch(() => undefined);
  await page.waitForTimeout(800);
  await shot(page, 'landing-worlds-390');
  await page.evaluate(() => { window.location.hash = 'worlds3d'; window.scrollTo(0, 0); });
  await page.waitForTimeout(2200);
  await shot(page, 'worlds3d-390');
  await page.setViewportSize({ width: 360, height: 780 });
  await page.waitForTimeout(1200);
  await shot(page, 'worlds3d-360');
  await page.evaluate(() => { window.location.hash = 'characters3d'; window.scrollTo(0, 0); });
  await page.waitForTimeout(2000);
  await shot(page, 'characters3d-390');
  console.log(`UX audit screenshots (${mode}) written to ${outDir}`);
} finally {
  await browser.close();
  server.kill('SIGTERM');
}
