/*
 * Phase 3 verification: character consistency lock (snapshot + drift
 * verification), manga→animatic plan building, collaborative rooms
 * (roles, presence, comments, suggestion accept applying to the chapter),
 * spoiler-safe reading companion (boundary enforced by construction),
 * community collections/follows/feed/rating summary, and monetisation
 * staying disabled without provider + legal confirmation.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const servers = [];
async function start(extra = {}, preseed = null) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inkverse-phase3-'));
  const dataFile = path.join(directory, 'store.json');
  if (preseed) fs.writeFileSync(dataFile, JSON.stringify(preseed));
  const port = await new Promise(resolve => { const p = net.createServer(); p.listen(0, '127.0.0.1', () => { const n = p.address().port; p.close(() => resolve(n)); }); });
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production', INKVERSE_DATA_FILE: dataFile, INKVERSE_AUTH_MODE: 'accounts', INKVERSE_API_TOKEN: '', INKVERSE_PROJECT_TOKENS: '', INKVERSE_PAYMENTS_PROVIDER: '', INKVERSE_LEGAL_TAX_CONFIRMED: '', OPENAI_API_KEY: '', INKVERSE_TEXT_PROVIDER: 'local', INKVERSE_JOBS: 'off', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', c => logs += c); child.stderr.on('data', c => logs += c);
  await new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error(logs)), 30000); child.stdout.on('data', c => { if (c.toString().includes('Inkverse AI is ready')) { clearTimeout(t); resolve(); } }); });
  const server = { base: `http://127.0.0.1:${port}/api`, child };
  servers.push(server);
  return server;
}
async function request(server, url, { method = 'GET', cookie, body } = {}) {
  const response = await fetch(`${server.base}${url}`, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  const setCookie = response.headers.get('set-cookie');
  return { status: response.status, data, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}
const register = async (server, name, email) => (await request(server, '/account/register', { method: 'POST', body: { name, email, password: 'a-secure-password', role: 'both' } })).cookie;
const makeNovel = async (server, cookie, title) => {
  const created = await request(server, '/novels', { method: 'POST', cookie, body: { title, genre: 'Fantasy' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  return created.data.id;
};
const addChapter = async (server, cookie, novelId, title, number, content) => {
  const res = await request(server, `/novels/${novelId}/chapters`, { method: 'POST', cookie, body: { title, number, content, status: 'Draft' } });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.data.chapters.at(-1);
};
const addEntity = async (server, cookie, novelId, body) => {
  const res = await request(server, `/novels/${novelId}/entities`, { method: 'POST', cookie, body });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.data.entities.at(-1);
};
const getStory = async (server, cookie, novelId) => {
  const res = await request(server, `/novels/${novelId}`, { cookie });
  assert.equal(res.status, 200, JSON.stringify(res.data).slice(0, 300));
  return res.data.data || res.data;
};
test.after(async () => { for (const s of servers) s.child?.kill?.('SIGTERM'); });

test('lock colour-word derivation uses appearance text, then design colours', async () => {
  const { __lockHelpers } = await import('../server/consistency-lock.js');
  const fromText = __lockHelpers.deriveColorWords('Tall with black hair and striking green eyes.', null);
  assert.equal(fromText.hair, 'black');
  assert.equal(fromText.eyes, 'green');
  const fromDesign = __lockHelpers.deriveColorWords('', { hairColor: '#1c1c22', eyeColor: '#33506b' });
  assert.equal(fromDesign.hair, 'black');
  assert.equal(fromDesign.eyes, 'blue');
});

test('consistency lock: snapshot, design drift, text drift, isolation', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-lock@example.com');
  const bob = await register(server, 'Bob', 'bob-lock@example.com');
  const novel = await makeNovel(server, alice, 'Lock Story');
  const mira = await addEntity(server, alice, novel, {
    name: 'Mira Vale', type: 'Character', description: 'Cartographer.',
  });
  const miraProfile = await request(server, `/novels/${novel}/entities/${mira.id}`, { method: 'PATCH', cookie: alice, body: { profile: { hair: 'Short black hair', eyes: 'Grey eyes', clothing: 'Weather-stained coat', height: '168 cm' } } });
  assert.equal(miraProfile.status, 200, JSON.stringify(miraProfile.data));
  const chapter = await addChapter(server, alice, novel, 'The Map Room', 1, 'Mira unrolled the chart. Her red hair fell across the ink as she leaned in, grey-eyed and tired.');

  const before = await request(server, `/novels/${novel}/character-locks/${mira.id}`, { cookie: alice });
  assert.equal(before.data.lock, null);
  assert.equal(before.data.defaults.colorWords.hair, 'black');

  const locked = await request(server, `/novels/${novel}/character-locks/${mira.id}`, { method: 'PUT', cookie: alice, body: { outfitLocked: true, notes: 'Canonical look for arc one.' } });
  assert.equal(locked.status, 200, JSON.stringify(locked.data));
  assert.equal(locked.data.lock.snapshot.colorWords.hair, 'black');
  assert.equal(locked.data.lock.snapshot.colorWords.eyes, 'grey');

  // Drift the design: hair colour change after locking.
  const savedDesign = await request(server, `/novels/${novel}/characters/${mira.id}/design`, { method: 'PUT', cookie: alice, body: { hairColor: '#a03c28', hairStyle: 'long' } });
  assert.equal(savedDesign.status, 200, JSON.stringify(savedDesign.data));

  const verified = await request(server, `/novels/${novel}/character-locks/${mira.id}/verify`, { method: 'POST', cookie: alice, body: { chapterId: chapter.id } });
  assert.equal(verified.status, 200, JSON.stringify(verified.data));
  const kinds = verified.data.verification.findings.map(f => f.kind);
  assert.ok(kinds.includes('design-drift'), JSON.stringify(kinds));
  assert.ok(kinds.includes('text-drift'), JSON.stringify(kinds));
  assert.ok(verified.data.verification.summary.warnings >= 2);
  // Verification never edits the manuscript.
  const storyNow = await getStory(server, alice, novel);
  const chNow = storyNow.chapters.find(c => c.id === chapter.id);
  assert.match(chNow.content, /red hair/);

  // Another user cannot even see the lock list for this project.
  assert.equal((await request(server, `/novels/${novel}/character-locks`, { cookie: bob })).status, 404);
});

test('consistency lock: manga panel appearance drift is flagged (seeded project)', async () => {
  const preseed = {
    schemaVersion: 7,
    accounts: [], sessions: [], passwordResets: [], emailVerifications: [], files: [], journals: [], reading: [], community: [], notifications: [], collections: [], companion: {},
    novels: [{
      id: 'novel-lock-seed', title: 'Seeded Lock Story', genre: 'Fantasy', description: '', cover: '', ownerId: null,
      mainBranchId: 'branch-main', activeBranchId: 'branch-main', updated: new Date().toISOString(),
      branches: [{
        id: 'branch-main', name: 'Main storyline', description: '', forkChapter: 0, status: 'Canon', created: new Date().toISOString(), consequences: [],
        data: {
          entities: [{ id: 'char-mira', type: 'Character', name: 'Mira Vale', role: '', description: 'Cartographer.', profile: { appearance: 'Short black hair and grey eyes.' } }],
          relationships: [], secrets: [], chapters: [], timeline: [], chats: {}, notes: [], memory: [], dismissedConflicts: [], assets: [],
          mangaProjects: [{
            id: 'manga-1', title: 'Seeded storyboard', style: 'Japanese manga', layout: 'page', chapterId: null, chapterNumber: 1, sceneId: null,
            created: new Date().toISOString(), updated: new Date().toISOString(), consistencyRefs: [],
            panels: [
              { id: 'panel-1', order: 1, characters: [{ id: 'char-mira', name: 'Mira Vale', appearance: 'short black hair, grey eyes, weather-stained coat' }], speech: [], image: '' },
              { id: 'panel-2', order: 2, characters: [{ id: 'char-mira', name: 'Mira Vale', appearance: 'long golden curls cascading over embroidered gown, violet eyes' }], speech: [], image: '' },
            ],
          }],
        },
      }],
      publication: { visibility: 'private', chapters: {}, warnings: [] },
      memories: [], consistencyIssues: [], plotVersions: [], worlds3d: [], scenes3d: [], characterDesigns: [], characterLocks: [], rooms: [],
    }],
  };
  const server = await start({ INKVERSE_AUTH_MODE: 'local' }, preseed);
  const locked = await request(server, '/novels/novel-lock-seed/character-locks/char-mira', { method: 'PUT', body: { outfitLocked: false } });
  assert.equal(locked.status, 200, JSON.stringify(locked.data));
  const verified = await request(server, '/novels/novel-lock-seed/character-locks/char-mira/verify', { method: 'POST', body: { mangaProjectId: 'manga-1' } });
  assert.equal(verified.status, 200, JSON.stringify(verified.data));
  const drift = verified.data.verification.findings.find(f => f.kind === 'manga-drift');
  assert.ok(drift, JSON.stringify(verified.data.verification.findings));
  assert.equal(drift.severity, 'warning');
});

test('animatic: plan times panels from speech and inherits the scene transition', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-animatic@example.com');
  const novel = await makeNovel(server, alice, 'Animatic Story');
  const kael = await addEntity(server, alice, novel, { name: 'Kael Voss', type: 'Character', description: 'Ferryman.' });
  const chapter = await addChapter(server, alice, novel, 'Departure', 1,
    'Kael Voss stood at the prow. "We leave at dawn," Kael said, and the crew nodded slowly in the grey morning light.\n\n'
    + '"Then we had best eat quickly," Mira replied, passing bread. The ferry bell rang twice over the black water.\n\n'
    + 'By the time the sun cleared the ridge, Silverpine was already a pale smudge behind them and the river widened into open country.');

  const projectRes = await request(server, `/novels/${novel}/manga/storyboard`, { method: 'POST', cookie: alice, body: { chapterId: chapter.id, maxPanels: 6 } });
  assert.equal(projectRes.status, 201, JSON.stringify(projectRes.data));
  const project = projectRes.data.project;

  const planRes = await request(server, `/novels/${novel}/animatic/${project.id}`, { cookie: alice });
  assert.equal(planRes.status, 200, JSON.stringify(planRes.data));
  const plan = planRes.data.plan;
  assert.equal(plan.kind, 'animatic-plan');
  assert.ok(plan.steps.length >= 1);
  assert.ok(plan.totalDuration > 0);
  const withSpeech = plan.steps.find(s => s.dialogue.length > 0);
  assert.ok(withSpeech, `expected dialogue cues: ${JSON.stringify(plan.steps.map(s => s.dialogue.length))}`);
  assert.ok(withSpeech.duration >= 2.6);
  // No 3D scene is linked to this storyboard, so the settings default applies.
  assert.equal(plan.linkedScene, null);
  if (plan.steps.length > 1) assert.equal(plan.steps[1].transitionIn, 'fade');
  assert.ok(plan.steps.every(s => s.motion && s.motion.from && s.motion.to));
  assert.match(plan.honesty, /Not full animation/);

  const settingsRes = await request(server, `/novels/${novel}/animatic/settings`, { method: 'PATCH', cookie: alice, body: { defaultTransition: 'dissolve', musicLabel: 'Work tape — harbour ambient' } });
  assert.equal(settingsRes.data.settings.defaultTransition, 'dissolve');
  const plan2 = await request(server, `/novels/${novel}/animatic/${project.id}`, { cookie: alice });
  assert.equal(plan2.data.plan.music.label, 'Work tape — harbour ambient');
});

test('rooms: roles gate suggestions, accept applies to the chapter, outsiders get 404', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-room@example.com');
  const bob = await register(server, 'Bob', 'bob-room@example.com');
  const carol = await register(server, 'Carol', 'carol-room@example.com');
  const dave = await register(server, 'Dave', 'dave-room@example.com');
  const novel = await makeNovel(server, alice, 'Room Story');
  const chapter = await addChapter(server, alice, novel, 'The Crossing', 1, 'The ferry crossed the black water slowly. Kael watched the far shore.');

  const created = await request(server, '/rooms', { method: 'POST', cookie: alice, body: { novelId: novel, name: 'Crossing room', chapterId: chapter.id } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const roomId = created.data.room.id;
  assert.equal(created.data.room.members[0].role, 'owner');

  // Non-member cannot see the room at all.
  assert.equal((await request(server, `/rooms/${roomId}`, { cookie: dave })).status, 404);

  const inviteBob = await request(server, `/rooms/${roomId}/invites`, { method: 'POST', cookie: alice, body: { email: 'bob-room@example.com', role: 'editor' } });
  assert.equal(inviteBob.status, 201, JSON.stringify(inviteBob.data));
  assert.ok(inviteBob.data.token, 'invite returns a one-time token');
  // Not a member until the token is accepted by the invited account.
  assert.equal((await request(server, `/rooms/${roomId}`, { cookie: bob })).status, 404);
  const acceptBob = await request(server, `/rooms/${roomId}/invites/accept`, { method: 'POST', cookie: bob, body: { token: inviteBob.data.token } });
  assert.equal(acceptBob.status, 200, JSON.stringify(acceptBob.data));
  assert.equal(acceptBob.data.member.role, 'editor');
  const inviteCarol = await request(server, `/rooms/${roomId}/invites`, { method: 'POST', cookie: alice, body: { email: 'carol-room@example.com', role: 'viewer' } });
  assert.equal(inviteCarol.status, 201);
  const acceptCarol = await request(server, `/rooms/${roomId}/invites/accept`, { method: 'POST', cookie: carol, body: { token: inviteCarol.data.token } });
  assert.equal(acceptCarol.status, 200, JSON.stringify(acceptCarol.data));

  // Presence heartbeat.
  const presence = await request(server, `/rooms/${roomId}/presence`, { method: 'POST', cookie: bob, body: { chapterId: chapter.id, cursorStart: 12 } });
  assert.equal(presence.status, 200, JSON.stringify(presence.data));
  assert.ok(presence.data.present.some(p => p.userId && p.chapterId === chapter.id));

  // Viewer can comment but cannot propose a suggestion.
  const carolComment = await request(server, `/rooms/${roomId}/comments`, { method: 'POST', cookie: carol, body: { text: 'This shore description sings.', chapterId: chapter.id } });
  assert.equal(carolComment.status, 201, JSON.stringify(carolComment.data));
  const carolSuggest = await request(server, `/rooms/${roomId}/suggestions`, { method: 'POST', cookie: carol, body: { chapterId: chapter.id, originalText: 'slowly', suggestedText: 'reluctantly' } });
  assert.equal(carolSuggest.status, 403);

  // Editor proposes; viewer cannot accept; editor accepts → chapter updated with version snapshot.
  const suggestion = await request(server, `/rooms/${roomId}/suggestions`, { method: 'POST', cookie: bob, body: { chapterId: chapter.id, originalText: 'crossed the black water slowly', suggestedText: 'crossed the black water reluctantly' } });
  assert.equal(suggestion.status, 201, JSON.stringify(suggestion.data));
  const suggestionId = suggestion.data.suggestion.id;

  const carolAccept = await request(server, `/rooms/${roomId}/suggestions/${suggestionId}`, { method: 'PATCH', cookie: carol, body: { status: 'accepted' } });
  assert.equal(carolAccept.status, 403);

  const accepted = await request(server, `/rooms/${roomId}/suggestions/${suggestionId}`, { method: 'PATCH', cookie: bob, body: { status: 'accepted' } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  assert.equal(accepted.data.suggestion.status, 'accepted');

  const storyNow = await getStory(server, alice, novel);
  const chNow = storyNow.chapters.find(c => c.id === chapter.id);
  assert.match(chNow.content, /reluctantly/);
  assert.ok((chNow.versions || []).length >= 1, 'accepting a suggestion snapshots the previous chapter version');

  // Double-decide is a conflict, and a stale original text cannot apply.
  const again = await request(server, `/rooms/${roomId}/suggestions/${suggestionId}`, { method: 'PATCH', cookie: alice, body: { status: 'rejected' } });
  assert.equal(again.status, 409);
  const stale = await request(server, `/rooms/${roomId}/suggestions`, { method: 'POST', cookie: bob, body: { chapterId: chapter.id, originalText: 'this phrase is not in the chapter', suggestedText: 'replacement' } });
  const staleAccept = await request(server, `/rooms/${roomId}/suggestions/${stale.data.suggestion.id}`, { method: 'PATCH', cookie: alice, body: { status: 'accepted' } });
  assert.equal(staleAccept.status, 409);
});

test('companion: answers never cross the reading boundary', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-companion@example.com');
  const bob = await register(server, 'Bob', 'bob-companion@example.com');
  const novel = await makeNovel(server, alice, 'Boundary Story');
  const ch1 = await addChapter(server, alice, novel, 'The Archivist', 1, 'Old Tomas kept the harbour records in a cedar chest. Ships came and went with the tide.');
  const ch2 = await addChapter(server, alice, novel, 'The Ferryman', 2, 'Kael rowed passengers across the strait each morning, listening for gulls.');
  const ch3 = await addChapter(server, alice, novel, 'The Chapel', 3, 'At dusk the archivist hid the silver key beneath the chapel floor stones, where no one would look.');
  const published = {};
  for (const c of [ch1, ch2, ch3]) published[c.id] = { published: true };
  const pub = await request(server, `/novels/${novel}/publication`, { method: 'PATCH', cookie: alice, body: { visibility: 'public', chapters: published } });
  assert.equal(pub.status, 200, JSON.stringify(pub.data));

  // Before any progress: no answers at all.
  const early = await request(server, `/reader/${novel}/companion/questions`, { method: 'POST', cookie: bob, body: { text: 'Where did the archivist hide the silver key?' } });
  assert.equal(early.status, 201, JSON.stringify(early.data));
  assert.equal(early.data.question.answer.sentences.length, 0);
  assert.match(early.data.question.answer.note, /not reached|read a little/i);

  // Progress to chapter 1 only: the chapter-3 secret must not leak.
  const prog = await request(server, `/reader/${novel}/companion/progress`, { method: 'PUT', cookie: bob, body: { chapterId: ch1.id } });
  assert.equal(prog.status, 200, JSON.stringify(prog.data));
  assert.equal(prog.data.boundary.chapterNumber, 1);
  const answer1 = await request(server, `/reader/${novel}/companion/questions`, { method: 'POST', cookie: bob, body: { text: 'Where did the archivist hide the silver key?' } });
  const joined1 = answer1.data.question.answer.sentences.map(s => s.sentence).join(' ');
  assert.doesNotMatch(joined1, /silver key|chapel floor/i, `spoiler leak: ${joined1}`);

  // Advance to chapter 3: now the answer may cite it.
  await request(server, `/reader/${novel}/companion/progress`, { method: 'PUT', cookie: bob, body: { chapterId: ch3.id } });
  const answer2 = await request(server, `/reader/${novel}/companion/questions`, { method: 'POST', cookie: bob, body: { text: 'Where did the archivist hide the silver key?' } });
  const joined2 = answer2.data.question.answer.sentences.map(s => s.sentence).join(' ');
  assert.match(joined2, /silver key/i);

  // Marks/highlights are per-reader: Alice starts empty.
  await request(server, `/reader/${novel}/companion/marks`, { method: 'POST', cookie: bob, body: { chapterId: ch2.id, label: 'Ferryman intro' } });
  const bobState = await request(server, `/reader/${novel}/companion`, { cookie: bob });
  assert.equal(bobState.data.marks.length, 1);
  const aliceState = await request(server, `/reader/${novel}/companion`, { cookie: alice });
  assert.equal(aliceState.data.marks.length, 0);
});

test('community: rating summary, collections, follow feed', async () => {
  const server = await start();
  const alice = await register(server, 'Alice', 'alice-community@example.com');
  const bob = await register(server, 'Bob', 'bob-community@example.com');
  const carol = await register(server, 'Carol', 'carol-community@example.com');
  const novel = await makeNovel(server, alice, 'Community Story');
  const ch1 = await addChapter(server, alice, novel, 'One', 1, 'A beginning.');
  await request(server, `/novels/${novel}/publication`, { method: 'PATCH', cookie: alice, body: { visibility: 'public', chapters: { [ch1.id]: { published: true } } } });
  const privateNovel = await makeNovel(server, alice, 'Private Draft');

  // Rating via the existing community endpoint; summary is public.
  const rated = await request(server, `/reader/${novel}/community`, { method: 'POST', cookie: bob, body: { type: 'rating', rating: 5 } });
  assert.equal(rated.status, 200, JSON.stringify(rated.data));
  await request(server, `/reader/${novel}/community`, { method: 'POST', cookie: carol, body: { type: 'rating', rating: 3 } });
  const summaryRes = await request(server, `/reader/${novel}/rating-summary`, {});
  assert.equal(summaryRes.status, 200, JSON.stringify(summaryRes.data));
  assert.equal(summaryRes.data.count, 2);
  assert.equal(summaryRes.data.average, 4);
  assert.equal(summaryRes.data.distribution[5], 1);
  const mineRes = await request(server, `/reader/${novel}/rating-summary`, { cookie: bob });
  assert.equal(mineRes.data.mine, 5);

  // Collections: public stories only.
  const coll = await request(server, '/collections', { method: 'POST', cookie: bob, body: { name: 'Weekend reads' } });
  assert.equal(coll.status, 201, JSON.stringify(coll.data));
  const collId = coll.data.collection.id;
  const addOk = await request(server, `/collections/${collId}/items`, { method: 'POST', cookie: bob, body: { novelId: novel } });
  assert.equal(addOk.status, 200);
  assert.equal(addOk.data.collection.stories.length, 1);
  const addBad = await request(server, `/collections/${collId}/items`, { method: 'POST', cookie: bob, body: { novelId: privateNovel } });
  assert.equal(addBad.status, 404);

  // Feed: following Alice surfaces her novel; a non-follower gets suggestions.
  await request(server, `/reader/${novel}/community`, { method: 'POST', cookie: bob, body: { type: 'follow' } });
  const bobFeed = await request(server, '/community/feed', { cookie: bob });
  assert.equal(bobFeed.data.following, 1);
  assert.ok(bobFeed.data.feed.some(f => f.id === novel));
  const carolFeed = await request(server, '/community/feed', { cookie: carol });
  assert.equal(carolFeed.data.following, 0);
  assert.ok(carolFeed.data.suggestions.length >= 1);
});

test('monetisation: disabled without provider + legal confirmation; sandbox works; cards rejected', async () => {
  const { monetizationStatus } = await import('../server/monetization.js');
  const off = monetizationStatus({ INKVERSE_PAYMENTS_PROVIDER: '', INKVERSE_LEGAL_TAX_CONFIRMED: '' });
  assert.equal(off.enabled, false);
  assert.ok(off.blockers.length >= 2);
  const sandboxReady = monetizationStatus({ INKVERSE_PAYMENTS_PROVIDER: 'sandbox', INKVERSE_LEGAL_TAX_CONFIRMED: '1' });
  assert.equal(sandboxReady.ready, true);
  assert.equal(sandboxReady.mode, 'sandbox');

  const server = await start();
  const alice = await register(server, 'Alice', 'alice-pay@example.com');
  const novel = await makeNovel(server, alice, 'Support My Story');
  const status = await request(server, '/monetization/status', { cookie: alice });
  assert.equal(status.data.status.enabled, false);
  const blocked = await request(server, `/novels/${novel}/monetization/settings`, { method: 'PATCH', cookie: alice, body: { supportIntent: true } });
  assert.equal(blocked.status, 400);
  const intent = await request(server, `/novels/${novel}/monetization/settings`, { method: 'PATCH', cookie: alice, body: { supportIntent: false, message: 'Coming soon' } });
  assert.equal(intent.status, 200, JSON.stringify(intent.data));
  const checkout = await request(server, `/novels/${novel}/monetization/checkout-intent`, { method: 'POST', cookie: alice, body: { amountCents: 500 } });
  assert.equal(checkout.status, 403);

  // Sandbox-ready deployment: intent can be stored, sandbox checkout works, card fields are rejected outright.
  const sandboxServer = await start({ INKVERSE_PAYMENTS_PROVIDER: 'sandbox', INKVERSE_LEGAL_TAX_CONFIRMED: '1' });
  const sAlice = await register(sandboxServer, 'Alice', 'alice-pay-sandbox@example.com');
  const sNovel = await makeNovel(sandboxServer, sAlice, 'Sandbox Story');
  const sBlockedEarly = await request(sandboxServer, `/novels/${sNovel}/monetization/checkout-intent`, { method: 'POST', cookie: sAlice, body: { amountCents: 500 } });
  assert.equal(sBlockedEarly.status, 403, 'support intent not yet enabled');
  const sIntent = await request(sandboxServer, `/novels/${sNovel}/monetization/settings`, { method: 'PATCH', cookie: sAlice, body: { supportIntent: true, message: 'Support the ferry tale!' } });
  assert.equal(sIntent.status, 200, JSON.stringify(sIntent.data));
  const sCheckout = await request(sandboxServer, `/novels/${sNovel}/monetization/checkout-intent`, { method: 'POST', cookie: sAlice, body: { amountCents: 500 } });
  assert.equal(sCheckout.status, 200, JSON.stringify(sCheckout.data));
  assert.equal(sCheckout.data.mode, 'sandbox');
  const cardAttempt = await request(sandboxServer, `/novels/${sNovel}/monetization/checkout-intent`, { method: 'POST', cookie: sAlice, body: { amountCents: 500, cardNumber: '4111111111111111' } });
  assert.equal(cardAttempt.status, 400, 'raw card fields must be rejected, never stored');
});

test('animatic plan builder: linked 3D scene transition wins over the settings default', async () => {
  const { buildAnimaticPlan } = await import('../server/animatic.js');
  const project = {
    id: 'p1', title: 'Unit storyboard', layout: 'page', style: 'Japanese manga', sceneId: 'scene-1',
    panels: [
      { id: 'panel-1', order: 1, camera: 'Close-up', image: '', description: 'Opening', characters: [], speech: [{ speaker: 'Kael', text: 'We leave at dawn.' }] },
      { id: 'panel-2', order: 2, camera: 'Wide shot', image: '', description: 'River', characters: [], speech: [] },
    ],
  };
  const plan = buildAnimaticPlan(project, { defaultTransition: 'fade', musicLabel: '' }, { id: 'scene-1', name: 'Staging', transition: 'wipe' });
  assert.equal(plan.steps[0].transitionIn, 'cut');
  assert.equal(plan.steps[1].transitionIn, 'wipe');
  assert.equal(plan.steps[0].motion.type, 'zoom-in');
  assert.equal(plan.steps[1].motion.type, 'zoom-out');
  assert.ok(plan.steps[0].dialogue[0].end > plan.steps[0].dialogue[0].start);
  const unlinked = buildAnimaticPlan(project, { defaultTransition: 'dissolve', musicLabel: '' }, null);
  assert.equal(unlinked.steps[1].transitionIn, 'dissolve');
});
