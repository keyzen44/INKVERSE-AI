/*
 * Phase 9 — deterministic local generators.
 *
 * These are the no-provider fallbacks for the twist generator, what-if engine,
 * alternate endings, branching plan and character simulation. They are built
 * only from facts already in the story so the product remains useful offline;
 * the route layer labels them clearly as local, speculative drafts.
 */
import { chapterNumberFor, charactersOf, firstSentenceOf, historyAt, knownSecretsAt, relationshipsOf, characterStateAt, sortedChapters, stripHtml } from './creative-analysis.js';

const clean = (value, max = 400) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
const listOf = value => Array.isArray(value) ? value.filter(Boolean) : String(value || '').split(/[;\n]+|(?<=\.)\s+/).map(item => item.trim()).filter(Boolean);
const pick = (list, index) => list.length ? list[index % list.length] : null;

export function storySignals(data, chapter = null) {
  const chapters = sortedChapters(data);
  const selected = chapter ? chapters.find(item => item.id === chapter || Number(item.number) === Number(chapter)) : chapters.at(-1);
  const chapterNumber = selected ? Number(selected.number) || 1 : chapterNumberFor(data, null);
  const characters = charactersOf(data);
  const byRole = role => characters.find(character => new RegExp(role, 'i').test(String(character.role || '')));
  const protagonist = byRole('protagonist') || characters.find(character => character.featured) || characters[0] || null;
  const antagonist = byRole('antagonist') || characters.find(character => !['protagonist', 'deuteragonist'].includes(String(character.role || '').toLowerCase()) && character.id !== protagonist?.id) || characters[1] || null;
  const ally = characters.find(character => character.id !== protagonist?.id && character.id !== antagonist?.id) || characters[1] || null;
  const location = (data?.entities || []).find(entity => entity.type === 'Location') || null;
  const object = (data?.entities || []).find(entity => entity.type === 'Object') || null;
  const thread = (data?.entities || []).find(entity => entity.type === 'Plot thread' && !entity.resolved && !entity.resolvedChapter) || null;
  const event = [...(data?.timeline || [])].filter(item => !chapterNumber || (Number(item.chapter) || 0) <= chapterNumber).sort((left, right) => (Number(left.chapter) || 0) - (Number(right.chapter) || 0)).at(-1) || null;
  return {
    chapter: selected || null,
    chapterNumber,
    chapters,
    title: clean(selected?.title || '', 160),
    characters,
    protagonist,
    antagonist,
    ally,
    location,
    object,
    thread,
    event,
    names: { protagonist: protagonist?.name || 'the protagonist', antagonist: antagonist?.name || 'the antagonist', ally: ally?.name || 'the ally' },
  };
}

export function canonSnapshot(data, chapterNumber) {
  const secrets = (data?.secrets || []);
  const revealed = secrets.filter(secret => (secret.actualChapter && Number(secret.actualChapter) <= chapterNumber) || (!secret.actualChapter && secret.plannedChapter && Number(secret.plannedChapter) <= chapterNumber));
  return {
    chapter: chapterNumber,
    chapters: sortedChapters(data).filter(chapter => !chapterNumber || (Number(chapter.number) || 0) <= chapterNumber).map(chapter => ({ number: Number(chapter.number) || 1, title: chapter.title })),
    characters: charactersOf(data).map(character => ({ id: character.id, name: character.name, role: character.role || '' })),
    knownSecrets: revealed.map(secret => secret.title),
    hiddenSecretCount: Math.max(0, secrets.length - revealed.length),
    unresolvedThreads: (data?.entities || []).filter(entity => entity.type === 'Plot thread' && !entity.resolved && !entity.resolvedChapter).map(entity => entity.name),
    note: 'Generated ideas are drafts. They must be checked against the manuscript before being treated as canon.',
  };
}

/* ---------------------------------------------------------------- twists */

const TWIST_TEMPLATES = [
  {
    title: 'The help was a transaction',
    build: signals => ({
      summary: `${signals.names.ally} has been guiding ${signals.names.protagonist} toward ${signals.location?.name || 'the place they were warned to avoid'} since “${signals.title || `chapter ${signals.chapterNumber}`}”. The assistance was genuine, but it was also payment on an older debt — one ${signals.names.protagonist} has already agreed to without knowing it.`,
      beats: [
        `${signals.names.ally} supplies one detail that proves they knew the destination all along.`,
        `${signals.names.protagonist} recognises the wording of an old promise in what they just heard.`,
        `The choice: accept the help and inherit the debt, or refuse it and lose the only route forward.`,
      ],
      whyItWorks: 'It re-reads existing helpfulness rather than contradicting it, so earlier scenes gain a second meaning.',
    }),
  },
  {
    title: 'The victory was the plan',
    build: signals => ({
      summary: `${signals.names.antagonist} needed ${signals.names.protagonist} to reach the threshold. What looked like resistance in chapter ${signals.chapterNumber} was crowd control: every obstacle moved the protagonist nearer to the outcome the antagonist could not safely arrange alone.`,
      beats: [
        `A guard or rival is withdrawn too easily, retroactively revealing the route was open.`,
        `${signals.names.protagonist} notices the antagonist’s people are protecting the approach, not blocking it.`,
        `The success lands, then turns sour when the cost is named by someone who expected it.`,
      ],
      whyItWorks: 'It preserves the protagonist’s agency — they still chose every step — while changing what the choice was for.',
    }),
  },
  {
    title: 'The record is the unreliable witness',
    build: signals => ({
      summary: `The story keeps trusting a document, a testimony or a memory about ${signals.location?.name || 'the old wound'}. The twist is not that it is forged, but that it is accurate and incomplete: someone removed the one sentence that changes who the record protects.`,
      beats: [
        `A detail in the existing account fails to match a physical space or an object.`,
        `${signals.names.protagonist} finds the missing line through a witness who benefits from it staying lost.`,
        `The corrected record does not clear anyone; it gives the antagonist a better excuse.`,
      ],
      whyItWorks: 'It uses a research thread already seeded in the story and rewards the reader who was paying attention.',
    }),
  },
  {
    title: 'The person who stayed behind is still deciding',
    build: signals => ({
      summary: `The unresolved thread “${signals.thread?.name || 'the person left behind'}” is not waiting to be rescued. They have been making a parallel choice, and their next decision will be shaped by what ${signals.names.protagonist} does in the next scene — not by loyalty alone.`,
      beats: [
        `A small inconsistency in the last report reveals that someone has been free to act.`,
        `${signals.names.protagonist} discovers the cost of assuming helplessness.`,
        `The two choices collide: rescue, or let the other person finish what they started.`,
      ],
      whyItWorks: 'It gives an open plot thread its own agency instead of making it a prize for the protagonist.',
    }),
  },
];

export function generateTwists(data, { chapterId = null, premise = '', count = 3 } = {}) {
  const signals = storySignals(data, chapterId);
  const requested = Math.max(1, Math.min(5, Number(count) || 3));
  const offset = premise ? premise.length % TWIST_TEMPLATES.length : 0;
  const templates = [...TWIST_TEMPLATES.slice(offset), ...TWIST_TEMPLATES.slice(0, offset)].slice(0, requested);
  return templates.map((template, index) => {
    const built = template.build(signals);
    return {
      id: `twist-local-${index + 1}`,
      title: template.title,
      summary: built.summary,
      beats: built.beats,
      whyItWorks: built.whyItWorks,
      canonBasis: [
        signals.character ? `Uses ${signals.character.name}` : '',
        signals.title ? `Anchored to “${signals.title}”` : '',
        signals.location ? `Setting: ${signals.location.name}` : '',
        signals.thread ? `Open thread: ${signals.thread.name}` : '',
      ].filter(Boolean),
      source: 'local-pattern',
      speculative: true,
    };
  });
}

/* --------------------------------------------------------------- what-if */

export function whatIfScenarios(data, decision, { chapterId = null, count = 3 } = {}) {
  const signals = storySignals(data, chapterId);
  const cleanDecision = clean(decision, 500);
  const requested = Math.max(1, Math.min(5, Number(count) || 3));
  const core = cleanDecision.replace(/^what if\s+/i, '').replace(/[.!?]+$/, '');
  const scenarios = [
    {
      label: 'Immediate consequence',
      summary: `The next scene changes first: ${signals.names.protagonist} acts on “${core}”, and the people in the room must respond before anyone can explain. ${signals.names.ally} reads the decision as evidence about who ${signals.names.protagonist} is becoming.`,
      consequences: ['A relationship is renegotiated in public', 'A short-term advantage becomes visible', 'The old plan loses its default status'],
      canonRisk: 'Check that every character present has a reason to know the decision was made.',
    },
    {
      label: 'Delayed cost',
      summary: `The decision looks survivable for two chapters. Then the cost arrives through the unresolved thread “${signals.thread?.name || 'the old promise'}”: the person who benefits is not the one who paid.`,
      consequences: ['A future reveal gains a personal price', 'The protagonist’s credibility is tested', 'An ally’s trust becomes conditional'],
      canonRisk: 'The debt must be planted before it is collected, or it will read as a new rule.',
    },
    {
      label: 'Relationship fracture',
      summary: `${signals.names.ally} does not argue; they simply stop offering the truth first. The decision does not end the relationship, but it changes the order of disclosure — and that changes what ${signals.names.protagonist} can learn in time.`,
      consequences: ['Information arrives later and less complete', 'The protagonist must ask directly', 'A former certainty becomes a negotiation'],
      canonRisk: 'Preserve the ally’s existing loyalty; make the shift procedural before it becomes emotional.',
    },
    {
      label: 'World-level pressure',
      summary: `An institution treats “${core}” as a precedent. ${signals.names.antagonist} can now justify a response that was previously unthinkable, and ordinary people begin choosing sides for reasons of their own.`,
      consequences: ['The antagonist gains legitimacy', 'A location becomes unsafe', 'A minor character becomes a witness'],
      canonRisk: 'Keep the institution’s existing rules intact; show the precedent being applied, not rewritten.',
    },
    {
      label: 'Narrative fork',
      summary: `The story can continue either as a tragedy of good intentions or as a slower study of repair. The fork is not the decision itself but who is allowed to name it first.`,
      consequences: ['Two distinct endings become available', 'The protagonist’s self-image is tested', 'The reader’s sympathy may split'],
      canonRisk: 'This is a planning fork, not a fact. It belongs on a branch or in an outline until the prose commits.',
    },
  ];
  return scenarios.slice(0, requested).map((scenario, index) => ({
    id: `what-if-${index + 1}`,
    ...scenario,
    decision: cleanDecision,
    alternativeStoryline: `If ${signals.names.protagonist} chooses “${core}”, ${scenario.summary.split('. ')[0]}.`,
    compareToCanon: `In the current branch, the next recorded beat is still ${signals.chapter ? `“${signals.title}”` : 'the next chapter'}. This exploration does not alter that branch.`,
    source: 'local-pattern',
    speculative: true,
  }));
}

/* --------------------------------------------------------------- endings */

const ENDING_TEMPLATES = [
  {
    key: 'cost',
    title: 'The cost is paid in public',
    summary: signals => `${signals.names.protagonist} wins the thing they said they wanted, and the room sees what it took. ${signals.names.antagonist} is not defeated so much as made unnecessary; the old order ends because nobody can pretend it is safe anymore.`,
    beats: signals => [`The central conflict reaches its clearest point.`, `${signals.names.protagonist} chooses the price rather than the prize.`, `A witness names the cost aloud.`, `The final image returns to ${signals.location?.name || 'the first place'}, changed by who is standing in it.`],
  },
  {
    key: 'refusal',
    title: 'The quiet refusal',
    summary: signals => `The expected confrontation never happens. ${signals.names.protagonist} refuses the role the story has been preparing for them, and the antagonist is left holding a victory that no longer means anything. The unresolved thread stays unresolved — but now it is a choice, not a wound.`,
    beats: signals => [`The setup for the final battle completes.`, `${signals.names.protagonist} turns away from the offered role.`, `The antagonist must decide what to do without an opponent.`, `An ordinary detail closes the story; the world does not applaud.`],
  },
  {
    key: 'door',
    title: 'The door left open',
    summary: signals => `The immediate danger ends, but the mystery does not. ${signals.names.ally} leaves one question unanswered on purpose, and ${signals.names.protagonist} chooses not to force it. The last movement is toward a future the reader can imagine rather than one the text explains.`,
    beats: signals => [`The visible threat is resolved.`, `A new piece of evidence suggests the deeper pattern continues.`, `${signals.names.ally} asks whether they should stop.`, `${signals.names.protagonist} chooses what to carry and what to leave.`],
  },
  {
    key: 'inheritance',
    title: 'The inheritance changes hands',
    summary: signals => `The object or title at the centre of the story survives, but not in the shape anyone expected. ${signals.names.antagonist} is forced to witness the transfer of meaning, and ${signals.names.protagonist} must decide whether to keep the inheritance or break it.`,
    beats: signals => [`The contested object changes possession.`, `Its old justification is spoken aloud and fails.`, `${signals.names.protagonist} chooses a use the original owner never imagined.`, `The final line measures the distance between possession and responsibility.`],
  },
];

export function generateEndings(data, { tone = 'fitting', count = 3 } = {}) {
  const signals = storySignals(data, null);
  const requested = Math.max(2, Math.min(4, Number(count) || 3));
  return ENDING_TEMPLATES.slice(0, requested).map((template, index) => ({
    id: `ending-${template.key}-${index + 1}`,
    title: template.title,
    tone,
    summary: template.summary(signals),
    beats: template.beats(signals),
    canonBasis: [
      `Built from the current arc${signals.thread ? ` and the open thread “${signals.thread.name}”` : ''}`,
      signals.names.protagonist !== 'the protagonist' ? `Protagonist: ${signals.names.protagonist}` : '',
      signals.location ? `Recurring setting: ${signals.location.name}` : '',
    ].filter(Boolean),
    source: 'local-pattern',
    speculative: true,
    selected: false,
    note: 'An ending version only. It does not edit the manuscript or change the active branch.',
  }));
}

/* --------------------------------------------------------- character simulation */

export function simulateCharacter(data, character, situation, chapterNumber) {
  const name = character?.name || 'This character';
  const first = name.split(/\s+/)[0];
  const state = characterStateAt(character, chapterNumber);
  const psychology = character?.psychology || {};
  const identity = character?.identity || {};
  const goals = listOf(identity.goals || character?.goals || psychology.externalGoal || psychology.coreDesire);
  const motivations = listOf(identity.motivations || character?.motivations || psychology.coreDesire);
  const weaknesses = listOf(identity.weaknesses || character?.weaknesses || psychology.greatestFear || psychology.emotionalVulnerabilities);
  const boundaries = psychology.moralBoundaries || identity.moralBoundaries;
  const decisionStyle = psychology.decisionMaking || identity.decisionMaking || character?.decisionMaking;
  const speech = identity.speechPatterns || character?.speechPatterns || psychology.communicationStyle;
  const history = historyAt(data, chapterNumber);
  const known = knownSecretsAt(data, character?.id, chapterNumber);
  const relationships = relationshipsOf(data, character?.id, chapterNumber);
  const allSecrets = (data?.secrets || []).length;
  const hidden = Math.max(0, allSecrets - known.length);
  const trustLabel = state.trust >= 65 ? 'high' : state.trust >= 35 ? 'guarded' : 'low';
  const stability = state.emotionalStability >= 65 ? 'steady' : state.emotionalStability >= 40 ? 'stretched' : 'fragile';
  const decision = decisionStyle
    ? decideBeat(decisionStyle, first)
    : `gathers the one fact that changes the balance, then acts to protect the person most exposed`;
  const boundary = boundaries ? firstSentenceOf(boundaries, 220) : 'will not trade an innocent life for a tactical advantage';
  const goalsLine = goals.length ? goals[0] : 'keep the people they are responsible for alive';
  const cost = weaknesses.length ? weaknesses[0] : 'being seen as the person who could have prevented it';
  const line = dialogueLine(first, psychology.communicationStyle || identity.speechPatterns || '', situation);
  const grounding = [
    { label: 'State at this chapter', value: `trust ${state.trust ?? 'not recorded'}, emotional stability ${state.emotionalStability ?? 'not recorded'}, motivation ${state.motivation ?? 'not recorded'} (${stability})` },
    { label: 'Decision style', value: decisionStyle || 'Not recorded — the local reading falls back to protecting the exposed person.' },
    { label: 'Moral boundary', value: boundary },
    { label: 'Known secrets', value: known.length ? known.map(secret => secret.title).join('; ') : 'No revealed secrets recorded for this character at this chapter.' },
    { label: 'History signals', value: history.length ? history.slice(-3).map(event => `Ch. ${event.chapter}: ${event.title}`).join(' · ') : 'No timeline events at or before this chapter.' },
  ];
  return {
    prediction: [
      `${name} would treat “${clean(situation, 300)}” as a problem of sequence, not of feeling: ${decision}. Because they are trying to ${String(goalsLine).replace(/\.$/, '')}, the first move serves that aim even when it looks passive.`,
      `Their ${trustLabel} trust and ${stability} state make the next step conditional. ${relationships.length ? `The nearest relationship in play is with ${relationships[0].label || relationships[0].to}; ` : ''}they will test whether the other person can hear a refusal before they offer a real answer.`,
      `The cost is ${String(cost).replace(/\.$/, '')}. ${boundaries ? `They hold the line at ${boundary.replace(/\.$/, '')}, which rules out the cleanest option.` : 'Without a recorded boundary, the local reading assumes they protect the exposed person and pay for it later.'}`,
    ].join('\n\n'),
    reasoning: [
      `Profile: ${psychology.publicIdentity || 'no public identity recorded'}`,
      `Goal: ${goalsLine}`,
      `Motivation: ${motivations[0] || 'not recorded'}`,
      `Decision style: ${decisionStyle || 'not recorded'}`,
      `State: trust ${state.trust ?? 'unknown'}, stability ${state.emotionalStability ?? 'unknown'}`,
      `Knowledge: ${known.length} known secret(s); ${hidden} secret(s) remain outside this character's knowledge.`,
    ],
    dialogue: line,
    behaviour: { sequence: decision, boundary, likelyCost: cost },
    grounding,
    history,
    knowledge: known.map(secret => ({ id: secret.id, title: secret.title })),
    relationships,
    state,
    constraints: [
      boundaries ? `Would not cross: ${boundary}` : '',
      hidden ? `${hidden} secret(s) are not available to this character and must not be used in the answer.` : '',
    ].filter(Boolean),
    confidence: 'local inference from recorded fields — a plausible reading, not canon',
    chapter: chapterNumber,
    source: 'local-character-model',
  };
}

function decideBeat(style, first) {
  if (/evidence|observ|gather|analy/i.test(style)) return `${first} gathers the one piece of evidence that would change the balance, then acts before the opposing side can frame the story`;
  if (/protect|people|stability|duty|loyal/i.test(style)) return `${first} moves the most exposed person out of the line of consequence first, and accepts the tactical cost of doing so`;
  if (/impuls|challenge|confront|decisive|act/i.test(style)) return `${first} names the conflict out loud before anyone is ready, forcing the room to choose a side`;
  return `${first} asks a question that sounds procedural and is actually a test, then makes the smallest irreversible move available`;
}

function dialogueLine(first, style, situation) {
  const subject = clean(situation, 120).replace(/[.!?]+$/, '');
  if (/formal|measured|duty|indirect|regal|authorit/i.test(style)) return `“We will speak of ${subject} once. After that, I expect a decision, not a debate.”`;
  if (/wry|dry|sarcas|witty|quick/i.test(style)) return `“${subject.charAt(0).toUpperCase() + subject.slice(1)}. Good. I was beginning to think this would be easy.”`;
  if (/gentle|warm|patient|observ|compassion/i.test(style)) return `“Tell me what you need me to hear first — then I will tell you what I can do.”`;
  return `“I know what this asks of you. Ask me anyway.”`;
}

/* --------------------------------------------------------- branching plan */

export function planStoryBranch(data, decision, { chapterId = null, branchName = '' } = {}) {
  const signals = storySignals(data, chapterId);
  const core = clean(decision, 400).replace(/^what if\s+/i, '').replace(/[.!?]+$/, '');
  const forkChapter = signals.chapterNumber;
  const name = clean(branchName, 120) || `What if: ${core.slice(0, 80)}` || 'Alternative storyline';
  return {
    name,
    forkChapter,
    premise: `A planning branch from chapter ${forkChapter} exploring: ${core}.`,
    choices: [
      {
        id: 'choice-immediate', label: 'Choose the immediate need',
        summary: `${signals.names.protagonist} acts on the decision now and handles the fallout in public.`,
        consequences: ['The scene gains momentum', 'An ally may feel bypassed', 'The antagonist learns the protagonist’s priority'],
        canonRisk: 'Check who is physically present and what they already know.',
        sceneBeat: `${signals.names.protagonist} makes the call before the room can agree on a process.`,
      },
      {
        id: 'choice-deliberate', label: 'Buy time and test the room',
        summary: `${signals.names.protagonist} asks one question, watches who answers first, and delays commitment.`,
        consequences: ['Suspense rises through delay', 'A hidden alliance can surface', 'The opportunity may close'],
        canonRisk: 'The delay needs a visible cost, or it will read as indecision.',
        sceneBeat: `A seemingly procedural question exposes a disagreement in the group.`,
      },
      {
        id: 'choice-refuse', label: 'Refuse the premise',
        summary: `${signals.names.protagonist} rejects the terms of the decision and forces a third option into view.`,
        consequences: ['The protagonist’s agency is foregrounded', 'A rule or resource must support the third option', 'The original plan is retired'],
        canonRisk: 'The third option must be built from an established resource, not invented for convenience.',
        sceneBeat: `The expected choice is named aloud, then declined with a concrete alternative.`,
      },
    ],
    comparison: {
      original: `The active branch continues unchanged from chapter ${forkChapter}.`,
      alternate: `This plan becomes a separate storyline; the original chapters remain intact.`,
    },
    caveat: 'This is an outline for a separate branch. Creating the branch makes a copy; it does not rewrite the main storyline.',
  };
}
