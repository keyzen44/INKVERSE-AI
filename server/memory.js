/*
 * Project memory: ranking, retrieval and local text utilities.
 *
 * Memories live on the novel (`novel.memories`) — one isolated collection
 * per project, never shared across projects. Retrieval here is deliberately
 * transparent: the same ranking powers generation context, the co-author,
 * and the "what will the AI use?" preview endpoint, so authors can inspect
 * exactly what informs a response before it is generated.
 */

export const PLOT_BEATS = ['beginning', 'inciting', 'rising', 'conflict', 'twist', 'subplot', 'climax', 'cliffhanger', 'resolution', 'ending', 'custom'];

export const MEMORY_KINDS = ['character', 'relationship', 'world', 'location', 'event', 'object', 'rule', 'style', 'fact'];

const STOPWORDS = new Set('the a an and or of to in on at for with by from as is was were are be been being has have had he she it they them his her its their this that these those who whom which what when where why how not no yes if but so than then there here all any some more most other only over under again further once out up down off about into through during before after above below between both each few own same too very can will just should now i you we my your our me him us she her it its mine yours ours hers theirs myself yourself himself herself itself ourselves yourselves themselves'.split(' '));

export function tokenize(text) {
  return new Set(String(text || '').toLowerCase().match(/[a-z0-9][a-z0-9'-]{1,}/g)?.filter(word => !STOPWORDS.has(word)) || []);
}

export function jaccard(left, right) {
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / (left.size + right.size - shared);
}

export const isActiveMemory = memory => !memory.status || memory.status === 'active';

/**
 * Rank active memories for a query. Pinned memories always surface first
 * (up to the limit); remaining slots go by keyword overlap, importance and
 * kind relevance. Returns [{ memory, score }] — the score is returned so
 * the UI can show *why* something was included.
 */
export function retrieveMemories(memories, queryText, { limit = 6 } = {}) {
  const active = (memories || []).filter(isActiveMemory);
  const queryTokens = tokenize(queryText);
  const scored = active.map(memory => {
    const bodyTokens = tokenize(`${memory.title || ''} ${memory.body || ''}`);
    const overlap = queryTokens.size ? jaccard(queryTokens, bodyTokens) : 0;
    let score = overlap * 4 + (Number(memory.importance) || 3) * 0.12;
    if (memory.pinned) score += 2;
    if (memory.kind === 'style' || memory.kind === 'rule') score += 0.25;
    return { memory, score: Math.round(score * 1000) / 1000 };
  });
  const pinned = scored.filter(entry => entry.memory.pinned).sort((a, b) => b.score - a.score);
  const rest = scored.filter(entry => !entry.memory.pinned).sort((a, b) => b.score - a.score);
  return [...pinned, ...(queryTokens.size ? rest : rest) ].slice(0, Math.max(1, limit));
}

const NAME_STOP = new Set(['the', 'chapter', 'part', 'act', 'scene', 'morning', 'night', 'suddenly', 'then', 'when', 'while', 'before', 'after', 'there', 'here', 'this', 'that', 'what', 'where', 'you', 'she', 'they', 'each', 'every', 'some', 'many', 'most', 'first', 'second', 'third', 'long', 'little', 'old', 'new', 'dark', 'black', 'white']);

/**
 * Deterministic memory suggestions mined from chapter prose: capitalized
 * multi-word phrases that recur across the manuscript but match neither an
 * existing entity nor an existing memory. Suggestions start inactive —
 * the author accepts/edits them before they can influence generation.
 */
export function suggestMemories(data, memories) {
  const entityNames = new Set((data?.entities || []).map(e => String(e.name || '').toLowerCase()));
  const memoryTitles = new Set((memories || []).map(m => String(m.title || '').toLowerCase()));
  const counts = new Map();
  for (const chapter of data?.chapters || []) {
    const text = String(chapter.content || '');
    const matches = text.match(/[A-Z][a-zA-Z'’]+(?:\s+(?:[A-Z][a-zA-Z'’]+|of|the|de|van|von)){1,3}/g) || [];
    const seen = new Set();
    for (const phrase of matches) {
      const cleaned = phrase.trim().replace(/\s+/g, ' ');
      const first = cleaned.split(' ')[0]?.toLowerCase();
      if (!first || NAME_STOP.has(first)) continue;
      if (entityNames.has(cleaned.toLowerCase()) || memoryTitles.has(cleaned.toLowerCase())) continue;
      if (seen.has(cleaned)) continue;
      seen.add(cleaned);
      const entry = counts.get(cleaned) || { phrase: cleaned, count: 0, chapters: [] };
      entry.count += 1;
      if (!entry.chapters.includes(chapter.number)) entry.chapters.push(chapter.number);
      counts.set(cleaned, entry);
    }
  }
  return [...counts.values()]
    .filter(entry => entry.count >= 2)
    .sort((a, b) => b.count - a.count || a.phrase.localeCompare(b.phrase))
    .slice(0, 12);
}

/** Extractive summary: highest-signal sentences, kept in manuscript order. */
export function extractiveSummary(text, maxSentences = 5) {
  const sentences = String(text || '').replace(/\s+/g, ' ').match(/[^.!?\n]+[.!?]+["'”’)]?/g)?.map(s => s.trim()).filter(Boolean) || [];
  if (!sentences.length) return '';
  if (sentences.length <= maxSentences) return sentences.join(' ');
  const frequency = new Map();
  for (const sentence of sentences) for (const token of tokenize(sentence)) frequency.set(token, (frequency.get(token) || 0) + 1);
  const scored = sentences.map((sentence, index) => {
    const tokens = [...tokenize(sentence)];
    const score = tokens.reduce((sum, token) => sum + (frequency.get(token) || 0), 0) / Math.max(1, tokens.length);
    return { sentence, index, score };
  });
  return scored.sort((a, b) => b.score - a.score).slice(0, maxSentences).sort((a, b) => a.index - b.index).map(entry => entry.sentence).join(' ');
}

/**
 * Mechanical grammar tidy-up (local fallback only — real grammar/dialogue
 * rewriting requires a configured AI provider). Fixes word spacing,
 * double spaces, `i` → `I`, common contractions, sentence capitalization.
 */
export function mechanicalFix(text) {
  return String(text || '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/\bi\b/g, 'I')
    .replace(/\b(dont|cant|wont|isnt|arent|wasnt|werent|didnt|doesnt|havent|hasnt|shouldnt|wouldnt|couldnt|im|ive|id)\b/gi, match => ({ dont: 'don’t', cant: 'can’t', wont: 'won’t', isnt: 'isn’t', arent: 'aren’t', wasnt: 'wasn’t', werent: 'weren’t', didnt: 'didn’t', doesnt: 'doesn’t', havent: 'haven’t', hasnt: 'hasn’t', shouldnt: 'shouldn’t', wouldnt: 'wouldn’t', couldnt: 'couldn’t', im: 'I’m', ive: 'I’ve', id: 'I’d' })[match.toLowerCase()] || match)
    .replace(/(^|[.!?]\s+)([a-z])/g, (_, prefix, letter) => prefix + letter.toUpperCase())
    .trim();
}
