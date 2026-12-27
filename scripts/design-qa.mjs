import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { launchBrowser, isActionableWarning } from './browser.mjs';

const require = createRequire(import.meta.url);
const phase = process.argv[2] === 'after' ? 'after' : 'before';
const captureOnly = process.argv.includes('--capture-only');
const axe = process.argv.includes('--axe');
const darkOnly = process.argv.includes('--dark-only');
const lightOnly = process.argv.includes('--light-only');
const themes = lightOnly ? ['light'] : darkOnly ? ['dark'] : ['dark', 'light'];
const dir = path.join('artifacts', 'redesign', phase);
fs.mkdirSync(dir, { recursive: true });
const widths = [1440, 1280, 1024, 768, 390, 360];
const screens = [
  ['overview', 'The Last Ember'], ['graph', 'Story knowledge graph'], ['characters', 'Characters'],
  ['secrets', 'Secret knowledge matrix'], ['timeline', 'Timeline'], ['branches', 'Story branches'],
  ['writing', 'Writing studio'], ['lab', 'Character lab'], ['intelligence', 'Creative intelligence'], ['world', 'World builder'],
  ['assets', 'Assets & visuals'], ['journal', 'Personal journal'], ['reader', 'Discover stories'],
  ['account', 'Welcome back'], ['landing', 'Every Universe Begins With a Thought.'],
];
const external = process.env.INKVERSE_URL;
let base = external; let server; let temporary;
if (!external) {
  temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-design-'));
  const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });
  base = `http://127.0.0.1:${port}`;
  const mode = process.env.INKVERSE_UI_MODE || (fs.existsSync('dist/index.html') ? 'production' : 'development');
  server = spawn(process.execPath, ['server/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), NODE_ENV: mode, INKVERSE_DATA_FILE: path.join(temporary, 'store.json'), OPENAI_API_KEY: '', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', INKVERSE_REQUIRE_AUTH: '', INKVERSE_PUBLIC: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; server.stdout.on('data', chunk => { logs += chunk; }); server.stderr.on('data', chunk => { logs += chunk; });
  await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`UI server did not start: ${logs}`)), 15000); server.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } }); server.once('exit', code => { clearTimeout(timer); reject(new Error(`UI server exited ${code}: ${logs}`)); }); });
}
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
page.setDefaultTimeout(10000);
const errors = [];
const warnings = [];
const issues = [];
const reports = [];
const accessibility = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); if (isActionableWarning(message)) warnings.push(message.text()); });
const scanAccessibility = async (theme, width, route) => {
  if (!axe) return;
  if (!await page.evaluate(() => Boolean(window.axe))) { /* CDP injection: CSP blocks inline <script> (addScriptTag) in production */ const cdp = await page.context().newCDPSession(page); await cdp.send('Runtime.evaluate', { expression: fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8') }); await cdp.detach(); }
  const result = await page.evaluate(async () => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }));
  accessibility.push({ theme, width, route, violations: result.violations.map(v => ({ id: v.id, impact: v.impact, description: v.description, nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })) })) });
};
const settleAnimations = () => page.evaluate(async () => { await Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))); });
const metrics = async () => page.evaluate(() => ({ width: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth, offenders: [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 2 && r.width > 0 && getComputedStyle(e).position !== 'fixed'; }).slice(0, 12).map(e => `${e.tagName}.${typeof e.className === 'string' ? e.className : e.className.baseVal}`), clippedControls: [...document.querySelectorAll('button, input, select, textarea')].filter(e => { const style = getComputedStyle(e); if (style.visibility === 'hidden' || style.display === 'none' || !e.getClientRects().length || e.closest('.matrix-scroll, .graph-canvas, .navigation, .modal, [hidden]')) return false; const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 2 || r.left < -2); }).map(e => `${e.tagName}: ${e.getAttribute('aria-label') || e.textContent?.trim().slice(0, 55) || e.getAttribute('name') || e.type}`), broken: [...document.images].filter(i => i.complete && i.naturalWidth === 0).map(i => i.src) }));
try {
  for (const theme of themes) {
    if (theme === 'light') {
      await page.goto(`${base}/#overview`, { waitUntil: 'networkidle' });
      await page.evaluate(() => localStorage.setItem('inkverse.theme', 'light'));
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    }
    for (const width of theme === 'light' ? [1440, 390] : widths) {
      await page.setViewportSize({ width, height: width >= 1024 ? 900 : 844 });
      for (const [route, heading] of screens) {
        if (captureOnly && ![1440, 390].includes(width)) continue;
        await page.goto(`${base}/#${route}`, { waitUntil: 'networkidle' });
        await page.getByRole('heading', { name: heading, exact: true }).first().waitFor();
        if (route === 'landing') await page.locator('.hero-webgl[data-rendered=true] canvas').waitFor({ timeout: 12000 }).catch(() => {});
        const data = await metrics();
        reports.push({ theme, width, route, ...data });
        if (data.document > width + 1 || data.body > width + 1 || data.broken.length || data.clippedControls.length) issues.push(`${theme} ${width} ${route}: ${JSON.stringify(data)}`);
        if ([1440, 390].includes(width)) await page.screenshot({ path: path.join(dir, `${theme === 'light' ? 'light-' : ''}${route}-${width}.png`), fullPage: true, animations: 'disabled', timeout: 30000 });
        await scanAccessibility(theme, width, route);
      }
      if (axe && [1440, 390].includes(width)) {
        await page.goto(`${base}/#overview`, { waitUntil: 'networkidle' });
        await page.getByRole('heading', { name: 'The Last Ember', exact: true }).waitFor();
        if (width === 1440) {
          await page.getByRole('button', { name: 'Open Kael Voss', exact: true }).click();
          const dialog = page.getByRole('dialog', { name: 'Kael Voss', exact: true });
          await dialog.waitFor(); await settleAnimations();
          await scanAccessibility(theme, width, 'character-identity');
          await dialog.getByRole('button', { name: 'State', exact: true }).click(); await settleAnimations();
          await scanAccessibility(theme, width, 'character-state');
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'detached' });
        } else {
          await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
          await page.getByRole('dialog', { name: 'Workspace navigation', exact: true }).waitFor(); await settleAnimations();
          await scanAccessibility(theme, width, 'mobile-navigation');
          await page.locator('.mobile-branch-switcher > button').click(); await settleAnimations();
          await scanAccessibility(theme, width, 'mobile-branches');
          await page.keyboard.press('Escape');
          await page.getByRole('dialog', { name: 'Workspace navigation', exact: true }).waitFor({ state: 'detached' });
        }
      }
    }
  }
  fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify({ issues, errors, warnings, reports, accessibility }, null, 2));
  console.log(`Captured ${phase} screens in ${dir}`);
  console.log('Layout issues:', issues);
  console.log('Browser errors:', errors);
  console.log('Browser warnings:', warnings);
  if (axe) console.log(`Accessibility (${accessibility.length} scans):`, accessibility.filter(a => a.violations.length).map(a => `${a.theme} ${a.width} ${a.route}: ${a.violations.map(v => `${v.id} (${v.nodes.length})`).join(', ')}`).join('\n'));
  if (!captureOnly) { assert.deepEqual(issues, []); assert.deepEqual(errors, []); assert.deepEqual(warnings, []); if (axe) assert.deepEqual(accessibility.filter(a => a.violations.length), []); }
} finally {
  await browser.close();
  if (server && server.exitCode === null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)); }
  if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
}
