import crypto from 'node:crypto';
import { fail } from './security.js';
import { generateVisual } from './visuals.js';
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
    referenceImages: (character.refImages || []).map(r => { const asset = (data.assets || []).find(a => a.id === r.assetId); return { assetId: r.assetId, role: r.role, name: asset?.name || '', type: asset?.type || '', url: asset?.url || '' }; }),
  };
}

const touch = (store, novel) => { novel.updated = new Date().toISOString(); store.save(); };
const characterOf = (data, characterId) => { const character = data.entities.find(e => e.id === characterId); if (!character) throw fail(404, 'Character not found.'); if (character.type !== 'Character') throw fail(400, 'This entity is not a character.'); return character; };
const REFERENCE_ROLES = ['portrait', 'reference', 'turnaround', 'expression-sheet'];

export function attachCharacters(app, store) {
  app.get('/api/novels/:id/family-tree', route((req, res) => {
    const { branch } = branchOf(store, req);
    res.json(buildFamilyTree(branch.data));
  }));
  app.get('/api/novels/:id/characters/:characterId/images', route((req, res) => {
    const { branch } = branchOf(store, req);
    const character = characterOf(branch.data, req.params.characterId);
    const refs = character.refImages || [];
    res.json({ images: (branch.data.assets || []).filter(a => a.entityId === character.id).map(a => ({ id: a.id, name: a.name, type: a.type, url: a.url, role: refs.find(r => r.assetId === a.id)?.role || (a.type === 'Character portrait' ? 'portrait' : 'reference') })) });
  }));
  app.post('/api/novels/:id/characters/:characterId/portrait', route(async (req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = characterOf(branch.data, req.params.characterId);
    const style = typeof req.body?.style === 'string' && req.body.style.trim() && req.body.style.length <= 80 ? req.body.style.trim() : 'Cinematic character portrait';
    const chapter = Math.max(1, ...(branch.data.chapters || []).map(c => c.number || 1));
    const safe = safeCharacter(character, branch.data.secrets || [], chapter);
    const appearance = [safe.profile?.appearance, safe.profile?.physicalDescription, safe.description || character.description, safe.quote || character.quote].filter(Boolean).join('. ').slice(0, 1200);
    const visual = await generateVisual({ kind: 'portrait', prompt: `${character.name}${character.role ? `, ${character.role}` : ''}. ${appearance}`, style, genre: novel.genre });
    const asset = { id: `asset-${crypto.randomUUID()}`, name: `${character.name} — portrait`, type: 'Character portrait', url: visual.url, entityId: character.id };
    branch.data.assets ||= []; branch.data.assets.push(asset);
    character.avatar = visual.url;
    character.refImages = [...(character.refImages || []).filter(r => r.assetId !== asset.id), { assetId: asset.id, role: 'portrait', added: new Date().toISOString() }];
    touch(store, novel);
    res.status(201).json({ asset, avatar: visual.url, provider: visual.provider || null });
  }));
  app.post('/api/novels/:id/characters/:characterId/references', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = characterOf(branch.data, req.params.characterId);
    const { assetId, role = 'reference' } = req.body || {};
    if (!REFERENCE_ROLES.includes(role)) throw fail(400, 'Choose a valid reference role.');
    if (!(branch.data.assets || []).some(a => a.id === assetId)) throw fail(404, 'Asset not found.');
    character.refImages = [...(character.refImages || []).filter(r => r.assetId !== assetId), { assetId, role, added: new Date().toISOString() }];
    touch(store, novel);
    res.json({ references: character.refImages });
  }));
  app.delete('/api/novels/:id/characters/:characterId/references/:assetId', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = characterOf(branch.data, req.params.characterId);
    character.refImages = (character.refImages || []).filter(r => r.assetId !== req.params.assetId);
    touch(store, novel);
    res.json({ references: character.refImages });
  }));
  app.get('/api/novels/:id/characters/:characterId/reference-sheet', route((req, res) => {
    const { branch } = branchOf(store, req);
    res.json({ sheet: buildReferenceSheet(branch.data, req.params.characterId) });
  }));
}
