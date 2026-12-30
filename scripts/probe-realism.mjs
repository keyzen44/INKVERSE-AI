import { launchBrowser } from './browser.mjs';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const mode = process.argv[2] || 'before';
const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const p = probe.address().port; probe.close(() => resolve(p)); }); });
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkreal-'));
const server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: path.join(directory, 'store.json'), INKVERSE_UPLOAD_DIR: path.join(directory, 'uploads'), OPENAI_API_KEY: '', INKVERSE_API_TOKEN: '', INKVERSE_JOBS: 'off' }, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 3000));
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
page.on('pageerror', e => console.log('PAGEERROR', e.message));
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle', timeout: 60000 }).catch(()=>{});
await page.waitForTimeout(3000);
await page.getByRole('button', { name: 'Explore Stories', exact: true }).click().catch(() => undefined);
await page.getByRole('button', { name: 'Workspace', exact: true }).click().catch(() => undefined);
await page.waitForTimeout(2500);
await page.evaluate(() => { window.location.hash = 'characters3d'; window.scrollTo(0, 0); });
await page.waitForTimeout(4500);
await page.locator('#char-sec-presets').scrollIntoViewIfNeeded().catch(()=>{});
await page.waitForTimeout(400);
const applyBtns = page.locator('#char-sec-presets .list-row button', { hasText: 'Apply' });
if (await applyBtns.count()) await applyBtns.first().click();
await page.waitForTimeout(1200);
if (mode === 'after') {
  // ensure Realistic style (default after upgrade) — select if toggle present
  const styleSel = page.locator('select[aria-label="Figure style"]');
  if (await styleSel.count()) await styleSel.first().selectOption('realistic').catch(()=>{});
  await page.waitForTimeout(1000);
}
const tt = page.getByLabel('Turntable', { exact: true });
if (await tt.count() && await tt.first().isChecked()) await tt.first().click();
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(600);
const view = page.locator('.scene-viewport');
// Camera chip order in the viewport bottom bar: front, profile, back, face,
// three-quarter, top.
const shots = [['front', 0], ['side', 1], ['threequarter', 4], ['face', 3]];
for (const [name, index] of shots) {
  const btn = page.locator('.studio3d-bottombar [aria-label="Camera views"] button').nth(index);
  if (await btn.count()) await btn.click().catch(() => undefined);
  await page.waitForTimeout(3400);
  await view.screenshot({ path: `docs/realism/${mode}-${name}.png` }).catch(e => console.log('shot fail', name, e.message));
  console.log('shot', mode, name);
}
// Full-body framing: same camera, taller viewport so the whole figure fits.
await page.setViewportSize({ width: 1100, height: 1500 });
await page.locator('.studio3d-bottombar [aria-label="Camera views"] button').nth(0).click().catch(() => undefined);
await page.waitForTimeout(1900);
await view.screenshot({ path: `docs/realism/${mode}-full.png` }).catch(e => console.log('shot fail full', e.message));
console.log('shot', mode, 'full');

// Preset audit: each realism preset must change the generated figure, not just
// its labels. Counts come from the live figure graph in the page.
await page.setViewportSize({ width: 1440, height: 1050 });
const audit = await page.evaluate(async () => {
  const read = () => {
    const figure = window.__INKVERSE_STUDIO_FIGURE__;
    if (!figure) return null;
    const materials = new Map();
    let meshes = 0, vertices = 0, hairCards = 0, outlines = 0;
    figure.traverse(node => {
      if (!node.isMesh) return;
      meshes++;
      vertices += node.geometry?.attributes?.position?.count || 0;
      if (node.userData?.hairCard) hairCards++;
      const type = node.material?.type || 'none';
      if (type === 'MeshBasicMaterial') outlines++;
      const key = `${type}:${node.material?.color?.getHexString?.() || ''}`;
      materials.set(key, (materials.get(key) || 0) + 1);
    });
    return { meshes, vertices, hairCards, outlines, materialKinds: [...materials.keys()].sort() };
  };
  const out = {};
  const chips = [...document.querySelectorAll('#char-sec-realism [aria-label="Realism preset"] button')];
  for (const chip of chips) {
    chip.click();
    await new Promise(r => setTimeout(r, 1400));
    out[chip.textContent.trim()] = read();
  }
  return out;
});
console.log(JSON.stringify(audit, null, 2));
await browser.close();
server.kill('SIGKILL');
