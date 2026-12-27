/**
 * Phase 4 — persistent story memory retrieval.
 *
 * Before any generation the studio asks for context: the characters that
 * matter, the world facts and rules around them, the timeline beats, the
 * secrets the writer is allowed to use at this chapter, and the plot threads
 * that are still open.
 *
 * Retrieval is deterministic and inspectable. Every item carries a score, a
 * lexical and semantic component, and a human-readable reason, so the author
 * can see exactly what the model will be told. Secrets are filtered by the
 * chapter being written: a secret planned for chapter 12 is not part of the
 * chapter-3 context unless the author explicitly asks for hidden material.
 */
import { isActiveMemory, jaccard, tokenize } from './memory.js';
import { cosine, embed, EMBEDDING_MODEL } from './embeddings.js';

export const RETRIEVAL_KINDS = ['character', 'world', 'location', 'rule', 'event', 'secret', 'thread', 'memory'];

const KIND_WEIGHT = { world: 0.5, rule: 0.45, character: 0.4, location: 0.35, thread: 0.32, event: 0.28, secret: 0.22, memory: 0.3 };

const clip = (text, max = 600) => {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
};

const join = (...parts) => parts.filter(part => part && String(part).trim()).join(' · ');

const profileText = character => [
  character.profile?.occupation, character.profile?.background, character.profile?.goals,
  character.profile?.motivations, character.profile?.weaknesses, character.profile?.beliefs,
  character.profile?.skills, character.profile?.abilities, character.profile?.appearance,
].filter(Boolean).join(' ');

const psychologyText = character => Object.values(character.psychology || {}).filter(value => typeof value === 'string').join(' ');

const worldText = world => world ? [
  world.name, world.description, world.genre, world.history, world.geography,
  (world.civilizations || []).join(' '), (world.cultures || []).join(' '), (world.languages || []).join(' '),
  world.politics, world.technology, world.magic, (world.species || []).join(' '),
].filter(Boolean).join(' ') : '';

const locationKind = location => location.locationKind || 'location';

/**
 * Build the candidate pool, then rank it against the query and chapter.
 * `includeHidden` is for the author-only preview; generation never sets it.
 */
export function buildContext({ novel, data, chapter = null, query = '', limit = 12, includeHidden = false } = {}) {
  const items = [];
  const chapters = data?.chapters || [];
  const currentChapter = Number.isFinite(Number(chapter)) && Number(chapter) > 0
    ? Number(chapter)
    : (chapters.length ? Math.max(...chapters.map(item => Number(item.number) || 1)) : 1);
  const push = item => items.push({ chapter: null, ...item });

  /* characters */
  for (const character of (data?.entities || []).filter(entity => entity.type === 'Character')) {
    const facts = [
      character.role, character.description, profileText(character), psychologyText(character),
      character.state?.relationshipStatus,
    ];
    push({
      id: character.id,
      kind: 'character',
      title: character.name,
      excerpt: clip(join(character.role, character.profile?.occupation, character.profile?.goals), 320),
      text: join(character.name, ...facts),
      tags: [character.role, character.profile?.occupation].filter(Boolean),
    });
  }

  /* world */
  const world = data?.world;
  if (world && (world.name || world.description)) {
    push({
      id: 'world',
      kind: 'world',
      title: world.name || 'World',
      excerpt: clip(join(world.genre, world.description), 320),
      text: worldText(world),
      tags: [world.genre].filter(Boolean),
    });
  }

  /* locations */
  for (const location of (data?.entities || []).filter(entity => entity.type === 'Location')) {
    const secret = location.secret === true || locationKind(location) === 'secret';
    if (secret && !includeHidden) continue;
    push({
      id: location.id,
      kind: 'location',
      title: location.name,
      excerpt: clip(join(locationKind(location), location.description), 320),
      text: join(location.name, locationKind(location), location.description, location.notes?.join?.(' ')),
      secret,
      tags: [locationKind(location), location.region].filter(Boolean),
    });
  }

  /* world, magic and lore rules */
  for (const rule of (data?.entities || []).filter(entity => entity.type === 'World rule')) {
    const ruleKind = rule.ruleKind || 'world';
    push({
      id: rule.id,
      kind: 'rule',
      title: rule.name,
      excerpt: clip(join(ruleKind === 'magic' ? 'Magic rule' : ruleKind === 'lore' ? 'Lore' : 'World rule', rule.description), 320),
      text: join(rule.name, rule.description, rule.detail, (rule.forbidden || []).join(' ')),
      tags: [ruleKind, ...(rule.forbidden || [])],
    });
  }

  /* important objects */
  for (const object of (data?.entities || []).filter(entity => entity.type === 'Object')) {
    push({
      id: object.id,
      kind: 'object',
      title: object.name,
      excerpt: clip(join('Object', object.description), 320),
      text: join(object.name, object.description),
      tags: ['object'],
    });
  }

  /* timeline */
  const periods = new Map((data?.periods || []).map(period => [period.id, period]));
  for (const event of (data?.timeline || [])) {
    const period = periods.get(event.periodId);
    push({
      id: event.id,
      kind: 'event',
      title: event.title,
      excerpt: clip(join(`Chapter ${event.chapter || 1}`, period?.name, event.flashback ? 'flashback' : '', event.description), 320),
      text: join(event.title, event.description, period?.name, event.date, (event.entityIds || []).join(' ')),
      chapter: Number(event.chapter) || null,
      tags: [event.type, period?.name, event.flashback ? 'flashback' : ''].filter(Boolean),
    });
  }

  /* secrets the writer may use at this chapter */
  for (const secret of (data?.secrets || [])) {
    const reveal = Number(secret.actualChapter || secret.plannedChapter || 0);
    const visible = !reveal || reveal <= currentChapter;
    if (!visible && !includeHidden) continue;
    push({
      id: secret.id,
      kind: 'secret',
      title: secret.title,
      excerpt: clip(join(secret.kind, visible ? `revealed by chapter ${reveal || 1}` : `hidden until chapter ${reveal}`, secret.description), 320),
      text: join(secret.title, secret.kind, secret.description, secret.revealConditions),
      chapter: reveal || null,
      secret: true,
      hidden: !visible,
      tags: [secret.kind].filter(Boolean),
    });
  }

  /* unresolved plot threads */
  for (const thread of (data?.entities || []).filter(entity => entity.type === 'Plot thread')) {
    const resolved = thread.resolved === true || Boolean(thread.resolvedChapter) || /resolved|closed/i.test(String(thread.status || ''));
    if (resolved) continue;
    push({
      id: thread.id,
      kind: 'thread',
      title: thread.name,
      excerpt: clip(join('Unresolved plot thread', thread.description), 320),
      text: join(thread.name, thread.description, thread.status),
      tags: ['unresolved'],
    });
  }

  /* approved memories */
  for (const memory of (novel?.memories || []).filter(isActiveMemory)) {
    push({
      id: memory.id,
      kind: 'memory',
      title: memory.title,
      excerpt: clip(memory.body, 320),
      text: join(memory.title, memory.body, memory.kind),
      chapter: memory.chapterId ? (chapters.find(item => item.id === memory.chapterId)?.number || null) : null,
      pinned: Boolean(memory.pinned),
      tags: [memory.kind].filter(Boolean),
    });
  }

  /* rank */
  const queryTokens = tokenize(query);
  const queryVector = query ? embed(query) : null;
  const scored = items.map(item => {
    const itemTokens = tokenize(`${item.title} ${item.text || ''}`);
    const lexical = queryTokens.size ? jaccard(queryTokens, itemTokens) : 0;
    const semantic = queryVector ? Math.max(0, cosine(queryVector, embed(`${item.title} ${item.text || ''}`))) : 0;
    const kindWeight = KIND_WEIGHT[item.kind] ?? 0.2;
    const proximity = item.chapter && currentChapter ? 0.12 * Math.max(0, 1 - Math.abs(item.chapter - currentChapter) / 10) : 0;
    const pin = item.pinned ? 0.4 : 0;
    const score = lexical * 3 + semantic * 2 + kindWeight + proximity + pin;
    const shared = [...queryTokens].filter(token => itemTokens.has(token)).slice(0, 4);
    const reason = [
      shared.length ? `matches ${shared.map(token => `“${token}”`).join(', ')}` : '',
      item.pinned ? 'pinned memory' : '',
      item.hidden ? 'hidden secret (author preview)' : '',
      item.chapter ? `chapter ${item.chapter}` : '',
    ].filter(Boolean).join(' · ')
      || (queryTokens.size ? `weak overlap; ${item.kind} weight` : `${item.kind} context`);
    return {
      id: item.id,
      kind: item.kind,
      title: item.title,
      excerpt: item.excerpt,
      chapter: item.chapter,
      secret: Boolean(item.secret),
      hidden: Boolean(item.hidden),
      score: Math.round(score * 1000) / 1000,
      lexical: Math.round(lexical * 1000) / 1000,
      semantic: Math.round(semantic * 1000) / 1000,
      reason,
    };
  });
  scored.sort((left, right) => right.score - left.score || String(left.title).localeCompare(String(right.title)));
  const limited = scored.slice(0, Math.max(1, Math.min(50, Number(limit) || 12)));
  const counts = RETRIEVAL_KINDS.reduce((result, kind) => ({ ...result, [kind]: limited.filter(item => item.kind === kind).length }), {});
  return {
    items: limited,
    counts,
    total: items.length,
    chapter: currentChapter,
    query,
    embedding: EMBEDDING_MODEL,
    hiddenIncluded: Boolean(includeHidden),
  };
}

/** Compact context lines for prompts — only what retrieval selected. */
export function retrievalLines(context, limit = 8) {
  const group = kind => context.items.filter(item => item.kind === kind);
  const line = item => `- ${item.title}: ${String(item.excerpt || '').slice(0, 220)}${item.secret ? (item.hidden ? ' [hidden — do not state]' : ' [secret, now known]') : ''}`;
  const sections = [
    ['World', group('world')],
    ['World and magic rules', [...group('rule'), ...group('object')]],
    ['Characters', group('character')],
    ['Locations', group('location')],
    ['Timeline', group('event')],
    ['Known secrets', group('secret')],
    ['Unresolved threads', group('thread')],
    ['Approved memory', group('memory')],
  ];
  const lines = [];
  for (const [label, items] of sections) {
    const visible = items.slice(0, limit);
    if (!visible.length) continue;
    lines.push(`${label}:`, ...visible.map(line));
  }
  return lines;
}
