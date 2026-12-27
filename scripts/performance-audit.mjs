#!/usr/bin/env node
/*
 * Phase 10 performance audit.
 *
 * Measures the production server on this machine. The output is evidence, not a
 * promise: results depend on CPU, disk and headless software WebGL. It writes a
 * machine-readable report to artifacts/performance/phase10.json and prints a
 * compact summary. It never mutates workspace data (temporary store only).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { launchBrowser } from './browser.mjs';

const outDir = path.resolve('artifacts/performance');
const outFile = path.join(outDir, 'phase10.json');
const percentile = (values, p) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.max(0, Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[index].toFixed(2));
};
const stats = values => ({ n: values.length, min: percentile(values, 0), p50: percentile(values, 50), p95: percentile(values, 95), max: percentile(values, 100), mean: Number((values.reduce((a, b) => a + b, 0) / Math.max(1, values.length)).toFixed(2)) });
const freePort = () => new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const port = probe.address().port; probe.close(() => resolve(port)); }); });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function startServer() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-perf-'));
  const port = await freePort();
  const started = performance.now();
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: path.join(directory, 'store.json'), INKVERSE_AUTH_MODE: 'local', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', INKVERSE_TEXT_PROVIDER: 'local', INKVERSE_JOBS: 'off', OPENAI_API_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', c => logs += c); child.stderr.on('data', c => logs += c);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(logs)), 30000);
    child.stdout.on('data', c => { if (String(c).includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
    child.once('exit', code => reject(new Error(`server exited ${code}: ${logs}`)));
  });
  return { child, directory, port, base: `http://127.0.0.1:${port}`, startupMs: Number((performance.now() - started).toFixed(1)), logs: () => logs };
}

async function timed(url, options = {}) {
  const started = performance.now();
  const response = await fetch(url, options);
  const body = await response.arrayBuffer();
  return { ms: Number((performance.now() - started).toFixed(2)), status: response.status, bytes: body.byteLength };
}
async function jsonRequest(base, url, options = {}) {
  const response = await fetch(`${base}/api${url}`, { ...options, headers: { ...(options.body ? { 'content-type': 'application/json' } : {}), ...(options.headers || {}) } });
  const text = await response.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: response.status, data, bytes: Buffer.byteLength(text) };
}

async function main() {
  const report = { generatedAt: new Date().toISOString(), environment: { node: process.version, platform: process.platform, arch: process.arch, cpus: os.cpus().length, memoryGb: Number((os.totalmem() / 1e9).toFixed(1)), database: 'JSON file (temporary); PostgreSQL not configured', note: 'Single-process local measurements; not a distributed load test.' }, checks: {}, findings: [] };
  let server; let browser;
  try {
    server = await startServer();
    report.checks.startup = { readyMs: server.startupMs };
    const base = server.base;

    const health = [];
    for (let i = 0; i < 20; i++) health.push((await timed(`${base}/api/health`)).ms);
    report.checks.healthApi = stats(health);

    // Create a story and a large chapter, then measure persistence + reads.
    const novel = await jsonRequest(base, '/novels', { method: 'POST', body: JSON.stringify({ title: 'Phase 10 performance audit' }) });
    if (novel.status !== 201) throw new Error(`novel seed failed: ${novel.status} ${JSON.stringify(novel.data)}`);
    const id = novel.data.id;
    const paragraph = 'The lantern guttered against the salt wind while the harbor counted its losses. ';
    const largeContent = paragraph.repeat(Math.ceil(120_000 / paragraph.length)).slice(0, 120_000);
    const chapter = await jsonRequest(base, `/novels/${id}/chapters`, { method: 'POST', body: JSON.stringify({ title: 'Large chapter', number: 1, content: largeContent.slice(0, 8000), status: 'Draft' }) });
    if (chapter.status !== 201) throw new Error(`chapter seed failed: ${chapter.status} ${JSON.stringify(chapter.data)}`);
    const chapterId = chapter.data.data.chapters[0].id;
    const largeWrites = [];
    let largeWriteBytes = 0;
    for (let i = 0; i < 8; i++) {
      const started = performance.now();
      const result = await jsonRequest(base, `/novels/${id}/chapters/${chapterId}`, { method: 'PATCH', body: JSON.stringify({ content: `${largeContent}\nMeasured ${i + 1}.` }) });
      if (result.status !== 200) throw new Error(`measured write failed: ${result.status}`);
      largeWrites.push(Number((performance.now() - started).toFixed(2)));
      largeWriteBytes = result.bytes;
    }
    const largeReads = [];
    for (let i = 0; i < 10; i++) largeReads.push((await timed(`${base}/api/novels/${id}`)).ms);
    report.checks.largeManuscript = { chapterChars: largeContent.length, save: stats(largeWrites), snapshotRead: stats(largeReads), responseBytes: largeWriteBytes };

    const generationTimed = [];
    for (let i = 0; i < 6; i++) {
      const started = performance.now();
      const result = await jsonRequest(base, `/novels/${id}/generate`, { method: 'POST', body: JSON.stringify({ prompt: `A second harbor scene, variation ${i + 20}: the tide returns.` }) });
      if (result.status !== 200) throw new Error(`generation failed: ${result.status}`);
      generationTimed.push(Number((performance.now() - started).toFixed(2)));
    }
    report.checks.localGeneration = stats(generationTimed);
    const creative = [];
    for (let i = 0; i < 5; i++) {
      const started = performance.now();
      const result = await jsonRequest(base, `/novels/${id}/creative/critic`, { method: 'POST', body: JSON.stringify({ branchId: 'main' }) });
      if (result.status !== 201) throw new Error(`critic failed: ${result.status} ${JSON.stringify(result.data)}`);
      creative.push(Number((performance.now() - started).toFixed(2)));
    }
    report.checks.localCreativeCritic = stats(creative);

    const image = await timed(`${base}/assets/landing-manga-2.jpg`);
    const cover = await timed(`${base}/assets/cover.jpg`);
    report.checks.staticImages = { landingManga: { ms: image.ms, bytes: image.bytes }, cover: { ms: cover.ms, bytes: cover.bytes } };
    const jobs = await timed(`${base}/api/health/ready`);
    report.checks.readiness = { ms: jobs.ms, status: jobs.status, bytes: jobs.bytes };

    // Browser page-load and rendering measurements.
    browser = await launchBrowser();
    const pageErrors = [];
    const loads = {};
    // Warm the browser process and HTTP stack before the measured route loads.
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await page.goto(`${base}/#overview`, { waitUntil: 'networkidle' });
      await page.getByRole('heading', { name: 'The Last Ember', exact: true }).first().waitFor({ timeout: 20000 });
      await context.close();
    }
    for (const [route, heading] of [['overview', 'The Last Ember'], ['writing', 'Writing studio'], ['intelligence', 'Creative intelligence']]) {
      // A fresh context per route avoids HTTP-cache reuse. CDP encoded byte
      // counts include headers and compressed bodies, unlike transferSize in
      // headless Chromium here (which reports zero).
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      page.on('pageerror', e => pageErrors.push(`${route}: ${e.message}`));
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      let networkBytes = 0;
      cdp.on('Network.loadingFinished', event => { networkBytes += event.encodedDataLength || 0; });
      const started = performance.now();
      await page.goto(`${base}/#${route}`, { waitUntil: 'networkidle' });
      await page.getByRole('heading', { name: heading, exact: true }).first().waitFor({ timeout: 20000 });
      const nav = await page.evaluate(() => {
        const entry = performance.getEntriesByType('navigation')[0];
        const resources = performance.getEntriesByType('resource');
        const images = resources.filter(item => item.initiatorType === 'img' || /\.(?:png|jpe?g|webp)(?:\?|$)/i.test(item.name));
        return {
          domContentLoaded: Math.round(entry?.domContentLoadedEventEnd || 0),
          load: Math.round(entry?.loadEventEnd || 0),
          imageRequests: images.length,
          resources: resources.length,
        };
      });
      loads[route] = { wallMs: Number((performance.now() - started).toFixed(1)), networkBytes, ...nav };
      await context.close();
    }
    report.checks.pageLoads = loads;
    report.checks.pageErrors = pageErrors;

    // 3D FPS is measured on the story graph in headless Chromium with software
    // WebGL. It proves the scene renders continuously; it is not a GPU benchmark.
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      page.on('pageerror', e => pageErrors.push(`graph: ${e.message}`));
      await page.goto(`${base}/#graph`, { waitUntil: 'networkidle' });
      await page.getByRole('heading', { name: 'Story knowledge graph', exact: true }).first().waitFor({ timeout: 20000 });
      await page.locator('.graph-3d canvas').waitFor({ timeout: 20000 });
      const sample = await page.evaluate(() => new Promise(resolve => {
        let frames = 0;
        const started = performance.now();
        const tick = now => { frames += 1; if (now - started < 2000) requestAnimationFrame(tick); else resolve({ frames, ms: now - started, canvases: document.querySelectorAll('canvas').length }); };
        requestAnimationFrame(tick);
      }));
      report.checks.threeD = { route: 'graph', fps: Number((sample.frames / (sample.ms / 1000)).toFixed(1)), frames: sample.frames, sampleMs: Math.round(sample.ms), canvases: sample.canvases };
      await context.close();
    }

    const bundles = fs.existsSync('dist/assets') ? fs.readdirSync('dist/assets').filter(f => f.endsWith('.js')).map(f => ({ file: f, bytes: fs.statSync(path.join('dist/assets', f)).size })).sort((a, b) => b.bytes - a.bytes).slice(0, 8) : [];
    report.checks.largestBundles = bundles;
    report.checks.distBytes = fs.existsSync('dist') ? Number((fs.readdirSync('dist', { recursive: true }).reduce((sum, f) => { try { return sum + fs.statSync(path.join('dist', f)).size; } catch { return sum; } }, 0) / 1e6).toFixed(2)) : null;
    report.findings.push('Measurements are from a single headless sandbox with software WebGL; they are comparative smoke measurements, not production SLOs.');
    report.findings.push('PostgreSQL was not available, so database-query latency and connection-pool behavior were not measured here.');
    report.findings.push('No sustained concurrent load or soak test was run; background jobs were disabled for deterministic API timing.');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server?.child) { server.child.kill('SIGTERM'); await new Promise(resolve => { const timer = setTimeout(resolve, 3000); server.child.once('exit', () => { clearTimeout(timer); resolve(); }); }); }
    if (server?.directory) fs.rmSync(server.directory, { recursive: true, force: true });
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
await main();
