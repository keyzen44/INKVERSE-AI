import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---- Phase A: 3D performance profiles ----
test('3D perf: profile budgets and capability detection', async () => {
  const perf = await import('../src/perf3d.ts').catch(() => null);
  assert.ok(perf, 'src/perf3d.ts should exist');
  assert.deepEqual(perf.profileBudget('low'), { pixelRatioCap: 1, shadows: false, heroParticles: 0 });
  assert.deepEqual(perf.profileBudget('high'), { pixelRatioCap: 2, shadows: true, heroParticles: 150 });
  assert.equal(perf.profileBudget('medium').pixelRatioCap, 1.5);
  assert.equal(perf.autoProfile({ webgl2: false, webgl1: true, webgpu: false, maxTextureSize: 0, cores: 8, memoryGb: 8, mobile: false, softwareRenderer: true }), 'low');
  assert.equal(perf.autoProfile({ webgl2: true, webgl1: true, webgpu: true, maxTextureSize: 8192, cores: 8, memoryGb: 16, mobile: false, softwareRenderer: false }), 'high');
  assert.equal(perf.autoProfile({ webgl2: true, webgl1: true, webgpu: false, maxTextureSize: 4096, cores: 4, memoryGb: 4, mobile: true, softwareRenderer: false }), 'low');
  assert.equal(perf.autoProfile({ webgl2: true, webgl1: true, webgpu: false, maxTextureSize: 4096, cores: 4, memoryGb: null, mobile: false, softwareRenderer: false }), 'medium');
  // Scenes must read profiles instead of hard-coding caps.
  for (const file of ['Graph3D.tsx', 'CharacterStudio.tsx', 'WorldBuilder.tsx', 'Timeline3D.tsx', 'SceneComposer.tsx', 'RelationshipNet.tsx', 'HeroScene.tsx']) {
    const src = fs.readFileSync(path.join(ROOT, 'src', file), 'utf8');
    assert.ok(src.includes('perf3d'), `${file} should use shared perf profiles`);
  }
  assert.ok(fs.readFileSync(path.join(ROOT, 'src/perf3d.ts'), 'utf8').includes('watchContextLoss'));
  const account = fs.readFileSync(path.join(ROOT, 'src/Account.tsx'), 'utf8');
  assert.ok(account.includes('3D rendering quality'), 'Account page should expose the quality selector');
  const ws = fs.readFileSync(path.join(ROOT, 'src/workspace.css'), 'utf8');
  assert.ok(ws.includes('.webgl-lost-overlay'), 'context-loss overlay must be styled');
});
