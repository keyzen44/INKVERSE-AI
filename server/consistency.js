/*
 * Story consistency engine: deterministic continuity analysis over a
 * branch's chapters, entities, relationships, secrets, timeline and manga
 * panels, plus project-memory checks. Detection is rule-based and fully
 * inspectable (every issue carries its evidence); nothing here modifies
 * the manuscript — fixes are only ever applied through the explicit
 * author-approved accept-fix endpoint.
 */

import crypto from 'node:crypto';
import { detectConflicts } from './engine.js';
import { tokenize, jaccard, isActiveMemory } from './memory.js';
import { worldContinuityIssues } from './world-consistency.js';

const issueId = key => `ci-${crypto.createHash('sha256').update(key).digest('hex').slice(0, 12)}`;

function base(kind, severity, title, key) {
  return { id: issueId(key), kind, severity, title, description: '', branchId: null, chapterId: null, chapter: null, entityIds: [], evidence: [], suggestion: '', fix: null };
}

const OPPOSING_LABELS = [
  ['allied', 'enemy'], ['ally', 'enemy'], ['trusts', 'distrusts'], ['loyal to', 'betrays'],
  ['married to', 'estranged from'], ['friend', 'rival'], ['loves', 'hates'], ['protects', 'seeks to destroy'],
];

/** Run every detector. Returns raw detected issues (no lifecycle status). */
export function analyzeConsistency(novel, data, branchId) {
  const issues = [];
  const chapters = [...(data.chapters || [])].sort((a, b) => (a.number || 0) - (b.number || 0));
  const entities = data.entities || [];
  const byId = new Map(entities.map(e => [e.id, e]));
  const maxChapter = chapters.length ? Math.max(...chapters.map(c => c.number || 0)) : 0;
  const push = issue => { issue.branchId = branchId; issues.push(issue); };

  // 1 — Duplicate chapter numbers (critical), fixable by renumbering.
  const byNumber = new Map();
  for (const chapter of chapters) {
    const list = byNumber.get(chapter.number) || [];
    list.push(chapter);
    byNumber.set(chapter.number, list);
  }
  for (const [number, list] of byNumber) {
    if (list.length < 2) continue;
    const [first, ...rest] = list;
    for (const dupe of rest) {
      const issue = base('duplicate-chapter-number', 'critical', `Two chapters are numbered ${number}`, `dup-chapter:${branchId}:${number}:${dupe.id}`);
      issue.description = `“${first.title}” and “${dupe.title}” both carry chapter number ${number}. Duplicate numbering breaks references from the timeline, reader progress and exports.`;
      issue.chapterId = dupe.id; issue.chapter = number;
      issue.evidence = [`Chapter ${number}: “${first.title}”`, `Chapter ${number}: “${dupe.title}”`];
      issue.suggestion = `Renumber “${dupe.title}” to ${maxChapter + 1} (the next free number).`;
      issue.fix = { op: 'renumber-chapter', chapterId: dupe.id, toChapter: maxChapter + 1 };
      push(issue);
    }
  }

  // 2 — Gaps in chapter numbering.
  if (chapters.length > 1 && maxChapter > 0) {
    const present = new Set(chapters.map(c => c.number));
    const missing = [];
    for (let n = Math.min(...present); n <= maxChapter; n++) if (!present.has(n)) missing.push(n);
    if (missing.length) {
      const issue = base('chapter-number-gap', 'warning', `Missing chapter number${missing.length > 1 ? 's' : ''} ${missing.join(', ')}`, `gap:${branchId}:${missing.join('-')}`);
      issue.description = `The chapter sequence jumps over ${missing.join(', ')}. This is fine if chapters were intentionally removed, but drafts saved against the old numbering will now point at the wrong chapter.`;
      issue.evidence = [`Present: ${[...present].sort((a, b) => a - b).join(', ')}`];
      issue.suggestion = 'Restore the missing chapter(s), renumber the sequence, or ignore this if the gap is intentional.';
      push(issue);
    }
  }

  // 3 — Timeline events pointing beyond the manuscript or at unknown entities.
  for (const event of data.timeline || []) {
    if (Number(event.chapter) > maxChapter && maxChapter > 0) {
      const issue = base('event-unknown-chapter', 'warning', `Event “${event.title}” references a chapter that does not exist`, `event-ch:${branchId}:${event.id}`);
      issue.description = `The timeline places “${event.title}” in chapter ${event.chapter}, but the manuscript currently ends at chapter ${maxChapter}.`;
      issue.chapter = Number(event.chapter) || null;
      issue.entityIds = (event.entityIds || []).filter(id => byId.has(id));
      issue.evidence = [`Event chapter: ${event.chapter}`, `Last chapter: ${maxChapter}`];
      issue.suggestion = 'Move the event to an existing chapter, or write the missing chapter.';
      push(issue);
    }
    const unknown = (event.entityIds || []).filter(id => !byId.has(id));
    if (unknown.length) {
      const issue = base('event-unknown-entity', 'warning', `Event “${event.title}” references missing ${unknown.length === 1 ? 'entity' : 'entities'}`, `event-ent:${branchId}:${event.id}:${unknown.join(',')}`);
      issue.description = `“${event.title}” links to ${unknown.join(', ')}, which ${unknown.length === 1 ? 'is' : 'are'} no longer in the story graph.`;
      issue.suggestion = 'Remove the stale link from the event, or restore the missing entity.';
      push(issue);
    }
  }

  // 4 — Relationships pointing at missing entities, and contradictory pairs.
  for (const rel of data.relationships || []) {
    if (!byId.has(rel.from) || !byId.has(rel.to)) {
      const issue = base('relationship-unknown-entity', 'warning', 'A relationship points at a missing character', `rel-missing:${branchId}:${rel.id}`);
      issue.description = `The “${rel.label}” relationship references an entity that is no longer in the project.`;
      issue.entityIds = [rel.from, rel.to].filter(id => byId.has(id));
      issue.suggestion = 'Delete the stale relationship or restore the missing entity.';
      push(issue);
    }
  }
  const pairGroups = new Map();
  for (const rel of (data.relationships || []).filter(r => r.status === 'approved')) {
    const key = [rel.from, rel.to].sort().join('|');
    const list = pairGroups.get(key) || [];
    list.push(rel);
    pairGroups.set(key, list);
  }
  for (const [key, list] of pairGroups) {
    const labels = [...new Set(list.map(r => String(r.label || '').trim()))];
    if (labels.length < 2) continue;
    const lowered = labels.map(l => l.toLowerCase());
    const opposing = OPPOSING_LABELS.find(([a, b]) => lowered.some(l => l.includes(a)) && lowered.some(l => l.includes(b)));
    const [aId, bId] = key.split('|');
    const issue = base('relationship-conflict', opposing ? 'critical' : 'warning', `${byId.get(aId)?.name || 'One side'} and ${byId.get(bId)?.name || 'the other'} have conflicting relationships`, `rel-pair:${branchId}:${key}:${labels.sort().join('/')}`);
    issue.description = opposing
      ? `“${byId.get(aId)?.name}” is recorded as both “${labels.find(l => l.toLowerCase().includes(opposing[0]))}” and “${labels.find(l => l.toLowerCase().includes(opposing[1]))}” toward ${byId.get(bId)?.name}. These cannot both be the current state.`
      : `Two different approved labels describe the same pair: ${labels.map(l => `“${l}”`).join(', ')}. If both are true at different times, give them chapters/ranges or merge them.`;
    issue.entityIds = [aId, bId];
    issue.evidence = list.map(r => `“${r.label}”${r.description ? ` — ${r.description}` : ''}`);
    issue.suggestion = 'Keep the current truth, delete or time-bound the other relationship.';
    push(issue);
  }

  // 5 — Secret knowledge hygiene.
  const characters = new Map(entities.filter(e => e.type === 'Character').map(e => [e.id, e]));
  for (const secret of data.secrets || []) {
    const knowledge = secret.knowledge || {};
    const unknownIds = Object.keys(knowledge).filter(id => !characters.has(id));
    if (unknownIds.length) {
      const issue = base('knowledge-unknown-character', 'suggestion', `Secret “${secret.title}” tracks people who no longer exist`, `secret-unknown:${branchId}:${secret.id}:${unknownIds.join(',')}`);
      issue.description = `The knowledge map for “${secret.title}” still lists ${unknownIds.join(', ')}.`;
      issue.entityIds = [secret.entityId].filter(Boolean);
      issue.suggestion = 'Clean the knowledge map from the Secrets page.';
      push(issue);
    }
    for (const [entityId, revealedChapter] of Object.entries(secret.revealedAt || {})) {
      if (secret.plannedChapter && Number(revealedChapter) < Number(secret.plannedChapter)) {
        const issue = base('secret-known-early', 'warning', `${characters.get(entityId)?.name || entityId} learns “${secret.title}” before its planned reveal`, `secret-early:${branchId}:${secret.id}:${entityId}`);
        issue.description = `${characters.get(entityId)?.name || 'A character'} is recorded as knowing this secret at chapter ${revealedChapter}, but the planned reveal is chapter ${secret.plannedChapter}. Earlier knowledge is legitimate only if the plan changed.`;
        issue.chapter = Number(revealedChapter);
        issue.entityIds = [entityId, secret.entityId].filter(Boolean);
        issue.evidence = [`Planned reveal: chapter ${secret.plannedChapter}`, `Recorded knowledge from: chapter ${revealedChapter}`];
        issue.suggestion = 'Move the planned reveal earlier, or correct who knows what and when.';
        push(issue);
      }
    }
    if (secret.plannedChapter && !secret.actualChapter && maxChapter >= Number(secret.plannedChapter)) {
      const knowers = Object.entries(knowledge).filter(([, level]) => level === 'Knows').map(([id]) => characters.get(id)?.name || id);
      const issue = base('secret-reveal-overdue', 'suggestion', `“${secret.title}” was planned for chapter ${secret.plannedChapter} but is not revealed`, `secret-overdue:${branchId}:${secret.id}`);
      issue.description = `The manuscript has passed the planned reveal chapter. ${knowers.length ? `Currently recorded as knowing: ${knowers.join(', ')}.` : 'Nobody is recorded as knowing it yet.'}`;
      issue.chapter = Number(secret.plannedChapter);
      issue.entityIds = [secret.entityId].filter(Boolean);
      issue.suggestion = 'Reveal it, reschedule the planned chapter, or ignore if the delay is intentional.';
      push(issue);
    }
  }

  // 6 — Characters acting after a recorded death.
  for (const character of characters.values()) {
    const history = [...(character.stateHistory || [])].sort((a, b) => (a.chapter || 0) - (b.chapter || 0));
    const death = history.find(entry => entry.physicalCondition === 0);
    const stateText = typeof character.state === 'object' ? [character.state?.status, character.state?.condition].filter(Boolean).join(' ') : String(character.state || '');
    const deathChapter = death?.chapter || (!death && /dead|deceased/i.test(stateText) ? 1 : null);
    if (!deathChapter) continue;
    const later = chapters.filter(c => (c.number || 0) > deathChapter && new RegExp(`\\b${character.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(c.content || ''));
    if (later.length) {
      const issue = base('apparent-death-mention', 'warning', `${character.name} appears after their recorded death`, `death:${branchId}:${character.id}:${deathChapter}`);
      issue.description = `${character.name} is recorded dead from chapter ${deathChapter}, but later chapters still mention them. Flashbacks and memories are legitimate — accidental resurrections are not.`;
      issue.chapter = deathChapter;
      issue.entityIds = [character.id];
      issue.evidence = later.slice(0, 3).map(c => `Chapter ${c.number} (“${c.title}”) mentions ${character.name}`);
      issue.suggestion = 'Confirm these are intentional (flashback/memory), or restore the character / fix the death chapter.';
      push(issue);
    }
  }

  // 7 — Age and ability drift across state snapshots (only when recorded).
  for (const character of characters.values()) {
    const points = (character.stateHistory || []).filter(e => Number.isFinite(Number(e.age))).sort((a, b) => (a.chapter || 0) - (b.chapter || 0));
    for (let i = 1; i < points.length; i++) {
      const prev = points[i - 1], curr = points[i];
      const ageDelta = Number(curr.age) - Number(prev.age);
      const chapterDelta = Math.max(1, (curr.chapter || 0) - (prev.chapter || 0));
      if (ageDelta < 0 || ageDelta > chapterDelta + 2) {
        const issue = base('age-inconsistency', 'warning', `${character.name}'s age does not add up`, `age:${branchId}:${character.id}:${prev.chapter}-${curr.chapter}`);
        issue.description = `${character.name} is ${prev.age} in chapter ${prev.chapter} but ${curr.age} in chapter ${curr.chapter} — ${ageDelta < 0 ? 'younger later, which time does not permit' : `an increase of ${ageDelta} years across ${chapterDelta} chapter${chapterDelta === 1 ? '' : 's'}`}.`;
        issue.chapter = curr.chapter;
        issue.chapterId = chapters.find(c => c.number === curr.chapter)?.id || null;
        issue.entityIds = [character.id];
        issue.evidence = [`Chapter ${prev.chapter}: age ${prev.age}`, `Chapter ${curr.chapter}: age ${curr.age}`];
        issue.suggestion = 'Correct the age in one of the snapshots (or establish a time skip explicitly).';
        push(issue);
      }
    }
    const abilityPoints = (character.stateHistory || []).filter(e => Array.isArray(e.abilities)).sort((a, b) => (a.chapter || 0) - (b.chapter || 0));
    for (let i = 1; i < abilityPoints.length; i++) {
      const before = new Set(abilityPoints[i - 1].abilities.map(a => String(a).toLowerCase()));
      const after = new Set(abilityPoints[i].abilities.map(a => String(a).toLowerCase()));
      const gained = [...after].filter(a => !before.has(a));
      const lost = [...before].filter(a => !after.has(a));
      if (gained.length || lost.length) {
        const issue = base('ability-change', 'suggestion', `${character.name}'s abilities change between chapters`, `ability:${branchId}:${character.id}:${abilityPoints[i - 1].chapter}-${abilityPoints[i].chapter}`);
        issue.description = `Recorded abilities change at chapter ${abilityPoints[i].chapter}${gained.length ? ` (gained: ${gained.join(', ')})` : ''}${lost.length ? ` (lost: ${lost.join(', ')})` : ''}. Unexplained changes read as inconsistencies to returning readers.`;
        issue.chapter = abilityPoints[i].chapter;
        issue.entityIds = [character.id];
        issue.suggestion = 'Point to the on-page moment that explains the change, or correct the snapshot.';
        push(issue);
      }
    }
  }

  // 8 — Appearance drift between the character profile and manga panel locks.
  const profileAppearance = new Map();
  for (const character of characters.values()) {
    const text = character.profile?.appearance || character.profile?.physicalDescription || '';
    if (text) profileAppearance.set(character.id, { name: character.name, tokens: tokenize(text) });
  }
  if (profileAppearance.size) {
    const drifted = new Map();
    for (const project of data.mangaProjects || []) {
      for (const panel of project.panels || []) {
        for (const panelChar of panel.characters || []) {
          const profile = profileAppearance.get(panelChar.id);
          if (!profile || !panelChar.appearance) continue;
          const similarity = jaccard(profile.tokens, tokenize(panelChar.appearance));
          if (profile.tokens.size >= 4 && similarity < 0.3) {
            const entry = drifted.get(panelChar.id) || { name: profile.name, panels: [] };
            entry.panels.push(panel.id);
            drifted.set(panelChar.id, entry);
          }
        }
      }
    }
    for (const [entityId, entry] of drifted) {
      const issue = base('appearance-drift', 'suggestion', `${entry.name}'s panel appearance drifts from their profile`, `drift:${branchId}:${entityId}`);
      issue.description = `Manga panels describe ${entry.name} differently from the approved character profile. ${entry.panels.length} panel${entry.panels.length === 1 ? '' : 's'} affected. Regenerate those panels or update the profile description.`;
      issue.entityIds = [entityId];
      issue.evidence = [`Profile: ${(characters.get(entityId)?.profile?.appearance || '').slice(0, 160)}`];
      issue.suggestion = 'Update the character profile, or regenerate the affected panels with the consistency lock.';
      push(issue);
    }
  }

  // 9 — Duplicated or stale project memories.
  const memories = (novel.memories || []).filter(isActiveMemory);
  for (let i = 0; i < memories.length; i++) {
    for (let j = i + 1; j < memories.length; j++) {
      const a = memories[i], b = memories[j];
      const similarity = jaccard(tokenize(`${a.title} ${a.body}`), tokenize(`${b.title} ${b.body}`));
      if (similarity >= 0.75) {
        const issue = base('duplicate-memory', 'warning', `Two memories say nearly the same thing`, `dup-mem:${branchId}:${[a.id, b.id].sort().join(':')}`);
        issue.description = `“${a.title}” and “${b.title}” overlap almost completely. Duplicates quietly grow stale at different rates and then contradict each other.`;
        issue.evidence = [`${a.title}: ${(a.body || '').slice(0, 140)}`, `${b.title}: ${(b.body || '').slice(0, 140)}`];
        issue.suggestion = `Merge them: keep “${a.title}”, delete “${b.title}”.`;
        issue.fix = { op: 'merge-memory', keepId: a.id, dropId: b.id };
        push(issue);
      }
    }
  }
  const chapterIds = new Set(chapters.map(c => c.id));
  for (const memory of memories) {
    if (memory.chapterId && !chapterIds.has(memory.chapterId)) {
      const issue = base('stale-memory-reference', 'warning', `Memory “${memory.title}” points at a missing chapter`, `stale-mem:${branchId}:${memory.id}`);
      issue.description = 'The chapter this memory cites as its source no longer exists, so its provenance cannot be checked.';
      issue.evidence = [`Cited chapter: ${memory.chapterId}`];
      issue.suggestion = 'Re-anchor the memory to an existing chapter or clear its source.';
      push(issue);
    }
  }

  // 10 — Legacy engine heuristics (world-rule checks etc.), deduplicated by id.
  const dismissed = new Set(data.dismissedConflicts || []);
  for (const legacy of detectConflicts(data)) {
    if (dismissed.has(legacy.id)) continue;
    const severity = legacy.severity === 'High' ? 'critical' : legacy.severity === 'Low' ? 'suggestion' : 'warning';
    const issue = base('continuity-check', severity, legacy.title, `legacy:${branchId}:${legacy.id}`);
    issue.description = legacy.description || '';
    issue.chapter = legacy.chapter || null;
    issue.entityIds = legacy.entityIds || [];
    issue.evidence = legacy.entityIds?.length ? [`Characters involved: ${legacy.entityIds.join(', ')}`] : [];
    issue.suggestion = legacy.suggestion || '';
    issue.legacyId = legacy.id;
    push(issue);
  }

  // 11 — Phase 4 world continuity guardian: ages, locations, timeline order,
  // abilities, relationships, world rules, premature reveals, repeated events.
  for (const issue of worldContinuityIssues(data, { branchId, chapters, makeIssue: base })) push(issue);

  return issues;
}

/**
 * Merge freshly detected issues into the novel's stored list without
 * losing author decisions: known ids keep status + history, new ids open,
 * vanished open issues are resolved by the analyzer (recorded in history).
 */
export function mergeIssues(novel, detected, now = new Date().toISOString()) {
  novel.consistencyIssues ||= [];
  const byId = new Map(novel.consistencyIssues.map(issue => [issue.id, issue]));
  const detectedIds = new Set();
  for (const raw of detected) {
    detectedIds.add(raw.id);
    const existing = byId.get(raw.id);
    if (existing) {
      Object.assign(existing, { ...raw, status: existing.status, history: existing.history, createdAt: existing.createdAt, updatedAt: now });
    } else {
      const issue = { ...raw, status: 'open', createdAt: now, updatedAt: now, history: [{ at: now, action: 'detected', note: 'Detected by the consistency analyzer.' }] };
      novel.consistencyIssues.push(issue);
      byId.set(issue.id, issue);
    }
  }
  for (const issue of novel.consistencyIssues) {
    if (!detectedIds.has(issue.id) && issue.status === 'open') {
      issue.status = 'resolved';
      issue.updatedAt = now;
      issue.history ||= [];
      issue.history.push({ at: now, action: 'resolved', note: 'No longer detected by the consistency analyzer.' });
    }
  }
  return novel.consistencyIssues;
}

export function issueSummary(issues) {
  const list = issues || [];
  const open = list.filter(i => i.status === 'open');
  return {
    total: list.length,
    open: open.length,
    critical: open.filter(i => i.severity === 'critical').length,
    warning: open.filter(i => i.severity === 'warning').length,
    suggestion: open.filter(i => i.severity === 'suggestion').length,
    resolved: list.filter(i => i.status === 'resolved').length,
    ignored: list.filter(i => i.status === 'ignored').length,
  };
}
