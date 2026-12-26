import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSeed, makeNovel } from '../server/seed.js';
import { detectConflicts, suggestConnections, generateNarrative, characterReply, forkData, branchConsequences } from '../server/engine.js';

process.env.OPENAI_API_KEY = '';
const data = () => makeSeed().branches[0].data;

test('seed has connected entities and suggestions stay unapproved', () => {
  const story = makeSeed();
  const d = story.branches[0].data;
  assert.equal(d.entities.length, 12);
  assert.equal(d.relationships.filter(r => r.status === 'approved').length, 16);
  assert.equal(d.relationships.filter(r => r.status === 'suggested').length, 3);
  for (const r of d.relationships) { assert.ok(d.entities.some(e => e.id === r.from)); assert.ok(d.entities.some(e => e.id === r.to)); }
});

test('conflict detection catches knowledge, timeline, and world-rule issues', () => {
  const issues = detectConflicts(data());
  assert.ok(issues.some(i => i.type === 'Knowledge' && i.characterId === 'lyra'));
  assert.ok(issues.some(i => i.type === 'Timeline'));
  assert.ok(issues.some(i => i.type === 'World rule'));
});

test('narrative generation retrieves story context and requires approval', async () => {
  const d = data();
  const before = JSON.stringify(d);
  const result = await generateNarrative(d, { prompt: 'Kael and Lyra enter the citadel and discover a hidden door.', style: 'Dark fantasy', controls: { dialogueDensity: 75 } });
  assert.equal(result.stages.length, 8);
  assert.ok(result.analysis.characters.includes('Kael Voss'));
  assert.ok(result.analysis.characters.includes('Lyra Ashford'));
  assert.ok(result.plan.knowledgeBoundaries.length > 0);
  assert.ok(result.draft.includes('Kael'));
  assert.ok(result.draft.includes('Lyra'));
  assert.equal(result.checks.length, 4);
  assert.equal(JSON.stringify(d), before);
});

test('character replies are exploratory and do not mutate canonical data', async () => {
  const d = data();
  const before = JSON.stringify(d);
  const reply = await characterReply(d, 'lyra', 'What do you know about the crown?', 'In Character');
  assert.equal(reply.role, 'character');
  assert.equal(reply.canon, false);
  assert.equal(reply.saved, false);
  assert.ok(reply.text.includes('suspect'));
  assert.equal(JSON.stringify(d), before);
});

test('branches fork data without mutating the original', () => {
  const d = data();
  const fork = forkData(d, 3);
  assert.equal(fork.chapters.length, 3);
  assert.equal(d.chapters.length, 4);
  fork.entities.find(e => e.id === 'kael').state.confidence = 1;
  assert.notEqual(d.entities.find(e => e.id === 'kael').state.confidence, 1);
  assert.deepEqual(fork.chats, {});
});

test('suggestions are generated as suggestions and avoid duplicates', () => {
  const d = data();
  const suggestions = suggestConnections(d);
  assert.ok(suggestions.length > 0);
  assert.ok(suggestions.every(s => s.status === 'suggested'));
  for (const s of suggestions) assert.ok(!d.relationships.some(r => r.from === s.from && r.to === s.to && r.label === s.label));
});

test('new novels start with an empty structured graph', () => {
  const novel = makeNovel('Test story', 'Mystery');
  assert.equal(novel.branches.length, 1);
  assert.deepEqual(novel.branches[0].data.entities, []);
  assert.deepEqual(novel.branches[0].data.relationships, []);
  assert.equal(novel.mainBranchId, 'main');
});

test('generic secrets detect exact-title knowledge leaks', () => {
  const d = data();
  d.secrets.push({ id: 'generic', title: 'The door is trapped?', knowledge: { lyra: 'Does not know' }, revealedAt: {} });
  d.chapters = [{ id: 'draft', number: 5, content: 'Lyra said, “The door is trapped?”' }];
  assert.ok(detectConflicts(d).some(i => i.secretId === 'generic'));
});

test('branch consequences reflect the what-if premise', () => {
  const d = data();
  assert.ok(branchConsequences(d, 'Kael arrives too late').join(' ').includes('after'));
  assert.ok(branchConsequences(d, 'Kael refuses to help').join(' ').includes('Trust'));
});
