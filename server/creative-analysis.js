/*
 * Phase 9 — advanced creative-intelligence analysis.
 *
 * Every function here is deliberately transparent about what it measured and
 * what it inferred. The critic, dialogue reviewer and emotional graph are
 * authoring aids built from countable text signals plus clearly-labelled
 * heuristics — never objective verdicts on a story's quality.
 *
 * The functions are pure: they read story data and return new objects. They
 * never mutate the manuscript, the branch, or the story store. Route handlers
 * in creative-intelligence.js own persistence.
 */
import { secretMentioned } from './knowledge.js';
import { tokenize, jaccard, isActiveMemory, suggestMemories } from './memory.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const round = (value, places = 2) => Math.round(value * 10 ** places) / 10 ** places;

export const stripHtml = value => String(value || '')
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>')
  .replace(/&quot;/gi, '"')
  .replace(/[ \t]+/g, ' ')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

export const plainChapter = chapter => stripHtml(chapter?.content || '');
export const sortedChapters = data => [...(data?.chapters || [])]
  .sort((left, right) => (Number(left.number) || 0) - (Number(right.number) || 0));

export function chapterNumberFor(data, chapterId) {
  if (!chapterId) return Math.max(0, ...sortedChapters(data).map(chapter => Number(chapter.number) || 0));
  const chapter = (data?.chapters || []).find(item => item.id === chapterId);
  return chapter ? Number(chapter.number) || 1 : Math.max(0, ...sortedChapters(data).map(item => Number(item.number) || 0));
}

export function charactersOf(data) {
  return (data?.entities || []).filter(entity => entity.type === 'Character');
}

export function nameOf(data, id) {
  return (data?.entities || []).find(entity => entity.id === id)?.name || '';
}

/* ------------------------------------------------------------ emotion graph */

const POSITIVE = new Set('hope hopeful warm warmth light laugh laughter trust trusted gentle relief love loved safe safety kind kindness bright glad smile courage courageous promise healing heal joy delight wonder beautiful calm comfort welcome free freedom home'.split(' '));
const NEGATIVE = new Set('fear afraid fear cold dark darkness blood grief loss lost pain pain anger hate hated dead death danger dangerous threat threaten betrayal betrayed sorrow tears scream screams shadow shadows broken lonely dread guilt shame despair hopeless wound suffering cruel terror panic mourn mourning'.split(' '));
const TENSION = new Set('sudden silence silenced waiting hidden secret secrets shadow shadows blood scream shattered threat cold dark danger fear quiet still breath edge warning locked sealed trap running chase alarm fracture fracture unknown'.split(' '));
const EMOTION_LEXICON = {
  joy: new Set('hope warm laugh laughter love joy delight smile glad bright comfort welcome beautiful free freedom celebrate'.split(' ')),
  fear: new Set('fear afraid dread terror panic threat danger warning shadow cold dark uncertain uncertain awake'.split(' ')),
  anger: new Set('anger hate rage fury furious cruel betrayed betrayal fight strike shout demand'.split(' ')),
  sadness: new Set('grief loss lost sorrow tears mourn mourning lonely pain wound regret broken despair hopeless'.split(' ')),
  trust: new Set('trust trusted promise loyal loyalty honesty honest safe safety protect gentle comfort'.split(' ')),
  surprise: new Set('sudden unexpected shock surprise reveal secret stranger impossible strange'.split(' ')),
};

const countMatches = (tokens, lexicon) => { let sum = 0; for (const token of tokens) if (lexicon.has(token)) sum += 1; return sum; };
const percent = value => `${Math.round(value * 100)}%`;

/**
 * Chapter-level emotional signal from a small, inspectable lexicon.
 * It is a reading aid, not an emotion measurement or a score of quality.
 */
export function emotionalGraph(data) {
  const chapters = sortedChapters(data);
  const points = chapters.map(chapter => {
    const text = plainChapter(chapter);
    const tokens = tokenize(text);
    const words = text.split(/\s+/).filter(Boolean).length;
    const positive = countMatches(tokens, POSITIVE);
    const negative = countMatches(tokens, NEGATIVE);
    const tension = countMatches(tokens, TENSION);
    const emotionalHits = positive + negative;
    const valence = emotionalHits ? round((positive - negative) / emotionalHits) : 0;
    const intensity = words ? round(clamp((emotionalHits / words) * 55, 0, 1)) : 0;
    const tensionIndex = words ? round(clamp((tension / words) * 45, 0, 1)) : 0;
    const emotionScores = Object.entries(EMOTION_LEXICON).map(([emotion, lexicon]) => ({ emotion, hits: countMatches(tokens, lexicon) }));
    emotionScores.sort((left, right) => right.hits - left.hits || left.emotion.localeCompare(right.emotion));
    const top = emotionScores[0];
    return {
      chapterId: chapter.id,
      chapter: Number(chapter.number) || 1,
      title: chapter.title || `Chapter ${chapter.number}`,
      words,
      valence,
      intensity,
      tension: tensionIndex,
      dominantEmotion: top?.hits ? top.emotion : 'neutral',
      emotionScores: emotionScores.filter(item => item.hits > 0).slice(0, 4),
      evidence: {
        positiveHits: positive,
        negativeHits: negative,
        tensionHits: tension,
        note: words < 80 ? 'Short chapter: the estimate is especially rough.' : 'Counts are based on a fixed, visible word list.',
      },
      confidence: words < 80 ? 'low' : words < 350 ? 'medium' : 'medium-high',
    };
  });

  const characters = charactersOf(data).map(character => {
    const history = [...(character.stateHistory || [])]
      .filter(entry => Number.isFinite(Number(entry.chapter)))
      .sort((left, right) => Number(left.chapter) - Number(right.chapter));
    const state = character.state || {};
    const finalPoint = history.at(-1) || { chapter: Number(state.chapter) || chapters.at(-1)?.number || 1, ...state };
    const firstPoint = history[0] || finalPoint;
    const series = history.length ? history : [finalPoint];
    const values = series.map(entry => Number(entry.emotionalStability ?? entry.stability ?? 50) || 0);
    const spread = values.length > 1 ? Math.max(...values) - Math.min(...values) : 0;
    const change = Number(finalPoint.emotionalStability ?? finalPoint.stability ?? 0) - Number(firstPoint.emotionalStability ?? firstPoint.stability ?? 0);
    const label = spread >= 22 ? 'volatile' : change >= 8 ? 'rising' : change <= -8 ? 'falling' : 'steady';
    return {
      characterId: character.id,
      name: character.name,
      role: character.role || '',
      label,
      change: round(change, 1),
      spread: round(spread, 1),
      points: series.map(entry => ({
        chapter: Number(entry.chapter) || 1,
        emotionalStability: Number(entry.emotionalStability ?? entry.stability ?? 0) || null,
        trust: Number(entry.trust ?? 0) || null,
        confidence: Number(entry.confidence ?? 0) || null,
        motivation: Number(entry.motivation ?? 0) || null,
      })),
      note: history.length < 2
        ? 'Only one recorded state — add state snapshots to see an arc.'
        : `Stability moves ${change >= 0 ? 'up' : 'down'} ${Math.abs(round(change, 1))} points across ${history.length} snapshots; spread ${round(spread, 1)}.`,
    };
  });

  const overallValence = points.length ? round(points.reduce((sum, point) => sum + point.valence, 0) / points.length) : 0;
  const overallTension = points.length ? round(points.reduce((sum, point) => sum + point.tension, 0) / points.length) : 0;
  const peak = [...points].sort((left, right) => right.tension - left.tension)[0] || null;
  return {
    points,
    characters,
    overall: {
      valence: overallValence,
      tension: overallTension,
      chapters: points.length,
      words: points.reduce((sum, point) => sum + point.words, 0),
      peakTensionChapter: peak ? { chapter: peak.chapter, title: peak.title, tension: peak.tension } : null,
    },
    method: 'lexical-heuristic',
    scale: { valence: '-1 (negative) to 1 (positive)', intensity: '0 to 1', tension: '0 to 1' },
    caveat: 'A transparent word-count estimate of emotional language. It cannot know tone, irony, subtext or reader response. Treat it as a prompt for rereading, not as a fact.',
  };
}

/* ---------------------------------------------------------- foreshadowing */

function firstSentence(text, max = 240) {
  const sentence = String(text || '').replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/)[0] || '';
  return sentence.length > max ? `${sentence.slice(0, max - 1).trim()}…` : sentence;
}

function evidenceFor(data, secret) {
  const chapters = sortedChapters(data);
  const found = [];
  for (const chapter of chapters) {
    const text = plainChapter(chapter);
    if (!text || !secretMentioned(text, secret)) continue;
    const at = text.search(new RegExp(String(secret.title || '').split(/\s+/).filter(word => word.length > 3).map(escapeRegExp).filter(Boolean).join('|') || '$.', 'i'));
    const start = at > 0 ? Math.max(0, at - 55) : 0;
    found.push({ chapterId: chapter.id, chapter: Number(chapter.number) || 1, excerpt: start ? `…${text.slice(start, start + 180).trim()}…` : firstSentence(text, 180) });
  }
  return found;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Combine the story's secrets, mysteries and unresolved threads with manual
 * clue records into one tracker. Nothing is treated as a "clue" just because
 * a secret exists — evidence in the manuscript is recorded explicitly.
 */
export function deriveForeshadowing(data, manual = []) {
  const chapters = sortedChapters(data);
  const currentChapter = Math.max(0, ...chapters.map(chapter => Number(chapter.number) || 0));
  const clues = [];
  for (const secret of (data?.secrets || [])) {
    const evidence = evidenceFor(data, secret);
    const plantedChapter = evidence[0]?.chapter || null;
    const plannedChapter = Number(secret.plannedChapter) || null;
    const revealedChapter = Number(secret.actualChapter) || null;
    const status = revealedChapter ? 'revealed'
      : plannedChapter && plannedChapter <= currentChapter ? 'due'
        : plannedChapter ? 'scheduled'
          : 'untracked';
    clues.push({
      id: `clue-${secret.id}`,
      sourceId: secret.id,
      source: 'secret',
      kind: secret.kind || 'Unrevealed information',
      title: secret.title,
      description: firstSentence(secret.description, 320),
      plantedChapter,
      plannedChapter,
      revealedChapter,
      status,
      evidence,
      risk: status === 'due' ? `Planned for chapter ${plannedChapter}, which is already written; it has not been revealed in the story data.`
        : !plantedChapter && plannedChapter ? 'No clear planted mention found in the manuscript yet.'
          : '',
      note: secret.notes || '',
      editable: false,
    });
  }

  for (const entity of (data?.entities || []).filter(item => item.type === 'Plot thread' || item.type === 'Mystery')) {
    const text = `${entity.name || ''} ${entity.description || ''}`;
    const mentions = chapters.filter(chapter => {
      const content = plainChapter(chapter);
      return content && String(entity.name || '').split(/\s+/).filter(word => word.length > 3).some(word => new RegExp(`\\b${escapeRegExp(word)}\\b`, 'i').test(content));
    }).map(chapter => ({ chapterId: chapter.id, chapter: Number(chapter.number) || 1 }));
    const resolved = entity.resolved === true || Boolean(entity.resolvedChapter) || /resolved|closed/i.test(String(entity.status || ''));
    clues.push({
      id: `clue-${entity.id}`,
      sourceId: entity.id,
      source: entity.type === 'Mystery' ? 'mystery' : 'thread',
      kind: entity.type,
      title: entity.name,
      description: firstSentence(entity.description, 320),
      plantedChapter: mentions[0]?.chapter || Number(entity.plantedChapter) || null,
      plannedChapter: Number(entity.revealChapter || entity.resolvedChapter) || null,
      revealedChapter: resolved ? Number(entity.resolvedChapter) || currentChapter : null,
      status: resolved ? 'revealed' : mentions.length ? 'open' : 'untracked',
      evidence: mentions.slice(0, 4),
      risk: !resolved && mentions.length ? 'Introduced in the manuscript and still unresolved — a reader may expect a payoff.' : '',
      note: text.slice(0, 120),
      editable: false,
    });
  }

  for (const event of (data?.timeline || []).filter(item => item.foreshadowing === true || /clue|omen|prophecy|foreshadow|hint/i.test(`${item.type || ''} ${item.title || ''}`))) {
    clues.push({
      id: `clue-${event.id}`,
      sourceId: event.id,
      source: 'timeline',
      kind: event.type || 'Timeline hint',
      title: event.title,
      description: firstSentence(event.description, 320),
      plantedChapter: Number(event.chapter) || null,
      plannedChapter: Number(event.revealChapter) || null,
      revealedChapter: event.revealed === true ? currentChapter : null,
      status: event.revealed === true ? 'revealed' : 'open',
      evidence: Number(event.chapter) ? [{ chapter: Number(event.chapter) }] : [],
      risk: '',
      note: '',
      editable: false,
    });
  }

  for (const clue of manual) {
    if (!clue || !clue.title) continue;
    clues.push({
      id: clue.id,
      sourceId: clue.id,
      source: 'manual',
      kind: clue.kind || 'Clue',
      title: clue.title,
      description: clue.description || '',
      plantedChapter: Number(clue.plantedChapter) || null,
      plannedChapter: Number(clue.plannedChapter) || null,
      revealedChapter: clue.status === 'revealed' ? Number(clue.revealedChapter) || currentChapter : Number(clue.revealedChapter) || null,
      status: clue.status || 'open',
      evidence: [],
      risk: clue.status === 'open' && clue.plannedChapter && Number(clue.plannedChapter) <= currentChapter ? 'The planned reveal chapter is already past.' : '',
      note: clue.note || '',
      editable: true,
    });
  }

  clues.sort((left, right) => (left.plantedChapter || 9999) - (right.plantedChapter || 9999) || (left.plannedChapter || 9999) - (right.plannedChapter || 9999) || String(left.title).localeCompare(String(right.title)));
  const summary = {
    total: clues.length,
    planted: clues.filter(clue => clue.plantedChapter).length,
    scheduled: clues.filter(clue => clue.status === 'scheduled').length,
    open: clues.filter(clue => clue.status === 'open').length,
    due: clues.filter(clue => clue.status === 'due').length,
    revealed: clues.filter(clue => clue.status === 'revealed').length,
    unplanted: clues.filter(clue => clue.plannedChapter && !clue.plantedChapter).length,
    currentChapter,
  };
  return {
    clues,
    summary,
    method: 'manuscript-evidence + story metadata',
    caveat: 'A mention is not proof that a clue was planted deliberately. Use evidence excerpts to judge intent; the tracker cannot read subtext.',
  };
}

/* -------------------------------------------------------------- dialogue */

const FORMAL_MARKERS = /\b(must|shall|indeed|perhaps|therefore|however|nevertheless|sir|my lord|your majesty|cannot|do not|will not)\b/i;
const SLANG_MARKERS = /\b(gonna|wanna|kinda|sorta|yeah|nah|gotta|dude|buddy|okay|ok|like)\b/i;
const CONTRACTION = /\b\w+['’](?:t|s|re|ve|ll|d|m)\b/i;
const EXPOSITION = /\b(as you know|because|therefore|which means|remember when|let me explain|the reason is)\b/i;

function dialogueQuotes(text) {
  const quotes = [];
  const pattern = /[“"]([^”"\n]{2,600})[”"]/g;
  let match;
  while ((match = pattern.exec(text))) {
    const end = match.index + match[0].length;
    const nextOpen = text.indexOf('“', end);
    const nextStraight = text.indexOf('"', end);
    const next = [nextOpen, nextStraight].filter(index => index > end).sort((left, right) => left - right)[0] || end + 140;
    const previousClose = Math.max(text.lastIndexOf('”', match.index - 1), text.lastIndexOf('"', match.index - 1));
    const beforeStart = previousClose >= 0 ? previousClose + 1 : Math.max(0, match.index - 140);
    quotes.push({
      text: match[1].trim(),
      start: match.index,
      end,
      before: text.slice(beforeStart, match.index),
      after: text.slice(end, next),
    });
  }
  return quotes;
}

function speakerFor(quote, characters) {
  // Attribution is a proximity problem, but the next quote's speaker is not a
  // candidate for this quote. Look at the words directly after the line first,
  // then the words directly before it.
  const matchName = text => {
    const full = characters
      .map(character => ({ character, at: text.toLowerCase().indexOf(character.name.toLowerCase()) }))
      .filter(entry => entry.at >= 0)
      .sort((left, right) => left.at - right.at)[0];
    if (full) return full.character;
    const first = characters
      .map(character => {
        const name = character.name.split(/\s+/)[0];
        return { character, at: text.toLowerCase().indexOf(name.toLowerCase()) };
      })
      .filter(entry => entry.at >= 0)
      .sort((left, right) => left.at - right.at)[0];
    return first?.character || null;
  };
  const after = matchName(quote.after);
  if (after) return { character: after, attributed: true };
  const before = matchName(quote.before);
  return before ? { character: before, attributed: true } : { character: null, attributed: false };
}

const voiceFingerprint = lines => {
  const words = lines.reduce((sum, line) => sum + line.split(/\s+/).filter(Boolean).length, 0);
  return {
    lines: lines.length,
    avgWords: lines.length ? round(words / lines.length, 1) : 0,
    questions: lines.filter(line => line.includes('?')).length,
    exclamations: lines.filter(line => line.includes('!')).length,
    contractions: lines.filter(line => CONTRACTION.test(line)).length,
    formal: lines.filter(line => FORMAL_MARKERS.test(line)).length,
    slang: lines.filter(line => SLANG_MARKERS.test(line)).length,
  };
};

/**
 * Flag patterns a writer may want to review. A flag is a question, not a
 * rul against "unnatural dialogue": rhythm and stylisation can be choices.
 */
export function analyzeDialogue(data, { chapterId = null, text = null, characters = null } = {}) {
  const cast = characters || charactersOf(data);
  const scoped = chapterId ? sortedChapters(data).filter(chapter => chapter.id === chapterId) : sortedChapters(data);
  const sources = text ? [{ id: null, title: 'Supplied excerpt', number: null, content: text }] : scoped;
  const qs = [];
  for (const source of sources) {
    for (const quote of dialogueQuotes(plainChapter(source))) {
      const speaker = speakerFor(quote, cast);
      qs.push({ ...quote, chapterId: source.id, chapter: Number(source.number) || null, sourceTitle: source.title, speakerId: speaker.character?.id || null, speaker: speaker.character?.name || 'Unattributed', attributed: speaker.attributed });
    }
  }
  const bySpeaker = new Map();
  for (const quote of qs) {
    const key = quote.speakerId || 'unattributed';
    if (!bySpeaker.has(key)) bySpeaker.set(key, []);
    bySpeaker.get(key).push(quote);
  }
  const voices = [...bySpeaker.entries()].map(([id, lines]) => {
    const character = cast.find(item => item.id === id);
    const fingerprint = voiceFingerprint(lines.map(line => line.text));
    const style = `${character?.psychology?.communicationStyle || ''} ${character?.identity?.speechPatterns || ''} ${character?.speechPatterns || ''}`.trim();
    return {
      characterId: id === 'unattributed' ? null : id,
      name: character?.name || 'Unattributed',
      styleProfile: style.slice(0, 240),
      expectedFormal: /formal|measured|precise|indirect|distant|regal|authorit/i.test(style),
      expectedCasual: /casual|wry|dry|sarcas|quick|witty|informal|warm/i.test(style),
      fingerprint,
      examples: lines.slice(0, 3).map(line => line.text.slice(0, 180)),
    };
  });

  const issues = [];
  const addIssue = issue => issues.push({ id: `dlg-${issues.length + 1}-${Date.now().toString(36)}`, confidence: 'heuristic', caveat: 'A pattern to review in context, not proof of a mistake.', ...issue });
  const chapterGroups = new Map();
  for (const quote of qs) {
    const key = quote.chapterId || 'excerpt';
    if (!chapterGroups.has(key)) chapterGroups.set(key, []);
    chapterGroups.get(key).push(quote);
  }
  for (const [key, quotes] of chapterGroups) {
    const unattributed = quotes.filter(quote => !quote.attributed);
    if (unattributed.length >= 2) addIssue({
      type: 'attribution', severity: 'medium', area: 'Dialogue attribution', chapter: quotes[0].chapter,
      message: `${unattributed.length} quoted lines have no nearby speaker name.`,
      evidence: unattributed.slice(0, 3).map(quote => quote.text.slice(0, 140)),
      question: 'Could a reader lose track of who is speaking, or is the ambiguity intentional?',
    });
    let run = 0;
    for (let index = 0; index < quotes.length; index += 1) {
      run = index && quotes[index].start - quotes[index - 1].end < 45 ? run + 1 : 0;
      if (run >= 3) {
        addIssue({ type: 'talking-heads', severity: 'low', area: 'Scene rhythm', chapter: quotes[0].chapter, message: 'Four or more quoted lines arrive with almost no narrative beat between them.', evidence: quotes.slice(index - 3, index + 1).map(quote => quote.text.slice(0, 100)), question: 'Would a gesture, silence or setting detail make this exchange easier to stage?' });
        break;
      }
    }
    const source = sources.find(item => item.id === key) || { title: 'Excerpt' };
    const raw = plainChapter(source);
    const quoteLength = quotes.reduce((sum, quote) => sum + quote.text.length, 0);
    if (raw.length > 250 && quoteLength / raw.length > 0.72 && quotes.length >= 3) addIssue({
      type: 'dialogue-heavy', severity: 'low', area: 'Narration balance', chapter: quotes[0].chapter,
      message: 'Dialogue occupies most of this chapter; narration and interiority are sparse.',
      evidence: [`${quotes.length} quoted lines`, `${Math.round(quoteLength / raw.length * 100)}% of chapter text`],
      question: 'Is the scene meant to feel like a script, or would grounding details help the reader inhabit it?',
    });
  }

  for (const voice of voices.filter(item => item.characterId)) {
    const lines = qs.filter(quote => quote.speakerId === voice.characterId);
    const long = lines.filter(quote => quote.text.split(/\s+/).length > 45);
    if (long.length) addIssue({ type: 'long-speech', severity: 'low', area: 'Voice', characterId: voice.characterId, chapter: long[0].chapter, message: `${voice.name} has ${long.length} unusually long speech block${long.length === 1 ? '' : 's'}.`, evidence: long.slice(0, 2).map(quote => quote.text.slice(0, 160)), question: 'Would this character really say all of this at once, or can the scene interrupt them?' });
    const openers = new Map();
    for (const quote of lines) {
      const opener = quote.text.split(/\s+/).slice(0, 2).join(' ').toLowerCase().replace(/[^a-z' ]/g, '');
      if (opener) openers.set(opener, (openers.get(opener) || 0) + 1);
    }
    const repeated = [...openers.entries()].filter(([, count]) => count >= 3).sort((left, right) => right[1] - left[1])[0];
    if (repeated) addIssue({ type: 'repeated-opener', severity: 'low', area: 'Voice', characterId: voice.characterId, chapter: lines[0].chapter, message: `${voice.name} opens ${repeated[1]} lines with “${repeated[0]}…”.`, evidence: lines.filter(quote => quote.text.toLowerCase().startsWith(repeated[0])).slice(0, 3).map(quote => quote.text.slice(0, 120)), question: 'Is this a deliberate verbal tic, or has the rhythm become predictable?' });
    const formalLines = lines.filter(quote => FORMAL_MARKERS.test(quote.text));
    const slangLines = lines.filter(quote => SLANG_MARKERS.test(quote.text));
    if (voice.expectedFormal && slangLines.length > formalLines.length) addIssue({ type: 'voice-drift', severity: 'medium', area: 'Voice consistency', characterId: voice.characterId, chapter: slangLines[0].chapter, message: `${voice.name}'s profile reads formal or measured, but their dialogue leans on casual markers.`, evidence: slangLines.slice(0, 2).map(quote => quote.text.slice(0, 150)), question: 'Has the character relaxed over time, or is this a voice slip?' });
    if (voice.expectedCasual && formalLines.length > Math.max(2, slangLines.length + 2)) addIssue({ type: 'voice-drift', severity: 'low', area: 'Voice consistency', characterId: voice.characterId, chapter: formalLines[0].chapter, message: `${voice.name}'s profile reads casual or wry, but most dialogue is unusually formal.`, evidence: formalLines.slice(0, 2).map(quote => quote.text.slice(0, 150)), question: 'Is the formality situational — a courtroom, a threat — or has the voice shifted for good?' });
    const exposition = lines.filter(quote => quote.text.split(/\s+/).length > 22 && EXPOSITION.test(quote.text));
    if (exposition.length) addIssue({ type: 'exposition-dialogue', severity: 'low', area: 'Dialogue', characterId: voice.characterId, chapter: exposition[0].chapter, message: `${voice.name} explains background in dialogue.`, evidence: exposition.slice(0, 2).map(quote => quote.text.slice(0, 180)), question: 'Would this information land better as action, subtext or a shorter exchange?' });
  }

  return {
    issues: issues.slice(0, 40),
    voices,
    quotes: qs.map(quote => ({ chapter: quote.chapter, sourceTitle: quote.sourceTitle, speaker: quote.speaker, speakerId: quote.speakerId, text: quote.text, attributed: quote.attributed })),
    summary: {
      quotes: qs.length,
      speakers: voices.filter(voice => voice.characterId).length,
      unattributed: qs.filter(quote => !quote.attributed).length,
      flagged: issues.length,
      chapters: sources.map(source => source.id).filter(Boolean).length,
      averageWordsPerLine: qs.length ? round(qs.reduce((sum, quote) => sum + quote.text.split(/\s+/).length, 0) / qs.length, 1) : 0,
    },
    method: 'quotation extraction + style heuristics',
    caveat: 'Dialogue is context-dependent. These flags point to patterns worth rereading; they are not proof that a line is wrong.',
  };
}

/* ------------------------------------------------------------- AI critic */

const CLICHES = [
  'heart pounded', 'blood ran cold', 'let out a breath', 'breath she didn\'t know', 'little did they know',
  'in the nick of time', 'only time will tell', 'a chill ran down', 'eyes widened', 'tears streamed',
  'world came crashing', 'deafening silence', 'at the end of the day', 'like a ton of bricks',
];
const PASSIVE = /\b(?:was|were|is|are|been|being)\s+\w+(?:ed|en)\b/gi;
const ADVERBS = /\b\w{4,}ly\b/gi;

const sentencesOf = text => String(text || '').replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+/g)?.map(sentence => sentence.trim()).filter(Boolean) || [];
const wordsOf = text => String(text || '').split(/\s+/).filter(token => /[a-z0-9]/i.test(token));
const syllablesOf = word => {
  const clean = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return 0;
  if (clean.length <= 3) return 1;
  const groups = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '').match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups?.length || 1);
};
const flesch = (words, sentences, syllables) => words && sentences ? round(206.835 - 1.015 * (words / sentences) - 84.6 * (syllables / words), 1) : 0;

/**
 * Produce a structured critique of the manuscript, a chapter, or a supplied
 * excerpt. Scores are explicitly "descriptive indicators" derived from
 * countable properties. The only interpretive output is phrased as questions
 * and carries a confidence label. This function never claims objectivity.
 */
export function critiqueStory(data, { chapterId = null, text = null, focus = 'all' } = {}) {
  const chapters = chapterId ? sortedChapters(data).filter(chapter => chapter.id === chapterId) : sortedChapters(data);
  const body = text ? stripHtml(text) : chapters.map(plainChapter).join('\n\n');
  const words = wordsOf(body);
  const sentences = sentencesOf(body);
  const syllableTotal = words.reduce((sum, word) => sum + syllablesOf(word), 0);
  const wordCount = words.length;
  const sentenceCount = sentences.length || 1;
  const avgSentence = round(wordCount / sentenceCount, 1);
  const longSentences = sentences.filter(sentence => wordsOf(sentence).length > 30).length;
  const shortSentences = sentences.filter(sentence => wordsOf(sentence).length <= 5).length;
  const dialogue = body.match(/[“”"]/g)?.length || 0;
  const dialogueChars = dialogueQuotes(body).reduce((sum, quote) => sum + quote.text.length, 0);
  const passive = body.match(PASSIVE)?.length || 0;
  const adverbs = body.match(ADVERBS)?.length || 0;
  const unique = new Set(words.map(word => word.toLowerCase())).size;
  const lexicalDiversity = wordCount ? round(unique / wordCount, 3) : 0;
  const clicheHits = CLICHES.filter(cliche => body.toLowerCase().includes(cliche));
  const repeated = new Map();
  const normalized = words.map(word => word.toLowerCase());
  for (let index = 0; index <= normalized.length - 4; index += 1) {
    const phrase = normalized.slice(index, index + 4).join(' ');
    if (phrase.length < 18) continue;
    repeated.set(phrase, (repeated.get(phrase) || 0) + 1);
  }
  const repeatedPhrases = [...repeated.entries()].filter(([, count]) => count >= 3).sort((left, right) => right[1] - left[1]).slice(0, 5);
  const chapterWords = chapters.map(chapter => ({ chapter: Number(chapter.number) || 1, title: chapter.title, words: plainChapter(chapter).split(/\s+/).filter(Boolean).length }));
  const lengths = chapterWords.map(item => item.words).filter(Boolean).sort((left, right) => left - right);
  const median = lengths.length ? lengths[Math.floor(lengths.length / 2)] : 0;
  const storyCharacters = charactersOf(data);
  const flat = storyCharacters.filter(character => {
    const history = character.stateHistory || [];
    if (history.length < 2) return true;
    const values = history.map(entry => Number(entry.emotionalStability) || 0);
    return Math.max(...values) - Math.min(...values) < 5;
  });
  const findings = [];
  const finding = (area, observation, evidence, { basis = 'measured text statistic', confidence = 'medium', question = '', type = 'observation' } = {}) => findings.push({
    id: `finding-${findings.length + 1}`, area, observation, evidence, basis, confidence, question, type,
  });

  if (chapterWords.length) {
    const shortest = [...chapterWords].sort((left, right) => left.words - right.words)[0];
    const longest = [...chapterWords].sort((left, right) => right.words - left.words)[0];
    if (median && shortest.words < median * 0.6) finding('Pacing', `Chapter ${shortest.chapter} is much shorter than the median chapter.`, `${shortest.words} words vs median ${median}.`, { question: 'Is the compression meant as a breath or a break, or does the chapter stop before its turn lands?', type: 'pattern' });
    if (median && longest.words > median * 1.7) finding('Pacing', `Chapter ${longest.chapter} is much longer than the median chapter.`, `${longest.words} words vs median ${median}.`, { question: 'Does the length earn itself with escalation, or is there a natural split point?', type: 'pattern' });
    const last = chapterWords.at(-1);
    if (last) {
      const tail = plainChapter(chapters.at(-1)).slice(-260);
      const hook = /[?—]|…|\b(?:but|until|then|when|if|before|after|yet|still)\b[^.!?]{0,80}[.!?]?$/i.test(tail);
      finding('Ending hook', hook ? 'The final chapter ends with an open or interrogative gesture.' : 'The final chapter ends on a settled statement.', hook ? tail.slice(-140) : tail.slice(-140), { basis: 'heuristic signal', confidence: 'low', question: 'Is the amount of closure here the amount you want a reader to feel?', type: 'question' });
    }
  }
  if (avgSentence > 26) finding('Readability', 'Sentences are long on average.', `${avgSentence} words per sentence; ${longSentences} sentence(s) over 30 words.`, { question: 'Would varying sentence length make key beats easier to feel, or is the density part of the voice?', type: 'pattern' });
  else if (avgSentence < 9 && sentenceCount > 4) finding('Readability', 'Sentences are very short on average.', `${avgSentence} words per sentence; ${shortSentences} sentence(s) of five words or fewer.`, { basis: 'heuristic signal', confidence: 'medium', question: 'Is the clipped rhythm building momentum, or flattening every beat into the same weight?', type: 'pattern' });
  if (clicheHits.length) finding('Originality indicators', 'Some familiar phrases appear.', clicheHits.map(cliche => `“${cliche}”`).join(', '), { basis: 'phrase-list match', confidence: 'medium', question: 'Does each phrase carry a specific image here, or could it be replaced with something only this story could say?', type: 'pattern' });
  if (repeatedPhrases.length) finding('Repetition', 'Several four-word phrases recur.', repeatedPhrases.map(([phrase, count]) => `“${phrase}” × ${count}`).join('; '), { basis: 'measured text statistic', confidence: 'medium', question: 'Is the repetition a motif, or an accidental rhythm?', type: 'pattern' });
  if (dialogueChars && body.length) {
    const ratio = dialogueChars / body.length;
    if (ratio > .55) finding('Dialogue balance', 'Dialogue dominates the selected text.', `${Math.round(ratio * 100)}% of characters sit inside quotations.`, { question: 'Would one more physical or interior beat anchor the exchange?', type: 'pattern' });
    if (ratio < .06 && wordCount > 600) finding('Dialogue balance', 'There is little direct speech in the selected text.', `${Math.round(ratio * 100)}% of characters sit inside quotations.`, { question: 'Is the distance from the characters intentional, or would a spoken line sharpen the conflict?', type: 'pattern' });
  }
  if (passive) finding('Narration', 'Passive constructions appear.', `${passive} possible passive construction(s) in ${wordCount} words.`, { basis: 'regex heuristic', confidence: 'low', question: 'Does the passive hide an actor you want the reader to see, or is the withheld agency the point?', type: 'pattern' });
  if (adverbs > Math.max(3, wordCount * .015)) finding('Narration', 'Adverb density is noticeable.', `${adverbs} “-ly” word(s).`, { basis: 'regex heuristic', confidence: 'low', question: 'Could stronger verbs carry part of this work?', type: 'pattern' });
  if (flat.length) finding('Character development', 'Some character records have little recorded change.', flat.slice(0, 4).map(character => character.name).join(', '), { basis: 'state-history comparison', confidence: 'medium', question: 'Is the stillness a deliberate trait, or is the change happening somewhere the state snapshots do not capture?', type: 'question' });
  if (data?.plotVersions?.length) finding('Structure', 'A plot outline exists and can be compared with the prose.', `${data.plotVersions.length} plot version(s) available.`, { basis: 'metadata', confidence: 'high', question: 'Do the scenes on the page still perform the turns the outline promises?', type: 'observation' });
  const openThreads = (data?.entities || []).filter(entity => entity.type === 'Plot thread' && !entity.resolved && !entity.resolvedChapter).length;
  if (openThreads) finding('Structure', 'Plot threads remain open.', `${openThreads} unresolved thread(s) recorded.`, { basis: 'metadata', confidence: 'high', question: 'Which of these are promises to the reader, and which can close quietly?', type: 'observation' });

  const metrics = {
    words: wordCount,
    sentences: sentenceCount,
    avgSentenceWords: avgSentence,
    longSentences,
    shortSentences,
    dialogueShare: body.length ? round(dialogueChars / body.length, 2) : 0,
    passiveConstructions: passive,
    adverbs,
    lexicalDiversity,
    readability: { fleschReadingEase: flesch(wordCount, sentenceCount, syllableTotal), interpretation: 'A conventional readability formula, useful for comparison inside this manuscript — not a measure of literary quality.' },
    repeatedPhrases: repeatedPhrases.map(([phrase, count]) => ({ phrase, count })),
    cliches: clicheHits,
  };
  const indicator = (value, meaning) => ({ value: Math.max(0, Math.min(100, Math.round(value))), meaning, label: 'descriptive indicator — not a grade', caveat: 'Signals are derived from text statistics and shortenings; another reader may weigh them differently.' });
  const oral = clamp(100 - avgSentence * 2.4 + lexicalDiversity * 28, 0, 100);
  const structure = clamp(100 - Math.min(45, Math.abs((chapterWords.at(-1)?.words || 0) - median) / Math.max(1, median) * 30) - openThreads * 2, 0, 100);
  const dialogueIndicator = clamp(dialogueChars ? Math.min(100, 45 + Math.min(55, dialogueChars / Math.max(1, wordCount) * 900)) : 48, 0, 100);
  const indicators = {
    readability: indicator(oral, 'How easily the prose moves at sentence level under a standard readability model.'),
    structural_clarity: indicator(structure, 'How evenly chapter length and recorded open threads distribute attention.'),
    dialogue_presence: indicator(dialogueIndicator, 'How much of the selected text is direct speech.'),
    lexical_variety: indicator(lexicalDiversity * 170, 'How varied the word choices are within this excerpt.'),
  };
  return {
    scope: { chapterId, focus, chapters: chapters.map(chapter => ({ id: chapter.id, number: chapter.number, title: chapter.title })), suppliedExcerpt: Boolean(text) },
    findings,
    indicators,
    metrics,
    summary: {
      headline: 'A set of observations to test against your intent — not a verdict on the story.',
      openingQuestions: [
        findings.find(item => item.area === 'Pacing')?.question,
        findings.find(item => item.area === 'Originality indicators')?.question,
        findings.find(item => item.area === 'Character development')?.question,
      ].filter(Boolean).slice(0, 3),
    },
    framing: {
      subjective: true,
      objectiveClaims: false,
      note: 'This critique combines countable text statistics with interpretive heuristics. It cannot establish quality, publishability or reader response. Every finding names its basis and confidence; treat it as a second pair of eyes, not a judge.',
      disclaimer: 'Subjective AI-assisted evaluation. The numbers describe patterns in the text, not objective facts about its worth.',
    },
    provider: 'local-heuristic',
    createdAt: new Date().toISOString(),
  };
}

/* --------------------------------------------------------- memory optimisation */

const VALID_MEMORY_KINDS = new Set(['character', 'relationship', 'world', 'location', 'event', 'object', 'rule', 'style', 'fact']);

/**
 * Suggest transparent, reversible memory housekeeping: merge near-duplicates,
 * archive stale suggestions, repair missing chapter links, and surface names
 * worth remembering. `suggestions` is never applied unless a route caller
 * explicitly chooses one.
 */
export function optimizeMemories(novel, data) {
  const memories = Array.isArray(novel?.memories) ? novel.memories : [];
  const chapterIds = new Set((data?.chapters || []).map(chapter => chapter.id));
  const branchIds = new Set((novel?.branches || []).map(branch => branch.id));
  const suggestions = [];
  const pairs = [];
  for (let left = 0; left < memories.length; left += 1) {
    for (let right = left + 1; right < memories.length; right += 1) {
      const first = memories[left]; const second = memories[right];
      if (!first?.title || !second?.title) continue;
      if (first.status === 'dismissed' || second.status === 'dismissed') continue;
      const similarity = jaccard(tokenize(`${first.title} ${first.body}`), tokenize(`${second.title} ${second.body}`));
      if (similarity >= .58) pairs.push({ first, second, similarity: round(similarity, 2) });
    }
  }
  for (const { first, second, similarity } of pairs.slice(0, 8)) {
    const keep = String(first.body || '').length >= String(second.body || '').length ? first : second;
    const drop = keep === first ? second : first;
    suggestions.push({
      id: `opt-merge-${keep.id}-${drop.id}`,
      type: 'merge',
      title: `Merge “${drop.title}” into “${keep.title}”`,
      reason: `The two memories share ${Math.round(similarity * 100)}% of their meaningful vocabulary; keeping both risks contradictory context.`,
      memoryIds: [keep.id, drop.id],
      apply: { op: 'merge', keepId: keep.id, dropId: drop.id, title: keep.title, body: keep.body, kind: keep.kind },
      reversible: true,
      confidence: similarity >= .72 ? 'high' : 'medium',
    });
  }
  for (const memory of memories) {
    if (memory.status === 'suggested') suggestions.push({
      id: `opt-review-${memory.id}`, type: 'review', title: `Review suggested memory “${memory.title}”`,
      reason: 'Suggested memories never influence generation until you activate or dismiss them. This one is still undecided.',
      memoryIds: [memory.id], apply: { op: 'dismiss', memoryId: memory.id }, reversible: true, confidence: 'high',
    });
    if (memory.chapterId && !chapterIds.has(memory.chapterId)) suggestions.push({
      id: `opt-orphan-${memory.id}`, type: 'repair', title: `Repair the chapter link on “${memory.title}”`,
      reason: 'The linked chapter no longer exists in this story; the memory is still active but has no reliable source.',
      memoryIds: [memory.id], apply: { op: 'unlink', memoryId: memory.id }, reversible: true, confidence: 'high',
    });
    if (memory.branchId && !branchIds.has(memory.branchId)) suggestions.push({
      id: `opt-branch-${memory.id}`, type: 'repair', title: `Clear the missing branch link on “${memory.title}”`,
      reason: 'The linked branch no longer exists in this story.',
      memoryIds: [memory.id], apply: { op: 'unlinkBranch', memoryId: memory.id }, reversible: true, confidence: 'high',
    });
    if (memory.kind && !VALID_MEMORY_KINDS.has(memory.kind)) suggestions.push({
      id: `opt-kind-${memory.id}`, type: 'repair', title: `Normalise the kind on “${memory.title}”`,
      reason: `“${memory.kind}” is not one of the memory kinds the retrieval layer weights.`,
      memoryIds: [memory.id], apply: { op: 'kind', memoryId: memory.id, kind: 'fact' }, reversible: true, confidence: 'medium',
    });
  }
  const existing = new Set(memories.map(memory => String(memory.title || '').toLowerCase()));
  const candidates = suggestMemories(data, memories)
    .filter(candidate => !existing.has(candidate.phrase.toLowerCase()))
    .slice(0, 8)
    .map(candidate => ({
      id: `opt-new-${candidate.phrase.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      type: 'new',
      title: `Consider remembering “${candidate.phrase}”`,
      reason: `The phrase recurs ${candidate.count} time(s) across chapter(s) ${candidate.chapters.join(', ')}, but no memory or entity records it.`,
      memoryIds: [],
      apply: { op: 'create', title: candidate.phrase, body: `Recurring name or concept in chapters ${candidate.chapters.join(', ')}. Review and edit before activating.`, kind: 'fact', chapters: candidate.chapters },
      reversible: true,
      confidence: 'low',
    }));
  return {
    suggestions: [...suggestions, ...candidates].slice(0, 24),
    stats: {
      total: memories.length,
      active: memories.filter(memory => isActiveMemory(memory)).length,
      suggested: memories.filter(memory => memory.status === 'suggested').length,
      pinned: memories.filter(memory => memory.pinned).length,
      duplicates: pairs.length,
      orphaned: suggestions.filter(item => item.type === 'repair').length,
      candidates: candidates.length,
    },
    method: 'lexical similarity + manuscript recurrence',
    caveat: 'Similar wording does not always mean the same fact. Review each suggestion before applying it; every apply action is reversible from the memory version history.',
  };
}

/* ---------------------------------------------------------- trace helpers */

export function dialogueVoiceSummary(data) {
  return analyzeDialogue(data).voices;
}

export function characterStateAt(character, chapter) {
  const history = [...(character?.stateHistory || [])].filter(entry => Number(entry.chapter) <= chapter).sort((left, right) => Number(left.chapter) - Number(right.chapter));
  return { ...(character?.state || {}), ...(history.at(-1) || {}), chapter };
}

export function historyAt(data, chapter) {
  return (data?.timeline || [])
    .filter(event => (Number(event.chapter) || 0) <= chapter)
    .sort((left, right) => (Number(left.chapter) || 0) - (Number(right.chapter) || 0))
    .map(event => ({ id: event.id, chapter: Number(event.chapter) || null, title: event.title, description: firstSentence(event.description, 240), type: event.type || '', flashback: Boolean(event.flashback) }));
}

export function knownSecretsAt(data, characterId, chapter) {
  return (data?.secrets || []).filter(secret => secret.knowledge?.[characterId] === 'Knows' && (!secret.revealedAt?.[characterId] || Number(secret.revealedAt[characterId]) <= chapter))
    .map(secret => ({ id: secret.id, title: secret.title, description: firstSentence(secret.description, 180), revealedAt: Number(secret.revealedAt?.[characterId]) || null }));
}

export function relationshipsOf(data, characterId, chapter) {
  return (data?.relationships || []).filter(relationship => relationship.status === 'approved' && (relationship.from === characterId || relationship.to === characterId))
    .map(relationship => ({ id: relationship.id, from: relationship.from, to: relationship.to, kind: relationship.kind, label: relationship.label || '', strength: Number(relationship.strength) || null, sinceChapter: Number(relationship.sinceChapter) || null }))
    .filter(relationship => !relationship.sinceChapter || relationship.sinceChapter <= chapter);
}

export function firstSentenceOf(text, max = 240) { return firstSentence(text, max); }
export function percentOf(value) { return percent(value); }
