#!/usr/bin/env node
/*
 * Reproducible Store.save() latency measurement (no dependencies).
 *
 * Run: node scripts/store-save-benchmark.mjs [--runs 5]
 *
 * The script writes synthetic documents of approximately 1, 10 and 50 MB to a
 * temporary INKVERSE_DATA_FILE, then measures synchronous save() calls. It
 * never touches the repository data directory or a configured database.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { Store } from '../server/store.js';

const runsArg = process.argv.indexOf('--runs');
const runs = Math.max(1, Math.min(20, Number(runsArg >= 0 ? process.argv[runsArg + 1] : 5) || 5));
const sizes = [1, 10, 50];
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-save-bench-'));
const results = [];

try {
  for (const mb of sizes) {
    const file = path.join(directory, `store-${mb}mb.json`);
    const store = new Store(file, { originals: false });
    const target = mb * 1024 * 1024;
    const base = { schemaVersion: 11, novels: [], accounts: [], sessions: [], journals: [], filler: '' };
    const emptySize = Buffer.byteLength(JSON.stringify(base));
    store.data = { ...base, filler: 'x'.repeat(Math.max(0, target - emptySize)) };
    store.save(); // warm-up
    const samples = [];
    for (let index = 0; index < runs; index++) {
      const started = performance.now();
      store.save();
      samples.push(performance.now() - started);
    }
    const bytes = fs.statSync(file).size;
    const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
    results.push({ mb, bytes, runs, mean, min: Math.min(...samples), max: Math.max(...samples), samples });
    console.log(`${String(mb).padStart(2)} MB (${bytes} bytes): mean ${mean.toFixed(1)} ms, min ${Math.min(...samples).toFixed(1)} ms, max ${Math.max(...samples).toFixed(1)} ms (${runs} runs)`);
  }
  const report = { generatedAt: new Date().toISOString(), node: process.version, platform: `${process.platform} ${process.arch}`, runs, results };
  const output = path.join(directory, 'results.json');
  fs.writeFileSync(output, JSON.stringify(report, null, 2));
  console.log(`\nJSON: ${output}`);
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
