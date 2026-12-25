import { fail } from './security.js';
import { knownAt, safeCharacter } from './knowledge.js';

const route = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next);
const branchOf = (store, req) => { const novel = store.novel(req.params.id); return { novel, branch: store.branch(novel, req.query.branchId || req.body?.branchId) }; };

const FAMILY_KINDS = [
  { kind: 'parent', pattern: /^(parent|mother|father) of$/i },
  { kind: 'child', pattern: /^(child|son|daughter) of$/i },
  { kind: 'sibling', pattern: /^(sibling|brother|sister) of$/i },
  { kind: 'spouse', pattern: /^(spouse|partner|married to|wife|husband) of$/i },
];

/** Family tree derived from approved character-to-character relationships. */
export function buildFamilyTree(data) {
  const characters = data.entities.filter(e => e.type === 'Character');
  const ids = new Set(characters.map(c => c.id));
  const links = [];
  for (const relationship of data.relationships.filter(r => r.status === 'approved')) {
    if (!ids.has(relationship.from) || !ids.has(relationship.to)) continue;
    const match = FAMILY_KINDS.find(f => f.pattern.test(relationship.label.trim()));
    if (!match) continue;
    links.push({ from: relationship.from, to: relationship.to, label: relationship.label, kind: match.kind });
  }
  const parentsOf = id => links.filter(l => l.kind === 'child' && l.to === id).map(l => l.from);
  return {
    characters: characters.map(c => ({ id: c.id, name: c.name, role: c.role || '', avatar: c.avatar || null, parents: parentsOf(c.id) })),
    links,
  };
}

/**
 * Character reference sheet: profile, psychology, chapter state/evolution,
 * relationships, and only the secrets this character actually knows at the
 * latest chapter. Unknown secrets are counted, never described.
 */
export function buildReferenceSheet(data, characterId) {
  const character = data.entities.find(e => e.id === characterId);
  if (!character) throw fail(404, 'Character not found.');
  if (character.type !== 'Character') throw fail(400, 'This entity is not a character.');
  const chapter = Math.max(1, ...(data.chapters || []).map(c => c.number || 1));
  const safe = safeCharacter(character, data.secrets || [], chapter);
  const nameOf = id => data.entities.find(e => e.id === id)?.name || 'Unknown';
  return {
    character: {
      id: character.id, name: character.name, role: character.role || '', type: character.type,
      description: safe.description || character.description || '', quote: safe.quote || character.quote || '',
      avatar: character.avatar || null,
    },
    profile: safe.profile || {},
    psychology: safe.psychology || {},
    state: safe.state || {},
    stateHistory: character.stateHistory || [],
    knowledge: {
      known: (data.secrets || []).filter(s => knownAt(s, character.id, chapter)).map(s => ({ id: s.id, title: s.title, level: s.knowledge?.[character.id] || 'Knows' })),
      unknownCount: (data.secrets || []).filter(s => !knownAt(s, character.id, chapter)).length,
    },
    relationships: data.relationships.filter(r => r.status === 'approved' && (r.from === character.id || r.to === character.id))
      .map(r => ({ id: r.id, label: r.label, direction: r.from === character.id ? 'to' : 'from', otherId: r.from === character.id ? r.to : r.from, otherName: nameOf(r.from === character.id ? r.to : r.from), description: r.description || '' })),
    notes: character.notes || [],
  };
}

export function attachCharacters(app, store) {
  app.get('/api/novels/:id/family-tree', route((req, res) => {
    const { branch } = branchOf(store, req);
    res.json(buildFamilyTree(branch.data));
  }));
  app.get('/api/novels/:id/characters/:characterId/reference-sheet', route((req, res) => {
    const { branch } = branchOf(store, req);
    res.json({ sheet: buildReferenceSheet(branch.data, req.params.characterId) });
  }));
}
