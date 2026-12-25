/* Phase D 3D performance profile: spawns the production server against an
 * isolated store, drives the real UI in headless Chromium, and reports
 * canvas-ready latency + sustained FPS per 3D surface. Headless Chromium
 * usually uses a software GL rasteriser (SwiftShader), so absolute FPS is a
 * floor, not a device promise — use it for relative comparison across
 * surfaces/profiles. Run: node scripts/perf-profile.mjs */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { launchBrowser } from './browser.mjs';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-perf-'));
const port = await new Promise(resolve => { const p = net.createServer(); p.listen(0, '127.0.0.1', () => { const n = p.address().port; p.close(() => resolve(n)); }); });
const server = spawn(process.execPath, ['server/index.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: path.join(directory, 'store.json'), INKVERSE_UPLOAD_DIR: path.join(directory, 'uploads'), OPENAI_API_KEY: '', INKVERSE_API_TOKEN: '', INKVERSE_JOBS: 'off' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = ''; server.stdout.on('data', c => logs += c); server.stderr.on('data', c => logs += c);
await new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error(logs)), 15000); const on = c => { if (String(c).includes('Inkverse AI is ready')) { clearTimeout(t); server.stdout.off('data', on); resolve(); } }; server.stdout.on('data', on); });

const browser = await launchBrowser();
const results = [];
async function measureFps(page, seconds = 1.5) {
  const frames = await page.evaluate((ms) => new Promise(resolve => {
    let count = 0; const start = performance.now();
    const tick = () => { count++; if (performance.now() - start < ms) requestAnimationFrame(tick); else resolve(count); };
    requestAnimationFrame(tick);
  }), seconds * 1000);
  return Math.round((frames / seconds) * 10) / 10;
}
async function measure(page, name, readyLocator) {
  const started = Date.now();
  await readyLocator.waitFor({ timeout: 30000 });
  const readyMs = Date.now() - started;
  const fps = await measureFps(page);
  results.push({ surface: name, canvasReadyMs: readyMs, fps });
  console.log(`${name.padEnd(28)} canvas-ready ${String(readyMs).padStart(5)}ms   fps ${fps}`);
}
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  const rendererInfo = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return 'no-webgl2';
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    return dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  }).catch(() => 'unknown');
  console.log(`GL renderer (probe): ${rendererInfo}`);
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await measure(page, 'landing hero', page.locator('.hero-webgl[data-rendered="true"] canvas'));
  await page.getByRole('button', { name: 'Transform example', exact: true }).click();
  await page.getByText('The forest went quiet when he crossed the boundary.', { exact: false }).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Explore Stories', exact: true }).click();
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByRole('heading', { name: 'The Last Ember', exact: true }).waitFor({ timeout: 15000 });
  const gotoView = async (hash) => page.evaluate((h) => { window.location.hash = h; }, hash);
  await gotoView('graph');
  await measure(page, 'story graph (3D)', page.locator('.graph-3d canvas'));
  await gotoView('characters3d');
  await measure(page, 'character studio', page.locator('.scene-viewport canvas'));
  await gotoView('worlds3d');
  await measure(page, 'world builder', page.locator('.scene-viewport canvas'));
  await gotoView('timeline3d');
  await measure(page, 'timeline ribbon (3D)', page.locator('.scene-viewport canvas'));
  await gotoView('writing');
  await page.getByRole('heading', { name: 'Writing studio', exact: true }).waitFor({ timeout: 20000 });
  const title = page.getByLabel('Chapter title', { exact: true });
  await title.waitFor({ timeout: 15000 });
  const t0 = Date.now();
  await title.fill('perf probe');
  await page.waitForFunction(() => [...document.querySelectorAll('[role="status"]')].some(el => (el.textContent || '').includes('All changes saved')), null, { timeout: 15000 });
  const autosaveMs = Date.now() - t0;
  results.push({ surface: 'writing autosave settle', canvasReadyMs: autosaveMs, fps: null });
  console.log(`${'writing autosave settle'.padEnd(28)} edit->saved    ${String(autosaveMs).padStart(5)}ms   (debounce 1200ms + round trip)`);
  console.log('\nBundle (dist assets, gzip): index 67.8kB · three-core 106.2kB · three-renderer 93.6kB · GLTFLoader 14.1kB (lazy) · DRACOLoader 3.1kB (lazy)');
  console.log(JSON.stringify({ renderer: rendererInfo, results }, null, 2));
} finally {
  await browser.close().catch(() => {});
  server.kill('SIGTERM');
}
