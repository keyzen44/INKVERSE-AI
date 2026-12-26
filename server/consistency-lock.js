/*
 * F1 — Character Consistency Lock.
 *
 * A per-character "identity lock": a snapshot of the character's canonical
 * appearance (profile text, 3D design parameters, reference images) taken
 * when the author locks it. Verification runs compare later material —
 * chapter text, the live 3D design, manga panel appearance strings, and
 * staged 3D scenes — against that snapshot and report drift as findings
 * with evidence. Like the consistency engine, it NEVER edits anything and
 * never claims perfect consistency: it flags likely drift for the author
 * to judge. Verification history is kept per lock (last 20 runs).
 */
import crypto from 'node:crypto';
import { fail } from './security.js';
import { validateRequest } from './validation.js';
import { defaultDesignFor } from './studio3d.js';

const uid = prefix => `${prefix}-${crypto.randomUUID()}`;
const nowIso = () => new Date().toISOString();

const HAIR_WORDS = ['black', 'raven', 'brown', 'auburn', 'red', 'ginger', 'blond', 'blonde', 'golden', 'grey', 'gray', 'silver', 'white'];
const EYE_WORDS = ['green', 'blue', 'brown', 'hazel', 'grey', 'gray', 'amber', 'violet', 'gold'];
// Approximate RGB anchors for turning a design hex colour into a word.
const COLOR_ANCHORS = [
  ['black', '#1c1c22'], ['brown', '#6b4423'], ['blond', '#d9b26a'], ['red', '#a03c28'],
  ['grey', '#8b93a1'], ['white', '#e8ecf2'], ['green', '#3f7d4e'], ['blue', '#33506b'], ['hazel', '#7a5c2e'],
];

function nearestColorWord(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = n >> 16, g = (n >> 8) & 0xff, b = n & 0xff;
  let best = null, bestDist = Infinity;
  for (const [word, anchor] of COLOR_ANCHORS) {
    const a = parseInt(anchor.slice(1), 16);
    const d = (r - (a >> 16)) ** 2 + (g - ((a >> 8) & 0xff)) ** 2 + (b - (a & 0xff)) ** 2;
    if (d < bestDist) { bestDist = d; best = word; }
  }
  return best;
}

const normalizeText = text => String(text || '').toLowerCase().replace(/[-–—]/g, ' ').replace(/\s+/g, ' ').trim();

function deriveColorWords(appearanceText, design) {
  const text = normalizeText(appearanceText);
  const hairMatch = text.match(new RegExp(`(${HAIR_WORDS.join('|')})\\s+(hair|mane|locks|ponytail|braid)`))
    || text.match(new RegExp(`hair[^.]{0,24}?\\b(${HAIR_WORDS.join('|')})\\b`));
  const eyeMatch = text.match(new RegExp(`(${EYE_WORDS.join('|')})\\s+(eyes?)\\b`))
    || text.match(new RegExp(`eyes?[^.]{0,24}?\\b(${EYE_WORDS.join('|')})\\b`));
  return {
    hair: hairMatch ? hairMatch[1] : (design?.hairColor ? nearestColorWord(design.hairColor) : null),
    eyes: eyeMatch ? eyeMatch[1] : (design?.eyeColor ? nearestColorWord(design.eyeColor) : null),
  };
}

function tokenSet(text) {
  return new Set(normalizeText(text).split(/[^a-z0-9]+/).filter(w => w.length > 2));
}
function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter);
}

function sentencesOf(text) {
  return String(text || '').match(/[^.!?]+[.!?]+|[^.!?]+$/g)?.map(s => s.trim()).filter(Boolean) || [];
}

export function attachConsistencyLock(app, store) {
  const branchOf = (store, req) => { const novel = store.novel(req.params.id); return { novel, branch: store.branch(novel, req.query.branchId || req.body?.branchId) }; };
  const touch = novel => { novel.updated = nowIso(); store.save(); };
  const ensure = novel => { novel.characterLocks ||= []; novel.characterDesigns ||= []; novel.scenes3d ||= []; return novel; };
  const route = fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);
  const findCharacter = (branch, id) => {
    const character = (branch.data.entities || []).find(e => e.id === id && e.type === 'Character');
    if (!character) throw fail(404, 'Character not found.');
    return character;
  };
  const findLock = (novel, entityId) => (novel.characterLocks || []).find(l => l.entityId === entityId) || null;
  const designOf = (novel, entityId) => {
    const entry = (novel.characterDesigns || []).find(d => d.entityId === entityId);
    return entry ? { ...entry.current } : null;
  };
  const appearanceTextOf = character => {
    const profile = character.profile || {};
    const freeform = String(profile.appearance || profile.physicalDescription || '').trim();
    if (freeform) return freeform;
    // Structured profile fields (the character editor's hair/eyes/clothing)
    // synthesize the canonical appearance text when no freeform text exists.
    const parts = [profile.hair, profile.eyes, profile.facialFeatures, profile.clothing]
      .map(v => String(v || '').trim()).filter(Boolean);
    return parts.length ? `${parts.join('. ')}.` : String(character.description || '').trim();
  };
  const referencesOf = (branch, character) =>
    (character.refImages || []).map(r => {
      const asset = (branch.data.assets || []).find(a => a.id === r.assetId);
      return { assetId: r.assetId, role: r.role || 'reference', name: asset?.name || '' };
    });
  const snapshotOf = (novel, branch, character) => {
    const design = designOf(novel, character.id) || defaultDesignFor(character);
    const appearanceText = appearanceTextOf(character);
    return {
      appearanceText,
      design: { ...design },
      references: referencesOf(branch, character),
      colorWords: deriveColorWords(appearanceText, design),
    };
  };
  const publicLock = lock => ({ ...lock });

  // Latest-warning alerts across all locks (registered before :entityId).
  app.get('/api/novels/:id/character-locks/alerts', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    ensure(novel);
    const nameOf = id => (branch.data.entities || []).find(e => e.id === id)?.name || 'Character';
    const alerts = novel.characterLocks.flatMap(lock => {
      const latest = (lock.verifications || [])[0];
      if (!latest) return [];
      const findings = latest.findings.filter(f => f.severity !== 'info');
      return findings.length ? [{ entityId: lock.entityId, name: nameOf(lock.entityId), at: latest.at, scope: latest.scope, findings }] : [];
    });
    res.json({ alerts, locks: novel.characterLocks.map(publicLock) });
  }));

  app.get('/api/novels/:id/character-locks', route((req, res) => {
    const { novel } = branchOf(store, req);
    ensure(novel);
    res.json({ locks: novel.characterLocks.map(publicLock) });
  }));

  app.get('/api/novels/:id/character-locks/:entityId', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = findCharacter(branch, req.params.entityId);
    ensure(novel);
    res.json({
      lock: findLock(novel, character.id) ? publicLock(findLock(novel, character.id)) : null,
      defaults: snapshotOf(novel, branch, character),
    });
  }));

  app.put('/api/novels/:id/character-locks/:entityId', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = findCharacter(branch, req.params.entityId);
    ensure(novel);
    const snapshot = snapshotOf(novel, branch, character);
    let lock = findLock(novel, character.id);
    const at = nowIso();
    if (lock) {
      lock.history ||= [];
      lock.history.unshift({ at, snapshot: lock.snapshot });
      lock.history = lock.history.slice(0, 20);
      lock.snapshot = snapshot;
      lock.updatedAt = at;
    } else {
      lock = {
        id: uid('lock'), entityId: character.id, name: character.name,
        status: 'locked', snapshot, history: [], verifications: [],
        createdAt: at, updatedAt: at,
      };
      novel.characterLocks.push(lock);
    }
    if (req.body.notes !== undefined) lock.notes = req.body.notes;
    if (req.body.outfitLocked !== undefined) lock.outfitLocked = req.body.outfitLocked;
    lock.name = character.name;
    touch(novel);
    res.json({ lock: publicLock(lock) });
  }));

  app.delete('/api/novels/:id/character-locks/:entityId', route((req, res) => {
    const { novel } = branchOf(store, req);
    ensure(novel);
    const before = novel.characterLocks.length;
    novel.characterLocks = novel.characterLocks.filter(l => l.entityId !== req.params.entityId);
    if (novel.characterLocks.length === before) throw fail(404, 'No consistency lock exists for this character.');
    touch(novel);
    res.json({ ok: true });
  }));

  app.get('/api/novels/:id/character-locks/:entityId/reference-package', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = findCharacter(branch, req.params.entityId);
    ensure(novel);
    const lock = findLock(novel, character.id);
    const snapshot = lock?.snapshot || snapshotOf(novel, branch, character);
    const profile = character.profile || {};
    const references = snapshot.references || referencesOf(branch, character);
    const byRole = { portrait: [], reference: [], turnaround: [], 'expression-sheet': [] };
    for (const ref of references) {
      const asset = (branch.data.assets || []).find(a => a.id === ref.assetId);
      const entry = { assetId: ref.assetId, name: ref.name || asset?.name || '', url: asset?.url || null };
      (byRole[ref.role] ||= []).push(entry);
    }
    const design = snapshot.design || {};
    const distinguishing = ['hair', 'eyes', 'facialFeatures', 'clothing', 'distinguishingMarks', 'build', 'height', 'voice', 'bodyLanguage']
      .map(key => ({ key, value: String(profile[key] || '').trim() })).filter(f => f.value);
    const promptParts = [
      `${character.name}: ${snapshot.appearanceText || character.description || ''}`.trim(),
      snapshot.colorWords?.hair ? `hair ${snapshot.colorWords.hair}` : '',
      snapshot.colorWords?.eyes ? `eyes ${snapshot.colorWords.eyes}` : '',
      design.hairStyle ? `${design.hairStyle} hair` : '',
      design.height ? `${Number(design.height).toFixed(2)}m tall` : '',
      design.outfitTop ? `wears ${design.outfitTop} in ${design.outfitColor}` : '',
      profile.distinguishingMarks ? `distinguishing: ${profile.distinguishingMarks}` : '',
    ].filter(Boolean);
    res.json({
      character: { id: character.id, name: character.name, role: character.role || '' },
      source: lock ? 'lock' : 'live-profile',
      lockedAt: lock?.updatedAt || null,
      appearanceText: snapshot.appearanceText || '',
      colorWords: snapshot.colorWords || { hair: null, eyes: null },
      design,
      distinguishingFeatures: distinguishing,
      referencesByRole: byRole,
      views: {
        front: byRole.portrait.length ? `${byRole.portrait.length} portrait reference(s)` : 'none captured',
        sideBack: byRole.turnaround.length ? `${byRole.turnaround.length} turnaround reference(s)` : 'none captured',
        expressions: byRole['expression-sheet'].length ? `${byRole['expression-sheet'].length} expression sheet(s)` : 'none captured',
        other: byRole.reference.length ? `${byRole.reference.length} general reference(s)` : 'none captured',
      },
      promptBlock: promptParts.join('; '),
      note: 'Reference package aggregates the lock snapshot (or live profile), structured profile features, design parameters and reference images by role. Feed promptBlock into image generation for conditioning where the provider supports it; compare results manually — pixel-level identity verification is not claimed.',
    });
  }));

  app.post('/api/novels/:id/character-locks/:entityId/verify', route((req, res) => {
    const { novel, branch } = branchOf(store, req);
    const character = findCharacter(branch, req.params.entityId);
    ensure(novel);
    const lock = findLock(novel, character.id);
    if (!lock) throw fail(404, 'Lock this character before verifying it.');
    const findings = [];
    const locked = lock.snapshot || {};

    // 1) Design drift: locked params vs the live 3D design.
    const liveDesign = designOf(novel, character.id);
    if (liveDesign && locked.design) {
      const keys = ['height', 'build', 'skinTone', 'eyeColor', 'hairStyle', 'hairColor', 'outfitTop', 'outfitBottom', 'outfitColor', 'accentColor'];
      const changed = keys.filter(k => String(liveDesign[k] ?? '') !== String(locked.design[k] ?? ''));
      if (changed.length) findings.push({
        kind: 'design-drift', severity: 'warning',
        message: `${character.name}'s 3D design no longer matches the locked identity (${changed.join(', ')}).`,
        evidence: changed.map(k => `${k}: locked ${JSON.stringify(locked.design[k])} → current ${JSON.stringify(liveDesign[k])}`),
      });
    }

    // 2) Profile drift: canonical appearance text changed.
    const liveAppearance = appearanceTextOf(character);
    if (normalizeText(liveAppearance) !== normalizeText(locked.appearanceText)) {
      findings.push({
        kind: 'profile-drift', severity: 'warning',
        message: `${character.name}'s profile appearance text differs from the locked version.`,
        evidence: [`Locked: “${String(locked.appearanceText || '').slice(0, 180)}”`, `Current: “${liveAppearance.slice(0, 180)}”`],
      });
    }

    // 3) Reference drift: images added/removed since locking.
    const liveRefs = referencesOf(branch, character).map(r => r.assetId).sort();
    const lockedRefs = (locked.references || []).map(r => r.assetId).sort();
    if (JSON.stringify(liveRefs) !== JSON.stringify(lockedRefs)) {
      findings.push({
        kind: 'reference-drift', severity: 'suggestion',
        message: `${character.name}'s reference images changed since locking (${lockedRefs.length} locked → ${liveRefs.length} current).`,
        evidence: [`Locked: ${lockedRefs.join(', ') || 'none'}`, `Current: ${liveRefs.join(', ') || 'none'}`],
      });
    }

    // 4) Text drift: chapter prose describing hair/eyes differently.
    const words = locked.colorWords || {};
    if (words.hair || words.eyes) {
      const chapters = req.body.chapterId
        ? (branch.data.chapters || []).filter(c => c.id === req.body.chapterId)
        : (branch.data.chapters || []);
      if (req.body.chapterId && !chapters.length) throw fail(404, 'Chapter not found in this branch.');
      const nameTokens = [character.name, ...character.name.split(/\s+/)].filter(Boolean).map(s => s.toLowerCase());
      const otherNames = (branch.data.entities || [])
        .filter(e => e.type === 'Character' && e.id !== character.id)
        .flatMap(e => [e.name, ...String(e.name).split(/\s+/)].filter(Boolean).map(s => s.toLowerCase()));
      const hits = [];
      for (const chapter of chapters) {
        // Conservative subject tracking: a pronoun-led sentence right after
        // one naming this character is treated as still about them, until
        // another character is named. Evidence sentences stay visible so
        // the author can judge.
        let subjectActive = false;
        for (const sentence of sentencesOf(chapter.content)) {
          const lower = sentence.toLowerCase();
          const mentionsSelf = nameTokens.some(n => lower.includes(n));
          const mentionsOther = otherNames.some(n => n.length > 2 && lower.includes(n));
          const pronounLed = /^\s*(her|his|she|he|hers)\b/.test(lower);
          const active = mentionsSelf || (subjectActive && pronounLed && !mentionsOther);
          subjectActive = mentionsSelf ? true : active && !mentionsOther;
          if (mentionsOther && !mentionsSelf) subjectActive = false;
          if (!active) continue;
          const checks = [
            { word: words.hair, lexicon: HAIR_WORDS, cue: /(hair|mane|locks|ponytail|braid)/ },
            { word: words.eyes, lexicon: EYE_WORDS, cue: /eyes?\b/ },
          ];
          for (const check of checks) {
            if (!check.word || !check.cue.test(lower)) continue;
            const others = check.lexicon.filter(w => w !== check.word && new RegExp(`\\b${w}\\b`).test(lower));
            if (others.length) hits.push({ chapterNumber: chapter.number, chapterTitle: chapter.title, cue: check.word, found: others, sentence: sentence.slice(0, 220) });
          }
        }
      }
      for (const hit of hits.slice(0, 10)) {
        findings.push({
          kind: 'text-drift', severity: 'warning',
          message: `Chapter ${hit.chapterNumber} (“${hit.chapterTitle}”) describes ${character.name}'s locks/eyes as ${hit.found.join('/')} — the lock says ${hit.cue}.`,
          evidence: [hit.sentence],
        });
      }
    } else {
      findings.push({ kind: 'no-colour-words', severity: 'info', message: 'The lock has no hair/eye colour words to check prose against — add them to the profile appearance text for sharper text checks.', evidence: [] });
    }

    // 5) Manga drift: inconsistent appearance strings across panels.
    if (req.body.mangaProjectId) {
      const project = (branch.data.mangaProjects || []).find(p => p.id === req.body.mangaProjectId);
      if (!project) throw fail(404, 'Manga project not found in this branch.');
      const variants = [...new Set((project.panels || []).flatMap(p => (p.characters || []).filter(c => c.id === character.id).map(c => String(c.appearance || '').trim())).filter(Boolean))];
      if (!variants.length) {
        findings.push({ kind: 'manga-absent', severity: 'info', message: `${character.name} has no recorded appearance in “${project.title}”.`, evidence: [] });
      } else if (variants.length > 1) {
        const sets = variants.map(v => tokenSet(v));
        const dissimilar = variants.some((v, i) => sets.some((s, j) => i < j && jaccard(sets[i], s) < 0.5));
        findings.push({
          kind: 'manga-drift', severity: dissimilar ? 'warning' : 'suggestion',
          message: `“${project.title}” uses ${variants.length} different appearance descriptions for ${character.name}${dissimilar ? ' — they do not agree with each other' : ''}.`,
          evidence: variants.slice(0, 4).map(v => `“${v.slice(0, 160)}”`),
        });
      }
    }

    // 6) Scene drift: staged scene vs locked outfit (only when outfit locked).
    if (req.body.sceneId) {
      const scene = (novel.scenes3d || []).find(s => s.id === req.body.sceneId);
      if (!scene) throw fail(404, 'Scene not found.');
      const placed = (scene.characters || []).some(c => c.entityId === character.id);
      if (!placed) {
        findings.push({ kind: 'scene-absent', severity: 'info', message: `${character.name} is not placed in scene “${scene.name}”.`, evidence: [] });
      } else if (lock.outfitLocked && liveDesign && locked.design && String(liveDesign.outfitColor) !== String(locked.design.outfitColor)) {
        findings.push({
          kind: 'scene-outfit-drift', severity: 'warning',
          message: `Scene “${scene.name}” stages ${character.name} with outfit colour ${liveDesign.outfitColor}, but the outfit is locked to ${locked.design.outfitColor}.`,
          evidence: [`Locked outfit: ${locked.design.outfitTop} in ${locked.design.outfitColor}`, `Current design: ${liveDesign.outfitTop} in ${liveDesign.outfitColor}`],
        });
      }
    }

    const verification = {
      id: uid('verify'), at: nowIso(),
      scope: { chapterId: req.body.chapterId || null, mangaProjectId: req.body.mangaProjectId || null, sceneId: req.body.sceneId || null },
      findings,
      summary: {
        warnings: findings.filter(f => f.severity === 'warning').length,
        suggestions: findings.filter(f => f.severity === 'suggestion').length,
        infos: findings.filter(f => f.severity === 'info').length,
      },
      note: 'Heuristic verification — flags likely drift for author review; it does not prove or guarantee consistency.',
    };
    lock.verifications ||= [];
    lock.verifications.unshift(verification);
    lock.verifications = lock.verifications.slice(0, 20);
    touch(novel);
    res.json({ verification, lock: publicLock(lock) });
  }));
}

export const __lockHelpers = { deriveColorWords, nearestColorWord };
