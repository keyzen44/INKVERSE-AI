/*
 * Phase 6 — Manga studio.
 *
 * Pure analysis plus the real HTTP surface in local mode:
 *   - chapter, scene and paragraph-selection sources
 *   - the six art styles, camera/expression/pose/background/action analysis
 *   - speech, thought, narration and SFX bubbles kept out of image prompts
 *   - secret redaction and character/reference locks
 *   - editable panels, dimensions, page layout, reorder, add/delete, regenerate
 *   - illustration through the Phase 5 engine with consistency metadata
 *   - monochrome rendering, persistence across a server restart, publication
 *   - publisher fields stripped from public manga projections and isolation
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { analyzeMangaSource, enrichWithProvider, MANGA_ART_STYLES, composePanelPrompt, stylePreset } from '../server/manga-studio.js';
import { encodePng, decodePng, isPng } from '../server/image-codec.js';
import { renderLocalImage } from '../server/image-local.js';

const servers = [];
const freePort = () => new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });

async function boot({ accounts = false, env = {}, directory: existing } = {}) {
  const directory = existing || fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-manga-studio-'));
  const port = await freePort();
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env, PORT: String(port), NODE_ENV: 'test', INKVERSE_DATA_FILE: path.join(directory, 'store.json'),
      INKVERSE_AUTH_MODE: accounts ? 'accounts' : 'local', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '',
      INKVERSE_TEXT_PROVIDER: 'local', OPENAI_API_KEY: '', OLLAMA_BASE_URL: '', COMFYUI_BASE_URL: '', SMTP_URL: '',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server did not start: ${logs}`)), 20000);
    child.stdout.on('data', chunk => { if (chunk.toString().includes('Inkverse AI is ready')) { clearTimeout(timer); resolve(); } });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${logs}`)); });
  });
  const server = { child, directory, base: `http://127.0.0.1:${port}/api`, logs: () => logs };
  servers.push(server);
  return server;
}

async function stop(server) {
  const child = server?.child;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => {
    let settled = false;
    const finish = () => { if (settled) return; settled = true; clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); finish(); }, 5000);
    child.once('exit', finish);
    child.kill('SIGTERM');
  });
}

test.after(async () => {
  for (const server of servers) { await stop(server); try { fs.rmSync(server.directory, { recursive: true, force: true }); } catch { /* Windows may hold files briefly. */ } }
});

async function request(server, url, { method = 'GET', cookie, body } = {}) {
  const target = url.startsWith('http') ? url : `${server.base}${url.replace(/^\/api/, '')}`;
  const response = await fetch(target, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const buffer = Buffer.from(await response.arrayBuffer());
  let data = {};
  try { data = JSON.parse(buffer.toString('utf8')); } catch { /* binary file response */ }
  return { status: response.status, data, buffer, type: response.headers.get('content-type'), cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

const register = (server, name, email) => request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password' } });

const PROSE = [
  'The lanterns went out one by one along the salt causeway.',
  'Mira counted each dark pane. “We should turn back,” she whispered.',
  'A crash echoed from the harbour. She ran toward the water.',
].join('\n');

async function seedStory(server, cookie) {
  const novel = await request(server, '/novels', { method: 'POST', cookie, body: { title: 'The Glass Harbour', genre: 'Fantasy' } });
  assert.equal(novel.status, 201, JSON.stringify(novel.data));
  const novelId = novel.data.id;
  const chapter = await request(server, `/novels/${novelId}/chapters`, { method: 'POST', cookie, body: { title: 'The causeway', number: 1, content: PROSE } });
  assert.equal(chapter.status, 201, JSON.stringify(chapter.data));
  const chapterId = chapter.data.data.chapters.find(item => item.number === 1).id;
  const scene = await request(server, `/novels/${novelId}/chapters/${chapterId}/scenes`, { method: 'POST', cookie, body: { title: 'At the water', content: 'The tide came in under a dead moon. Mira knelt beside the black water. “Who is there?” she asked.' } });
  assert.equal(scene.status, 201, JSON.stringify(scene.data));
  const hero = await request(server, `/novels/${novelId}/entities`, { method: 'POST', cookie, body: { type: 'Character', name: 'Mira Vale', description: 'A lantern keeper with silver hair and green eyes.' } });
  const heroId = hero.data.data.entities.find(entity => entity.name === 'Mira Vale').id;
  return { novelId, chapterId, sceneId: scene.data.scene.id, heroId };
}

/* ------------------------------------------------------------------ analysis */

test('analysis covers every required manga field and all six art styles', () => {
  assert.deepEqual(Object.keys(MANGA_ART_STYLES).sort(), ['Anime', 'Black-and-white manga', 'Chibi', 'Full-colour manga', 'Graphic novel', 'Webtoon'].sort());
  const data = {
    title: 'The Glass Harbour',
    chapters: [{ id: 'c1', number: 1, title: 'The causeway', content: 'The lanterns went out along the causeway. Mira heard a crash. “We should turn back,” she whispered.' }],
    entities: [{ id: 'e1', type: 'Character', name: 'Mira Vale', description: 'Silver hair, green eyes, a lantern keeper.' }],
    secrets: [],
  };
  const result = analyzeMangaSource(data, { style: 'Chibi', layout: 'webtoon', maxPanels: 3 });
  assert.equal(result.style.id, 'Chibi');
  assert.equal(result.layout, 'webtoon');
  assert.ok(result.panels.length >= 1 && result.panels.length <= 3);
  for (const panel of result.panels) {
    assert.ok(panel.sceneDescription);
    assert.ok(panel.description);
    assert.ok(panel.camera);
    assert.ok(panel.expression);
    assert.ok(panel.pose);
    assert.ok(panel.background);
    assert.ok(panel.action);
    assert.ok(Array.isArray(panel.dialogue));
    assert.match(panel.prompt, /No text/i);
    assert.ok(panel.width >= 20 && panel.width <= 100);
    assert.ok(panel.height >= 120);
  }
  assert.equal(result.panels[0].characters[0].name, 'Mira Vale');
  assert.equal(result.analysis.panels, result.panels.length);
  assert.ok(result.analysis.sceneSummary.length > 10);
  assert.equal(result.analysis.engine, 'local');
  assert.ok(composePanelPrompt(result.panels[0], { style: 'Chibi' }).startsWith('Manga panel'));
});

test('free text can be storyboarded without any chapter', () => {
  const result = analyzeMangaSource({ title: 'One-shot', chapters: [], entities: [], secrets: [] }, { text: 'A knight waits at a gate. “Open,” she says. The gate stays shut.', style: 'Graphic novel', maxPanels: 2 });
  assert.equal(result.source.scope, 'selection');
  assert.equal(result.panels.length, 2);
  assert.match(result.analysis.sceneSummary, /knight waits/i);
  assert.equal(result.style.id, 'Graphic novel');
});

test('paragraph selection and secret redaction are respected', () => {
  const data = {
    title: 'Secrets',
    chapters: [{ id: 'c1', number: 2, title: 'The vault', content: 'Lyra waited at the door.\nThe king did not know the seal was broken.\nRain fell over the archive.' }],
    entities: [{ id: 'e1', type: 'Character', name: 'Lyra', description: 'A thief with a red scarf.' }],
    secrets: [{ id: 's1', description: 'The king did not know the seal was broken.', knownBy: [] }],
  };
  const result = analyzeMangaSource(data, { selectedParagraphs: [1, 3], style: 'Black-and-white manga', maxPanels: 2 });
  const source = result.panels.map(panel => panel.source).join(' ');
  assert.match(source, /Lyra waited/);
  assert.match(source, /Rain fell/);
  assert.doesNotMatch(source, /seal was broken/);
  assert.equal(result.source.scope, 'selection');
  assert.equal(result.analysis.engine, 'local');
});

/* --------------------------------------------------------------- HTTP flows */

test('manga studio lifecycle: sources, projects, edits, reorder, illustration, persistence and publication', async t => {
  let server = await boot({ accounts: true });
  const author = await register(server, 'Alice Author', 'alice-manga-studio@example.com');
  assert.equal(author.status, 201, JSON.stringify(author.data));
  let cookie = author.cookie;
  const { novelId, chapterId, sceneId, heroId } = await seedStory(server, cookie);

  await t.test('sources expose paragraphs, scenes, styles and directions', async () => {
    const response = await request(server, `/novels/${novelId}/manga-studio/sources`, { cookie });
    assert.equal(response.status, 200, JSON.stringify(response.data));
    const chapter = response.data.chapters.find(item => item.id === chapterId);
    assert.equal(chapter.paragraphs.length, 3);
    assert.equal(chapter.scenes[0].paragraphs.length >= 1, true);
    assert.deepEqual(response.data.styles.sort(), Object.keys(MANGA_ART_STYLES).sort());
    assert.ok(response.data.pageLayouts.includes('auto'));
  });

  let project;
  let referenceImageId;
  await t.test('analysis previews without creating a project', async () => {
    const before = await request(server, `/novels/${novelId}/manga-studio/projects`, { cookie });
    const response = await request(server, `/novels/${novelId}/manga-studio/analyze`, { method: 'POST', cookie, body: { chapterId, style: 'Black-and-white manga', layout: 'page', maxPanels: 4, mode: 'local' } });
    assert.equal(response.status, 200, JSON.stringify(response.data));
    assert.equal(response.data.panels.length, 4);
    assert.equal(response.data.analysis.engine, 'local');
    assert.match(response.data.panels[0].prompt, /no text/i);
    const after = await request(server, `/novels/${novelId}/manga-studio/projects`, { cookie });
    assert.equal(after.data.projects.length, before.data.projects.length);
  });

  await t.test('a scene source creates a persistent project with cast and dimensions', async () => {
    const response = await request(server, `/novels/${novelId}/manga-studio/projects`, { method: 'POST', cookie, body: { sceneId, title: 'At the water', style: 'Full-colour manga', layout: 'page', pageLayout: 'auto', maxPanels: 3, mode: 'local' } });
    assert.equal(response.status, 201, JSON.stringify(response.data));
    project = response.data.project;
    assert.equal(project.source.scope, 'scene');
    assert.equal(project.style, 'Full-colour manga');
    assert.equal(project.panels.length, 3);
    assert.ok(project.analysis.sceneSummary);
    assert.ok(project.consistencyRefs.some(item => item.name === 'Mira Vale'));
    const list = await request(server, `/novels/${novelId}/manga-studio/projects`, { cookie });
    assert.ok(list.data.projects.some(item => item.id === project.id));
    const fetched = await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}`, { cookie });
    assert.equal(fetched.status, 200);
    assert.equal(fetched.data.project.panels.length, 3);
  });

  await t.test('character reference locks are recorded for illustration', async () => {
    const reference = renderLocalImage({ width: 192, height: 240, seed: 5, kind: 'character', view: 'portrait' });
    const upload = await request(server, `/novels/${novelId}/images/upload`, { method: 'POST', cookie, body: { name: 'Mira reference', dataUrl: `data:image/png;base64,${reference.buffer.toString('base64')}`, referenceFor: heroId } });
    assert.equal(upload.status, 201, JSON.stringify(upload.data));
    referenceImageId = upload.data.image.id;
    const lock = await request(server, `/novels/${novelId}/characters/${heroId}/image-lock`, { method: 'PUT', cookie, body: { attributes: ['face', 'hair', 'eyes', 'outfit'], referenceAssetIds: [referenceImageId] } });
    assert.equal(lock.status, 200, JSON.stringify(lock.data));
  });

  await t.test('panel text, dimensions, cast and bubbles are editable', async () => {
    const panel = project.panels[0];
    const response = await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}/panels/${panel.id}`, { method: 'PATCH', cookie, body: {
      description: 'Close-up of Mira at the black water, silver hair lit by a dying lantern.',
      action: 'She kneels and reaches toward the tide.',
      camera: 'Close-up', expression: 'guarded', pose: 'kneeling beside the water', background: 'The black harbour under a dead moon',
      width: 68, height: 420, size: 'tall', bubbleSlot: 'left',
      dialogue: [
        { speaker: 'Mira Vale', text: 'Who is there?', kind: 'speech' },
        { speaker: '', text: 'A dead moon over the harbour.', kind: 'narration' },
        { speaker: '', text: 'SPLASH', kind: 'sfx' },
        { speaker: 'Mira Vale', text: 'Not again.', kind: 'thought' },
      ],
      characterIds: [heroId],
    } });
    assert.equal(response.status, 200, JSON.stringify(response.data));
    const saved = response.data.panel;
    assert.equal(saved.width, 68);
    assert.equal(saved.height, 420);
    assert.equal(saved.dialogue.length, 4);
    assert.equal(saved.speech.length, 4);
    assert.equal(saved.narration.length, 1);
    assert.equal(saved.sfx.length, 1);
    assert.equal(saved.characters[0].name, 'Mira Vale');
    assert.match(saved.prompt, /hair|face/i);
    assert.match(saved.prompt, /black harbour/i);
    project = response.data.project;
  });

  await t.test('panels can be added, reordered and deleted', async () => {
    const added = await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}/panels`, { method: 'POST', cookie, body: { afterPanelId: project.panels[0].id, description: 'A silent beat between the crash and the answer.' } });
    assert.equal(added.status, 201, JSON.stringify(added.data));
    assert.equal(added.data.project.panels.length, 4);
    assert.equal(added.data.project.panels[1].id, added.data.panel.id);
    const ids = added.data.project.panels.map(item => item.id).reverse();
    const reordered = await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}/reorder`, { method: 'POST', cookie, body: { panelIds: ids } });
    assert.equal(reordered.status, 200, JSON.stringify(reordered.data));
    assert.deepEqual(reordered.data.project.panels.map(item => item.id), ids);
    assert.deepEqual(reordered.data.project.panels.map(item => item.order), [1, 2, 3, 4]);
    const bad = await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}/reorder`, { method: 'POST', cookie, body: { panelIds: ids.slice(1) } });
    assert.equal(bad.status, 400);
    const removed = await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}/panels/${added.data.panel.id}`, { method: 'DELETE', cookie });
    assert.equal(removed.status, 200, JSON.stringify(removed.data));
    assert.equal(removed.data.project.panels.length, 3);
    project = removed.data.project;
  });

  await t.test('panel illustration uses the image engine, locks and dimensions', async () => {
    const panel = project.panels[0];
    const response = await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}/panels/${panel.id}/illustrate`, { method: 'POST', cookie, body: {} });
    assert.equal(response.status, 200, JSON.stringify(response.data));
    const illustrated = response.data.panel;
    assert.match(illustrated.image, /^\/api\/files\//);
    assert.equal(illustrated.imageWidth, 768);
    assert.equal(illustrated.imageHeight, 1024);
    assert.equal(illustrated.panelProvider || illustrated.provider, 'local');
    assert.equal(illustrated.consistency.characterNames.includes('Mira Vale'), true);
    assert.ok(illustrated.consistency.references.some(item => item.id === referenceImageId));
    assert.equal(illustrated.monochrome, false);
    const privateAnonymous = await request(server, illustrated.image);
    assert.equal(privateAnonymous.status, 404, 'artwork stays private before publication');
    const file = await request(server, illustrated.image, { cookie });
    assert.equal(file.status, 200);
    assert.equal(isPng(file.buffer), true);
    const pixels = decodePng(file.buffer);
    assert.equal(pixels.width, 768);
    assert.equal(pixels.height, 1024);
    assert.ok([...pixels.rgba].some((value, index) => index % 4 !== 3 && value !== pixels.rgba[index - (index % 4)]), 'full-colour panel should contain colour');
    project = response.data.project;
  });

  await t.test('regeneration creates a new seed and re-illustrates on request', async () => {
    const panel = project.panels[0];
    const oldImage = panel.image;
    const response = await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}/panels/${panel.id}/regenerate`, { method: 'POST', cookie, body: { illustrate: true } });
    assert.equal(response.status, 200, JSON.stringify(response.data));
    assert.notEqual(response.data.panel.image, oldImage);
    assert.ok(response.data.panel.seed >= 0);
    assert.ok(response.data.panel.regenCount >= 1);
    project = response.data.project;
  });

  await t.test('black-and-white style post-processes the local renderer to grayscale', async () => {
    const changed = await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}`, { method: 'PATCH', cookie, body: { style: 'Black-and-white manga' } });
    assert.equal(changed.status, 200, JSON.stringify(changed.data));
    project = changed.data.project;
    assert.equal(project.monochrome, true);
    const panel = project.panels[1];
    const illustrated = await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}/panels/${panel.id}/illustrate`, { method: 'POST', cookie, body: {} });
    assert.equal(illustrated.status, 200, JSON.stringify(illustrated.data));
    assert.equal(illustrated.data.panel.monochrome, true);
    const file = await request(server, illustrated.data.panel.image, { cookie });
    assert.equal(file.status, 200, JSON.stringify(file.data));
    assert.equal(isPng(file.buffer), true, `expected PNG, got ${file.type} (${file.buffer.length} bytes)`);
    const pixels = decodePng(file.buffer);
    for (let index = 0; index < Math.min(pixels.rgba.length, 4000); index += 4) {
      assert.equal(pixels.rgba[index], pixels.rgba[index + 1]);
      assert.equal(pixels.rgba[index + 1], pixels.rgba[index + 2]);
    }
  });

  await t.test('project settings, page layout and per-panel validation', async () => {
    const response = await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}`, { method: 'PATCH', cookie, body: { title: 'The water at night', style: 'Graphic novel', layout: 'webtoon', pageLayout: '3', readingDirection: 'vertical', synopsis: 'A dead moon, a black tide and a keeper who will not turn back.' } });
    assert.equal(response.status, 200, JSON.stringify(response.data));
    assert.equal(response.data.project.layout, 'webtoon');
    assert.equal(response.data.project.pageLayout, '3');
    assert.equal(response.data.project.readingDirection, 'vertical');
    assert.equal(response.data.project.style, 'Graphic novel');
    project = response.data.project;
    const failures = [
      [{ dialogue: [{ speaker: '', text: 'Hm', kind: 'karaoke' }] }, /bubble type/i],
      [{ width: 5 }, /width|20/i],
      [{ height: 4000 }, /height|1200/i],
      [{ bubbleSlot: 'nowhere' }, /bubble/i],
      [{ characterIds: ['missing'] }, /character/i, 404],
    ];
    for (const [body, pattern, expected = 400] of failures) {
      const bad = await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}/panels/${project.panels[0].id}`, { method: 'PATCH', cookie, body });
      assert.equal(bad.status, expected, JSON.stringify(bad.data));
      assert.match(bad.data.error, pattern);
    }
  });

  await t.test('projects persist across a server restart', async () => {
    const directory = server.directory;
    await stop(server);
    const restarted = await boot({ accounts: true, directory });
    servers.push(restarted);
    const login = await request(restarted, '/account/login', { method: 'POST', body: { email: 'alice-manga-studio@example.com', password: 'a-secure-password' } });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    const fetched = await request(restarted, `/novels/${novelId}/manga-studio/projects/${project.id}`, { cookie: login.cookie });
    assert.equal(fetched.status, 200, JSON.stringify(fetched.data));
    assert.equal(fetched.data.project.title, 'The water at night');
    assert.equal(fetched.data.project.panels.length, project.panels.length);
    server = restarted;
    cookie = login.cookie;
  });

  await t.test('publishing requires artwork and a public story, then releases panel files', async () => {
    const panel = project.panels[0];
    if (!panel.image) {
      const illustrated = await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}/panels/${panel.id}/illustrate`, { method: 'POST', cookie, body: {} });
      assert.equal(illustrated.status, 200, JSON.stringify(illustrated.data));
      project = illustrated.data.project;
    }
    const tooEarly = await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}/publish`, { method: 'POST', cookie, body: { published: true } });
    assert.equal(tooEarly.status, 400);
    assert.match(tooEarly.data.error, /publish the story/i);
    const publication = await request(server, `/novels/${novelId}/publication`, { method: 'PATCH', cookie, body: { visibility: 'public', chapters: { [chapterId]: { published: true } } } });
    assert.equal(publication.status, 200, JSON.stringify(publication.data));
    const published = await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}/publish`, { method: 'POST', cookie, body: { published: true, synopsis: 'A keeper at the black water.' } });
    assert.equal(published.status, 200, JSON.stringify(published.data));
    assert.equal(published.data.publication.published, true);
    const anonymousFile = await request(server, project.panels.find(item => item.image).image);
    assert.equal(anonymousFile.status, 200);
    const reader = await request(server, `/reader/${novelId}/manga/${project.id}`);
    assert.equal(reader.status, 200, JSON.stringify(reader.data));
    assert.ok(reader.data.project.panelList.length >= 1);
    assert.ok(reader.data.project.panelList.every(item => !('prompt' in item) && !('characters' in item)));
    assert.ok((reader.data.project.panelList[0].speech || []).every(item => !('speaker' in item) || typeof item.speaker === 'string'));
    const unpublished = await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}/publish`, { method: 'POST', cookie, body: { published: false } });
    assert.equal(unpublished.status, 200, JSON.stringify(unpublished.data));
    assert.equal((await request(server, `/reader/${novelId}/manga/${project.id}`)).status, 404);
  });

  await t.test('another account cannot read or edit the project', async () => {
    const other = await register(server, 'Ola Outsider', 'ola-manga-studio@example.com');
    assert.equal((await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}`, { cookie: other.cookie })).status, 404);
    assert.equal((await request(server, `/novels/${novelId}/manga-studio/projects`, { cookie: other.cookie })).status, 404);
    assert.equal((await request(server, `/novels/${novelId}/manga-studio/projects/${project.id}/panels/${project.panels[1].id}`, { method: 'PATCH', cookie: other.cookie, body: { description: 'Hijack' } })).status, 404);
  });
});

test('configured text providers enrich the storyboard, and failures fall back safely', async () => {
  const data = {
    title: 'Provider test',
    chapters: [{ id: 'c1', number: 1, title: 'The door', content: 'Mira opened the door. “Stay behind me,” she said. A shape moved in the rain.' }],
    entities: [{ id: 'e1', type: 'Character', name: 'Mira Vale', description: 'Silver hair and a lantern.' }],
    secrets: [],
  };
  const result = analyzeMangaSource(data, { style: 'Anime', maxPanels: 2 });
  const fake = async (_messages, options) => {
    assert.equal(options.temperature, 0.3);
    return JSON.stringify({ sceneSummary: 'A tense doorway in the rain.', mood: 'foreboding', panels: [
      { description: 'AI panel one', camera: 'Close-up', expression: 'guarded', pose: 'hand on the door', background: 'a rain-soaked porch', dialogue: [{ speaker: 'Mira Vale', text: 'Stay behind me.', kind: 'speech' }] },
      { description: 'AI panel two', camera: 'Wide establishing shot', expression: 'afraid', pose: 'stepping into the rain', background: 'the flooded street', dialogue: [{ speaker: '', text: 'RAIN', kind: 'sfx' }] },
    ] });
  };
  const enriched = await enrichWithProvider(result, data, { mode: 'ai', chat: fake });
  assert.equal(enriched.analysis.engine, 'ai');
  assert.equal(enriched.analysis.mood, 'foreboding');
  assert.equal(enriched.panels[0].description, 'AI panel one');
  assert.equal(enriched.panels[1].camera, 'Wide establishing shot');
  assert.equal(enriched.panels[0].dialogue[0].text, 'Stay behind me.');
  assert.equal(enriched.panels[0].speech, enriched.panels[0].dialogue);
  assert.match(enriched.panels[0].prompt, /No text/i);

  const fallback = await enrichWithProvider(analyzeMangaSource(data, { style: 'Anime', maxPanels: 2 }), data, { mode: 'auto', chat: async () => { throw new Error('provider offline'); } });
  assert.equal(fallback.analysis.engine, 'local-fallback');
  assert.ok(fallback.analysis.notes.some(note => /deterministic scene analysis/i.test(note)), 'fallback note explains its origin without leaking provider internals');
  assert.ok(fallback.panels.every(panel => panel.description));
});

test('style presets keep monochrome and colour contracts', () => {
  assert.equal(stylePreset('Japanese manga').id, 'Black-and-white manga');
  assert.equal(stylePreset('Full colour').monochrome, false);
  assert.equal(stylePreset('Black-and-white manga').monochrome, true);
  assert.equal(stylePreset('unknown').id, 'Black-and-white manga');
});
