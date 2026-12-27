/**
 * Phase 4 — world builder.
 *
 * A connected fictional universe on top of the existing story graph:
 *
 *   GET/PUT /api/novels/:id/world                 world document (12 fields)
 *   GET/POST /api/novels/:id/locations            typed, hierarchical locations
 *   PATCH/DELETE /api/novels/:id/locations/:id
 *   GET     /api/novels/:id/world-bible?q=        aggregated knowledge repository
 *   POST    /api/novels/:id/world-bible/entries   rules, magic, lore, objects, history
 *   PATCH/DELETE /api/novels/:id/world-bible/entries/:entryId
 *   GET     /api/novels/:id/timeline-board?timeline=
 *   POST    /api/novels/:id/timeline/events       events with dependencies and periods
 *   PATCH/DELETE /api/novels/:id/timeline/events/:eventId
 *   POST    /api/novels/:id/timeline/events/:eventId/dependencies
 *   GET/POST /api/novels/:id/timeline/periods · PATCH/DELETE …/:periodId
 *   GET/POST /api/novels/:id/timeline/timelines · PATCH/DELETE …/:timelineId
 *
 * Locations stay real graph entities (type `Location`) so the existing story
 * graph, world bible, exports and consistency engine see them; Phase 4 adds the
 * location kind, hierarchy and a secret flag. Timeline events stay in the
 * existing `data.timeline` array and gain order, dependencies, periods,
 * flashbacks and alternate-timeline tags. Everything is additive.
 */
import crypto from 'node:crypto';
import { fail } from './security.js';
import { validateRequest } from './validation.js';
import { tokenize } from './memory.js';
import { embed, persistEmbeddings, ensureVectorSchema, vectorStatus } from './embeddings.js';

const makeRoute = store => fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);
const uid = prefix => `${prefix}-${crypto.randomUUID()}`;
const nowIso = () => new Date().toISOString();
const clean = (value, max) => String(value ?? '').replace(/\u0000/g, '').slice(0, max).trim();
const list = value => (Array.isArray(value) ? value : []).map(item => clean(item, 120)).filter(Boolean);

/* -------------------------------------------------------------- constants */

export const WORLD_FIELDS = [
  { key: 'name', label: 'World name', max: 160, kind: 'text' },
  { key: 'description', label: 'Description', max: 4000, kind: 'text', multiline: true },
  { key: 'genre', label: 'Genre', max: 80, kind: 'text' },
  { key: 'history', label: 'Historical background', max: 6000, kind: 'text', multiline: true },
  { key: 'geography', label: 'Geography', max: 6000, kind: 'text', multiline: true },
  { key: 'civilizations', label: 'Civilizations', max: 120, kind: 'list' },
  { key: 'cultures', label: 'Cultures', max: 120, kind: 'list' },
  { key: 'languages', label: 'Languages', max: 120, kind: 'list' },
  { key: 'politics', label: 'Political systems', max: 4000, kind: 'text', multiline: true },
  { key: 'technology', label: 'Technology', max: 4000, kind: 'text', multiline: true },
  { key: 'magic', label: 'Magic systems', max: 6000, kind: 'text', multiline: true },
  { key: 'species', label: 'Species', max: 120, kind: 'list' },
];

export const LOCATION_KINDS = ['continent', 'country', 'city', 'village', 'building', 'forest', 'mountain', 'ocean', 'secret'];

export const TIMELINE_EVENT_TYPES = ['Story event', 'Historical', 'Planned', 'Flashback', 'Future'];

export const BIBLE_ENTRY_KINDS = ['rule', 'magic', 'lore', 'object', 'history'];

const BIBLE_KIND_MAP = {
  rule: { type: 'World rule', ruleKind: 'world' },
  magic: { type: 'World rule', ruleKind: 'magic' },
  lore: { type: 'World rule', ruleKind: 'lore' },
  object: { type: 'Object', ruleKind: null },
  history: { type: 'Historical event', ruleKind: null },
};

const MAX_EVENTS = 500;
const MAX_PERIODS = 60;
const MAX_TIMELINES = 20;
const MAX_ENTRIES = 400;

/* ---------------------------------------------------------------- helpers */

export function ensureWorldData(data) {
  if (!data.world || typeof data.world !== 'object') data.world = {};
  if (!Array.isArray(data.periods)) data.periods = [];
  if (!Array.isArray(data.timelines)) data.timelines = [];
  if (!Array.isArray(data.timeline)) data.timeline = [];
  return data;
}

export function worldView(data) {
  ensureWorldData(data);
  const world = data.world;
  const values = {};
  for (const field of WORLD_FIELDS) values[field.key] = field.kind === 'list' ? list(world[field.key]) : clean(world[field.key], field.max);
  const filled = WORLD_FIELDS.filter(field => (field.kind === 'list' ? values[field.key].length : values[field.key])).length;
  return {
    world: values,
    fields: WORLD_FIELDS,
    updated: world.updated || null,
    completeness: { filled, total: WORLD_FIELDS.length, percent: Math.round((filled / WORLD_FIELDS.length) * 100) },
  };
}

export function saveWorld(data, patch) {
  ensureWorldData(data);
  const world = data.world;
  for (const field of WORLD_FIELDS) {
    if (patch[field.key] === undefined) continue;
    if (field.kind === 'list') world[field.key] = list(patch[field.key]).slice(0, 40);
    else world[field.key] = clean(patch[field.key], field.max);
  }
  world.updated = nowIso();
  return worldView(data);
}

const locationKindOf = location => (LOCATION_KINDS.includes(location.locationKind) ? location.locationKind : 'city');
const isSecretLocation = location => location.secret === true || locationKindOf(location) === 'secret';

/** Cycle-safe view of the location hierarchy with author-facing warnings. */
export function locationsView(data) {
  ensureWorldData(data);
  const locations = (data.entities || []).filter(entity => entity.type === 'Location');
  const byId = new Map(locations.map(location => [location.id, location]));
  const warnings = [];
  const nodes = locations.map(location => {
    const parentId = location.parentId && byId.has(location.parentId) ? location.parentId : null;
    if (location.parentId && !parentId) warnings.push({ kind: 'missing-parent', locationId: location.id, message: `“${location.name}” points at a parent location that no longer exists.` });
    if (location.parentId === location.id) warnings.push({ kind: 'self-parent', locationId: location.id, message: `“${location.name}” is its own parent.` });
    return {
      id: location.id,
      name: location.name,
      description: location.description || '',
      kind: locationKindOf(location),
      parentId,
      secret: isSecretLocation(location),
      revealChapter: Number(location.revealChapter) || null,
      notes: Array.isArray(location.notes) ? location.notes : [],
      children: [],
    };
  });
  const index = new Map(nodes.map(node => [node.id, node]));
  // Detect cycles before nesting.
  for (const node of nodes) {
    const seen = new Set([node.id]);
    let cursor = node.parentId;
    while (cursor) {
      if (seen.has(cursor)) {
        warnings.push({ kind: 'cycle', locationId: node.id, message: `“${node.name}” sits inside a loop of parent locations.` });
        node.parentId = null;
        break;
      }
      seen.add(cursor);
      cursor = index.get(cursor)?.parentId || null;
    }
  }
  for (const node of nodes) {
    if (node.parentId && index.has(node.parentId)) index.get(node.parentId).children.push(node);
  }
  const roots = nodes.filter(node => !node.parentId);
  const order = { continent: 0, ocean: 1, country: 2, mountain: 3, forest: 4, city: 5, village: 6, building: 7, secret: 8 };
  const sort = items => items
    .sort((left, right) => (order[left.kind] ?? 9) - (order[right.kind] ?? 9) || left.name.localeCompare(right.name))
    .map(item => ({ ...item, children: sort(item.children) }));
  return { locations: nodes, tree: sort(roots), kinds: LOCATION_KINDS, warnings, counts: { total: nodes.length, secret: nodes.filter(node => node.secret).length } };
}

export function saveLocation(data, body, existing = null) {
  ensureWorldData(data);
  const locations = (data.entities || []).filter(entity => entity.type === 'Location');
  const location = existing || { id: uid('entity'), type: 'Location', color: '#a18cf5', x: 360, y: 180, notes: [] };
  const name = clean(body.name, 160);
  if (!name && !existing) throw fail(400, 'A location needs a name.');
  if (body.parentId !== undefined && body.parentId) {
    if (body.parentId === location.id) throw fail(400, 'A location cannot sit inside itself.');
    if (!locations.some(item => item.id === body.parentId)) throw fail(404, 'Parent location not found.');
    let cursor = body.parentId;
    const seen = new Set([location.id]);
    while (cursor) {
      if (seen.has(cursor)) throw fail(400, 'That parent would create a loop in the location hierarchy.');
      seen.add(cursor);
      cursor = locations.find(item => item.id === cursor)?.parentId || null;
    }
  }
  if (name) location.name = name;
  if (body.description !== undefined) location.description = clean(body.description, 3000);
  if (body.kind !== undefined) {
    if (!LOCATION_KINDS.includes(body.kind)) throw fail(400, `Unknown location kind. Choose one of: ${LOCATION_KINDS.join(', ')}.`);
    location.locationKind = body.kind;
    location.secret = body.kind === 'secret';
  }
  if (body.secret !== undefined) location.secret = body.secret === true;
  if (body.parentId !== undefined) { if (body.parentId) location.parentId = body.parentId; else delete location.parentId; }
  if (body.revealChapter !== undefined) location.revealChapter = Number.isFinite(Number(body.revealChapter)) ? Number(body.revealChapter) : null;
  if (body.region !== undefined) location.region = clean(body.region, 120);
  location.updated = nowIso();
  if (!existing) (data.entities ||= []).push(location);
  return location;
}

export function locationSummary(location) {
  return {
    id: location.id,
    name: location.name,
    kind: locationKindOf(location),
    parentId: location.parentId || null,
    secret: isSecretLocation(location),
    description: location.description || '',
    revealChapter: Number(location.revealChapter) || null,
  };
}

/* ------------------------------------------------------------ world bible */

export function worldBible(data, query = '') {
  ensureWorldData(data);
  const tokens = tokenize(query);
  const chapters = new Map((data.chapters || []).map(chapter => [chapter.id, chapter]));
  const items = [];
  const add = (kind, entity, extra = {}) => items.push({
    id: entity.id,
    kind,
    title: entity.name || extra.title || 'Untitled',
    summary: clean(entity.description, 500) || clean(extra.summary, 500),
    chapter: extra.chapter || null,
    entityIds: extra.entityIds || [],
    secret: Boolean(extra.secret),
    updated: entity.updated || null,
    ...extra,
  });
  for (const entity of data.entities || []) {
    if (entity.type === 'World rule') {
      const ruleKind = entity.ruleKind || 'world';
      add(ruleKind === 'magic' ? 'magic' : ruleKind === 'lore' ? 'lore' : 'rule', entity, { forbidden: entity.forbidden || [] });
    } else if (entity.type === 'Location') add('location', entity, { locationKind: locationKindOf(entity), secret: isSecretLocation(entity) });
    else if (entity.type === 'Object') add('object', entity);
    else if (entity.type === 'Historical event') add('history', entity, { chapter: Number(entity.chapter) || null });
    else if (entity.type === 'Character') {
      const facts = [
        entity.profile?.occupation && `Occupation: ${entity.profile.occupation}`,
        entity.profile?.goals && `Goals: ${entity.profile.goals}`,
        entity.profile?.weaknesses && `Weaknesses: ${entity.profile.weaknesses}`,
        entity.psychology?.greatestFear && `Fears: ${entity.psychology.greatestFear}`,
      ].filter(Boolean).join(' · ');
      add('character', entity, { summary: facts || entity.description, role: entity.role || '' });
    }
  }
  for (const relationship of (data.relationships || []).filter(item => item.status === 'approved')) {
    const from = (data.entities || []).find(entity => entity.id === relationship.from);
    const to = (data.entities || []).find(entity => entity.id === relationship.to);
    if (!from || !to) continue;
    items.push({
      id: relationship.id,
      kind: 'relationship',
      title: `${from.name} → ${to.name}`,
      summary: `${relationship.label || 'connection'}${relationship.description ? ` — ${relationship.description}` : ''}`,
      relationshipKind: relationship.kind || null,
      entityIds: [from.id, to.id],
      secret: relationship.kind === 'secret' || relationship.secret === true,
    });
  }
  for (const event of data.timeline || []) {
    add('event', { id: event.id, name: event.title, description: event.description, updated: null }, { chapter: Number(event.chapter) || null, entityIds: event.entityIds || [], flashback: Boolean(event.flashback), periodId: event.periodId || null });
  }
  // Chapter callback for history entries that cite a chapterId.
  for (const item of items) {
    if (!item.chapter && item.chapterId) item.chapter = chapters.get(item.chapterId)?.number || null;
  }
  const filtered = tokens.size
    ? items.filter(item => {
      const text = tokenize(`${item.kind} ${item.title} ${item.summary} ${(item.forbidden || []).join(' ')}`);
      return [...tokens].some(token => text.has(token));
    })
    : items;
  const sections = ['rule', 'magic', 'lore', 'character', 'location', 'relationship', 'event', 'history', 'object'];
  const grouped = sections.map(kind => ({
    kind,
    label: { rule: 'World rules', magic: 'Magic rules', lore: 'Lore', character: 'Character facts', location: 'Locations', relationship: 'Relationships', event: 'Timeline events', history: 'Historical events', object: 'Important objects' }[kind],
    items: filtered.filter(item => item.kind === kind).sort((left, right) => String(left.title).localeCompare(String(right.title))),
  }));
  return {
    query,
    sections: grouped,
    items: filtered,
    counts: Object.fromEntries(grouped.map(section => [section.kind, section.items.length])),
    total: filtered.length,
  };
}

export function saveBibleEntry(data, body, existing = null) {
  ensureWorldData(data);
  const kind = body.kind || existing?.ruleKind || (existing?.type === 'Object' ? 'object' : existing?.type === 'Historical event' ? 'history' : 'rule');
  if (!BIBLE_ENTRY_KINDS.includes(kind)) throw fail(400, `Unknown entry kind. Choose one of: ${BIBLE_ENTRY_KINDS.join(', ')}.`);
  const mapping = BIBLE_KIND_MAP[kind];
  const entity = existing || { id: uid('entity'), type: mapping.type, color: kind === 'magic' ? '#a18cf5' : kind === 'rule' ? '#e9ad68' : '#7bb8f5', x: 360, y: 180, notes: [], created: nowIso() };
  const title = clean(body.title, 160);
  if (!title && !existing) throw fail(400, 'Give this entry a title.');
  if (title) entity.name = title;
  entity.type = mapping.type;
  if (mapping.ruleKind) entity.ruleKind = mapping.ruleKind;
  if (body.summary !== undefined) entity.description = clean(body.summary, 5000);
  if (body.forbidden !== undefined) entity.forbidden = list(body.forbidden).slice(0, 20);
  if (body.detail !== undefined) entity.detail = clean(body.detail, 4000);
  if (body.chapterId !== undefined) entity.chapterId = body.chapterId || null;
  entity.updated = nowIso();
  if (!existing) (data.entities ||= []).push(entity);
  return entity;
}

/* --------------------------------------------------------------- timeline */

const eventOrder = event => Number.isFinite(Number(event.order)) ? Number(event.order) : Number(event.chapter) || 0;

export function ensureTimelineShape(data) {
  ensureWorldData(data);
  for (const event of data.timeline) {
    if (!Array.isArray(event.dependsOn)) event.dependsOn = [];
    if (!Array.isArray(event.entityIds)) event.entityIds = [];
    if (!Array.isArray(event.characterIds)) event.characterIds = [];
    if (event.flashback === undefined) event.flashback = event.type === 'Flashback';
    if (!event.timelineId) event.timelineId = 'main';
  }
  if (!data.timelines.some(timeline => timeline.id === 'main')) data.timelines.unshift({ id: 'main', name: 'Main timeline', description: 'The story as written.', basedOn: null, created: nowIso() });
  return data;
}

/** Kahn-style cycle detection over event dependencies. */
export function dependencyCycles(events) {
  const byId = new Map(events.map(event => [event.id, event]));
  const state = new Map();
  const cycles = [];
  const visit = (id, stack) => {
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'visiting') {
      cycles.push([...stack.slice(stack.indexOf(id)), id]);
      return;
    }
    state.set(id, 'visiting');
    for (const dependency of byId.get(id)?.dependsOn || []) if (byId.has(dependency)) visit(dependency, [...stack, id]);
    state.set(id, 'done');
  };
  for (const event of events) visit(event.id, []);
  return cycles;
}

export function timelineBoard(data, { timelineId = null, chapter = null } = {}) {
  ensureTimelineShape(data);
  const events = data.timeline.filter(event => !timelineId || event.timelineId === timelineId);
  const byId = new Map(events.map(event => [event.id, event]));
  const entityName = id => (data.entities || []).find(entity => entity.id === id)?.name || id;
  const periodName = id => data.periods.find(period => period.id === id)?.name || null;
  const timelineName = id => data.timelines.find(timeline => timeline.id === id)?.name || 'Main timeline';
  const warnings = [];
  const cycles = dependencyCycles(events);
  for (const cycle of cycles) warnings.push({ kind: 'dependency-cycle', eventIds: cycle, message: `These events depend on each other in a loop: ${cycle.map(id => byId.get(id)?.title || id).join(' → ')}.` });
  for (const event of events) {
    for (const dependency of event.dependsOn) {
      const target = byId.get(dependency);
      if (!target) warnings.push({ kind: 'missing-dependency', eventId: event.id, message: `“${event.title}” depends on an event that is not on this timeline.` });
      else if (eventOrder(target) > eventOrder(event)) warnings.push({ kind: 'dependency-after', eventId: event.id, dependencyId: target.id, message: `“${event.title}” depends on “${target.title}”, which happens later.` });
    }
    if (event.periodId && !data.periods.some(period => period.id === event.periodId)) warnings.push({ kind: 'missing-period', eventId: event.id, message: `“${event.title}” belongs to a historical period that no longer exists.` });
    if (event.flashback && !event.periodId) warnings.push({ kind: 'flashback-without-period', eventId: event.id, message: `“${event.title}” is a flashback without a historical period.` });
  }
  const sorted = [...events].sort((left, right) => eventOrder(left) - eventOrder(right) || Number(left.chapter) - Number(right.chapter) || String(left.title).localeCompare(String(right.title)));
  return {
    events: sorted.map(event => ({
      id: event.id,
      title: event.title,
      description: event.description || '',
      chapter: Number(event.chapter) || null,
      chapterTitle: (data.chapters || []).find(item => Number(item.number) === Number(event.chapter))?.title || null,
      date: event.date || '',
      type: event.type || 'Story event',
      order: eventOrder(event),
      dependsOn: event.dependsOn,
      dependsOnTitles: event.dependsOn.map(id => byId.get(id)?.title || null).filter(Boolean),
      characterIds: event.entityIds.filter(id => (data.entities || []).some(entity => entity.id === id && entity.type === 'Character')),
      characters: event.entityIds.filter(id => (data.entities || []).some(entity => entity.id === id && entity.type === 'Character')).map(entityName),
      entityIds: event.entityIds,
      periodId: event.periodId || null,
      periodName: periodName(event.periodId),
      flashback: Boolean(event.flashback),
      timelineId: event.timelineId,
      timelineName: timelineName(event.timelineId),
      locationId: event.locationId || null,
      locationName: event.locationId ? entityName(event.locationId) : null,
      importance: Number(event.importance) || 3,
    })),
    periods: data.periods.map(period => ({ ...period, eventCount: data.timeline.filter(event => event.periodId === period.id).length })),
    timelines: data.timelines.map(timeline => ({ ...timeline, eventCount: data.timeline.filter(event => event.timelineId === timeline.id).length })),
    warnings,
    chapter: Number.isFinite(Number(chapter)) ? Number(chapter) : null,
    maxChapter: Math.max(0, ...(data.chapters || []).map(item => Number(item.number) || 0)),
    eventTypes: TIMELINE_EVENT_TYPES,
  };
}

export function saveEvent(data, body, existing = null) {
  ensureTimelineShape(data);
  ensureWorldData(data);
  const event = existing || {
    id: uid('event'), title: '', chapter: 1, date: '', description: '', entityIds: [],
    type: 'Story event', order: null, dependsOn: [], periodId: null, flashback: false,
    timelineId: 'main', locationId: null, importance: 3, created: nowIso(),
  };
  const title = clean(body.title, 200);
  if (!title && !existing) throw fail(400, 'An event needs a title.');
  if (title) event.title = title;
  if (body.chapter !== undefined) event.chapter = Math.max(1, Number(body.chapter) || 1);
  if (body.date !== undefined) event.date = clean(body.date, 120);
  if (body.description !== undefined) event.description = clean(body.description, 5000);
  if (body.type !== undefined) {
    if (!TIMELINE_EVENT_TYPES.includes(body.type)) throw fail(400, `Unknown event type. Choose one of: ${TIMELINE_EVENT_TYPES.join(', ')}.`);
    event.type = body.type;
  }
  if (body.order !== undefined) event.order = body.order === null ? null : Math.max(0, Number(body.order) || 0);
  if (body.importance !== undefined) event.importance = Math.max(1, Math.min(5, Number(body.importance) || 3));
  if (body.flashback !== undefined) event.flashback = body.flashback === true;
  else if (body.type === 'Flashback') event.flashback = true;
  if (body.periodId !== undefined) {
    if (body.periodId && !data.periods.some(period => period.id === body.periodId)) throw fail(404, 'Historical period not found.');
    event.periodId = body.periodId || null;
  }
  if (body.timelineId !== undefined) {
    if (!data.timelines.some(timeline => timeline.id === body.timelineId)) throw fail(404, 'Timeline not found.');
    event.timelineId = body.timelineId;
  }
  if (body.locationId !== undefined) {
    if (body.locationId && !(data.entities || []).some(entity => entity.id === body.locationId && entity.type === 'Location')) throw fail(404, 'Location not found.');
    event.locationId = body.locationId || null;
  }
  if (body.characterIds !== undefined) {
    const ids = Array.isArray(body.characterIds) ? body.characterIds : [];
    for (const id of ids) if (!(data.entities || []).some(entity => entity.id === id && entity.type === 'Character')) throw fail(404, 'Character not found.');
    event.entityIds = [...new Set([...event.entityIds.filter(id => !(data.entities || []).some(entity => entity.id === id && entity.type === 'Character')), ...ids])];
  }
  if (body.entityIds !== undefined) {
    const ids = Array.isArray(body.entityIds) ? body.entityIds : [];
    for (const id of ids) if (!(data.entities || []).some(entity => entity.id === id)) throw fail(404, 'Entity not found.');
    event.entityIds = ids;
  }
  if (body.dependsOn !== undefined) {
    const ids = Array.isArray(body.dependsOn) ? body.dependsOn : [];
    for (const id of ids) {
      if (id === event.id) throw fail(400, 'An event cannot depend on itself.');
      if (!data.timeline.some(item => item.id === id)) throw fail(404, 'Dependency event not found.');
    }
    // Validate the projected graph before touching the stored event, so a
    // rejected request cannot leave a half-applied dependency behind.
    const next = { ...event, dependsOn: [...new Set(ids)] };
    const candidate = data.timeline.map(item => item.id === event.id ? next : item);
    if (!existing) candidate.push(next);
    if (dependencyCycles(candidate).length) throw fail(400, 'That dependency would create a loop in the timeline.');
    event.dependsOn = next.dependsOn;
  }
  event.updated = nowIso();
  if (!existing) {
    data.timeline.push(event);
    if (data.timeline.length > MAX_EVENTS) throw fail(400, `A timeline can hold at most ${MAX_EVENTS} events.`);
  }
  return event;
}

export function savePeriod(data, body, existing = null) {
  ensureWorldData(data);
  const name = clean(body.name, 160);
  if (!name && !existing) throw fail(400, 'A historical period needs a name.');
  const period = existing || { id: uid('period'), name, description: '', start: '', end: '', created: nowIso() };
  if (name) period.name = name;
  if (body.description !== undefined) period.description = clean(body.description, 3000);
  if (body.start !== undefined) period.start = clean(body.start, 120);
  if (body.end !== undefined) period.end = clean(body.end, 120);
  if (!existing) {
    if (data.periods.length >= MAX_PERIODS) throw fail(400, `A world can hold at most ${MAX_PERIODS} historical periods.`);
    data.periods.push(period);
  }
  return period;
}

export function saveTimeline(data, body, existing = null) {
  ensureWorldData(data);
  const name = clean(body.name, 160);
  if (!name && !existing) throw fail(400, 'Give this timeline a name.');
  const timeline = existing || { id: uid('timeline'), name, description: '', basedOn: null, branchChapter: null, created: nowIso() };
  if (name) timeline.name = name;
  if (body.description !== undefined) timeline.description = clean(body.description, 3000);
  if (body.basedOn !== undefined) {
    if (body.basedOn && !data.timelines.some(item => item.id === body.basedOn)) throw fail(404, 'Base timeline not found.');
    timeline.basedOn = body.basedOn || null;
  }
  if (body.branchChapter !== undefined) timeline.branchChapter = Number.isFinite(Number(body.branchChapter)) ? Number(body.branchChapter) : null;
  if (!existing) {
    if (data.timelines.length >= MAX_TIMELINES) throw fail(400, `A story can hold at most ${MAX_TIMELINES} timelines.`);
    data.timelines.push(timeline);
  }
  return timeline;
}

/* ------------------------------------------------------------ attach HTTP */

export function attachWorldBuilder(app, store) {
  const route = makeRoute(store);
  const scoped = req => {
    const novel = store.novel(req.params.id);
    const branch = store.branch(novel, req.query.branchId || req.body?.branchId);
    ensureWorldData(branch.data);
    return { novel, branch, data: branch.data };
  };
  const touch = novel => { novel.updated = nowIso(); store.save(); };

  /* vector storage (opt-in; retrieval never depends on it) */
  app.get('/api/context/vector/status', route(async (_req, res) => { res.json(await vectorStatus(store)); }));
  app.post('/api/context/vector/setup', route(async (req, res) => {
    if (!req.inkverseAuth?.admin) throw fail(403, 'Only an administrator can enable vector storage.');
    res.json(await ensureVectorSchema(store));
  }));

  /* world document */
  app.get('/api/novels/:id/world', route((req, res) => {
    const { data } = scoped(req);
    res.json({ ...worldView(data), locations: locationsView(data).counts, timeline: timelineBoard(data).events.length });
  }));

  app.put('/api/novels/:id/world', route((req, res) => {
    const { novel, data } = scoped(req);
    const view = saveWorld(data, req.body || {});
    touch(novel);
    res.json(view);
  }));

  /* locations */
  app.get('/api/novels/:id/locations', route((req, res) => {
    const { data } = scoped(req);
    res.json(locationsView(data));
  }));

  app.post('/api/novels/:id/locations', route((req, res) => {
    const { novel, data } = scoped(req);
    const location = saveLocation(data, req.body || {});
    touch(novel);
    res.status(201).json({ location: locationSummary(location), ...locationsView(data) });
  }));

  app.patch('/api/novels/:id/locations/:locationId', route((req, res) => {
    const { novel, data } = scoped(req);
    const existing = (data.entities || []).find(entity => entity.id === req.params.locationId && entity.type === 'Location');
    if (!existing) throw fail(404, 'Location not found.');
    const location = saveLocation(data, req.body || {}, existing);
    touch(novel);
    res.json({ location: locationSummary(location), ...locationsView(data) });
  }));

  app.delete('/api/novels/:id/locations/:locationId', route((req, res) => {
    const { novel, data } = scoped(req);
    const existing = (data.entities || []).find(entity => entity.id === req.params.locationId && entity.type === 'Location');
    if (!existing) throw fail(404, 'Location not found.');
    data.entities = data.entities.filter(entity => entity.id !== existing.id);
    data.relationships = (data.relationships || []).filter(relation => relation.from !== existing.id && relation.to !== existing.id);
    for (const item of data.entities) if (item.parentId === existing.id) delete item.parentId;
    for (const event of data.timeline) if (event.locationId === existing.id) delete event.locationId;
    touch(novel);
    res.json({ ok: true, id: existing.id, ...locationsView(data) });
  }));

  /* world bible */
  app.get('/api/novels/:id/world-bible', route((req, res) => {
    const { data } = scoped(req);
    res.json(worldBible(data, String(req.query.q || '')));
  }));

  app.post('/api/novels/:id/world-bible/entries', route((req, res) => {
    const { novel, data } = scoped(req);
    const entry = saveBibleEntry(data, req.body || {});
    touch(novel);
    res.status(201).json({ entry: { id: entry.id, kind: entry.ruleKind || (entry.type === 'Object' ? 'object' : entry.type === 'Historical event' ? 'history' : 'rule'), title: entry.name, summary: entry.description || '', forbidden: entry.forbidden || [] }, bible: worldBible(data) });
  }));

  app.patch('/api/novels/:id/world-bible/entries/:entryId', route((req, res) => {
    const { novel, data } = scoped(req);
    const existing = (data.entities || []).find(entity => entity.id === req.params.entryId && ['World rule', 'Object', 'Historical event'].includes(entity.type));
    if (!existing) throw fail(404, 'World bible entry not found.');
    const entry = saveBibleEntry(data, req.body || {}, existing);
    touch(novel);
    res.json({ entry: { id: entry.id, title: entry.name, summary: entry.description || '', forbidden: entry.forbidden || [] }, bible: worldBible(data) });
  }));

  app.delete('/api/novels/:id/world-bible/entries/:entryId', route((req, res) => {
    const { novel, data } = scoped(req);
    const existing = (data.entities || []).find(entity => entity.id === req.params.entryId && ['World rule', 'Object', 'Historical event'].includes(entity.type));
    if (!existing) throw fail(404, 'World bible entry not found.');
    data.entities = data.entities.filter(entity => entity.id !== existing.id);
    data.relationships = (data.relationships || []).filter(relation => relation.from !== existing.id && relation.to !== existing.id);
    touch(novel);
    res.json({ ok: true, id: existing.id, bible: worldBible(data) });
  }));

  /* timeline */
  app.get('/api/novels/:id/timeline-board', route((req, res) => {
    const { data } = scoped(req);
    // The board defaults to the main timeline; ?timeline=all shows every branch.
    const requested = String(req.query.timeline || 'main');
    res.json(timelineBoard(data, { timelineId: requested === 'all' ? null : requested, chapter: req.query.chapter }));
  }));

  app.post('/api/novels/:id/timeline/events', route((req, res) => {
    const { novel, data } = scoped(req);
    if (data.timeline.length >= MAX_EVENTS) throw fail(400, `A timeline can hold at most ${MAX_EVENTS} events.`);
    const event = saveEvent(data, req.body || {});
    touch(novel);
    res.status(201).json({ event: timelineBoard(data, { timelineId: event.timelineId }).events.find(item => item.id === event.id), board: timelineBoard(data, { timelineId: event.timelineId }) });
  }));

  app.patch('/api/novels/:id/timeline/events/:eventId', route((req, res) => {
    const { novel, data } = scoped(req);
    const existing = data.timeline.find(item => item.id === req.params.eventId);
    if (!existing) throw fail(404, 'Timeline event not found.');
    const event = saveEvent(data, req.body || {}, existing);
    touch(novel);
    res.json({ event: timelineBoard(data, { timelineId: event.timelineId }).events.find(item => item.id === event.id), board: timelineBoard(data, { timelineId: event.timelineId }) });
  }));

  app.delete('/api/novels/:id/timeline/events/:eventId', route((req, res) => {
    const { novel, data } = scoped(req);
    const existing = data.timeline.find(item => item.id === req.params.eventId);
    if (!existing) throw fail(404, 'Timeline event not found.');
    data.timeline = data.timeline.filter(item => item.id !== existing.id);
    for (const event of data.timeline) event.dependsOn = (event.dependsOn || []).filter(id => id !== existing.id);
    touch(novel);
    res.json({ ok: true, id: existing.id, board: timelineBoard(data) });
  }));

  app.post('/api/novels/:id/timeline/events/:eventId/dependencies', route((req, res) => {
    const { novel, data } = scoped(req);
    const existing = data.timeline.find(item => item.id === req.params.eventId);
    if (!existing) throw fail(404, 'Timeline event not found.');
    const ids = Array.isArray(req.body?.dependsOn) ? req.body.dependsOn : [];
    for (const id of ids) {
      if (id === existing.id) throw fail(400, 'An event cannot depend on itself.');
      if (!data.timeline.some(item => item.id === id)) throw fail(404, 'Dependency event not found.');
    }
    const next = { ...existing, dependsOn: [...new Set(ids)] };
    const candidate = data.timeline.map(item => item.id === existing.id ? next : item);
    if (dependencyCycles(candidate).length) throw fail(400, 'That dependency would create a loop in the timeline.');
    existing.dependsOn = next.dependsOn;
    touch(novel);
    res.json({ board: timelineBoard(data) });
  }));

  app.get('/api/novels/:id/timeline/periods', route((req, res) => {
    const { data } = scoped(req);
    res.json({ periods: timelineBoard(data).periods });
  }));

  app.post('/api/novels/:id/timeline/periods', route((req, res) => {
    const { novel, data } = scoped(req);
    const period = savePeriod(data, req.body || {});
    touch(novel);
    res.status(201).json({ period, periods: timelineBoard(data).periods });
  }));

  app.patch('/api/novels/:id/timeline/periods/:periodId', route((req, res) => {
    const { novel, data } = scoped(req);
    const existing = data.periods.find(period => period.id === req.params.periodId);
    if (!existing) throw fail(404, 'Historical period not found.');
    const period = savePeriod(data, req.body || {}, existing);
    touch(novel);
    res.json({ period, periods: timelineBoard(data).periods });
  }));

  app.delete('/api/novels/:id/timeline/periods/:periodId', route((req, res) => {
    const { novel, data } = scoped(req);
    const existing = data.periods.find(period => period.id === req.params.periodId);
    if (!existing) throw fail(404, 'Historical period not found.');
    data.periods = data.periods.filter(period => period.id !== existing.id);
    for (const event of data.timeline) if (event.periodId === existing.id) event.periodId = null;
    touch(novel);
    res.json({ ok: true, id: existing.id, periods: timelineBoard(data).periods });
  }));

  app.get('/api/novels/:id/timeline/timelines', route((req, res) => {
    const { data } = scoped(req);
    res.json({ timelines: timelineBoard(data).timelines });
  }));

  app.post('/api/novels/:id/timeline/timelines', route((req, res) => {
    const { novel, data } = scoped(req);
    const timeline = saveTimeline(data, req.body || {});
    touch(novel);
    res.status(201).json({ timeline, timelines: timelineBoard(data).timelines });
  }));

  app.patch('/api/novels/:id/timeline/timelines/:timelineId', route((req, res) => {
    const { novel, data } = scoped(req);
    const existing = data.timelines.find(timeline => timeline.id === req.params.timelineId);
    if (!existing) throw fail(404, 'Timeline not found.');
    if (existing.id === 'main') throw fail(400, 'The main timeline cannot be renamed or removed.');
    const timeline = saveTimeline(data, req.body || {}, existing);
    touch(novel);
    res.json({ timeline, timelines: timelineBoard(data).timelines });
  }));

  app.delete('/api/novels/:id/timeline/timelines/:timelineId', route((req, res) => {
    const { novel, data } = scoped(req);
    const existing = data.timelines.find(timeline => timeline.id === req.params.timelineId);
    if (!existing) throw fail(404, 'Timeline not found.');
    if (existing.id === 'main') throw fail(400, 'The main timeline cannot be removed.');
    data.timelines = data.timelines.filter(timeline => timeline.id !== existing.id);
    data.timeline = data.timeline.filter(event => event.timelineId !== existing.id);
    for (const timeline of data.timelines) if (timeline.basedOn === existing.id) timeline.basedOn = null;
    touch(novel);
    res.json({ ok: true, id: existing.id, timelines: timelineBoard(data).timelines });
  }));
}

export { MAX_EVENTS, MAX_PERIODS, MAX_TIMELINES, MAX_ENTRIES, isSecretLocation, locationKindOf };
