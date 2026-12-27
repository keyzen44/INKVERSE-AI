/*
 * Phase 4 — continuity guardian for world builder and story intelligence.
 *
 * Eight deterministic detectors that run inside `analyzeConsistency` and
 * describe world-level continuity problems in author terms: contradictory
 * ages, characters in two places at once, broken timeline order, forgotten
 * abilities, overlapping relationships, world-rule violations, secrets
 * revealed before their chapter, and repeated/conflicting events.
 *
 * Every issue carries the chapter it concerns, the entities involved and the
 * evidence the author needs to decide what is true. Nothing here edits the
 * manuscript.
 */
import { tokenize, jaccard } from './memory.js';
import { dependencyCycles } from './world-builder.js';

const number = value => (Number.isFinite(Number(value)) ? Number(value) : null);
const text = value => String(value ?? '').trim();
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const splitAbilities = value => {
  if (Array.isArray(value)) return value.map(item => text(item).toLowerCase()).filter(Boolean);
  return text(value).split(/[,;·\n]/).map(item => item.trim().toLowerCase()).filter(Boolean);
};
const windowOverlap = (left, right) => {
  const leftFrom = number(left.fromChapter) ?? 0;
  const rightFrom = number(right.fromChapter) ?? 0;
  const leftTo = number(left.toChapter) ?? Infinity;
  const rightTo = number(right.toChapter) ?? Infinity;
  return Math.max(leftFrom, rightFrom) <= Math.min(leftTo, rightTo);
};

export function worldContinuityIssues(data, { branchId, chapters, makeIssue }) {
  const issues = [];
  const chapterFor = value => chapters.find(chapter => number(chapter.number) === number(value)) || null;
  const entities = data.entities || [];
  const byId = new Map(entities.map(entity => [entity.id, entity]));
  const characters = entities.filter(entity => entity.type === 'Character');
  const add = issue => { issue.branchId = branchId; issues.push(issue); };
  const nameOf = id => byId.get(id)?.name || id;

  /* 1 — Contradictory character ages. */
  for (const character of characters) {
    const declarations = [];
    const pushAge = (source, value, chapter) => {
      const age = number(value);
      if (age === null || age < 0 || age > 10000) return;
      declarations.push({ source, age, chapter: number(chapter) });
    };
    pushAge('profile', character.profile?.age, character.ageChapter ?? 1);
    pushAge('character sheet', character.age, character.ageChapter ?? 1);
    pushAge('identity', character.identity?.age, character.ageChapter ?? 1);
    for (const snapshot of character.stateHistory || []) pushAge(`chapter ${snapshot.chapter} snapshot`, snapshot.age, snapshot.chapter);
    if (declarations.length < 2) continue;
    // Compare declarations that claim the same chapter; different chapters are
    // legitimate growth, which the snapshot detector already checks.
    const grouped = new Map();
    for (const item of declarations) {
      const key = item.chapter ?? 'unspecified';
      const list = grouped.get(key) || [];
      list.push(item);
      grouped.set(key, list);
    }
    for (const [chapter, list] of grouped) {
      if (list.length < 2) continue;
      const ages = [...new Set(list.map(item => item.age))];
      if (ages.length < 2) continue;
      const spread = Math.max(...ages) - Math.min(...ages);
      if (spread <= 2) continue;
      const issue = makeIssue('age-inconsistency', 'critical', `${character.name} is recorded at several ages for the same chapter`, `world-age:${branchId}:${character.id}:${chapter}:${ages.join('-')}`);
      issue.description = `${character.name} is ${list.map(item => `${item.age} (${item.source})`).join(' and ')}${chapter === 'unspecified' ? '' : ` for chapter ${chapter}`}. A character cannot hold two ages at the same point in the story.`;
      issue.chapter = number(chapter);
      issue.chapterId = chapterFor(chapter)?.id || null;
      issue.entityIds = [character.id];
      issue.evidence = list.map(item => `${item.source}: age ${item.age}${chapter === 'unspecified' ? '' : ` at chapter ${chapter}`}`);
      issue.suggestion = 'Choose the true age for this point and apply it to the character sheet and the state snapshots.';
      add(issue);
    }
  }

  /* 2 — A character in two locations in the same chapter. */
  const participation = new Map();
  for (const event of data.timeline || []) {
    if (event.flashback) continue;
    const chapter = number(event.chapter);
    if (chapter === null) continue;
    const location = event.locationId || null;
    if (!location) continue;
    for (const entityId of event.entityIds || []) {
      if (byId.get(entityId)?.type !== 'Character') continue;
      const key = `${chapter}:${entityId}`;
      const list = participation.get(key) || [];
      list.push({ chapter, entityId, location, event });
      participation.set(key, list);
    }
  }
  for (const list of participation.values()) {
    const locations = [...new Set(list.map(item => item.location))];
    if (locations.length < 2) continue;
    const { entityId, chapter } = list[0];
    if (!byId.has(entityId)) continue;
    const secrets = locations.filter(id => byId.get(id)?.secret === true);
    const issue = makeIssue('location-conflict', secrets.length ? 'critical' : 'warning', `${nameOf(entityId)} is in two places in chapter ${chapter}`, `world-loc:${branchId}:${entityId}:${chapter}:${locations.sort().join(',')}`);
    issue.description = `${nameOf(entityId)} appears at ${locations.map(id => `“${nameOf(id)}”`).join(' and ')} in chapter ${chapter}, in events “${list.map(item => item.event.title).join('”, “')}”. Unless travel happens on the page, one of these locations is wrong.${secrets.length ? ' One of them is a secret location that should not be reachable yet.' : ''}`;
    issue.chapter = chapter;
    issue.chapterId = chapterFor(chapter)?.id || null;
    issue.entityIds = [entityId, ...locations];
    issue.evidence = list.map(item => `Chapter ${chapter} · “${item.event.title}” at ${nameOf(item.location)}`);
    issue.suggestion = 'Move one event to another chapter, change its location, or add the travel that explains it.';
    add(issue);
  }

  /* 3 — Timeline order, cycles, missing dependencies, flashbacks. */
  const events = data.timeline || [];
  const orderOf = event => (number(event.order) !== null ? number(event.order) : number(event.chapter) ?? 0);
  for (const cycle of dependencyCycles(events)) {
    const titles = cycle.map(id => events.find(event => event.id === id)?.title || id);
    const issue = makeIssue('timeline-cycle', 'critical', 'Events depend on each other in a loop', `world-tl-cycle:${branchId}:${[...cycle].sort().join(':')}`);
    issue.description = `${titles.map(title => `“${title}”`).join(' → ')} form a dependency loop, so no chronological order can satisfy the timeline.`;
    issue.chapter = Math.min(...cycle.map(id => number(events.find(event => event.id === id)?.chapter) ?? 0));
    issue.evidence = titles.map(title => `Depends on the next: “${title}”`);
    issue.suggestion = 'Break the loop by removing the dependency that points backwards.';
    add(issue);
  }
  for (const event of events) {
    const known = new Set(events.map(item => item.id));
    const missing = (event.dependsOn || []).filter(id => !known.has(id));
    if (missing.length) {
      const issue = makeIssue('timeline-missing-dependency', 'warning', `“${event.title}” depends on events that no longer exist`, `world-tl-missing:${branchId}:${event.id}:${missing.join(',')}`);
      issue.description = `The event expects ${missing.join(', ')} to happen first, but ${missing.length === 1 ? 'that event is' : 'those events are'} not on the timeline.`;
      issue.chapter = number(event.chapter);
      issue.chapterId = chapterFor(event.chapter)?.id || null;
      issue.evidence = missing.map(id => `Missing dependency: ${id}`);
      issue.suggestion = 'Reconnect the dependency or remove the stale reference.';
      add(issue);
    }
    for (const dependency of event.dependsOn || []) {
      const target = events.find(item => item.id === dependency);
      if (!target) continue;
      if (orderOf(target) > orderOf(event)) {
        const issue = makeIssue('timeline-order', 'critical', `“${event.title}” depends on something that happens later`, `world-tl-order:${branchId}:${event.id}:${target.id}`);
        issue.description = `The timeline places “${event.title}” at position ${orderOf(event)} and “${target.title}” at ${orderOf(target)}, but the first is supposed to follow the second.`;
        issue.chapter = number(event.chapter);
        issue.chapterId = chapterFor(event.chapter)?.id || null;
        issue.entityIds = [...new Set([...(event.entityIds || []), ...(target.entityIds || [])])].filter(id => byId.has(id));
        issue.evidence = [`“${event.title}”: position ${orderOf(event)}`, `“${target.title}”: position ${orderOf(target)}`];
        issue.suggestion = 'Reorder the two events or reverse the dependency.';
        add(issue);
      }
    }
    if (event.flashback && !event.periodId) {
      const issue = makeIssue('flashback-without-period', 'suggestion', `Flashback “${event.title}” has no historical period`, `world-tl-flash:${branchId}:${event.id}`);
      issue.description = 'Flashbacks read more clearly when they are anchored to a historical period, so the reader knows how far back the story has moved.';
      issue.chapter = number(event.chapter);
      issue.chapterId = chapterFor(event.chapter)?.id || null;
      issue.evidence = [`Event type: ${event.type || 'Flashback'}`];
      issue.suggestion = 'Assign the flashback to a period in the timeline board.';
      add(issue);
    }
    if (event.periodId && !(data.periods || []).some(period => period.id === event.periodId)) {
      const issue = makeIssue('timeline-unknown-period', 'warning', `“${event.title}” belongs to a missing period`, `world-tl-period:${branchId}:${event.id}`);
      issue.description = 'The historical period this event was filed under has been deleted, so the timeline can no longer group it.';
      issue.chapter = number(event.chapter);
      issue.chapterId = chapterFor(event.chapter)?.id || null;
      issue.suggestion = 'Reassign the event to an existing period.';
      add(issue);
    }
    if (event.timelineId && !(data.timelines || []).some(timeline => timeline.id === event.timelineId)) {
      const issue = makeIssue('timeline-unknown-branch', 'warning', `“${event.title}” points at a missing timeline`, `world-tl-branch:${branchId}:${event.id}`);
      issue.description = 'This event is tagged with an alternate timeline that no longer exists.';
      issue.chapter = number(event.chapter);
      issue.chapterId = chapterFor(event.chapter)?.id || null;
      issue.suggestion = 'Move the event to the main timeline or recreate the timeline.';
      add(issue);
    }
  }

  /* 4 — Forgotten character abilities. */
  for (const character of characters) {
    const declared = new Set([
      ...splitAbilities(character.profile?.abilities),
      ...splitAbilities(character.identity?.abilities),
      ...splitAbilities(character.profile?.skills),
    ]);
    const snapshots = (character.stateHistory || []).filter(snapshot => Array.isArray(snapshot.abilities));
    if (!declared.size || !snapshots.length) continue;
    const latest = [...snapshots].sort((a, b) => (number(a.chapter) || 0) - (number(b.chapter) || 0)).at(-1);
    const tracked = new Set(splitAbilities(latest.abilities));
    const forgotten = [...declared].filter(ability => ability.length > 3 && !tracked.has(ability));
    if (!forgotten.length) continue;
    const issue = makeIssue('forgotten-ability', 'warning', `${character.name}'s abilities dropped out of the tracker`, `world-ability:${branchId}:${character.id}:${latest.chapter}`);
    issue.description = `${character.name} is written with ${forgotten.map(item => `“${item}”`).join(', ')}, but the chapter ${latest.chapter} state snapshot no longer lists ${forgotten.length === 1 ? 'it' : 'them'}. Abilities that vanish from the tracker are usually forgotten in later chapters.`;
    issue.chapter = number(latest.chapter);
    issue.chapterId = chapterFor(latest.chapter)?.id || null;
    issue.entityIds = [character.id];
    issue.evidence = [`Sheet: ${forgotten.join(', ')}`, `Chapter ${latest.chapter} snapshot: ${[...tracked].join(', ') || 'none'}`];
    issue.suggestion = 'Restore the ability to the latest snapshot, or record the event that removed it.';
    add(issue);
  }

  /* 5 — Overlapping relationships that describe the same pair differently. */
  const approved = (data.relationships || []).filter(relation => relation.status === 'approved' && relation.kind);
  for (let i = 0; i < approved.length; i++) {
    for (let j = i + 1; j < approved.length; j++) {
      const left = approved[i];
      const right = approved[j];
      if ([left.from, left.to].sort().join('|') !== [right.from, right.to].sort().join('|')) continue;
      if (left.kind === right.kind) continue;
      if (!windowOverlap(left, right)) continue;
      const issue = makeIssue('relationship-conflict', 'warning', `${nameOf(left.from)} and ${nameOf(left.to)} hold two relationship kinds at once`, `world-rel:${branchId}:${[left.id, right.id].sort().join(':')}`);
      issue.description = `“${left.kind}” and “${right.kind}” overlap in the same chapter window (${left.fromChapter ?? 0}–${left.toChapter ?? 'open'} and ${right.fromChapter ?? 0}–${right.toChapter ?? 'open'}). If the relationship changed, the windows should not overlap.`;
      issue.chapter = Math.max(number(left.fromChapter) ?? 0, number(right.fromChapter) ?? 0) || null;
      issue.entityIds = [left.from, left.to].filter(id => byId.has(id));
      issue.evidence = [`${left.label || left.kind}: chapters ${left.fromChapter ?? 0}–${left.toChapter ?? 'open'}`, `${right.label || right.kind}: chapters ${right.fromChapter ?? 0}–${right.toChapter ?? 'open'}`];
      issue.suggestion = 'Close the earlier relationship at the chapter where it changed.';
      add(issue);
    }
  }

  /* 6 — World rule violations and contradictory rules. */
  const rules = entities.filter(entity => entity.type === 'World rule');
  const posted = chapters.filter(chapter => text(chapter.content));
  for (const rule of rules) {
    for (const forbidden of rule.forbidden || []) {
      const phrase = text(forbidden);
      if (phrase.length < 8) continue;
      for (const chapter of posted) {
        if (!new RegExp(escape(phrase), 'i').test(chapter.content)) continue;
        const issue = makeIssue('world-rule-violation', 'critical', `Chapter ${chapter.number} breaks “${rule.name}”`, `world-rule:${branchId}:${rule.id}:${chapter.id}:${phrase}`);
        issue.description = `“${rule.name}” forbids “${phrase}”, but chapter ${chapter.number} (“${chapter.title}”) contains it. Either the rule has an exception the story has not established, or the manuscript breaks canon.`;
        issue.chapter = number(chapter.number);
        issue.chapterId = chapter.id;
        issue.entityIds = [rule.id];
        issue.evidence = [`Rule: ${rule.description || rule.name}`, `Forbidden: ${phrase}`, `Found in chapter ${chapter.number}: “${chapter.title}”`];
        issue.suggestion = 'Remove the violation, or establish the exception earlier in the story and record it in the world bible.';
        add(issue);
      }
    }
  }
  for (let i = 0; i < rules.length; i++) {
    for (let j = i + 1; j < rules.length; j++) {
      const a = rules[i], b = rules[j];
      const similarity = jaccard(tokenize(`${a.name} ${a.description || ''}`), tokenize(`${b.name} ${b.description || ''}`));
      if (similarity < 0.6) continue;
      const negatedA = /\b(never|cannot|forbidden|must not|no)\b/i.test(`${a.description || ''}`);
      const negatedB = /\b(never|cannot|forbidden|must not|no)\b/i.test(`${b.description || ''}`);
      if (negatedA === negatedB) continue;
      const issue = makeIssue('world-rule-conflict', 'critical', `“${a.name}” and “${b.name}” contradict each other`, `world-rule-pair:${branchId}:${[a.id, b.id].sort().join(':')}`);
      issue.description = 'Two world rules describe the same aspect of the world, but one forbids what the other permits. Readers notice which rule the story actually follows.';
      issue.entityIds = [a.id, b.id];
      issue.evidence = [`${a.name}: ${(a.description || '').slice(0, 160)}`, `${b.name}: ${(b.description || '').slice(0, 160)}`];
      issue.suggestion = 'Merge the rules, or scope each one to a region, era or magic school.';
      add(issue);
    }
  }

  /* 7 — Secrets revealed in the text before their planned chapter. */
  for (const secret of data.secrets || []) {
    const planned = number(secret.plannedChapter);
    if (!planned) continue;
    const tokens = tokenize(text(secret.title));
    if (tokens.size < 3) continue;
    for (const chapter of posted) {
      if ((number(chapter.number) || 0) >= planned) continue;
      const chapterTokens = tokenize(chapter.content);
      const shared = [...tokens].filter(token => chapterTokens.has(token));
      // Coverage matters more than Jaccard here: a chapter is long, a secret is
      // short, so "how much of the secret is on the page" is the honest signal.
      const coverage = shared.length / tokens.size;
      const distinctive = shared.filter(token => token.length >= 5);
      if (coverage < 0.7 || !distinctive.length) continue;
      if (jaccard(tokens, chapterTokens) < 0.05) continue;
      const issue = makeIssue('secret-known-early', 'critical', `“${secret.title}” is on the page before chapter ${planned}`, `world-secret:${branchId}:${secret.id}:${chapter.id}`);
      issue.description = `Chapter ${chapter.number} (“${chapter.title}”) already carries ${Math.round(coverage * 100)}% of this secret's language (${shared.slice(0, 5).join(', ')}), but the planned reveal is chapter ${planned}. Premature reveals remove the tension the plan depends on.`;
      issue.chapter = number(chapter.number);
      issue.chapterId = chapter.id;
      issue.entityIds = [secret.entityId].filter(Boolean);
      issue.evidence = [`Planned reveal: chapter ${planned}`, `Matched in chapter ${chapter.number}: ${shared.slice(0, 6).join(', ')}`, `Secret: ${text(secret.title)}`];
      issue.suggestion = 'Trim the passage, or move the planned reveal earlier if the story is ready.';
      add(issue);
    }
  }

  /* 8 — Repeated or conflicting timeline events. */
  for (let i = 0; i < events.length; i++) {
    for (let j = i + 1; j < events.length; j++) {
      const a = events[i], b = events[j];
      const aTitle = text(a.title).toLowerCase();
      const bTitle = text(b.title).toLowerCase();
      const similarity = jaccard(tokenize(`${a.title} ${a.description || ''}`), tokenize(`${b.title} ${b.description || ''}`));
      const sameTitle = aTitle && aTitle === bTitle;
      const sameChapter = number(a.chapter) === number(b.chapter);
      const differentLocation = (a.locationId || null) !== (b.locationId || null);
      if (!sameTitle && similarity < 0.7) continue;
      const conflicting = sameTitle && sameChapter && differentLocation;
      const issue = makeIssue('duplicate-event', conflicting ? 'critical' : 'warning', conflicting ? `Two versions of “${a.title}” disagree about where it happened` : `Events “${a.title}” and “${b.title}” repeat each other`, `world-event:${branchId}:${[a.id, b.id].sort().join(':')}`);
      issue.description = conflicting
        ? `Both events are titled “${a.title}” in chapter ${a.chapter}, but they place it at ${nameOf(a.locationId) || 'no location'} and ${nameOf(b.locationId) || 'no location'}. One of them is a duplicate, or the story has two different versions of the same scene.`
        : `The two events describe nearly the same moment (${Math.round(similarity * 100)}% overlap). If both are real, the timeline is double-counting history; if one replaced the other, the stale one should go.`;
      issue.chapter = number(a.chapter) || number(b.chapter) || null;
      issue.chapterId = chapterFor(issue.chapter)?.id || null;
      issue.entityIds = [...new Set([...(a.entityIds || []), ...(b.entityIds || [])])].filter(id => byId.has(id));
      issue.evidence = [`“${a.title}” — chapter ${a.chapter}${a.locationId ? ` · ${nameOf(a.locationId)}` : ''}`, `“${b.title}” — chapter ${b.chapter}${b.locationId ? ` · ${nameOf(b.locationId)}` : ''}`];
      issue.suggestion = 'Keep the current version and delete the duplicate, or give each event its own distinct moment.';
      add(issue);
    }
  }

  return issues;
}
