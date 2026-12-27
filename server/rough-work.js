/**
 * Rough-work analysis — the deterministic half of the transformation engine.
 *
 * Writers paste loose material: fragments, bullets, half-scenes, dialogue
 * notes. Before any model is involved, Inkverse reads that material with a
 * transparent, offline analyser and reports what a story needs: who is present,
 * where it happens, what actually changes, where the conflict is, which
 * emotions surface, how far the scene progresses, and which craft elements are
 * missing.
 *
 * Everything here is heuristic and inspectable: no network call, no hidden
 * model, no invented facts — each finding carries the sentence it came from.
 * `analyzeRoughWork()` is exported so the studio, the tests and the AI prompt
 * builder all read the same analysis.
 */

const STOPWORDS = new Set([
  'The', 'A', 'An', 'And', 'But', 'Or', 'If', 'Then', 'So', 'Because', 'When', 'While', 'After', 'Before', 'As',
  'He', 'She', 'They', 'It', 'I', 'We', 'You', 'His', 'Her', 'Their', 'Its', 'My', 'Our', 'Your', 'Him', 'Them',
  'This', 'That', 'These', 'Those', 'There', 'Here', 'What', 'Who', 'Why', 'How', 'Where', 'Not', 'No', 'Yes',
  'Chapter', 'Scene', 'Note', 'Notes', 'Idea', 'Ideas', 'Later', 'Suddenly', 'Meanwhile', 'Maybe', 'Perhaps',
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'January', 'February', 'March',
  'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December', 'English', 'AI',
]);

const ACTION_VERBS = /\b(?:walks?|walked|runs?|ran|says?|said|asks?|asked|replies?|replied|shouts?|shouted|whispers?|whispered|takes?|took|turns?|turned|opens?|opened|closes?|closed|grabs?|grabbed|holds?|held|finds?|found|loses?|lost|leaves?|left|arrives?|arrived|enters?|entered|fights?|fought|kills?|killed|dies?|died|kisses?|kissed|breaks?|broke|burns?|burned|buries?|buried|reveals?|revealed|betrays?|betrayed|agrees?|agreed|refuses?|refused|promises?|promised|decides?|decided|discovers?|discovered|remembers?|remembered|forgets?|forgot|waits?|waited|watches?|watched|listens?|listened|builds?|built|steals?|stole|escapes?|escaped)\b/i;

const CONFLICT_MARKERS = /\b(?:but|however|yet|instead|refuses?|refused|can'?t|cannot|won'?t|must|has to|needs? to|against|argues?|argued|fights?|fought|threatens?|threatened|lies|lied|betrays?|betrayed|secret|betrayal|danger|afraid|fear|tension|refusal|demands?|demanded|blames?|blamed|accuses?|accused|trap|trapped|deadline|too late|no choice|last chance)\b/i;

const EMOTION_LEXICON = {
  fear: /\b(?:afraid|fear|fears|feared|terrified|scared|dread|panic|nervous|anxious|shaking)\b/i,
  grief: /\b(?:grief|grieving|mourning|loss|lost her|lost him|funeral|death|died|dead|sorrow)\b/i,
  anger: /\b(?:anger|angry|furious|rage|irritated|frustrated|snapped|shouted)\b/i,
  shame: /\b(?:shame|ashamed|embarrassed|humiliated|guilt|guilty|regret|regrets)\b/i,
  hope: /\b(?:hope|hopeful|prayed|prayer|believed|maybe they could|still possible|light at)\b/i,
  longing: /\b(?:longing|missed|misses|yearned|wanted her|wanted him|ached|homesick)\b/i,
  joy: /\b(?:joy|delight|laughed|smiled|relief|relieved|happy|warmth)\b/i,
  love: /\b(?:love|loved|loves|affection|tender|tenderness)\b/i,
  loneliness: /\b(?:alone|lonely|isolated|abandoned|no one)\b/i,
  determination: /\b(?:determined|resolve|would not stop|refused to give up|steady|set her jaw|set his jaw)\b/i,
};

const SENSORY = /\b(?:smell|smelled|scent|reek|taste|bitter|sweet|salt|cold|warm|heat|chill|damp|rough|smooth|texture|sound|noise|silence|echo|hum|light|shadow|glare|dim|flicker)\b/i;
const TIME_MARKERS = /\b(?:morning|evening|night|tonight|noon|midnight|dawn|dusk|yesterday|tomorrow|today|later|late|early|earlier|hours|minutes|days|weeks|months|years|before|after|meanwhile|suddenly|at last|by then)\b/i;
const RESOLUTION_MARKERS = /\b(?:finally|in the end|at last|resolved|afterwards|and so|never again|peace|forgave|forgiven|let go)\b/i;

const SUMMARY_LIMIT = 180;
const clip = (value, limit = SUMMARY_LIMIT) => {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
};

/** Split rough notes into sentence-like units without assuming perfect punctuation. */
function sentencesOf(text) {
  return text
    .split(/(?<=[.!?…])\s+|\n+/)
    .map(part => part.replace(/^[\s>*\-–—•·\d.)]+/, '').trim())
    .filter(Boolean);
}

const capitalizedWords = text => [...text.matchAll(/\b([A-Z][a-zA-Z'’-]{2,})\b/g)].map(match => match[1]).filter(word => !STOPWORDS.has(word));

function entityIndex(knownEntities) {
  const byName = new Map();
  for (const entity of knownEntities || []) {
    const name = String(entity?.name || '').trim();
    if (!name) continue;
    byName.set(name.toLowerCase(), entity);
  }
  return byName;
}

function mentions(text, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i').test(text);
}

function firstSentenceWith(sentences, matcher) {
  return sentences.find(sentence => matcher.test(sentence)) || '';
}

/**
 * Recognise names with a light, transparent rule: a capitalised word that is
 * repeated, speech-tagged, followed by a verb/preposition ("Mira waits",
 * "Ivo at the wall"), or opens a bullet/line — i.e. behaves like a proper noun
 * rather than an ordinary sentence opener.
 */
function inferNames(sentences, known, rawText) {
  const counts = new Map();
  const strong = new Set();
  const escape = name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const verbAfter = /\s+(?:said|says|asked|asks|replied|replies|shouted|whispered|snapped|answered|thought|felt|walked|ran|waits?|waited|is|was|were|are|has|had|takes?|took|turns?|turned|looks?|looked|stands?|stood|sits?|sat|wants?|wanted|refuses?|refused|at|in|on|to|from|with|and)\b/;
  for (const sentence of sentences) {
    for (const word of capitalizedWords(sentence)) {
      const key = word.replace(/['’]s$/, '');
      counts.set(key, (counts.get(key) || 0) + 1);
      if (verbAfter.test(`${word} `.replace(word, word) + sentence.slice(sentence.indexOf(word) + word.length).split(' ').slice(0, 2).join(' '))) strong.add(key);
      const after = sentence.slice(sentence.indexOf(word) + word.length, sentence.indexOf(word) + word.length + 24);
      if (verbAfter.test(after)) strong.add(key);
    }
  }
  for (const line of String(rawText || '').split('\n')) {
    const bullet = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
    const text = (bullet ? bullet[1] : line).trim();
    const first = /^([A-Z][a-zA-Z'’-]{2,})\b/.exec(text);
    if (first && !STOPWORDS.has(first[1])) strong.add(first[1]);
  }
  return [...counts.entries()]
    .filter(([name, count]) => !known.has(name.toLowerCase()) && (strong.has(name) || count >= 2))
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, mentions: count, evidence: firstSentenceWith(sentences, new RegExp(`\\b${escape(name)}\\b`)) }));
}

function inferPlaces(text, sentences, known) {
  const places = new Map();
  for (const match of text.matchAll(/\b(?:in|at|inside|outside|near|through|across|under|above|beside|along|toward|towards)\s+(?:the\s+)?([a-zA-Z][a-zA-Z'’-]*(?:\s+[a-zA-Z][a-zA-Z'’-]*){0,2})/gi)) {
    const phrase = match[1].trim().replace(/\s+(?:and|but|when|while|as|because|so|then)\b.*$/i, '');
    if (!phrase || STOPWORDS.has(phrase.split(/\s+/)[0]) && phrase.split(/\s+/).length === 1) continue;
    if (phrase.split(/\s+/).length > 3) continue;
    places.set(phrase.toLowerCase(), { name: phrase.replace(/\b\w/g, letter => letter.toUpperCase()), evidence: match[0].trim() });
  }
  for (const [key, entity] of known) {
    if (entity.type === 'Location' && mentions(text, entity.name)) places.set(entity.name.toLowerCase(), { name: entity.name, known: true, evidence: firstSentenceWith(sentences, new RegExp(`\\b${entity.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')) });
  }
  return [...places.values()].slice(0, 10);
}

function progressionLabel(position) {
  if (position < 0.2) return 'setup';
  if (position < 0.45) return 'rising action';
  if (position < 0.7) return 'turn';
  if (position < 0.9) return 'climax';
  return 'resolution';
}

/**
 * Analyse rough material. Returns every finding with the evidence that produced
 * it, plus the craft gaps that matter before the text can be called a scene.
 */
export function analyzeRoughWork(rawText, { knownEntities = [] } = {}) {
  const text = String(rawText || '').replace(/\r\n?/g, '\n').slice(0, 60_000);
  const sentences = sentencesOf(text);
  const words = text.split(/\s+/).filter(Boolean);
  const bullets = text.split('\n').filter(line => /^\s*(?:[-*•]|\d+[.)])\s+/.test(line));
  const quotes = [...text.matchAll(/["“”„«]([^"“”„«»]{1,400})["“”«»]/g)].map(match => match[1].trim()).filter(Boolean);
  const known = entityIndex(knownEntities);

  const characters = [];
  for (const [key, entity] of known) {
    if (entity.type !== 'Character' || !mentions(text, entity.name)) continue;
    characters.push({ id: entity.id, name: entity.name, known: true, role: entity.role || '', mentions: (text.match(new RegExp(`\\b${entity.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi')) || []).length });
  }
  for (const inferred of inferNames(sentences, known, text)) characters.push({ ...inferred, known: false });
  if (!characters.length && quotes.length) {
    const speakers = new Set();
    for (const sentence of sentences) for (const match of sentence.matchAll(/\b([A-Z][a-z]{2,})\s+(?:said|says|asked|replied|shouted|whispered)\b/g)) speakers.add(match[1]);
    for (const name of speakers) characters.push({ name, known: false, mentions: 1, evidence: firstSentenceWith(sentences, new RegExp(`\\b${name}\\b`)) });
  }
  const seenCharacters = new Set();
  const uniqueCharacters = characters.filter(character => { const key = character.name.toLowerCase(); if (seenCharacters.has(key)) return false; seenCharacters.add(key); return true; }).slice(0, 12);

  const places = inferPlaces(text, sentences, known);

  const events = [];
  sentences.forEach((sentence, index) => {
    if (!ACTION_VERBS.test(sentence)) return;
    events.push({ index, text: clip(sentence), verbs: [...new Set([...sentence.matchAll(new RegExp(ACTION_VERBS.source, 'gi'))].map(match => match[0].toLowerCase()))].slice(0, 4) });
  });

  const conflict = sentences
    .filter(sentence => CONFLICT_MARKERS.test(sentence))
    .map((sentence, index) => ({ index, text: clip(sentence), signal: (CONFLICT_MARKERS.exec(sentence) || [''])[0].toLowerCase() }))
    .slice(0, 8);

  const emotions = Object.entries(EMOTION_LEXICON)
    .map(([emotion, pattern]) => {
      const evidence = sentences.find(sentence => pattern.test(sentence));
      if (!evidence) return null;
      const hits = (text.match(new RegExp(pattern.source, 'gi')) || []).length;
      return { emotion, evidence: clip(evidence), strength: Math.min(5, Math.max(1, Math.round(hits))) };
    })
    .filter(Boolean)
    .slice(0, 10);

  const progression = [];
  if (events.length) {
    events.forEach(event => {
      const position = sentences.length > 1 ? event.index / (sentences.length - 1) : 0;
      const stage = progressionLabel(position);
      const last = progression.at(-1);
      if (last && last.stage === stage) { last.beats.push(event.text); return; }
      progression.push({ stage, beats: [event.text], at: Math.round(position * 100) });
    });
  }

  const longSentences = sentences.filter(sentence => sentence.split(/\s+/).length > 40).slice(0, 3);
  const fragments = sentences.filter(sentence => sentence.split(/\s+/).filter(Boolean).length <= 3 && !/[.!?]["”’]?$/.test(sentence));
  const missing = [];
  if (!quotes.length) missing.push({ kind: 'dialogue', detail: 'No spoken lines were found.', hint: 'Add a line or two of dialogue so the scene has friction and voice.' });
  if (!uniqueCharacters.length) missing.push({ kind: 'characters', detail: 'No character is named or clearly present.', hint: 'Name who is here and what they want in the first beat.' });
  if (!places.length) missing.push({ kind: 'setting', detail: 'No place is anchored.', hint: 'Anchor the scene in a specific place and one sensory detail.' });
  if (!SENSORY.test(text)) missing.push({ kind: 'senses', detail: 'No sensory detail (sight, sound, smell, temperature, texture).', hint: 'One concrete sensory beat makes a rough scene feel physical.' });
  if (!TIME_MARKERS.test(text)) missing.push({ kind: 'time', detail: 'No time cue anchors when this happens.', hint: 'Signal the time of day or the distance from the previous scene.' });
  if (conflict.length && !RESOLUTION_MARKERS.test(text)) missing.push({ kind: 'resolution', detail: 'Conflict is present but nothing turns or resolves.', hint: 'Decide what changes by the end of the scene, even if the answer is "nothing — yet".' });
  if (longSentences.length) missing.push({ kind: 'sentence-length', detail: `${longSentences.length} sentence(s) run past 40 words.`, hint: 'Break the longest sentences at their turn of thought.' });
  if (fragments.length && fragments.length >= 2) missing.push({ kind: 'fragments', detail: `${fragments.length} fragment(s) are not attached to a sentence.`, hint: 'Either finish those thoughts or turn them into deliberate beats with punctuation.' });
  if (!events.length) missing.push({ kind: 'action', detail: 'Nothing happens — no character acts or reacts.', hint: 'Give someone a decision, an action or a refusal.' });

  return {
    engine: 'heuristic',
    stats: { characters: text.length, words: words.length, sentences: sentences.length, bullets: bullets.length, dialogueLines: quotes.length, fragments: fragments.length },
    characters: uniqueCharacters,
    locations: places,
    events: events.slice(0, 12),
    conflict,
    emotions,
    progression: progression.slice(0, 8),
    missing: missing.slice(0, 8),
    dialogueNotes: quotes.slice(0, 8),
    summary: {
      premise: clip(uniqueCharacters.length ? `${uniqueCharacters[0].name}${places.length ? ` in ${places[0].name}` : ''}` : 'A scene still taking shape', 120),
      turn: events.length ? events[Math.min(events.length - 1, Math.floor(events.length / 2))].text : '',
    },
  };
}
