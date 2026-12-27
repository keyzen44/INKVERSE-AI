/**
 * Phase 3 — Character Lab.
 *
 * Server side of advanced character creation and management:
 *
 *   GET    /api/novels/:id/characters/:characterId/lab   full lab document
 *   PUT    /api/novels/:id/characters/:characterId/lab/identity
 *   POST   /api/novels/:id/characters/:characterId/lab/psychology/generate
 *   PUT    /api/novels/:id/characters/:characterId/lab/psychology
 *   POST   /api/novels/:id/characters/:characterId/lab/simulate
 *   PUT    /api/novels/:id/characters/:characterId/lab/visual
 *   GET    /api/novels/:id/vault                         secret vault (author only)
 *   POST   /api/novels/:id/vault
 *   PATCH  /api/novels/:id/vault/:secretId
 *   DELETE /api/novels/:id/vault/:secretId
 *   GET    /api/novels/:id/relationship-graph?chapter=    evolving relationship graph
 *   POST   /api/novels/:id/relationships/:relationshipId/evolve
 *
 * Design rules enforced here:
 *   • Manual editing never needs a model. Psychology generation, simulation and
 *     portrait prompts all work offline with deterministic, field-derived text.
 *   • Generated psychology is a draft the author edits key by key.
 *   • Vault data is author-only. It is never copied into public reader
 *     payloads, public characters or exported reader documents.
 *   • Relationship kinds evolve along the story timeline instead of being
 *     rewritten, so the graph at chapter 3 and chapter 30 both remain true.
 */
import crypto from 'node:crypto';
import { providerChat, textProviderConfig } from './providers.js';
import { CHARACTER_SECRET_KINDS, RELATIONSHIP_KINDS as SEED_RELATIONSHIP_KINDS } from './seed.js';
import { fail } from './security.js';
import { validateRequest } from './validation.js';
import { extractJson } from './writing-studio.js';

const makeRoute = store => fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);

/* ------------------------------------------------------------- constants */

export const IDENTITY_FIELDS = [
  { key: 'age', label: 'Age', max: 80, hint: 'A number, a range, or “ageless”.' },
  { key: 'species', label: 'Species', max: 120 },
  { key: 'gender', label: 'Gender', max: 120 },
  { key: 'occupation', label: 'Occupation', max: 160 },
  { key: 'appearance', label: 'Physical appearance', max: 3000, multiline: true },
  { key: 'personality', label: 'Personality', max: 3000, multiline: true },
  { key: 'background', label: 'Background', max: 3000, multiline: true },
  { key: 'family', label: 'Family', max: 2000, multiline: true },
  { key: 'skills', label: 'Skills', max: 2000, multiline: true },
  { key: 'abilities', label: 'Abilities', max: 2000, multiline: true },
  { key: 'weaknesses', label: 'Weaknesses', max: 2000, multiline: true },
  { key: 'goals', label: 'Goals', max: 2000, multiline: true },
  { key: 'motivations', label: 'Motivations', max: 2000, multiline: true },
  { key: 'beliefs', label: 'Beliefs', max: 2000, multiline: true },
  { key: 'habits', label: 'Habits', max: 2000, multiline: true },
  { key: 'speechPatterns', label: 'Speech patterns', max: 2000, multiline: true },
];

export const PSYCHOLOGY_FIELDS = [
  { key: 'personalityAnalysis', label: 'Personality analysis', max: 3000 },
  { key: 'fears', label: 'Fears', max: 2000 },
  { key: 'desires', label: 'Desires', max: 2000 },
  { key: 'insecurities', label: 'Insecurities', max: 2000 },
  { key: 'emotionalTriggers', label: 'Emotional triggers', max: 2000 },
  { key: 'moralBoundaries', label: 'Moral boundaries', max: 2000 },
  { key: 'decisionMaking', label: 'Decision-making patterns', max: 2000 },
  { key: 'internalConflicts', label: 'Internal conflicts', max: 2000 },
  { key: 'development', label: 'Psychological development', max: 2000 },
];

export const SECRET_KINDS = CHARACTER_SECRET_KINDS;

export const RELATIONSHIP_KINDS = SEED_RELATIONSHIP_KINDS;

export const VISUAL_FIELDS = ['clothing', 'hairstyle', 'expressions', 'proportions', 'notes'];

const MAX_SIMULATIONS = 20;
const MAX_SIMULATION_QUESTION = 2000;
const MAX_SECRET_TEXT = 4000;

const clamp = (value, max) => String(value ?? '').replace(/\u0000/g, '').slice(0, max);
const clean = (value, max) => clamp(value, max).trim();
const nowIso = () => new Date().toISOString();
const ACCOUNTS_MODE = () => process.env.INKVERSE_AUTH_MODE === 'accounts';
const identityOf = req => req.inkverseAuth?.user?.id || (ACCOUNTS_MODE() ? null : 'local');

/* --------------------------------------------------------------- helpers */

export function ensureLab(character) {
  if (!character.lab || typeof character.lab !== 'object') character.lab = {};
  if (!character.lab.visual || typeof character.lab.visual !== 'object') character.lab.visual = {};
  if (!Array.isArray(character.lab.simulations)) character.lab.simulations = [];
  return character.lab;
}

export function findCharacter(data, id) {
  const character = (data.entities || []).find(entity => entity.id === id);
  if (!character) throw fail(404, 'Character not found.');
  if (character.type !== 'Character') throw fail(400, 'This entity is not a character.');
  return character;
}

const profileOf = character => (character.profile && typeof character.profile === 'object' ? character.profile : {});

/** The lab identity view: entity name plus the sixteen profile-backed fields. */
export function labIdentity(character) {
  const profile = profileOf(character);
  const identity = { name: character.name || '', role: character.role || '' };
  for (const field of IDENTITY_FIELDS) identity[field.key] = clean(profile[field.key], field.max);
  return identity;
}

/** Canonical psychology keys, falling back to the legacy names they replace. */
export function labPsychology(character) {
  const psychology = character.psychology && typeof character.psychology === 'object' ? character.psychology : {};
  const legacy = {
    fears: 'greatestFear',
    desires: 'coreDesire',
    internalConflicts: 'subconsciousConflicts',
    development: 'evolution',
    emotionalTriggers: 'emotionalVulnerabilities',
  };
  const result = {};
  for (const field of PSYCHOLOGY_FIELDS) {
    const own = clean(psychology[field.key], field.max);
    result[field.key] = own || clean(psychology[legacy[field.key]], field.max);
  }
  return result;
}

/** Saving canonical psychology also refreshes the legacy fields other surfaces read. */
export function savePsychology(character, patch) {
  character.psychology = character.psychology && typeof character.psychology === 'object' ? character.psychology : {};
  for (const field of PSYCHOLOGY_FIELDS) {
    if (patch[field.key] === undefined) continue;
    const value = clean(patch[field.key], field.max);
    character.psychology[field.key] = value;
    if (field.key === 'fears') character.psychology.greatestFear = value;
    if (field.key === 'desires') character.psychology.coreDesire = value;
    if (field.key === 'internalConflicts') character.psychology.subconsciousConflicts = value;
    if (field.key === 'development') character.psychology.evolution = value;
    if (field.key === 'emotionalTriggers') character.psychology.emotionalVulnerabilities = value;
  }
  return labPsychology(character);
}

const firstSentence = (text, max = 180) => {
  const value = clean(text, 4000).split(/(?<=[.!?])\s+/)[0] || '';
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
};
const listOf = text => clean(text, 4000).split(/\s*[;\n]\s*|\s*\u2022\s*/).map(item => item.replace(/^[-*\d.)\s]+/, '').trim()).filter(Boolean);

const traitWords = text => (clean(text, 4000).toLowerCase().match(/[a-z]{4,}/g) || []).filter(word => !['that', 'with', 'from', 'they', 'their', 'this', 'have', 'been', 'will', 'when', 'what', 'about', 'into', 'over', 'than', 'them', 'also', 'more', 'very', 'just', 'like'].includes(word));

/* ------------------------------------------------- local generation core */

/**
 * Deterministic psychological profile derived from what the author wrote.
 * Every sentence points back to a real field, so nothing is invented and no
 * model is required.
 */
export function localPsychology(character) {
  const identity = labIdentity(character);
  const existing = labPsychology(character);
  const name = identity.name || 'This character';
  const first = identity.name.split(/\s+/)[0] || name;
  const personality = firstSentence(identity.personality) || firstSentence(character.description) || '';
  const background = firstSentence(identity.background) || '';
  const occupation = firstSentence(identity.occupation) || '';
  const goals = listOf(identity.goals);
  const motivations = listOf(identity.motivations);
  const beliefs = listOf(identity.beliefs);
  const weaknesses = listOf(identity.weaknesses);
  const habits = listOf(identity.habits);
  const abilities = listOf(identity.abilities);
  const speech = firstSentence(identity.speechPatterns) || '';
  const family = firstSentence(identity.family) || '';

  const traits = traitWords(identity.personality).slice(0, 3);
  const traitPhrase = traits.length ? traits.join(', ') : 'guarded, goal-driven';

  const analysis = [
    `${name} reads as ${traitPhrase}${personality ? `: ${personality.replace(/\.$/, '')}` : '.'}`,
    occupation ? `The role of ${occupation.replace(/\.$/, '')} shapes how ${first} measures risk: competence is a form of safety.` : '',
    background ? `Their history — ${background.replace(/\.$/, '')} — left a reflex they have not fully named.` : '',
    habits.length ? `The habit of ${habits[0].replace(/\.$/, '')} shows up first under pressure.` : '',
  ].filter(Boolean).join(' ');

  const fears = (() => {
    const parts = [];
    if (weaknesses.length) parts.push(`Being exposed for ${weaknesses[0].replace(/\.$/, '')}`);
    if (goals.length) parts.push(`losing the chance to ${goals[0].replace(/\.$/, '')}`);
    if (family) parts.push(`failing the people in their family story (${family.replace(/\.$/, '')})`);
    return parts.length ? `${parts.join('; ')}.` : `${name} fears being powerless in the moment it matters most.`;
  })();

  const desires = goals.length || motivations.length
    ? [goals[0] && `To ${goals[0].replace(/\.$/, '')}`, motivations[0] && `To be driven by ${motivations[0].replace(/\.$/, '')}`].filter(Boolean).join('. ') + '.'
    : `${name} wants to be seen as more than the role they were given.`;

  const insecurities = weaknesses.length
    ? `${weaknesses[0].replace(/\.$/, '')} — ${first} treats this as a private debt rather than a limitation others can see.`
    : `${first} doubts whether their judgment holds up outside familiar ground.`;

  const triggers = [
    weaknesses.length ? `Having ${weaknesses[0].replace(/\.$/, '')} named out loud` : '',
    beliefs.length ? `Any argument that treats “${beliefs[0].replace(/\.$/, '')}” as naive` : '',
    family ? 'Family business raised by someone else' : '',
    abilities.length ? `Being underestimated despite ${abilities[0].replace(/\.$/, '')}` : '',
  ].filter(Boolean);
  const emotionalTriggers = triggers.length ? `${triggers.join('; ')}.` : 'Dismissal, and being spoken over in a moment of crisis.';

  const moralBoundaries = beliefs.length
    ? `${beliefs[0].replace(/\.$/, '')} is the line ${first} will not cross; beyond it, ends stop justifying means.`
    : `${first} will lie, withhold and manoeuvre, but will not trade an innocent life for an advantage.`;

  const decisionMaking = [
    habits.length ? `Under pressure ${first} reaches for the familiar habit: ${habits[0].replace(/\.$/, '')}.` : '',
    occupation ? `Decisions are framed through the standards of ${occupation.replace(/\.$/, '')}.` : '',
    motivations.length ? `When the choice is close, ${motivations[0].replace(/\.$/, '')} breaks the tie.` : '',
  ].filter(Boolean).join(' ') || `${first} gathers what evidence is available, then acts on the first option that protects the people they are responsible for.`;

  const internalConflicts = [
    desires && fears ? `The desire ${desires.split('.')[0].replace(/^To /, 'to ')} collides with the fear of ${fears.split(';')[0].replace(/^Being exposed for /, 'being exposed for ').replace(/\.$/, '')}.` : '',
    beliefs.length && weaknesses.length ? `Believing that ${beliefs[0].replace(/\.$/, '')} while ${weaknesses[0].replace(/\.$/, '')} keeps the contradiction alive.` : '',
  ].filter(Boolean).join(' ') || `${first} wants to be known and is organised around not being seen too clearly.`;

  const development = goals.length
    ? `The arc runs from protecting ${weaknesses[0]?.replace(/\.$/, '') || 'a private wound'} toward ${goals[0].replace(/\.$/, '')}, with a test in which the old method fails before it can be replaced.`
    : `${first} moves from reacting to inherited pressure toward choosing one cost deliberately.`;

  return {
    personalityAnalysis: clean(identity.personality ? analysis : (existing.personalityAnalysis || analysis), 3000),
    fears: clean(fears, 2000),
    desires: clean(desires, 2000),
    insecurities: clean(insecurities, 2000),
    emotionalTriggers: clean(speech ? `${emotionalTriggers} Their speech — ${speech.replace(/\.$/, '')} — shifts first when this lands.` : emotionalTriggers, 2000),
    moralBoundaries: clean(moralBoundaries, 2000),
    decisionMaking: clean(decisionMaking, 2000),
    internalConflicts: clean(internalConflicts, 2000),
    development: clean(development, 2000),
    source: 'local',
  };
}

const SCENARIO_RULES = [
  { id: 'betrayal', pattern: /betray|traitor|backstab|double[- ]cross|loyal/i,
    headline: 'betrayal by someone trusted',
    first: 'they test the evidence before they let themselves feel it',
    then: 'they confront the person privately, not in front of witnesses, because a public scene would hand the advantage away',
    cost: 'the relationship is downgraded before it is ended: trust is withdrawn in steps, not announced' },
  { id: 'loss', pattern: /die|death|kill|lose|lost|grief|mourn/i,
    headline: 'a loss they cannot undo',
    first: 'they go quiet and practical, handling what must be handled before they let the feeling land',
    then: 'they finish the task the lost person was part of, because stopping would make the absence permanent',
    cost: 'the grief returns later, in private, and shows up as irritability with whoever is closest' },
  { id: 'romance', pattern: /love|romance|kiss|attract|marry|relationship/i,
    headline: 'a romantic opening',
    first: 'they probe for the catch before they answer, because hope is the risk they are least practised at',
    then: 'they allow one honest sentence and watch what the other person does with it',
    cost: 'if it is reciprocated they become more protective, and more afraid of being the one who ruins it' },
  { id: 'authority', pattern: /king|queen|order|command|authority|law|guard|council|boss/i,
    headline: 'an order from authority',
    first: 'they comply on the surface while keeping a private reservation they will not state aloud',
    then: 'they look for the part of the order that can be bent without being broken',
    cost: 'each small compliance makes the eventual refusal more expensive' },
  { id: 'secret', pattern: /secret|truth|lie|confess|reveal|hide|hidden/i,
    headline: 'a truth that could surface',
    first: 'they buy time — a question instead of an answer, a detail instead of the thing itself',
    then: 'they decide who must be told first, because the order of revelation matters more than the fact',
    cost: 'the withheld version costs them the very intimacy they are protecting' },
  { id: 'danger', pattern: /attack|fight|danger|threat|monster|battle|kill/i,
    headline: 'immediate danger',
    first: 'they move toward the thing that must be protected and take the exposed position themselves',
    then: 'they use the tool they trust — the trained one, not the clever one',
    cost: 'the physical cost lands afterwards, when the adrenaline leaves and the shaking starts' },
];

/**
 * Deterministic, field-derived answer to a character question. It is an
 * authoring aid — a plausible reading of established material — not canon.
 */
export function localSimulation(character, question, { chapter = null } = {}) {
  const identity = labIdentity(character);
  const psychology = labPsychology(character);
  const name = identity.name || 'This character';
  const first = name.split(/\s+/)[0];
  const scene = clean(question, MAX_SIMULATION_QUESTION);
  const rule = SCENARIO_RULES.find(item => item.pattern.test(scene)) || null;
  const goals = listOf(identity.goals);
  const motivations = listOf(identity.motivations);
  const weaknesses = listOf(identity.weaknesses);
  const beliefs = listOf(identity.beliefs);
  const habits = listOf(identity.habits);
  const abilities = listOf(identity.abilities);
  const speech = firstSentence(identity.speechPatterns);

  const reasoning = [];
  if (rule) reasoning.push(`Reading the situation as ${rule.headline}.`);
  if (goals.length) reasoning.push(`Their stated goal (“${goals[0]}”) sets the direction.`);
  if (psychology.moralBoundaries) reasoning.push(`Their moral boundary (“${firstSentence(psychology.moralBoundaries, 120)}”) rules out the easiest option.`);
  if (weaknesses.length) reasoning.push(`The weakness (“${weaknesses[0]}”) is what makes the choice costly.`);
  if (psychology.decisionMaking) reasoning.push(`Their decision pattern (“${firstSentence(psychology.decisionMaking, 120)}”) shapes the order of moves.`);

  const paragraphs = [];
  paragraphs.push(rule
    ? `${name} would treat ${rule.headline} as a problem of sequence: ${rule.first}.`
    : `${name} would answer the situation as a problem to be handled before it becomes a feeling: they gather the one fact that changes the balance, then act on it.`);
  if (goals.length) paragraphs.push(`Because they are trying to ${goals[0].replace(/\.$/, '')}, the first move serves that aim even when it looks passive.`);
  paragraphs.push(rule ? `Then ${rule.then}.` : `Then they make the smallest move that cannot be reversed, and watch who notices.`);
  if (psychology.moralBoundaries) paragraphs.push(`Their boundary holds: ${firstSentence(psychology.moralBoundaries, 200)}`);
  if (weaknesses.length) paragraphs.push(`The cost is real — ${weaknesses[0].replace(/\.$/, '')} makes this the kind of decision they will replay afterwards.`);
  if (rule) paragraphs.push(`What it costs them: ${rule.cost}.`);
  if (habits.length) paragraphs.push(`Under the surface the old habit is visible: ${habits[0].replace(/\.$/, '')}.`);
  if (abilities.length) paragraphs.push(`They will use ${abilities[0].replace(/\.$/, '')} before they ask anyone for help.`);
  if (speech) paragraphs.push(`They would say it plainly and once: “${speech.replace(/^["“]|["”]$/g, '')}” — and leave the room before being asked to explain.`);
  if (!goals.length && !psychology.moralBoundaries && !weaknesses.length) paragraphs.push('This reading is thin because the identity fields are still empty. Fill in goals, weaknesses and moral boundaries for a sharper answer.');
  if (beliefs.length) paragraphs.push(`It would be consistent with their belief that ${beliefs[0].replace(/\.$/, '')}.`);
  if (motivations.length) paragraphs.push(`It serves the deeper motivation: ${motivations[0].replace(/\.$/, '')}.`);

  const grounding = [];
  const add = (label, value) => { if (clean(value, 400)) grounding.push({ label, value: firstSentence(value, 240) }); };
  add('Occupation', identity.occupation);
  add('Goals', identity.goals);
  add('Motivations', identity.motivations);
  add('Weaknesses', identity.weaknesses);
  add('Beliefs', identity.beliefs);
  add('Habits', identity.habits);
  add('Speech patterns', identity.speechPatterns);
  add('Decision-making', psychology.decisionMaking);
  add('Moral boundaries', psychology.moralBoundaries);
  add('Internal conflicts', psychology.internalConflicts);

  return {
    answer: paragraphs.filter(Boolean).join('\n\n'),
    reasoning,
    grounding,
    mode: 'local',
    provider: 'local',
    chapter,
  };
}

/* ------------------------------------------------- relation graph helpers */

export function inferRelationshipKind(label = '') {
  const text = String(label).toLowerCase();
  if (/betray|traitor|double[- ]?cross/.test(text)) return 'betrayal';
  if (/secret|hidden|covert|affair/.test(text)) return 'secret';
  if (/parent|mother|father|child|son|daughter|sibling|brother|sister|spouse|wife|husband|cousin|family|married/.test(text)) return 'family';
  if (/love|romantic|lover|beloved|betroth/.test(text)) return 'romantic';
  if (/rival|enemy|nemesis|feud|oppos/.test(text)) return 'rivalry';
  if (/ally|alliance|sworn|pact|oath|mentor|friend/.test(text)) return 'alliance';
  return 'friendship';
}

export function relationshipAt(relationship, chapter = Infinity) {
  const history = Array.isArray(relationship.history) ? relationship.history : [];
  const ordered = history.filter(entry => Number.isFinite(entry.chapter) && entry.chapter <= chapter).sort((a, b) => a.chapter - b.chapter);
  // Evolutions overwrite the live kind, so the original state is kept in
  // baseKind/baseLabel: reading chapter 3 must not show chapter 30's betrayal.
  const baseKind = relationship.baseKind || relationship.kind || inferRelationshipKind(relationship.label);
  const baseLabel = relationship.baseLabel || relationship.label;
  const latest = ordered.at(-1);
  const sinceChapter = ordered[0]?.chapter ?? relationship.fromChapter ?? 0;
  if (!latest) return { kind: baseKind, label: baseLabel, sinceChapter, atChapter: relationship.fromChapter ?? 0 };
  return { kind: latest.kind || baseKind, label: latest.label || baseLabel, sinceChapter, atChapter: latest.chapter };
}

export function relationshipGraph(data, chapter = null) {
  const characters = (data.entities || []).filter(entity => entity.type === 'Character');
  const chapters = (data.chapters || []).map(item => Number(item.number) || 1);
  const limit = Number.isFinite(Number(chapter)) && Number(chapter) > 0 ? Number(chapter) : null;
  const edges = (data.relationships || [])
    .filter(relationship => relationship.status === 'approved')
    .filter(relationship => characters.some(item => item.id === relationship.from) && characters.some(item => item.id === relationship.to))
    .map(relationship => {
      const state = relationshipAt(relationship, limit ?? Infinity);
      return {
        id: relationship.id,
        from: relationship.from,
        to: relationship.to,
        kind: state.kind,
        label: state.label,
        description: clean(relationship.description, 500),
        strength: Number.isFinite(relationship.strength) ? relationship.strength : null,
        sinceChapter: state.sinceChapter,
        atChapter: state.atChapter,
        secret: state.kind === 'secret' || relationship.secret === true,
        history: (relationship.history || []).map(entry => ({ chapter: entry.chapter, kind: entry.kind, label: entry.label, note: clean(entry.note, 500) })),
      };
    })
    .filter(edge => !limit || edge.sinceChapter <= limit || edge.history.some(entry => entry.chapter <= limit));
  const nodes = characters.map(character => ({
    id: character.id,
    name: character.name,
    role: character.role || '',
    avatar: character.avatar || null,
    color: character.color || null,
    connections: edges.filter(edge => edge.from === character.id || edge.to === character.id).length,
  }));
  return { nodes, edges, kinds: RELATIONSHIP_KINDS, chapters: [...new Set(chapters)].sort((a, b) => a - b), chapter: limit };
}

/* --------------------------------------------------------- visual & refs */

export function labVisual(character) {
  ensureLab(character);
  const visual = character.lab.visual;
  const result = { portrait: character.avatar || '', updatedAt: visual.updatedAt || null };
  for (const key of VISUAL_FIELDS) result[key] = clean(visual[key], 2000);
  return result;
}

/** A stable prompt fragment every future image generation can reuse. */
export function characterReferencePrompt(character) {
  const identity = labIdentity(character);
  const visual = labVisual(character);
  const name = identity.name || 'Unnamed character';
  const descriptors = [identity.age, identity.species, identity.gender].filter(Boolean).join(' ');
  const head = `${name}${descriptors ? ` — ${descriptors}` : ''}${identity.occupation ? `, ${identity.occupation}` : ''}.`;
  const lines = [
    head,
    identity.appearance ? `Appearance: ${identity.appearance}` : '',
    visual.proportions ? `Build and proportions: ${visual.proportions}` : '',
    visual.hairstyle ? `Hair: ${visual.hairstyle}` : '',
    visual.clothing ? `Clothing: ${visual.clothing}` : '',
    visual.expressions ? `Expressions: ${visual.expressions}` : '',
    identity.personality ? `Bearing: ${firstSentence(identity.personality, 200)}` : '',
    visual.notes ? `Always include: ${visual.notes}` : '',
    'Keep the face, silhouette, colour palette and wardrobe identical across every image.',
  ];
  return lines.filter(Boolean).join('\n');
}

/* -------------------------------------------------------------- public API */

/** Reader-safe character: no vault, psychology, lab or secret-derived fields. */
export function publicCharacter(character) {
  return {
    id: character.id,
    name: character.name,
    role: character.role || '',
    description: character.description || '',
    avatar: character.avatar || null,
  };
}

function characterSummary(character) {
  return { id: character.id, name: character.name, role: character.role || '', avatar: character.avatar || null, type: character.type };
}

/* ------------------------------------------------------------ attachment */

export function attachCharacterLab(app, store) {
  const route = makeRoute(store);
  const scoped = req => {
    const novel = store.novel(req.params.id);
    const branch = store.branch(novel, req.query.branchId || req.body?.branchId);
    return { novel, branch, data: branch.data };
  };
  const requireIdentity = req => {
    const identity = identityOf(req);
    if (!identity) throw fail(401, 'Sign in to use the character vault.');
    return identity;
  };
  const touch = novel => { novel.updated = nowIso(); store.save(); };

  const providerModel = (store, req) => {
    const identity = identityOf(req);
    return clean(store.data.aiSettings?.[identity]?.model, 120) || null;
  };

  const simulationRecord = (character, record) => {
    const lab = ensureLab(character);
    lab.simulations = [record, ...lab.simulations.filter(item => item.id !== record.id)].slice(0, MAX_SIMULATIONS);
    return lab.simulations;
  };

  /* -------------------------------------------------------------- lab GET */

  app.get('/api/novels/:id/characters/:characterId/lab', route((req, res) => {
    const { data } = scoped(req);
    const character = findCharacter(data, req.params.characterId);
    const lab = ensureLab(character);
    const secrets = (data.secrets || []).filter(secret => secret.characterId === character.id || secret.ownerId === character.id);
    res.json({
      character: characterSummary(character),
      identity: labIdentity(character),
      identityFields: IDENTITY_FIELDS,
      psychology: labPsychology(character),
      psychologyFields: PSYCHOLOGY_FIELDS,
      visual: labVisual(character),
      visualFields: VISUAL_FIELDS,
      referencePrompt: characterReferencePrompt(character),
      simulations: lab.simulations,
      secretKinds: SECRET_KINDS,
      relationshipKinds: RELATIONSHIP_KINDS,
      summary: {
        vaultSecrets: (data.secrets || []).length,
        ownedSecrets: secrets.length,
        relationships: relationshipGraph(data).edges.filter(edge => edge.from === character.id || edge.to === character.id).length,
        simulations: lab.simulations.length,
      },
    });
  }));

  /* --------------------------------------------------------- identity CRUD */

  app.put('/api/novels/:id/characters/:characterId/lab/identity', route((req, res) => {
    const { novel, data } = scoped(req);
    const character = findCharacter(data, req.params.characterId);
    const body = req.body || {};
    character.profile = profileOf(character);
    if (body.name !== undefined) {
      const name = clean(body.name, 160);
      if (!name) throw fail(400, 'A character needs a name.');
      character.name = name;
    }
    if (body.role !== undefined) character.role = clean(body.role, 160);
    for (const field of IDENTITY_FIELDS) {
      if (body[field.key] === undefined) continue;
      const value = clean(body[field.key], field.max);
      if (value) character.profile[field.key] = value;
      else delete character.profile[field.key];
    }
    touch(novel);
    res.json({ character: characterSummary(character), identity: labIdentity(character), referencePrompt: characterReferencePrompt(character) });
  }));

  /* ------------------------------------------------------- psychology flow */

  app.post('/api/novels/:id/characters/:characterId/lab/psychology/generate', route(async (req, res) => {
    const { novel, data } = scoped(req);
    const character = findCharacter(data, req.params.characterId);
    const mode = ['auto', 'ai', 'local'].includes(req.body?.mode) ? req.body.mode : 'auto';
    const configured = textProviderConfig().configured;
    if (mode === 'ai' && !configured) {
      throw Object.assign(fail(503, 'No AI provider is configured. Set OPENAI_BASE_URL/OPENAI_API_KEY or OLLAMA_BASE_URL, then retry — or generate locally.'), { code: 'provider_unconfigured' });
    }
    const local = localPsychology(character);
    if (mode === 'local' || !configured) {
      // Generated fields are saved as an editable draft the author can rewrite.
      const psychology = savePsychology(character, local);
      touch(novel);
      return res.json({ psychology, fields: PSYCHOLOGY_FIELDS, mode: 'local', provider: 'local', configured });
    }
    const identity = labIdentity(character);
    const prompt = [
      'You are a literary psychologist helping an author understand their own character.',
      'Use only the supplied material. Never invent plot events, never contradict the notes, and keep every claim traceable to a field.',
      'Reply with strict JSON only, using exactly these string keys:',
      PSYCHOLOGY_FIELDS.map(field => field.key).join(', '),
      '',
      `Name: ${identity.name}`,
      ...IDENTITY_FIELDS.map(field => (identity[field.key] ? `${field.label}: ${identity[field.key]}` : '')).filter(Boolean),
      character.description ? `Description: ${character.description}` : '',
      `Draft analysis: ${local.personalityAnalysis}`,
    ].filter(Boolean).join('\n');
    try {
      const { candidate, provider } = await providerChat([
        { role: 'system', content: 'You produce careful, specific character psychology as strict JSON. No markdown fences.' },
        { role: 'user', content: prompt },
      ], { model: providerModel(store, req) || undefined, temperature: 0.5 });
      const parsed = extractJson(candidate);
      if (!parsed || typeof parsed !== 'object') throw Object.assign(fail(502, 'The AI provider returned unreadable JSON. Try again or generate locally.'), { code: 'provider_invalid_json' });
      const merged = { ...local };
      for (const field of PSYCHOLOGY_FIELDS) {
        const value = clean(parsed[field.key], field.max);
        if (value) merged[field.key] = value;
      }
      merged.source = 'ai';
      const psychology = savePsychology(character, merged);
      touch(novel);
      res.json({ psychology, fields: PSYCHOLOGY_FIELDS, mode: 'ai', provider, configured });
    } catch (error) {
      if (error?.code === 'provider_invalid_json') throw error;
      throw Object.assign(fail(502, 'The AI provider did not answer. Check the provider settings, or generate the profile locally.'), { code: 'provider_error', cause: error });
    }
  }));

  app.put('/api/novels/:id/characters/:characterId/lab/psychology', route((req, res) => {
    const { novel, data } = scoped(req);
    const character = findCharacter(data, req.params.characterId);
    const psychology = savePsychology(character, req.body || {});
    touch(novel);
    res.json({ psychology, fields: PSYCHOLOGY_FIELDS, referencePrompt: characterReferencePrompt(character) });
  }));

  /* ---------------------------------------------------------- simulation */

  app.post('/api/novels/:id/characters/:characterId/lab/simulate', route(async (req, res) => {
    const { data } = scoped(req);
    const character = findCharacter(data, req.params.characterId);
    const question = clean(req.body?.question, MAX_SIMULATION_QUESTION);
    if (!question) throw fail(400, 'Ask a question to simulate this character.');
    const mode = ['auto', 'ai', 'local'].includes(req.body?.mode) ? req.body.mode : 'auto';
    const chapter = Number.isFinite(Number(req.body?.chapter)) ? Number(req.body.chapter) : null;
    const configured = textProviderConfig().configured;
    if (mode === 'ai' && !configured) {
      throw Object.assign(fail(503, 'No AI provider is configured. Simulate locally, or configure a provider in AI settings.'), { code: 'provider_unconfigured' });
    }
    const local = localSimulation(character, question, { chapter });
    const startedAt = Date.now();
    let record = {
      id: `sim-${crypto.randomUUID()}`,
      question,
      answer: local.answer,
      reasoning: local.reasoning,
      grounding: local.grounding,
      mode: 'local',
      provider: 'local',
      model: null,
      chapter,
      created: nowIso(),
      latencyMs: null,
    };
    if (configured && mode !== 'local') {
      const identity = labIdentity(character);
      const psychology = labPsychology(character);
      const variable = Number.isFinite(Number(req.body?.temperature)) ? Math.max(0, Math.min(1.5, Number(req.body.temperature))) : 0.7;
      const messages = [
        { role: 'system', content: 'You are a story consultant reasoning from an established character sheet. Answer what this character would do and why. Use only the supplied facts; do not invent plot events, and do not reveal private vault material as if it were public. Write three short paragraphs in third person, present tense analysis.' },
        { role: 'user', content: [
          `Character: ${identity.name}${identity.role ? ` (${identity.role})` : ''}`,
          ...IDENTITY_FIELDS.map(field => (identity[field.key] ? `${field.label}: ${identity[field.key]}` : '')).filter(Boolean),
          ...PSYCHOLOGY_FIELDS.map(field => (psychology[field.key] ? `${field.label}: ${psychology[field.key]}` : '')).filter(Boolean),
          character.description ? `Description: ${character.description}` : '',
          '',
          `Question: ${question}`,
          'Answer with a concrete prediction, the reasoning behind it, and the cost to the character.',
        ].filter(Boolean).join('\n') },
      ];
      try {
        const { candidate, provider } = await providerChat(messages, { model: providerModel(store, req) || undefined, temperature: variable });
        if (candidate.trim()) {
          record = { ...record, answer: candidate.trim().slice(0, 12_000), mode: 'ai', provider, model: providerModel(store, req), latencyMs: Date.now() - startedAt, reasoning: [`Provider answer from ${provider}.`], grounding: local.grounding };
        } else {
          record = { ...record, latencyMs: Date.now() - startedAt };
        }
      } catch (error) {
        throw Object.assign(fail(502, 'The AI provider did not answer. Try local simulation or check the provider settings.'), { code: 'provider_error', cause: error });
      }
    } else {
      record.latencyMs = Date.now() - startedAt;
    }
    simulationRecord(character, record);
    store.save();
    res.status(201).json({ simulation: record, history: ensureLab(character).simulations });
  }));

  /* -------------------------------------------------------------- visuals */

  app.put('/api/novels/:id/characters/:characterId/lab/visual', route((req, res) => {
    const { novel, data } = scoped(req);
    const character = findCharacter(data, req.params.characterId);
    const lab = ensureLab(character);
    const body = req.body || {};
    if (body.portrait !== undefined) {
      const portrait = clean(body.portrait, 3 * 1024 * 1024);
      if (portrait) character.avatar = portrait;
      else delete character.avatar;
    }
    for (const key of VISUAL_FIELDS) {
      if (body[key] === undefined) continue;
      const value = clean(body[key], 2000);
      if (value) lab.visual[key] = value;
      else delete lab.visual[key];
    }
    lab.visual.updatedAt = nowIso();
    touch(novel);
    res.json({ visual: labVisual(character), referencePrompt: characterReferencePrompt(character) });
  }));

  /* ------------------------------------------------------------ vault CRUD */

  const vaultEntry = (secret, data) => {
    const characters = (data.entities || []).filter(entity => entity.type === 'Character');
    const knowledge = secret.knowledge && typeof secret.knowledge === 'object' ? secret.knowledge : {};
    const names = status => characters.filter(character => (knowledge[character.id] || 'Does not know') === status).map(characterSummary);
    const relatedEvents = (secret.storyEvents || [])
      .map(eventId => (data.timeline || []).find(event => event.id === eventId))
      .filter(Boolean)
      .map(event => ({ id: event.id, title: event.title, chapter: Number(event.chapter) || 1 }));
    const revealChapter = Number(secret.plannedChapter) || null;
    return {
      id: secret.id,
      title: secret.title,
      kind: secret.kind || 'Unrevealed information',
      description: clean(secret.description, MAX_SECRET_TEXT),
      revealConditions: clean(secret.revealConditions, MAX_SECRET_TEXT),
      revealChapter,
      revealedChapter: secret.actualChapter ?? null,
      revealed: Boolean(secret.actualChapter) || Boolean(revealChapter && revealChapter <= Math.max(0, ...(data.chapters || []).map(item => Number(item.number) || 0))),
      relatedEvents,
      knowers: names('Knows'),
      suspects: names('Suspects'),
      unaware: names('Does not know'),
      evidence: names('Has evidence'),
      misinformed: names('Misunderstands'),
      knowledge: Object.fromEntries(characters.map(character => [character.id, knowledge[character.id] || 'Does not know'])),
      storyEvents: secret.storyEvents || [],
      notes: clean(secret.notes, MAX_SECRET_TEXT),
      created: secret.created || null,
      updated: secret.updated || null,
    };
  };

  const writeKnowledge = (secret, knowledge, characters) => {
    if (!knowledge || typeof knowledge !== 'object') return;
    secret.knowledge = secret.knowledge && typeof secret.knowledge === 'object' ? secret.knowledge : {};
    secret.revealedAt = secret.revealedAt && typeof secret.revealedAt === 'object' ? secret.revealedAt : {};
    for (const [characterId, status] of Object.entries(knowledge)) {
      if (!characters.some(character => character.id === characterId)) throw fail(400, 'Choose characters from this story.');
      if (!['Knows', 'Suspects', 'Misunderstands', 'Does not know', 'Has evidence'].includes(status)) throw fail(400, 'Invalid knowledge state.');
      secret.knowledge[characterId] = status;
      if (status === 'Knows' && !secret.revealedAt[characterId]) secret.revealedAt[characterId] = secret.actualChapter || secret.plannedChapter || 1;
      else if (status !== 'Knows') delete secret.revealedAt[characterId];
    }
  };

  app.get('/api/novels/:id/vault', route((req, res) => {
    requireIdentity(req);
    const { data } = scoped(req);
    const secrets = (data.secrets || []).map(secret => vaultEntry(secret, data));
    res.json({
      secrets,
      kinds: SECRET_KINDS,
      characters: (data.entities || []).filter(entity => entity.type === 'Character').map(characterSummary),
      events: (data.timeline || []).map(event => ({ id: event.id, title: event.title, chapter: Number(event.chapter) || 1 })),
      stats: {
        total: secrets.length,
        hidden: secrets.filter(secret => !secret.revealed).length,
        revealed: secrets.filter(secret => secret.revealed).length,
      },
    });
  }));

  app.post('/api/novels/:id/vault', route((req, res) => {
    requireIdentity(req);
    const { novel, data } = scoped(req);
    const body = req.body || {};
    const title = clean(body.title, 160);
    if (!title) throw fail(400, 'Give this secret a title.');
    const characters = (data.entities || []).filter(entity => entity.type === 'Character');
    if (!characters.length) throw fail(400, 'Create a character before adding a vault secret.');
    const secret = {
      id: `secret-${crypto.randomUUID()}`,
      title,
      kind: SECRET_KINDS.includes(body.kind) ? body.kind : 'Unrevealed information',
      description: clean(body.description, MAX_SECRET_TEXT),
      revealConditions: clean(body.revealConditions, MAX_SECRET_TEXT),
      plannedChapter: Number.isFinite(Number(body.revealChapter)) ? Number(body.revealChapter) : 1,
      actualChapter: null,
      knowledge: Object.fromEntries(characters.map(character => [character.id, 'Does not know'])),
      revealedAt: {},
      storyEvents: [],
      consequences: '',
      notes: '',
      entityId: null,
      created: nowIso(),
      updated: nowIso(),
    };
    if (body.storyEvents !== undefined) {
      const events = new Set((data.timeline || []).map(event => event.id));
      secret.storyEvents = [...new Set(body.storyEvents)].filter(eventId => events.has(eventId));
    }
    writeKnowledge(secret, body.knowledge, characters);
    data.secrets.push(secret);
    touch(novel);
    res.status(201).json({ secret: vaultEntry(secret, data) });
  }));

  app.patch('/api/novels/:id/vault/:secretId', route((req, res) => {
    requireIdentity(req);
    const { novel, data } = scoped(req);
    const secret = (data.secrets || []).find(item => item.id === req.params.secretId);
    if (!secret) throw fail(404, 'Secret not found.');
    const body = req.body || {};
    if (body.title !== undefined) {
      const title = clean(body.title, 160);
      if (!title) throw fail(400, 'Give this secret a title.');
      secret.title = title;
    }
    if (body.kind !== undefined) {
      if (!SECRET_KINDS.includes(body.kind)) throw fail(400, 'Unknown secret type.');
      secret.kind = body.kind;
    }
    if (body.description !== undefined) secret.description = clean(body.description, MAX_SECRET_TEXT);
    if (body.revealConditions !== undefined) secret.revealConditions = clean(body.revealConditions, MAX_SECRET_TEXT);
    if (body.revealChapter !== undefined) secret.plannedChapter = Number.isFinite(Number(body.revealChapter)) ? Number(body.revealChapter) : secret.plannedChapter;
    if (body.revealedChapter !== undefined) secret.actualChapter = Number.isFinite(Number(body.revealedChapter)) && Number(body.revealedChapter) > 0 ? Number(body.revealedChapter) : null;
    if (body.notes !== undefined) secret.notes = clean(body.notes, MAX_SECRET_TEXT);
    if (body.storyEvents !== undefined) {
      const events = new Set((data.timeline || []).map(event => event.id));
      secret.storyEvents = [...new Set(body.storyEvents)].filter(eventId => events.has(eventId));
    }
    if (body.knowledge !== undefined) writeKnowledge(secret, body.knowledge, (data.entities || []).filter(entity => entity.type === 'Character'));
    secret.updated = nowIso();
    touch(novel);
    res.json({ secret: vaultEntry(secret, data) });
  }));

  app.delete('/api/novels/:id/vault/:secretId', route((req, res) => {
    requireIdentity(req);
    const { novel, data } = scoped(req);
    const secret = (data.secrets || []).find(item => item.id === req.params.secretId);
    if (!secret) throw fail(404, 'Secret not found.');
    data.secrets = data.secrets.filter(item => item.id !== secret.id);
    if (secret.entityId) {
      const linked = (data.entities || []).find(entity => entity.id === secret.entityId);
      if (linked?.type === 'Secret') {
        data.entities = data.entities.filter(entity => entity.id !== secret.entityId);
        data.relationships = (data.relationships || []).filter(relationship => relationship.from !== secret.entityId && relationship.to !== secret.entityId);
      }
    }
    touch(novel);
    res.json({ ok: true, id: secret.id });
  }));

  /* --------------------------------------------------------- graph routes */

  app.get('/api/novels/:id/relationship-graph', route((req, res) => {
    const { data } = scoped(req);
    res.json(relationshipGraph(data, req.query.chapter));
  }));

  app.post('/api/novels/:id/relationships/:relationshipId/evolve', route((req, res) => {
    const { novel, data } = scoped(req);
    const relationship = (data.relationships || []).find(item => item.id === req.params.relationshipId);
    if (!relationship) throw fail(404, 'Connection not found.');
    if (relationship.status !== 'approved') throw fail(400, 'Only approved connections can evolve.');
    const body = req.body || {};
    const chapter = Number.isFinite(Number(body.chapter)) ? Math.max(0, Number(body.chapter)) : 1;
    const kind = RELATIONSHIP_KINDS.includes(body.kind) ? body.kind : inferRelationshipKind(body.label || relationship.label);
    const label = clean(body.label, 100) || relationship.label;
    const note = clean(body.note, 1000);
    relationship.history = Array.isArray(relationship.history) ? relationship.history : [];
    if (!relationship.history.length) {
      relationship.baseKind = relationship.kind || inferRelationshipKind(relationship.label);
      relationship.baseLabel = relationship.label;
    }
    relationship.history = relationship.history.filter(entry => Number(entry.chapter) !== chapter);
    relationship.history.push({ chapter, kind, label, note, created: nowIso() });
    relationship.history.sort((a, b) => Number(a.chapter) - Number(b.chapter));
    relationship.kind = kind;
    relationship.label = label;
    relationship.updated = nowIso();
    touch(novel);
    res.json({ relationship: { id: relationship.id, from: relationship.from, to: relationship.to, kind, label, history: relationship.history }, graph: relationshipGraph(data) });
  }));
}

export { MAX_SIMULATIONS, MAX_SIMULATION_QUESTION, MAX_SECRET_TEXT };
