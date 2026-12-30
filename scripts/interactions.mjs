/* Phase 6 graph interaction verification: click select + double-click focus.
 * Spawns the production server against an isolated store, drives the real
 * UI in headless Chromium, and reports PASS/FAIL per check. Runs via
 * `npm run test:interactions` (wired in Phase 7 alongside the smoke suite). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { launchBrowser } from './browser.mjs';

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };
// Toasts render as .toast (role=status/alert); match the quality-profile message.
const toastOf = (page) => page.locator('.toast', { hasText: /3D quality set to low/ });

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-interactions-'));
const port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const p = probe.address().port; probe.close(() => resolve(p)); }); });
const server = spawn(process.execPath, ['server/index.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: path.join(directory, 'store.json'), INKVERSE_UPLOAD_DIR: path.join(directory, 'uploads'), OPENAI_API_KEY: '', INKVERSE_API_TOKEN: '', INKVERSE_JOBS: 'off' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = ''; server.stdout.on('data', c => logs += c); server.stderr.on('data', c => logs += c);
await new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error(`server did not start: ${logs}`)), 15000); const on = c => { if (String(c).includes('Inkverse AI is ready')) { clearTimeout(t); server.stdout.off('data', on); resolve(); } }; server.stdout.on('data', on); });

const browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  const errors = [];
  const warnings = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'warning') warnings.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Every Universe Begins With a Thought.', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Transform example', exact: true }).click();
  await page.getByText('The forest went quiet when he crossed the boundary.', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Explore Stories', exact: true }).click();
  await page.getByRole('heading', { name: 'Discover stories', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByRole('heading', { name: 'The Last Ember', exact: true }).waitFor();
  await page.locator('.nav-item').filter({ hasText: 'Story graph' }).click();
  await page.getByRole('heading', { name: 'Story knowledge graph', exact: true }).first().waitFor();
  await page.locator('.graph-3d canvas').waitFor({ timeout: 15000 });

  const kael = page.getByRole('button', { name: 'Open Kael Voss', exact: true });
  await kael.waitFor();
  const before = await kael.boundingBox();
  check('3D canvas rendered', !!before);

  await kael.click();
  await page.waitForTimeout(600);
  const clicked = await kael.getAttribute('aria-pressed');
  check('single click selects node', clicked === 'true', `aria-pressed=${clicked}`);

  const lyra = page.getByRole('button', { name: 'Open Lyra Ashford', exact: true });
  const lyraBefore = await lyra.boundingBox();
  await lyra.dblclick();
  await page.waitForTimeout(900);
  const lyraAfter = await lyra.boundingBox();
  const kaelAfter = await kael.boundingBox();
  const moved = Math.abs((lyraAfter?.x ?? 0) - (lyraBefore?.x ?? 0)) + Math.abs((lyraAfter?.y ?? 0) - (lyraBefore?.y ?? 0));
  check('double-click recentres node', moved > 40, `moved ${Math.round(moved)}px`);
  check('focused node raises aria-pressed', (await lyra.getAttribute('aria-pressed')) === 'true');
  check('neighbour stays in viewport', !!kaelAfter);

  // Phase 1 intelligence pages render inside the workspace shell.
  for (const [navLabel, heading] of [['Story consistency', 'Story consistency'], ['Plot board', 'Plot board'], ['Project memory', 'Project memory'], ['Creative intelligence', 'Creative intelligence']]) {
    await page.locator('.nav-item').filter({ hasText: navLabel }).click();
    await page.getByRole('heading', { name: heading, exact: true }).waitFor({ timeout: 10000 });
    check(`page renders: ${heading}`, true);
  }

  // Creative intelligence tabs render both speculative and analytical surfaces.
  for (const [tabLabel, marker] of [['Plot twists', 'Explore a twist'], ['Foreshadowing', 'Track a clue manually'], ['AI critic', 'AI critic — a second pair of eyes, not a judge'], ['Memory & models', 'What will the AI use?']]) {
    await page.getByRole('tab', { name: tabLabel, exact: true }).click();
    await page.getByRole('heading', { name: marker, exact: true }).waitFor({ timeout: 10000 });
    check(`intelligence tab renders: ${tabLabel}`, true);
  }

  // The local engine must produce a visible, labelled draft through the real API.
  await page.getByRole('tab', { name: 'Plot twists', exact: true }).click();
  await page.getByRole('button', { name: 'Generate twist drafts' }).click();
  await page.getByText('Speculative draft').first().waitFor({ timeout: 15000 });
  check('intelligence generates a labelled local twist through the API', true);

  // Co-author panel: local summarise produces an accept/reject suggestion.
  await page.locator('.nav-item').filter({ hasText: 'Writing studio' }).click();
  await page.getByRole('heading', { name: 'Writing studio', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Co-Author', exact: true }).click();
  await page.getByRole('button', { name: 'Summarise chapter', exact: true }).click();
  await page.getByRole('button', { name: 'Accept suggestion', exact: true }).waitFor({ timeout: 10000 });
  check('co-author summarise yields accept/reject suggestion', true);
  await page.getByRole('button', { name: 'Reject', exact: true }).click();

  // Phase 2: 3D studio pages render, and the world builder creates a world.
  for (const [navLabel, heading] of [['3D character creator', '3D character creator'], ['Relationship network', 'Relationship network'], ['Scene composer', 'Cinematic scene composer'], ['3D timeline', '3D story timeline']]) {
    await page.locator('.nav-item').filter({ hasText: navLabel }).click();
    await page.getByRole('heading', { name: heading, exact: true }).waitFor({ timeout: 15000 });
    await page.locator('.scene-viewport canvas').first().waitFor({ timeout: 20000 });
    check(`page renders with 3D canvas: ${heading}`, true);
  }

  await page.locator('.nav-item').filter({ hasText: '3D world builder' }).click();
  await page.getByRole('heading', { name: '3D world builder', exact: true }).waitFor({ timeout: 15000 });
  await page.locator('.scene-viewport canvas').first().waitFor({ timeout: 20000 });
  check('page renders with 3D canvas: 3D world builder', true);
  await page.getByLabel('New world name', { exact: false }).fill('The Pine Coast');
  await page.getByRole('button', { name: 'Create world', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).first().waitFor({ timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(1200);
  const worldCreated = await page.getByText('Objects in The Pine Coast', { exact: false }).count();
  check('world creation flow reaches the editor', worldCreated > 0);

  // 2D plan toggle renders the top-down view of the same layout.
  await page.getByRole('button', { name: '2D plan', exact: true }).click();
  await page.locator('.world-plan').waitFor({ timeout: 10000 });
  check('2D plan renders for the world', true);
  await page.getByRole('button', { name: '3D view', exact: true }).click();
  await page.locator('.scene-viewport canvas').first().waitFor({ timeout: 10000 });

  // Placing an object arms undo; undo restores the layout without it; redo re-arms.
  await page.getByLabel('Name', { exact: true }).first().fill('Silverpine Harbor');
  await page.getByRole('button', { name: 'Place object', exact: true }).click();
  await page.getByText('Silverpine Harbor', { exact: false }).first().waitFor({ timeout: 10000 });
  check('undo armed after placing an object', await page.getByRole('button', { name: 'Undo last edit', exact: true }).isEnabled());
  await page.getByRole('button', { name: 'Undo last edit', exact: true }).click();
  let remaining = -1;
  for (let attempt = 0; attempt < 24; attempt++) {
    remaining = await page.getByText('Silverpine Harbor', { exact: false }).count();
    if (remaining === 0) break;
    await page.waitForTimeout(250);
  }
  check('undo removes the placed object', remaining === 0, `remaining ${remaining}`);
  check('redo armed after undo', await page.getByRole('button', { name: 'Redo last undone edit', exact: true }).isEnabled());

  // Phase B: snap toggle present; duplicate the placed object from the inspector.
  check('world builder snap toggle present', await page.getByRole('button', { name: 'Snap 0.5m', exact: true }).isVisible());
  await page.getByRole('button', { name: 'Redo last undone edit', exact: true }).click();
  await page.getByText('Silverpine Harbor', { exact: false }).first().waitFor({ timeout: 10000 });
  await page.locator('.chip', { hasText: 'Silverpine Harbor' }).first().click();
  await page.getByRole('button', { name: 'Duplicate', exact: true }).waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click();
  await page.getByText('Silverpine Harbor copy', { exact: false }).first().waitFor({ timeout: 10000 });
  check('duplicate object creates a copy via the inspector', true);

  // Phase 3 pages render inside the workspace shell.
  for (const [navLabel, heading] of [['Consistency lock', 'Character consistency lock'], ['Animatic preview', 'Animatic preview'], ['Writing rooms', 'Writing rooms'], ['Community', 'Community & collections']]) {
    await page.locator('.nav-item').filter({ hasText: navLabel }).click();
    await page.getByRole('heading', { name: heading, exact: true }).waitFor({ timeout: 15000 });
    check(`page renders: ${heading}`, true);
  }

  // Creator dashboard card on Community (the loop lands here last).
  await page.getByText('Creator dashboard', { exact: false }).first().waitFor({ timeout: 10000 });
  check('creator dashboard card renders', true);

  // Writing rooms: join-with-token card for invitees.
  await page.locator('.nav-item').filter({ hasText: 'Writing rooms' }).click();
  await page.getByText('Join with a token', { exact: true }).waitFor({ timeout: 10000 });
  check('join-with-token card renders in Writing rooms', true);

  // Reading companion panel mounts in the reader chapter view (spoiler-safe boundary UI).
  await page.locator('.nav-item').filter({ hasText: 'Discover stories' }).click();
  await page.getByRole('heading', { name: 'Discover stories', exact: true }).waitFor({ timeout: 15000 });
  const companionReady = await page.evaluate(async () => {
    const list = await (await fetch('/api/reader?page=1&limit=1')).json();
    const book = list.items?.[0];
    if (!book) return 'no-catalog';
    const detail = await (await fetch(`/api/reader/${book.id}`)).json();
    const firstChapter = detail.chapters?.[0];
    if (!firstChapter) return 'no-chapters';
    window.location.hash = `reader?story=${book.id}&chapter=${firstChapter.id}`;
    return 'routed';
  });
  if (companionReady === 'routed') {
    await page.waitForTimeout(2500);
    await page.locator('.reader-companion').waitFor({ timeout: 15000 }).catch(() => {});
    const panel = await page.locator('.reader-companion').count();
    check('reading companion panel mounts in chapter view', panel > 0);
    const offOption = await page.locator('.reader-companion select option[value="off"]').count();
    check('companion offers an assistance-off level', offOption > 0);
  } else {
    check('reading companion panel mounts in chapter view', false, companionReady);
  }

  // ---- Phase B: GLB model library (import persists) + relationship search ----
  await page.evaluate(() => { window.location.hash = 'characters3d'; });
  await page.getByRole('heading', { name: '3D character creator', exact: true }).waitFor({ timeout: 20000 });
  await page.locator('.scene-viewport canvas').first().waitFor({ timeout: 20000 });
  const glbJson = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scenes: [{ nodes: [] }], scene: 0 }));
  const glbPad = (4 - (glbJson.length % 4)) % 4;
  const glbChunk = Buffer.concat([glbJson, Buffer.alloc(glbPad, 0x20)]);
  const glbHeader = Buffer.alloc(12);
  glbHeader.write('glTF', 0, 'latin1'); glbHeader.writeUInt32LE(2, 4); glbHeader.writeUInt32LE(20 + glbChunk.length, 8);
  const glbChunkHead = Buffer.alloc(8);
  glbChunkHead.writeUInt32LE(glbChunk.length, 0); glbChunkHead.writeUInt32LE(0x4e4f534a, 4);
  const probeGlb = Buffer.concat([glbHeader, glbChunkHead, glbChunk]);
  await page.locator('input[aria-label="Import GLB model file"]').setInputFiles({ name: 'probe-bot.glb', mimeType: 'model/gltf-binary', buffer: probeGlb });
  await page.locator('.chip', { hasText: 'probe-bot.glb' }).waitFor({ timeout: 20000 });
  check('GLB import previews in the character studio', true);
  // The chip only gains its "· saved" suffix once the server upload resolves.
  await page.locator('.chip', { hasText: '· saved' }).waitFor({ timeout: 20000 });
  const persistedModel = await page.evaluate(async () => {
    const list = await (await fetch('/api/novels')).json();
    const novelId = list?.find(n => n.title === 'The Last Ember')?.id || list?.[0]?.id || localStorage.getItem('inkverse.novel');
    if (!novelId) return 'no-novel';
    const story = await (await fetch(`/api/novels/${novelId}`)).json();
    const data = story.data || story;
    const branchId = data.activeBranchId || data.mainBranchId || story.activeBranchId || story.mainBranchId || data.branches?.[0]?.id || story.branches?.[0]?.id || '';
    for (const entity of (data.entities || []).filter(e => e.type === 'Character')) {
      const design = await (await fetch(`/api/novels/${novelId}/characters/${entity.id}/design?branchId=${branchId}`)).json();
      if (design.design?.model?.name === 'probe-bot.glb') return 'probe-bot.glb';
    }
    return 'missing';
  });
  check('imported GLB persisted to the character model library (server)', persistedModel === 'probe-bot.glb', persistedModel);
  // ---- Topology pipeline: inspector, turnaround, reference sheet ----
  // (Checks run against the still-imported probe model without disturbing it:
  // presence/activation contracts only — capture generation is exercised live
  // in the feature probe. The skeleton-honesty check below needs this state.)
  const topoSection = page.locator('#char-sec-topology');
  await topoSection.scrollIntoViewIfNeeded().catch(() => undefined);
  check('topology inspector section renders', (await topoSection.count()) === 1);
  await page.locator('#char-sec-topology button', { hasText: 'Edge-flow' }).first().click().catch(() => undefined);
  await page.waitForTimeout(600);
  const flowPressed = await page.locator('#char-sec-topology button', { hasText: 'Edge-flow' }).first().getAttribute('aria-pressed').catch(() => '');
  check('edge-flow view mode activates', flowPressed === 'true', flowPressed || '');
  const statsText = await topoSection.innerText().catch(() => '');
  check('mesh statistics computed (verts/tris/quads)', /Vertices \(welded\)/.test(statsText) && /Quads detected/.test(statsText));
  const constrSel = page.locator('select[aria-label="Head construction"]');
  check('head construction selector present', (await constrSel.count()) === 1);
  await constrSel.first().selectOption('box').catch(() => undefined);
  await page.waitForTimeout(900);
  check('subdivision preview slider present', (await page.locator('input[aria-label="Subdivision preview level"]').count()) === 1);
  await page.locator('#char-sec-turnaround').scrollIntoViewIfNeeded().catch(() => undefined);
  await page.locator('#char-sec-turnaround button', { hasText: 'Capture turnaround' }).first().click().catch(() => undefined);
  const turnImg = page.locator('#char-sec-turnaround img.sheet-preview');
  await turnImg.waitFor({ timeout: 45000 }).catch(() => undefined);
  check('turnaround strip captured', (await turnImg.count()) === 1);
  await page.locator('#char-sec-sheet').scrollIntoViewIfNeeded().catch(() => undefined);
  const sheetScaleSel = page.locator('select[aria-label="Reference sheet scale"]');
  if (await sheetScaleSel.count()) await sheetScaleSel.first().selectOption('1').catch(() => undefined);
  await page.locator('#char-sec-sheet button', { hasText: 'Generate Reference Sheet' }).first().click().catch(() => undefined);
  const sheetImgEl = page.locator('#char-sec-sheet img.sheet-preview');
  await sheetImgEl.waitFor({ timeout: 90000 }).catch(() => undefined);
  check('reference sheet generated with preview', (await sheetImgEl.count()) === 1);
  // ---- Realism controls: presets, sliders, light rig ----
  const realism = page.locator('#char-sec-realism');
  await realism.scrollIntoViewIfNeeded().catch(() => undefined);
  check('realism & materials section renders', (await realism.count()) === 1);
  const presetChips = page.locator('#char-sec-realism [aria-label="Realism preset"] button');
  check('five style presets offered', (await presetChips.count()) === 5, String(await presetChips.count()));
  const realismSliders = ['Skin detail', 'Eye realism', 'Hair realism', 'Facial detail', 'Material roughness', 'Lighting intensity', 'Outline strength'];
  let sliderHits = 0;
  for (const label of realismSliders) sliderHits += await page.locator(`input[aria-label="${label}"]`).count();
  check('seven realism sliders render', sliderHits === 7, String(sliderHits));
  await presetChips.nth(3).click().catch(() => undefined);
  await page.waitForTimeout(900);
  const realisticPressed = await presetChips.nth(3).getAttribute('aria-pressed').catch(() => '');
  const outlineAfterRealistic = await page.locator('input[aria-label="Outline strength"]').first().inputValue().catch(() => '');
  check('realistic-3d preset activates and drops the outline', realisticPressed === 'true' && Number(outlineAfterRealistic) === 0, `${realisticPressed}/${outlineAfterRealistic}`);
  await presetChips.nth(0).click().catch(() => undefined);
  await page.waitForTimeout(900);
  const animePressed = await presetChips.nth(0).getAttribute('aria-pressed').catch(() => '');
  const outlineAfterAnime = await page.locator('input[aria-label="Outline strength"]').first().inputValue().catch(() => '');
  check('classic-anime preset restores a strong outline', animePressed === 'true' && Number(outlineAfterAnime) > 0.5, `${animePressed}/${outlineAfterAnime}`);
  const lightingSel = page.locator('select[aria-label="Preview lighting"]');
  const lightingOptions = await lightingSel.locator('option').evaluateAll(nodes => nodes.map(n => n.value));
  check('six lighting presets available', lightingOptions.length === 6 && lightingOptions.includes('anime') && lightingOptions.includes('night'), lightingOptions.join(','));
  await lightingSel.selectOption('sunset').catch(() => undefined);
  await page.waitForTimeout(800);
  check('lighting preset selection applies', (await lightingSel.inputValue()) === 'sunset');
  // CC0 Poly Haven HDRIs are served from the public folder and used for IBL.
  const hdriStatus = await page.evaluate(async () => {
    const files = ['ferndale_studio_04_1k.hdr', 'monochrome_studio_02_1k.hdr', 'blouberg_sunrise_2_1k.hdr', 'venice_sunset_1k.hdr', 'moonless_golf_1k.hdr'];
    const out = [];
    for (const file of files) {
      const res = await fetch(`/assets/hdri/${file}`, { method: 'HEAD' }).catch(() => null);
      out.push(res ? res.status : 0);
    }
    return out;
  });
  check('cc0 hdri environments are served', hdriStatus.every(status => status === 200), hdriStatus.join(','));
  // three 0.188 deprecates Clock and RGBELoader; the studio must use Timer/HDRLoader.
  const deprecated = warnings.filter(text => /deprecat/i.test(text));
  check('studio loads without three.js deprecation warnings', deprecated.length === 0, deprecated.slice(0, 2).join(' | '));
  // Blink geometry: the realistic figure drives whole eye groups (sclera + iris +
  // pupil) and rotates a lid shell, so a blink actually closes the eye instead of
  // collapsing the sclera behind a full-size iris.
  await page.locator('#char-sec-face [aria-label="Figure style"] button').filter({ hasText: 'Realistic' }).click().catch(() => undefined);
  await page.waitForTimeout(1200);
  const blinkRig = await page.evaluate(() => {
    const parts = window.__INKVERSE_STUDIO_FIGURE__?.userData?.faceParts;
    if (!parts) return null;
    return {
      eyes: (parts.eyes || []).map(eye => ({ group: !!eye?.isGroup || eye?.type === 'Group', baseY: parts.eyeBaseY?.[0] })),
      lids: (parts.eyelids || []).map(lid => ({ mode: lid?.userData?.blinkMode || 'shutter', restX: lid?.userData?.restX })),
    };
  });
  check('realistic eyes blink as whole groups', !!blinkRig && blinkRig.eyes.length === 2 && blinkRig.eyes.every(eye => eye.group), JSON.stringify(blinkRig?.eyes));
  check('realistic lids animate by rotation', !!blinkRig && blinkRig.lids.length === 2 && blinkRig.lids.every(lid => lid.mode === 'rotate'), JSON.stringify(blinkRig?.lids));
  await page.evaluate(() => { window.location.hash = 'network'; });
  await page.getByRole('heading', { name: 'Relationship network', exact: true }).waitFor({ timeout: 20000 });
  const relSearch = page.getByLabel('Search characters in network', { exact: true });
  await relSearch.waitFor({ timeout: 15000 });
  await relSearch.fill('Kael');
  await page.locator('.chip', { hasText: 'Kael Voss' }).first().waitFor({ timeout: 10000 });
  check('relationship search keeps matching character chip', true);
  await relSearch.fill('zzz-no-match');
  await page.getByText(/No characters match/, { exact: false }).waitFor({ timeout: 10000 });
  check('relationship search empty state renders', true);
  await relSearch.fill('');

  // ---- Phase A: 3D perf profiles (Account selector) + graph fullscreen/minimap ----
  await page.evaluate(() => { window.location.hash = 'account'; });
  const profileSelect = page.locator('select[aria-label="3D quality profile"]');
  await profileSelect.waitFor({ timeout: 15000 });
  await profileSelect.selectOption('low');
  await toastOf(page).waitFor({ timeout: 15000 });
  check('account 3D quality selector applies Low (toast confirms, persisted)', await page.evaluate(() => localStorage.getItem('inkverse.3d.profile') === 'low'));
  await profileSelect.selectOption('auto');
  await page.waitForFunction(() => localStorage.getItem('inkverse.3d.profile') === null, null, { timeout: 10000 });

  await page.evaluate(() => { window.location.hash = 'graph'; });
  await page.locator('.graph-card').waitFor({ timeout: 15000 });
  await page.getByRole('heading', { name: 'Story knowledge graph', exact: true }).first().waitFor();
  // Fullscreen may be unavailable in headless Chromium; skip gracefully then.
  try {
    await page.locator('[aria-label="Full screen graph"]').click({ timeout: 10000 });
    await page.waitForFunction(() => Boolean(document.fullscreenElement), null, { timeout: 8000 });
    check('graph Full screen enters browser fullscreen', true);
    await page.keyboard.press('Escape');
    try {
      await page.waitForFunction(() => document.fullscreenElement === null, null, { timeout: 4000 });
      check('graph Full screen exits on Escape', true);
    } catch {
      await page.locator('[aria-label="Exit full screen"]').click({ timeout: 5000 }).catch(() => {});
      await page.waitForFunction(() => document.fullscreenElement === null, null, { timeout: 8000 });
      check('graph Full screen exits via toggle button', true);
    }
  } catch {
    console.log('  SKIP graph fullscreen not entered in this headless environment');
  }
  const minimap = page.locator('.graph-minimap');
  if (await minimap.count()) {
    const box = await minimap.boundingBox();
    if (box) await minimap.click({ position: { x: box.width * 0.5, y: box.height * 0.5 } });
    else await minimap.click();
    console.log('  minimap click dispatched');
  } else {
    console.log('  SKIP minimap not rendered');
  }

  // ---- Phase C: writing workspace (autosave, shortcuts, focus, resizable split) ----
  const statusHas = (txt) => page.waitForFunction((t) => [...document.querySelectorAll('[role="status"]')].some(el => (el.textContent || '').includes(t)), txt, { timeout: 15000 });
  await page.evaluate(() => { window.location.hash = 'writing'; });
  await page.getByRole('heading', { name: 'Writing studio', exact: true }).waitFor({ timeout: 20000 });
  const titleInput = page.getByLabel('Chapter title', { exact: true });
  await titleInput.waitFor({ timeout: 15000 });
  const originalTitle = await titleInput.inputValue();
  await titleInput.fill('Phase C autosave probe');
  await statusHas('All changes saved');
  check('writing autosave settles to All changes saved without shortcuts', true);
  await titleInput.fill('Phase C autosave probe!');
  await page.keyboard.press('Control+s');
  await statusHas('All changes saved');
  check('writing Ctrl+S saves immediately', true);
  await titleInput.fill(originalTitle);
  await page.keyboard.press('Control+s');
  await statusHas('All changes saved').catch(() => {});
  await page.keyboard.press('Control+Shift+f');
  await page.waitForFunction(() => document.body.classList.contains('writing-focus'), null, { timeout: 10000 });
  check('writing focus mode engages via shortcut (chrome hidden)', true);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.body.classList.contains('writing-focus'), null, { timeout: 10000 });
  check('writing focus mode exits on Escape', true);
  const resizeHandle = page.locator('.writing-resize-handle');
  check('writing tools panel resize handle present', await resizeHandle.isVisible());
  const widthBefore = await page.evaluate(() => Number(localStorage.getItem('inkverse.writing.panelWidth') || 275));
  await resizeHandle.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  const widthAfter = await page.evaluate(() => Number(localStorage.getItem('inkverse.writing.panelWidth') || 275));
  check('resize handle widens tools panel and persists', widthAfter === widthBefore + 32, `${widthBefore}->${widthAfter}`);

  // ---- Phase C: story timeline 2D/3D modes ----
  await page.evaluate(() => { window.location.hash = 'timeline3d'; });
  await page.getByRole('heading', { name: '3D story timeline', exact: true }).waitFor({ timeout: 20000 });
  await page.locator('[aria-label="Timeline view mode"] button', { hasText: '2D list' }).waitFor({ timeout: 15000 });
  await page.locator('[aria-label="Timeline view mode"] button', { hasText: '2D list' }).click();
  await page.waitForFunction(() => !document.querySelector('.scene-viewport'), null, { timeout: 10000 });
  check('timeline 2D list mode hides the 3D viewport', true);
  await page.locator('[aria-label="Timeline view mode"] button', { hasText: '3D ribbon' }).click();
  await page.locator('.scene-viewport canvas').first().waitFor({ timeout: 20000 });
  check('timeline returns to 3D ribbon with a live canvas', true);

  // ---- Phase C: landing hero (canvas when WebGL works; fully usable without it) ----
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.locator('.hero-webgl[data-rendered="true"] canvas').waitFor({ timeout: 20000 });
  check('landing 3D hero canvas renders when WebGL is available', true);
  const noGlContext = await browser.newContext();
  const noGlPage = await noGlContext.newPage();
  await noGlPage.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      if (String(type).includes('webgl')) return null;
      return orig.call(this, type, ...rest);
    };
  });
  await noGlPage.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await noGlPage.getByRole('heading', { name: 'Every Universe Begins With a Thought.', exact: true }).waitFor({ timeout: 20000 });
  check('landing renders with WebGL unavailable', true);
  check('landing hero fallback image shows without WebGL', await noGlPage.locator('.hero-image img').isVisible().catch(() => false));
  await noGlPage.getByRole('button', { name: 'Start Creating' }).first().click();
  await noGlPage.getByRole('heading', { name: 'The Last Ember', exact: true }).waitFor({ timeout: 20000 });
  check('landing CTA navigates into the workspace with WebGL unavailable', true);
  await noGlContext.close();

  // ---- Phase D: no-WebGL fallbacks (graph 2D SVG, timeline forced 2D) + mobile + reduced motion ----
  const breakWebGL = () => {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      if (String(type).includes('webgl')) return null;
      return orig.call(this, type, ...rest);
    };
  };
  const noGl2Context = await browser.newContext();
  const noGl2Page = await noGl2Context.newPage();
  await noGl2Page.addInitScript(breakWebGL);
  await noGl2Page.goto(`http://127.0.0.1:${port}/#graph`, { waitUntil: 'domcontentloaded' });
  await noGl2Page.getByRole('heading', { name: 'Story knowledge graph', exact: true }).first().waitFor({ timeout: 20000 });
  await noGl2Page.locator('svg[aria-label="Interactive story knowledge graph"]').waitFor({ timeout: 20000 });
  check('graph falls back to interactive 2D SVG without WebGL', true);
  await noGl2Page.evaluate(() => { window.location.hash = 'timeline3d'; });
  await noGl2Page.getByText(/WebGL is unavailable/, { exact: false }).waitFor({ timeout: 20000 });
  check('timeline forces 2D list mode without WebGL', true);
  check('timeline 3D option disabled without WebGL', await noGl2Page.locator('[aria-label="Timeline view mode"] button', { hasText: '3D ribbon' }).isDisabled());
  await noGl2Context.close();
  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const mobilePage = await mobileContext.newPage();
  await mobilePage.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await mobilePage.getByRole('heading', { name: 'Every Universe Begins With a Thought.', exact: true }).waitFor({ timeout: 20000 });
  await mobilePage.getByRole('button', { name: 'Open landing navigation' }).click();
  await mobilePage.waitForFunction(() => document.querySelector('nav[aria-label="Landing navigation"]')?.classList.contains('open'), null, { timeout: 10000 });
  check('mobile landing menu opens', true);
  check('mobile landing has no horizontal overflow', await mobilePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  // 320px-class phones: the topbar cluster, the memory preview row and the
  // sentence-length side-panel badges each used to push the layout 13-44px wide.
  const tinyContext = await browser.newContext({ viewport: { width: 320, height: 720 }, hasTouch: true, isMobile: true });
  const tinyPage = await tinyContext.newPage();
  await tinyPage.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await tinyPage.getByRole('button', { name: 'Explore Stories', exact: true }).click();
  await tinyPage.waitForTimeout(600);
  await tinyPage.getByRole('button', { name: 'Workspace', exact: true }).click();
  await tinyPage.locator('.studio3d-bottombar, #workspace-main').first().waitFor({ timeout: 20000 });
  await tinyPage.waitForTimeout(1500);
  const tinyOverflow = [];
  for (const view of ['overview', 'memory', 'assets3d', 'lock', 'characters3d', 'writing']) {
    await tinyPage.evaluate(hash => { window.location.hash = hash; }, view);
    await tinyPage.waitForTimeout(1200);
    const overflow = await tinyPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (overflow > 1) tinyOverflow.push(`${view}:${overflow}`);
  }
  check('mobile 320px workspace views have no horizontal overflow', tinyOverflow.length === 0, tinyOverflow.join(', '));
  await tinyContext.close();
  await mobilePage.evaluate(() => { window.location.hash = 'writing'; });
  await mobilePage.getByRole('heading', { name: 'Writing studio', exact: true }).waitFor({ timeout: 20000 });
  check('mobile writing studio loads and is usable', true);
  await mobileContext.close();
  const rmContext = await browser.newContext({ reducedMotion: 'reduce' });
  const rmPage = await rmContext.newPage();
  await rmPage.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  // By design the WebGL layer is display:none under reduced motion and the static image carries the hero.
  await rmPage.locator('.hero-webgl[data-rendered="true"] canvas').waitFor({ state: 'attached', timeout: 20000 });
  check('reduced-motion: landing hero WebGL layer initializes (CSS hides it)', true);
  check('reduced-motion: static hero image carries the visual', await rmPage.locator('.hero-image img').isVisible().catch(() => false));
  await rmPage.evaluate(() => { window.location.hash = 'timeline3d'; });
  await rmPage.locator('.scene-viewport canvas').first().waitFor({ timeout: 20000 });
  check('reduced-motion: timeline canvas renders (demand-driven)', true);
  // The studio renders on demand in this mode; controls.update() re-dispatches
  // 'change', which used to recurse until the stack blew on every camera move.
  const rmErrors = [];
  rmPage.on('pageerror', e => rmErrors.push(e.message));
  await rmPage.evaluate(() => { window.location.hash = 'characters3d'; });
  await rmPage.locator('.studio3d-bottombar [aria-label="Camera views"] button').nth(3).waitFor({ timeout: 30000 });
  await rmPage.locator('.studio3d-bottombar [aria-label="Camera views"] button').nth(3).click();
  await rmPage.waitForTimeout(1200);
  await rmPage.evaluate(() => { window.location.hash = 'timeline3d'; });
  await rmPage.waitForTimeout(400);
  check('reduced-motion: studio camera moves without recursion', rmErrors.length === 0, rmErrors.join('; ').slice(0, 160));
  await rmContext.close();

  // ---- Advanced 3D Evolution: terrain brush/gizmo, character rig+IK, scene shots, asset library ----
  await page.evaluate(() => { window.location.hash = 'worlds3d'; });
  await page.locator('.scene-viewport canvas').first().waitFor({ state: 'attached', timeout: 20000 });
  await page.getByRole('button', { name: 'Brush raise', exact: true }).click();
  const worldCanvas = page.locator('.scene-viewport canvas').first();
  const worldBox = await worldCanvas.boundingBox();
  if (worldBox) {
    await page.mouse.move(worldBox.x + worldBox.width / 2, worldBox.y + worldBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(worldBox.x + worldBox.width / 2 + 60, worldBox.y + worldBox.height / 2 + 24, { steps: 6 });
    await page.mouse.up();
  }
  await page.waitForFunction(() => { const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === 'Undo last edit'); return b && !b.disabled; }, null, { timeout: 10000 }).catch(() => undefined);
  check('world terrain brush stroke joins undo history', await page.getByRole('button', { name: 'Undo last edit' }).isEnabled());
  await page.getByRole('button', { name: 'Gizmo rotate', exact: true }).click();
  check('world gizmo rotate mode activates', await page.getByRole('button', { name: 'Gizmo rotate', exact: true }).getAttribute('aria-pressed') === 'true');
  await page.getByRole('button', { name: 'Desert', exact: true }).click();
  await page.getByText(/Desert biome staged/, { exact: false }).waitFor({ timeout: 10000 });
  check('world biome preset stages paint and settings', true);
  await page.getByLabel('World generation seed').fill('777');
  await page.getByLabel('Terrain shape').selectOption('islands');
  await page.getByRole('button', { name: 'Generate terrain' }).click();
  await page.getByText(/Generated islands terrain from seed 777/, { exact: false }).waitFor({ timeout: 15000 });
  check('world seeded terrain generation applies', true);
  await page.locator('input[aria-label="Vegetation density"]').fill('0.6');
  await page.waitForFunction(() => parseFloat(document.querySelector('input[aria-label="Vegetation density"]')?.value || '0') > 0.5, null, { timeout: 10000 }).catch(() => undefined);
  check('world vegetation density slider sets', parseFloat(await page.locator('input[aria-label="Vegetation density"]').inputValue().catch(() => '0')) > 0.5);
  check('world minimap renders', await page.locator('canvas[aria-label="Terrain minimap. Click to move the camera focus."]').isVisible().catch(() => false));
  await page.getByLabel('Bookmark name').fill('Home view');
  await page.getByRole('button', { name: 'Save camera bookmark' }).click();
  await page.getByText('Home view', { exact: false }).first().waitFor({ timeout: 10000 });
  check('world camera bookmark saves', true);
  await page.getByRole('button', { name: 'Fly navigation' }).click();
  check('world fly navigation toggles', await page.getByRole('button', { name: 'Flying (WASD)' }).getAttribute('aria-pressed') === 'true');
  await page.getByRole('button', { name: 'Flying (WASD)' }).click();
  await page.getByRole('button', { name: 'Perf HUD' }).click();
  await page.waitForFunction(() => /World:\s*np\d+ fps|World:\s*\d+ fps/.test(document.body.innerText), null, { timeout: 10000 }).catch(() => undefined);
  check('world perf HUD reports fps', /World:\s*\d+ fps/.test(await page.locator('body').innerText()));
  await page.getByLabel('World assistant description').fill('snowy pine forest mountains at dawn');
  await page.getByRole('button', { name: 'Suggest world' }).click();
  await page.getByText(/Suggested:.*mountains terrain · snow/, { exact: false }).waitFor({ timeout: 10000 });
  check('world assistant suggests from description', true);
  await page.getByRole('button', { name: 'Apply suggestion' }).click();
  await page.getByText(/Suggestion staged/, { exact: false }).waitFor({ timeout: 10000 });
  check('world assistant suggestion applies to draft', true);
  await page.evaluate(() => { window.location.hash = 'characters3d'; });
  await page.waitForFunction(() => /rig · \d/.test(document.body.innerText), null, { timeout: 20000 });
  check('character rig report shows joints', /rig · \d/.test(await page.locator('body').innerText()));
  const skeletonHonest = await page.waitForFunction(() => document.body.innerText.includes('no skeleton found') || Boolean(document.querySelector('select[aria-label="Skeleton bone"]')), null, { timeout: 15000 }).then(() => true).catch(() => false);
  check('character skeleton honesty (warning or bone editor)', skeletonHonest);
  // Switch to the procedural figure (the default character carries a saved GLB from
  // the Phase B block), then wait until the motion select stops being remounted —
  // the studio re-renders around design saves, which otherwise detaches controls.
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => (b.getAttribute('aria-label') || '').includes('Remove saved model')), null, { timeout: 20000 }).catch(() => undefined);
  await page.getByRole('button', { name: 'Remove saved model and use procedural figure' }).click().catch(() => undefined);
  await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    let prev = null; let stable = 0;
    for (let i = 0; i < 80; i += 1) {
      const el = document.querySelector('select[aria-label="Procedural motion"]');
      if (el && el === prev) { stable += 1; if (stable >= 5) return; }
      else { prev = el; stable = 0; }
      await sleep(150);
    }
  });
  await page.getByLabel('Right-arm IK target', { exact: true }).click();
  await page.getByLabel('IK hand target X').waitFor({ state: 'visible', timeout: 15000 });
  check('character IK target sliders appear', true);
  const motionValue = () => page.evaluate(() => document.querySelector('select[aria-label="Procedural motion"]')?.value).catch(() => '');
  await page.locator('select[aria-label="Procedural motion"]').selectOption('wave', { timeout: 15000 }).catch(() => undefined);
  let motionOk = (await motionValue()) === 'wave';
  for (let attempt = 0; attempt < 6 && !motionOk; attempt += 1) {
    await page.evaluate(() => document.querySelector('select[aria-label="Procedural motion"]')?.focus()).catch(() => undefined);
    await page.waitForTimeout(120);
    await page.keyboard.press(attempt % 2 === 0 ? 'w' : 'ArrowDown').catch(() => undefined);
    await page.waitForTimeout(300);
    motionOk = (await motionValue()) === 'wave';
  }
  if (motionOk) {
    // Force a re-render via the IK toggle — a value React accepted survives it.
    await page.getByLabel('Right-arm IK target', { exact: true }).click().catch(() => undefined);
    await page.waitForTimeout(800);
    motionOk = (await motionValue()) === 'wave';
  }
  check('character procedural wave motion selects', motionOk);
  await page.getByLabel('Nose size').fill('1.2');
  await page.waitForFunction(() => Math.abs(parseFloat(document.querySelector('input[aria-label="Nose size"]')?.value || '0') - 1.2) < 0.01, null, { timeout: 10000 }).catch(() => undefined);
  check('character facial proportions slider applies', Math.abs(parseFloat(await page.getByLabel('Nose size').inputValue().catch(() => '0')) - 1.2) < 0.01);
  await page.getByLabel('Character assistant description').fill('a tall muscular warrior with long hair, a fierce expression and a metallic finish');
  await page.getByRole('button', { name: 'Suggest design' }).click();
  await page.getByText(/Suggested:.*muscular/, { exact: false }).waitFor({ timeout: 10000 });
  check('character assistant suggests design params', true);
  await page.getByRole('button', { name: 'Apply suggestion' }).click();
  await page.getByText(/Applied:.*muscular/, { exact: false }).waitFor({ timeout: 10000 });
  check('character assistant applies to design', true);
  await page.evaluate(() => { window.location.hash = 'scenes3d'; });
  await page.getByRole('heading', { name: 'Cinematic scene composer', exact: true }).waitFor({ timeout: 20000 });
  await page.getByLabel('Scene name').fill('Evolution shot scene');
  await page.locator('label:has-text("Template") select, select').nth(1).selectOption({ index: 1 }).catch(() => undefined);
  await page.getByRole('button', { name: 'Compose scene' }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('label')].some(l => (l.textContent || '').includes('Camera mode')), null, { timeout: 20000 });
  await page.getByLabel('Camera mode').selectOption('orthographic');
  check('scene orthographic camera mode applies', (await page.locator('.scene-viewport canvas').first().count()) > 0);
  await page.getByRole('button', { name: 'Add shot from current camera' }).click();
  await page.getByLabel('Shot 1 name').waitFor({ timeout: 10000 });
  check('scene shot added from current camera', true);
  await page.locator('input[aria-label="Shot timeline scrubber"]').fill('2');
  const scrubbed = await page.waitForFunction(() => document.body.innerText.includes('2.0s /'), null, { timeout: 10000 }).then(() => true).catch(() => false);
  check('scene shot timeline scrubber seeks', scrubbed);
  await page.getByLabel('Particle effect').selectOption('rain');
  check('scene particles kind applies', (await page.getByLabel('Particle effect').inputValue()) === 'rain');
  check('scene world backdrop select present', (await page.getByLabel('Imported world backdrop').count()) > 0);
  await page.getByLabel('Scene assistant description').fill('a close-up night scene with rain and moonlight');
  await page.getByRole('button', { name: 'Suggest scene' }).click();
  await page.getByText(/Suggested:.*close-up/, { exact: false }).waitFor({ timeout: 10000 });
  check('scene assistant suggests camera and grade', true);
  const sceneHudBtn = page.getByRole('button', { name: 'Perf HUD' });
  if ((await sceneHudBtn.getAttribute('aria-pressed')) !== 'true') await sceneHudBtn.click();
  await page.waitForFunction(() => /Scene:\s*\d+ fps/.test(document.body.innerText), null, { timeout: 10000 }).catch(() => undefined);
  check('scene perf HUD reports fps', /Scene:\s*\d+ fps/.test(await page.locator('body').innerText()));
  await page.evaluate(() => { window.location.hash = 'assets3d'; });
  await page.getByRole('heading', { name: '3D asset library', exact: true }).waitFor({ timeout: 20000 });
  await page.getByLabel('Material name').fill('Evolution bronze');
  await page.getByRole('button', { name: 'Save material' }).click();
  await page.getByText('Evolution bronze', { exact: false }).first().waitFor({ timeout: 15000 });
  check('asset library saves a material preset', true);
  await page.getByLabel('Search assets').fill('Evolution bronze');
  await page.getByText('Evolution bronze', { exact: false }).first().waitFor({ timeout: 10000 });
  check('asset library search finds by name', true);
  await page.getByLabel('Search assets').fill('zzz-no-match');
  await page.getByText(/No assets match/, { exact: false }).waitFor({ timeout: 10000 });
  check('asset library search empty state is honest', true);
  await page.getByLabel('Search assets').fill('');
  const evoGlbBytes = (() => {
    const json = Buffer.from(JSON.stringify({ asset: { version: '2.0', generator: 'evolution-interaction' }, scenes: [{ nodes: [] }], scene: 0 }), 'utf8');
    const pad = (4 - (json.length % 4)) % 4;
    const jsonChunk = Buffer.concat([json, Buffer.alloc(pad, 0x20)]);
    const header = Buffer.alloc(12);
    header.write('glTF', 0, 'latin1'); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + jsonChunk.length, 8);
    const chunkHead = Buffer.alloc(8);
    chunkHead.writeUInt32LE(jsonChunk.length, 0); chunkHead.writeUInt32LE(0x4e4f534a, 4);
    return Buffer.concat([header, chunkHead, jsonChunk]);
  })();
  await page.locator('input[aria-label="Upload 3D asset file"]').setInputFiles({ name: 'evo-prop.glb', mimeType: 'model/gltf-binary', buffer: evoGlbBytes });
  await page.getByText('evo-prop.glb', { exact: false }).first().waitFor({ timeout: 15000 });
  check('asset library uploads and lists a model', true);
  await page.getByRole('button', { name: 'Preview evo-prop.glb' }).click();
  const previewOk = await page.waitForFunction(() => document.body.innerText.includes('evo-prop.glb · GLB'), null, { timeout: 20000 }).then(() => true).catch(() => false);
  check('asset preview loads the model in a viewport', previewOk);

  // Realism upgrade: figure-style toggle + render quality wiring.
  await page.evaluate(() => { window.location.hash = 'characters3d'; });
  await page.getByRole('heading', { name: '3D character creator' }).waitFor({ timeout: 20000 });
  const fsPressed = async () => page.locator('[aria-label="Figure style"] button[aria-pressed="true"]').first().innerText().catch(() => '');
  check('figure style toggle exists', await page.locator('[aria-label="Figure style"]').count() === 1);
  check('figure style defaults to Realistic', (await fsPressed()).includes('Realistic'));
  await page.locator('[aria-label="Figure style"] button', { hasText: 'Blocky' }).click();
  await page.waitForTimeout(900);
  check('figure style switches to Blocky (legacy)', (await fsPressed()).includes('Blocky'));
  check('blocky legacy figure still builds', /rig · \d+/.test(await page.locator('body').innerText()));
  await page.locator('[aria-label="Figure style"] button', { hasText: 'Realistic' }).focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  check('figure style is keyboard-operable and switches back', (await fsPressed()).includes('Realistic'));
  const rq = page.locator('select[aria-label="Render quality"]');
  check('render quality select exists', await rq.count() === 1);
  await rq.selectOption('high');
  await page.waitForTimeout(1500);
  check('render quality high applies', (await rq.inputValue().catch(() => '')) === 'high');
  // The composer may swap canvases while the quality profile settles; poll instead of
  // sampling a single frame so the check measures rendering, not scheduler luck.
  let canvasBytes = 0;
  for (let attempt = 0; attempt < 20 && canvasBytes <= 8000; attempt += 1) {
    canvasBytes = await page.locator('.scene-viewport canvas').first().screenshot().then(buffer => buffer.length).catch(() => 0);
    if (canvasBytes <= 8000) await page.waitForTimeout(300);
  }
  check('viewport renders after quality change', canvasBytes > 8000, String(canvasBytes));
  await page.reload();
  await page.getByRole('heading', { name: '3D character creator' }).waitFor({ timeout: 20000 });
  check('render quality persists across reload', (await page.locator('select[aria-label="Render quality"]').inputValue().catch(() => '')) === 'high');
  await page.locator('select[aria-label="Render quality"]').selectOption('auto');

  await page.screenshot({ path: 'artifacts/graph-focus.png' });
  check('no page errors', errors.length === 0, errors.join('; ').slice(0, 200));
} finally {
  await browser.close().catch(() => {});
  server.kill('SIGTERM');
}
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} interaction checks passed`);
process.exit(failed.length ? 1 : 0);
