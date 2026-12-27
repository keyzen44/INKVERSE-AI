/*
 * Phase 4 — World Builder and Story Intelligence.
 *
 * Boots the real server twice (account mode for isolation, local mode for the
 * single-author paths) and exercises everything over HTTP:
 *
 *   - the world document (12 fields, manual editing, validation)
 *   - hierarchical locations of every kind, secret locations, loops
 *   - the aggregated world bible and its search
 *   - timeline events with order, dependencies, periods, flashbacks and
 *     alternate timelines
 *   - the eight continuity detectors, seeded with real contradictions
 *   - retrieval accuracy and chapter-gated secrets
 *   - cross-account data isolation
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const servers = [];
const freePort = () => new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const value = probe.address().port; probe.close(() => resolve(value)); }); });

async function boot({ accounts = false } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-world-'));
  const port = await freePort();
  const env = {
    ...process.env, PORT: String(port), NODE_ENV: 'test', INKVERSE_DATA_FILE: path.join(directory, 'store.json'),
    INKVERSE_AUTH_MODE: accounts ? 'accounts' : 'local', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '',
    OPENAI_API_KEY: '', OPENAI_BASE_URL: '', OLLAMA_API_KEY: '', INKVERSE_TEXT_PROVIDER: 'local', SMTP_URL: '',
  };
  const child = spawn(process.execPath, ['server/index.js'], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server did not start: ${logs}`)), 15000);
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
  for (const server of servers) { await stop(server); try { fs.rmSync(server.directory, { recursive: true, force: true }); } catch { /* Windows may hold the file briefly. */ } }
});

async function request(server, url, { method = 'GET', cookie, body } = {}) {
  const response = await fetch(`${server.base}${url}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

const register = (server, name, email) => request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password' } });

async function story(server, cookie) {
  const novel = await request(server, '/novels', { method: 'POST', cookie, body: { title: 'The Salt Republic', genre: 'Political fantasy' } });
  assert.equal(novel.status, 201, JSON.stringify(novel.data));
  return novel.data.id;
}

const chapter = async (server, id, number, title, content) => {
  const created = await request(server, `/novels/${id}/chapters`, { method: 'POST', body: { title, number, content } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  return created.data.data.chapters.find(item => item.number === number).id;
};

const entity = async (server, id, body) => {
  const created = await request(server, `/novels/${id}/entities`, { method: 'POST', body });
  assert.ok([200, 201].includes(created.status), JSON.stringify(created.data));
  return created.data.data.entities.find(item => item.name === body.name).id;
};

/* ------------------------------------------------------------ world doc */

test('world document stores every bible field and stays manually editable', { timeout: 90000 }, async () => {
  const server = await boot();
  const id = await story(server, null);
  const empty = await request(server, `/novels/${id}/world`);
  assert.equal(empty.status, 200);
  assert.equal(empty.data.fields.length, 12);
  assert.equal(empty.data.completeness.percent, 0);

  const payload = {
    name: 'The Salt Republic', genre: 'Political fantasy',
    description: 'Seven harbour cities bound by a treaty nobody has read in full.',
    history: 'The republic was founded after the tide kings drowned their own fleet.',
    geography: 'A chain of basalt islands and salt flats, linked by lantern causeways.',
    civilizations: ['The Tide Assembly', 'The Salt Guilds'],
    cultures: ['Debt-keeping', 'Lantern vigil'],
    languages: ['Harbour cant', 'Old Tide script'],
    politics: 'A rotating assembly of seven speakers; every vote is recorded in salt.',
    technology: 'Tide mills, salt glass, signal mirrors.',
    magic: 'Salt magic remembers promises; breaking one costs the breaker a memory.',
    species: ['Humans', 'Tide-called'],
  };
  const saved = await request(server, `/novels/${id}/world`, { method: 'PUT', body: payload });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.completeness.percent, 100);
  assert.deepEqual(saved.data.world.civilizations, ['The Tide Assembly', 'The Salt Guilds']);

  const fetched = await request(server, `/novels/${id}/world`);
  assert.equal(fetched.data.world.magic, payload.magic);
  assert.equal(fetched.data.world.politics, payload.politics);

  const partial = await request(server, `/novels/${id}/world`, { method: 'PUT', body: { genre: 'Nautical noir' } });
  assert.equal(partial.data.world.genre, 'Nautical noir');
  assert.equal(partial.data.world.name, 'The Salt Republic', 'a manual edit must not wipe other fields');

  const unknown = await request(server, `/novels/${id}/world`, { method: 'PUT', body: { atmosphere: 'salty' } });
  assert.equal(unknown.status, 400);

  const anonymous = await request(server, `/novels/${id}/world`);
  assert.equal(anonymous.status, 200, 'local mode keeps the single-author project readable');
});

/* ------------------------------------------------------------ locations */

test('locations nest by kind, reject loops, and carry secret reveal chapters', { timeout: 90000 }, async () => {
  const server = await boot();
  const id = await story(server, null);

  const continent = await request(server, `/novels/${id}/locations`, { method: 'POST', body: { name: 'The Salt Reach', kind: 'continent' } });
  assert.equal(continent.status, 201, JSON.stringify(continent.data));
  const continentId = continent.data.location.id;
  assert.equal(continent.data.location.kind, 'continent');

  const country = await request(server, `/novels/${id}/locations`, { method: 'POST', body: { name: 'The Sevenfold Republic', kind: 'country', parentId: continentId } });
  const countryId = country.data.location.id;
  const city = await request(server, `/novels/${id}/locations`, { method: 'POST', body: { name: 'Glass Harbour', kind: 'city', parentId: countryId } });
  const cityId = city.data.location.id;
  await request(server, `/novels/${id}/locations`, { method: 'POST', body: { name: 'The Drowned Vault', kind: 'secret', parentId: cityId, revealChapter: 7 } });
  await request(server, `/novels/${id}/locations`, { method: 'POST', body: { name: 'The Salt Flats', kind: 'mountain', parentId: continentId } });

  const board = await request(server, `/novels/${id}/locations`);
  assert.equal(board.status, 200);
  assert.equal(board.data.counts.total, 5);
  assert.equal(board.data.counts.secret, 1);
  const root = board.data.tree.find(node => node.id === continentId);
  assert.ok(root, 'the continent is a root');
  const nestedCountry = root.children.find(node => node.id === countryId);
  assert.ok(nestedCountry, 'the country sits inside the continent');
  assert.ok(nestedCountry.children.some(node => node.id === cityId), 'the city sits inside the country');
  const vault = board.data.locations.find(node => node.name === 'The Drowned Vault');
  assert.equal(vault.secret, true);
  assert.equal(vault.revealChapter, 7);

  const loop = await request(server, `/novels/${id}/locations/${continentId}`, { method: 'PATCH', body: { parentId: cityId } });
  assert.equal(loop.status, 400, 'a parent loop must be rejected');
  const selfParent = await request(server, `/novels/${id}/locations/${cityId}`, { method: 'PATCH', body: { parentId: cityId } });
  assert.equal(selfParent.status, 400);
  const ghostParent = await request(server, `/novels/${id}/locations`, { method: 'POST', body: { name: 'Nowhere', kind: 'village', parentId: 'entity-missing' } });
  assert.equal(ghostParent.status, 404);
  const badKind = await request(server, `/novels/${id}/locations`, { method: 'POST', body: { name: 'Somewhere', kind: 'planet' } });
  assert.equal(badKind.status, 400);

  const renamed = await request(server, `/novels/${id}/locations/${cityId}`, { method: 'PATCH', body: { name: 'Glass Harbour Below', kind: 'village' } });
  assert.equal(renamed.data.location.name, 'Glass Harbour Below');
  assert.equal(renamed.data.location.kind, 'village');

  const removed = await request(server, `/novels/${id}/locations/${countryId}`, { method: 'DELETE' });
  assert.equal(removed.status, 200);
  assert.ok(!removed.data.locations.some(node => node.id === countryId));
  assert.equal(removed.data.locations.find(node => node.id === cityId).parentId, null, 'children are reparented, not orphaned');
});

/* ----------------------------------------------------------- world bible */

test('world bible aggregates rules, lore, objects, history and character facts', { timeout: 90000 }, async () => {
  const server = await boot();
  const id = await story(server, null);
  const person = await entity(server, id, { name: 'Speaker Ilse', type: 'Character', role: 'Protagonist' });
  await request(server, `/novels/${id}/entities/${person}`, { method: 'PATCH', body: { profile: { occupation: 'Seventh Speaker', goals: 'Read the treaty in full' } } });

  const magic = await request(server, `/novels/${id}/world-bible/entries`, { method: 'POST', body: { kind: 'magic', title: 'The Salt Oath', summary: 'Salt magic remembers promises and charges a memory for a broken one.', forbidden: ['a promise broken without a memory given'] } });
  assert.equal(magic.status, 201, JSON.stringify(magic.data));
  assert.equal(magic.data.entry.kind, 'magic');
  await request(server, `/novels/${id}/world-bible/entries`, { method: 'POST', body: { kind: 'lore', title: 'The Tide Kings' } });
  await request(server, `/novels/${id}/world-bible/entries`, { method: 'POST', body: { kind: 'object', title: 'The Treaty Stone' } });
  await request(server, `/novels/${id}/world-bible/entries`, { method: 'POST', body: { kind: 'history', title: 'The Drowned Fleet' } });

  const bible = await request(server, `/novels/${id}/world-bible`);
  assert.equal(bible.status, 200);
  const kinds = Object.fromEntries(bible.data.sections.map(section => [section.kind, section.items.length]));
  assert.equal(kinds.magic, 1);
  assert.equal(kinds.lore, 1);
  assert.equal(kinds.object, 1);
  assert.equal(kinds.history, 1);
  assert.equal(kinds.character, 1);
  assert.equal(bible.data.items.find(item => item.title === 'The Salt Oath').forbidden[0], 'a promise broken without a memory given');

  const searched = await request(server, `/novels/${id}/world-bible?q=treaty`);
  assert.ok(searched.data.items.some(item => item.title === 'The Treaty Stone'));
  assert.ok(searched.data.items.every(item => /treaty|tide|salt|speaker/i.test(`${item.title} ${item.summary}`)), 'search narrows the repository');

  const entryId = magic.data.entry.id;
  const edited = await request(server, `/novels/${id}/world-bible/entries/${entryId}`, { method: 'PATCH', body: { title: 'The Salt Oath (revised)', forbidden: ['a broken promise'] } });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.entry.title, 'The Salt Oath (revised)');

  const missingTitle = await request(server, `/novels/${id}/world-bible/entries`, { method: 'POST', body: { kind: 'rule' } });
  assert.equal(missingTitle.status, 400);
  const badKind = await request(server, `/novels/${id}/world-bible/entries`, { method: 'POST', body: { kind: 'prophecy', title: 'Nope' } });
  assert.equal(badKind.status, 400);

  const deleted = await request(server, `/novels/${id}/world-bible/entries/${entryId}`, { method: 'DELETE' });
  assert.equal(deleted.status, 200);
  assert.ok(!deleted.data.bible.items.some(item => item.id === entryId));
});

/* ------------------------------------------------------------- timeline */

test('timeline orders events, enforces dependencies, periods, flashbacks and alternate timelines', { timeout: 120000 }, async () => {
  const server = await boot();
  const id = await story(server, null);
  const hero = await entity(server, id, { name: 'Speaker Ilse', type: 'Character' });
  const rival = await entity(server, id, { name: 'Guildmaster Orr', type: 'Character' });
  const harbour = await request(server, `/novels/${id}/locations`, { method: 'POST', body: { name: 'Glass Harbour', kind: 'city' } });
  const vault = await request(server, `/novels/${id}/locations`, { method: 'POST', body: { name: 'The Drowned Vault', kind: 'secret', revealChapter: 6 } });

  const period = await request(server, `/novels/${id}/timeline/periods`, { method: 'POST', body: { name: 'The Salt Age', start: '300 years ago', end: 'The Drowning' } });
  assert.equal(period.status, 201, JSON.stringify(period.data));
  const periodId = period.data.period.id;

  const first = await request(server, `/novels/${id}/timeline/events`, { method: 'POST', body: { title: 'The treaty is signed', chapter: 1, order: 10, periodId, locationId: harbour.data.location.id, characterIds: [hero] } });
  assert.equal(first.status, 201, JSON.stringify(first.data));
  const firstId = first.data.event.id;
  assert.deepEqual(first.data.event.characters, ['Speaker Ilse']);

  const second = await request(server, `/novels/${id}/timeline/events`, { method: 'POST', body: { title: 'The vault is opened', chapter: 2, order: 20, dependsOn: [firstId], periodId, characterIds: [hero, rival], locationId: vault.data.location.id } });
  assert.equal(second.status, 201);
  const secondId = second.data.event.id;
  assert.deepEqual(second.data.event.dependsOn, [firstId]);
  assert.deepEqual(second.data.event.dependsOnTitles, ['The treaty is signed']);

  const later = await request(server, `/novels/${id}/timeline/events`, { method: 'POST', body: { title: 'The fleet returns', chapter: 3, order: 30, dependsOn: [secondId], locationId: harbour.data.location.id } });
  const laterId = later.data.event.id;

  const cycle = await request(server, `/novels/${id}/timeline/events/${firstId}`, { method: 'PATCH', body: { dependsOn: [laterId] } });
  assert.equal(cycle.status, 400, 'dependency loops are rejected at write time');

  const selfDependency = await request(server, `/novels/${id}/timeline/events/${firstId}/dependencies`, { method: 'POST', body: { dependsOn: [firstId] } });
  assert.equal(selfDependency.status, 400);

  const flashback = await request(server, `/novels/${id}/timeline/events`, { method: 'POST', body: { title: 'The drowning, remembered', chapter: 2, order: 5, type: 'Flashback', dependsOn: [firstId], characterIds: [hero], locationId: harbour.data.location.id } });
  assert.equal(flashback.status, 201);
  assert.equal(flashback.data.event.flashback, true);

  const board = await request(server, `/novels/${id}/timeline-board`);
  assert.equal(board.status, 200);
  assert.deepEqual(board.data.events.map(event => event.title), ['The drowning, remembered', 'The treaty is signed', 'The vault is opened', 'The fleet returns']);
  assert.ok(board.data.warnings.some(warning => warning.kind === 'flashback-without-period'), 'flashbacks should be anchored to a period');
  assert.equal(board.data.periods.find(item => item.id === periodId).eventCount, 2);

  const anchored = await request(server, `/novels/${id}/timeline/events/${flashback.data.event.id}`, { method: 'PATCH', body: { periodId } });
  assert.equal(anchored.status, 200);
  assert.ok(!anchored.data.board.warnings.some(warning => warning.kind === 'flashback-without-period'));

  // Order conflict detection: a dependency that happens later.
  const outOfOrder = await request(server, `/novels/${id}/timeline/events/${flashback.data.event.id}`, { method: 'PATCH', body: { dependsOn: [laterId] } });
  assert.equal(outOfOrder.status, 200);
  assert.ok(outOfOrder.data.board.warnings.some(warning => warning.kind === 'dependency-after'), 'a dependency on a later event is reported');
  await request(server, `/novels/${id}/timeline/events/${flashback.data.event.id}`, { method: 'PATCH', body: { dependsOn: [firstId] } });

  const alternate = await request(server, `/novels/${id}/timeline/timelines`, { method: 'POST', body: { name: 'What if the vault stayed sealed?', basedOn: 'main', branchChapter: 2 } });
  assert.equal(alternate.status, 201, JSON.stringify(alternate.data));
  const alternateId = alternate.data.timeline.id;
  const branchEvent = await request(server, `/novels/${id}/timeline/events`, { method: 'POST', body: { title: 'Ilse walks away', chapter: 3, order: 25, timelineId: alternateId, characterIds: [hero] } });
  assert.equal(branchEvent.status, 201);
  const alternateBoard = await request(server, `/novels/${id}/timeline-board?timeline=${alternateId}`);
  assert.equal(alternateBoard.data.events.length, 1);
  assert.equal(alternateBoard.data.events[0].timelineName, 'What if the vault stayed sealed?');
  const mainBoard = await request(server, `/novels/${id}/timeline-board`);
  assert.ok(mainBoard.data.events.every(event => event.timelineId !== alternateId));

  const mainDelete = await request(server, `/novels/${id}/timeline/timelines/main`, { method: 'DELETE' });
  assert.equal(mainDelete.status, 400);
  const alternateDelete = await request(server, `/novels/${id}/timeline/timelines/${alternateId}`, { method: 'DELETE' });
  assert.equal(alternateDelete.status, 200);
  assert.equal(alternateDelete.data.timelines.length, 1);
  assert.ok(!(await request(server, `/novels/${id}/timeline-board`)).data.events.some(event => event.timelineId === alternateId));

  await request(server, `/novels/${id}/timeline/periods/${periodId}`, { method: 'DELETE' });
  const afterPeriodDelete = await request(server, `/novels/${id}/timeline-board`);
  assert.ok(afterPeriodDelete.data.events.every(event => event.periodId === null), 'deleting a period clears it from events');

  const removedEvent = await request(server, `/novels/${id}/timeline/events/${laterId}`, { method: 'DELETE' });
  assert.equal(removedEvent.status, 200);
  assert.ok(!removedEvent.data.board.events.some(event => event.id === laterId));
});

/* -------------------------------------------------- continuity guardian */

test('continuity guardian finds seeded contradictions with chapter and context', { timeout: 120000 }, async () => {
  const server = await boot();
  const id = await story(server, null);
  const hero = await entity(server, id, { name: 'Speaker Ilse', type: 'Character' });
  const rival = await entity(server, id, { name: 'Guildmaster Orr', type: 'Character' });

  // Deliberate contradiction 1: two ages for the same character at chapter 1.
  await request(server, `/novels/${id}/entities/${hero}`, { method: 'PATCH', body: { profile: { age: '30', abilities: 'reading the tide; suturing wounds' } } });
  const aged = await request(server, `/novels/${id}/characters/${hero}/state`, { method: 'POST', body: { chapter: 1, state: { age: 44 } } });
  assert.equal(aged.status, 200);

  // Deliberate contradiction 2: the same character in two places in one chapter.
  const harbour = await request(server, `/novels/${id}/locations`, { method: 'POST', body: { name: 'Glass Harbour', kind: 'city' } });
  const vault = await request(server, `/novels/${id}/locations`, { method: 'POST', body: { name: 'The Drowned Vault', kind: 'secret', revealChapter: 9 } });
  await request(server, `/novels/${id}/timeline/events`, { method: 'POST', body: { title: 'Ilse holds the harbour', chapter: 2, order: 10, characterIds: [hero], locationId: harbour.data.location.id } });
  await request(server, `/novels/${id}/timeline/events`, { method: 'POST', body: { title: 'Ilse opens the vault', chapter: 2, order: 15, characterIds: [hero], locationId: vault.data.location.id } });

  // Deliberate contradiction 3: a forgotten ability.
  await request(server, `/novels/${id}/characters/${hero}/state`, { method: 'POST', body: { chapter: 2, state: { abilities: ['reading the tide'] } } });

  // Deliberate contradiction 4: overlapping relationship kinds.
  await request(server, `/novels/${id}/relationships`, { method: 'POST', body: { from: hero, to: rival, label: 'Allied with', kind: 'alliance', fromChapter: 1 } });
  await request(server, `/novels/${id}/relationships`, { method: 'POST', body: { from: hero, to: rival, label: 'Betrays', kind: 'betrayal', fromChapter: 2 } });

  // Deliberate contradiction 5: a world rule broken on the page.
  await request(server, `/novels/${id}/world-bible/entries`, { method: 'POST', body: { kind: 'magic', title: 'The Salt Oath', summary: 'Salt magic charges a memory for every promise broken.', forbidden: ['promise broken without a memory given'] } });
  await chapter(server, id, 2, 'The broken promise', 'She broke the promise broken without a memory given, and the salt went quiet.');
  await chapter(server, id, 3, 'The reckoning', 'The tide came in and nobody spoke of the price.');

  // Deliberate contradiction 6: a secret on the page before its chapter.
  await request(server, `/novels/${id}/secrets`, { method: 'POST', body: { title: 'The duke poisons the king', description: 'A slow poison in the salt glass.', plannedChapter: 8 } });
  await chapter(server, id, 4, 'Salt glass', 'The duke poisons the king at dinner while the court watches and says nothing.');

  // Deliberate contradiction 7: the same event twice, in two places.
  await request(server, `/novels/${id}/timeline/events`, { method: 'POST', body: { title: 'The harbour burns', chapter: 2, order: 40, locationId: harbour.data.location.id } });
  await request(server, `/novels/${id}/timeline/events`, { method: 'POST', body: { title: 'The harbour burns', chapter: 2, order: 45, locationId: vault.data.location.id } });

  const analysis = await request(server, `/novels/${id}/consistency`);
  assert.equal(analysis.status, 200, JSON.stringify(analysis.data));
  const issues = analysis.data.issues;
  const kinds = new Set(issues.map(issue => issue.kind));
  for (const kind of ['age-inconsistency', 'location-conflict', 'forgotten-ability', 'relationship-conflict', 'world-rule-violation', 'secret-known-early', 'duplicate-event']) {
    assert.ok(kinds.has(kind), `expected a ${kind} issue, saw ${[...kinds].join(', ')}`);
  }
  for (const issue of issues) {
    assert.ok(issue.title && issue.description, 'every issue explains itself');
    assert.ok(['critical', 'warning', 'suggestion'].includes(issue.severity));
    if (['world-rule-violation', 'secret-known-early'].includes(issue.kind)) {
      assert.ok(issue.chapter, `${issue.kind} must name the chapter it concerns`);
      assert.ok(issue.chapterId, `${issue.kind} must point at the chapter record`);
      assert.ok(issue.evidence.length, `${issue.kind} must quote its evidence`);
    }
  }
  const ruleIssue = issues.find(issue => issue.kind === 'world-rule-violation');
  assert.equal(ruleIssue.chapter, 2);
  assert.ok(ruleIssue.evidence.some(line => /promise broken without a memory given/i.test(line)));
  const secretIssue = issues.find(issue => issue.kind === 'secret-known-early');
  assert.equal(secretIssue.chapter, 4);
  const locationIssue = issues.find(issue => issue.kind === 'location-conflict');
  assert.equal(locationIssue.chapter, 2);
  assert.ok(locationIssue.entityIds.includes(hero));

  // Author decisions survive re-analysis.
  const resolved = await request(server, `/novels/${id}/consistency/${locationIssue.id}`, { method: 'PATCH', body: { status: 'ignored', note: 'The vault is a memory, not a place.' } });
  assert.equal(resolved.status, 200);
  const again = await request(server, `/novels/${id}/consistency`);
  assert.equal(again.data.issues.find(issue => issue.id === locationIssue.id).status, 'ignored');
});

test('timeline continuity is reported for cycles and order conflicts', { timeout: 90000 }, async () => {
  const server = await boot();
  const id = await story(server, null);
  const first = await request(server, `/novels/${id}/timeline/events`, { method: 'POST', body: { title: 'The first bell', chapter: 1, order: 10 } });
  const second = await request(server, `/novels/${id}/timeline/events`, { method: 'POST', body: { title: 'The last bell', chapter: 2, order: 20, dependsOn: [first.data.event.id] } });
  assert.equal(second.status, 201);
  const inverted = await request(server, `/novels/${id}/timeline/events/${first.data.event.id}`, { method: 'PATCH', body: { order: 30 } });
  assert.equal(inverted.status, 200);
  assert.ok(inverted.data.board.warnings.some(warning => warning.kind === 'dependency-after'));

  const analysis = await request(server, `/novels/${id}/consistency`);
  const timelineIssue = analysis.data.issues.find(issue => issue.kind === 'timeline-order');
  assert.ok(timelineIssue, 'the guardian reports the inverted dependency');
  assert.match(timelineIssue.description, /The first bell/);
  assert.match(timelineIssue.description, /The last bell/);
});

/* --------------------------------------------------------- retrieval */

test('retrieval ranks relevant world memory and gates secrets by chapter', { timeout: 120000 }, async () => {
  const server = await boot();
  const id = await story(server, null);
  await request(server, `/novels/${id}/world`, { method: 'PUT', body: { name: 'The Salt Republic', description: 'Seven harbour cities bound by a treaty nobody has read in full.', magic: 'Salt magic remembers promises.' } });
  await request(server, `/novels/${id}/world-bible/entries`, { method: 'POST', body: { kind: 'magic', title: 'The Salt Oath', summary: 'Salt magic remembers promises and charges a memory for a broken one.' } });
  await request(server, `/novels/${id}/world-bible/entries`, { method: 'POST', body: { kind: 'lore', title: 'The Tide Kings', summary: 'The drowned dynasty that founded the republic.' } });
  const hero = await entity(server, id, { name: 'Speaker Ilse', type: 'Character', role: 'Protagonist' });
  await request(server, `/novels/${id}/entities/${hero}`, { method: 'PATCH', body: { profile: { occupation: 'Seventh Speaker', goals: 'Read the treaty in full' } } });
  await entity(server, id, { name: 'A Tide Called Child', type: 'Plot thread' });
  await request(server, `/novels/${id}/secrets`, { method: 'POST', body: { title: 'The treaty was never signed', description: 'The founding document is a forgery kept in salt glass.', plannedChapter: 6 } });

  const c1 = await chapter(server, id, 1, 'The harbour', 'Ilse counted the boats and the salt.');
  await chapter(server, id, 3, 'The assembly', 'The speakers argued about the treaty and the tide.');
  await chapter(server, id, 6, 'The salt glass', 'The forgery came out of the glass.');

  const early = await request(server, `/novels/${id}/context/preview`, { method: 'POST', body: { chapterId: c1, query: 'salt Oath memory price broken promise', limit: 12 } });
  assert.equal(early.status, 200, JSON.stringify(early.data));
  assert.equal(early.data.chapter, 1);
  assert.equal(early.data.embedding, 'local-hash-256');
  assert.match(early.data.items[0].title, /Salt Oath|Salt Republic/, 'the most relevant world memory ranks first');
  assert.ok(early.data.items[0].reason.length > 0, 'every ranked item explains why it was included');
  assert.ok(early.data.items.some(item => item.kind === 'thread'), 'unresolved plot threads are retrieved');
  assert.ok(!early.data.items.some(item => item.kind === 'secret'), 'secrets planned for chapter 6 are not part of chapter 1');
  assert.ok(early.data.lines.length > 0);

  const hidden = await request(server, `/novels/${id}/context/preview`, { method: 'POST', body: { chapterId: c1, query: 'treaty forgery', includeHidden: true } });
  const hiddenSecret = hidden.data.items.find(item => item.kind === 'secret');
  assert.ok(hiddenSecret, 'the author-only preview can see hidden material');
  assert.equal(hiddenSecret.hidden, true);
  assert.match(hiddenSecret.reason, /hidden secret/);

  const chapterSix = await request(server, `/novels/${id}/context/preview`, { method: 'POST', body: { chapterId: 'ch-missing', query: 'treaty' } });
  assert.equal(chapterSix.status, 404);

  const anonymous = await request(server, `/context/vector/status`);
  assert.equal(anonymous.status, 200);
  assert.equal(anonymous.data.model, 'local-hash-256');
  assert.equal(anonymous.data.available, false);
  assert.equal(anonymous.data.reason, 'json-store', 'the JSON store keeps retrieval in process');

  const setup = await request(server, '/context/vector/setup', { method: 'POST', body: {} });
  assert.ok([400, 403, 409].includes(setup.status), `vector setup must fail safely on a JSON store, got ${setup.status}`);
});

/* --------------------------------------------------------- isolation */

test('world, timeline, bible and retrieval are isolated per account', { timeout: 120000 }, async () => {
  const server = await boot({ accounts: true });
  const owner = await register(server, 'Owner', 'owner@example.com');
  const intruder = await register(server, 'Intruder', 'intruder@example.com');
  assert.ok(owner.cookie && intruder.cookie);

  const id = await story(server, owner.cookie);
  await request(server, `/novels/${id}/world`, { cookie: owner.cookie, method: 'PUT', body: { name: 'The Salt Republic', magic: 'Salt magic remembers promises.' } });
  await request(server, `/novels/${id}/locations`, { cookie: owner.cookie, method: 'POST', body: { name: 'Glass Harbour', kind: 'city' } });
  await request(server, `/novels/${id}/timeline/events`, { cookie: owner.cookie, method: 'POST', body: { title: 'The treaty is signed', chapter: 1 } });
  await request(server, `/novels/${id}/world-bible/entries`, { cookie: owner.cookie, method: 'POST', body: { kind: 'rule', title: 'No debt is forgiven' } });

  for (const url of [`/novels/${id}/world`, `/novels/${id}/locations`, `/novels/${id}/world-bible`, `/novels/${id}/timeline-board`, `/novels/${id}/timeline/periods`, `/novels/${id}/timeline/timelines`]) {
    const denied = await request(server, url, { cookie: intruder.cookie });
    assert.ok([401, 403, 404].includes(denied.status), `${url} must not leak across accounts (got ${denied.status})`);
  }
  const deniedWrite = await request(server, `/novels/${id}/world`, { cookie: intruder.cookie, method: 'PUT', body: { name: 'Mine now' } });
  assert.ok([401, 403, 404].includes(deniedWrite.status));
  const deniedEvent = await request(server, `/novels/${id}/timeline/events`, { cookie: intruder.cookie, method: 'POST', body: { title: 'Intruder event', chapter: 1 } });
  assert.ok([401, 403, 404].includes(deniedEvent.status));
  const deniedPreview = await request(server, `/novels/${id}/context/preview`, { cookie: intruder.cookie, method: 'POST', body: { query: 'salt' } });
  assert.ok([401, 403, 404].includes(deniedPreview.status));

  const stillThere = await request(server, `/novels/${id}/world`, { cookie: owner.cookie });
  assert.equal(stillThere.status, 200);
  assert.equal(stillThere.data.world.name, 'The Salt Republic');
});
