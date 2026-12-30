/**
 * Phase 1 — application foundation.
 *
 * This module owns the multi-user application layer that sits on top of the
 * existing domain modules:
 *
 *   GET   /api/dashboard            personalised home payload
 *   GET   /api/activity             recently opened things
 *   POST  /api/activity             record an "opened" event
 *   DELETE /api/activity            clear the recent feed
 *   GET   /api/profile              profile + preferences + account summary
 *   PATCH /api/profile              update public profile fields
 *   GET   /api/preferences          resolved preferences (defaults applied)
 *   PATCH /api/preferences          validated partial preference update
 *
 * Authorisation rules used here:
 *   • Roles (writer/reader/both) are preferences only — they never grant or
 *     deny access. Every read/write below is scoped by resource ownership.
 *   • In accounts mode an anonymous caller gets 401; in local (single-user)
 *     mode the workspace owner is the literal identity "local".
 *   • A dashboard never includes another user's story, and reading history is
 *     limited to stories that are published (or owned by the caller).
 */
import crypto from 'node:crypto';
import { fail } from './security.js';
import { clientToday, computeJournalStats, journalSummary } from './journal.js';

const uid = prefix => `${prefix}-${crypto.randomUUID()}`;
const nowIso = () => new Date().toISOString();
const ACCOUNTS_MODE = () => process.env.INKVERSE_AUTH_MODE === 'accounts';
const ACTIVITY_KINDS = ['story', 'chapter', 'character', 'world', 'journal', 'reader', 'manga'];

const clean = (value, max) => typeof value === 'string' && value.length <= max && !/[\u0000-\u0008\u000b\u000c]/.test(value);
const cleanText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max && clean(value, max);
const requiredText = (value, max, label) => { if (!cleanText(value, max)) throw fail(400, `${label} is required.`); return value.trim(); };

/** The identity that owns stories/journals in this deployment. */
const identityOf = req => req.inkverseAuth?.user?.id || (ACCOUNTS_MODE() ? null : 'local');
const requireIdentity = req => { const id = identityOf(req); if (!id) throw fail(401, 'Sign in to continue.'); return id; };
const ownerOf = novel => novel.ownerId || 'local';
/** In accounts mode a dashboard only covers the caller's own stories. In local
 *  single-user mode the whole workspace belongs to the one local identity. */
const ownedNovels = (store, id) => {
  const novels = store.data.novels || [];
  return ACCOUNTS_MODE() ? novels.filter(novel => ownerOf(novel) === id) : novels;
};

const branchOf = (novel, branchId) => (novel.branches || []).find(branch => branch.id === (branchId || novel.activeBranchId || novel.mainBranchId)) || (novel.branches || [])[0] || { id: novel.mainBranchId, name: 'Main storyline', data: {} };
const dataOf = novel => branchOf(novel)?.data || {};
const countWords = value => { const text = String(value || '').trim(); return text ? text.split(/\s+/).length : 0; };
const chapterWords = chapter => countWords(chapter.content) + (Array.isArray(chapter.scenes) ? chapter.scenes.reduce((sum, scene) => sum + countWords(scene.content || scene.text || scene.summary), 0) : 0);
const chaptersOf = novel => { const data = dataOf(novel); return Array.isArray(data.chapters) ? data.chapters : []; };
const entitiesOf = novel => { const data = dataOf(novel); return Array.isArray(data.entities) ? data.entities : []; };
const mangaOf = novel => (novel.branches || []).flatMap(branch => (branch.data?.mangaProjects || []).map(project => ({ ...project, branchId: branch.id })));

const novelSummary = (novel, extra = {}) => {
  const chapters = chaptersOf(novel);
  const entities = entitiesOf(novel);
  const published = novel.publication?.visibility === 'public';
  return {
    id: novel.id,
    title: novel.title || 'Untitled story',
    genre: novel.genre || '',
    cover: novel.cover || '',
    description: novel.description || '',
    updated: novel.updated || null,
    branchId: branchOf(novel).id,
    chapters: chapters.length,
    words: chapters.reduce((sum, chapter) => sum + chapterWords(chapter), 0),
    characters: entities.filter(entity => entity.type === 'Character').length,
    visibility: novel.publication?.visibility || 'private',
    published,
    ...extra,
  };
};

const publicAuthor = (store, novel) => {
  const owner = (store.data.accounts || []).find(user => user.id === novel.ownerId);
  if (!owner) return 'INKVERSE ORIGINALS';
  return owner.penName || owner.name || 'Inkverse author';
};

const readableBy = (store, novel, userId) => !ACCOUNTS_MODE() || novel.publication?.visibility === 'public' || ownerOf(novel) === userId;

const chapterTitle = (novel, chapterId) => {
  if (!chapterId) return '';
  const chapter = chaptersOf(novel).find(item => item.id === chapterId);
  return chapter?.title || chapter?.name || '';
};

export const DEFAULT_PREFERENCES = Object.freeze({
  theme: 'dark',
  reader: Object.freeze({ fontFamily: 'serif', fontSize: 18, lineHeight: 1.8, measure: 680 }),
  writing: Object.freeze({ dailyGoal: 800, autosave: true }),
  dashboard: Object.freeze({ continueWriting: true, characters: true, worlds: true, journal: true, reading: true, saved: true, notifications: true }),
});

const clone = value => JSON.parse(JSON.stringify(value));
const resolvePreferences = stored => {
  const base = clone(DEFAULT_PREFERENCES);
  if (!stored || typeof stored !== 'object') return base;
  for (const key of ['reader', 'writing', 'dashboard']) if (stored[key] && typeof stored[key] === 'object') Object.assign(base[key], stored[key]);
  if (typeof stored.theme === 'string' && ['dark', 'light'].includes(stored.theme)) base.theme = stored.theme;
  return base;
};

const oneOf = (value, options, label) => { if (!options.includes(value)) throw fail(400, `Choose a valid ${label}.`); return value; };
const integer = (value, min, max, label) => { const number = Number(value); if (!Number.isInteger(number) || number < min || number > max) throw fail(400, `${label} must be between ${min} and ${max}.`); return number; };
const decimal = (value, min, max, label) => { const number = Number(value); if (!Number.isFinite(number) || number < min || number > max) throw fail(400, `${label} must be between ${min} and ${max}.`); return Math.round(number * 100) / 100; };
const boolean = (value, label) => { if (typeof value !== 'boolean') throw fail(400, `${label} must be true or false.`); return value; };
const httpUrl = (value, label, max = 240) => {
  if (value === '' || value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > max) throw fail(400, `${label} is too long.`);
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (!/^https?:\/\/[^\s]+$/i.test(trimmed)) throw fail(400, `${label} must start with http:// or https://`);
  return trimmed;
};

/** Validate and merge a partial preference payload. Unknown keys are rejected. */
export function mergePreferences(current, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail(400, 'Send preference fields to update.');
  const next = resolvePreferences(current);
  const allowed = ['theme', 'reader', 'writing', 'dashboard'];
  if (Object.keys(body).some(key => !allowed.includes(key))) throw fail(400, 'Unknown preference group.');
  if (body.theme !== undefined) next.theme = oneOf(body.theme, ['dark', 'light'], 'theme');
  if (body.reader !== undefined) {
    const reader = body.reader;
    if (!reader || typeof reader !== 'object' || Array.isArray(reader)) throw fail(400, 'Reader preferences must be an object.');
    if (Object.keys(reader).some(key => !['fontFamily', 'fontSize', 'lineHeight', 'measure'].includes(key))) throw fail(400, 'Unknown reader preference.');
    if (reader.fontFamily !== undefined) next.reader.fontFamily = oneOf(reader.fontFamily, ['serif', 'sans'], 'reading font');
    if (reader.fontSize !== undefined) next.reader.fontSize = integer(reader.fontSize, 14, 30, 'Reading font size');
    if (reader.lineHeight !== undefined) next.reader.lineHeight = decimal(reader.lineHeight, 1.2, 2.4, 'Line height');
    if (reader.measure !== undefined) next.reader.measure = integer(reader.measure, 480, 1100, 'Reading width');
  }
  if (body.writing !== undefined) {
    const writing = body.writing;
    if (!writing || typeof writing !== 'object' || Array.isArray(writing)) throw fail(400, 'Writing preferences must be an object.');
    if (Object.keys(writing).some(key => !['dailyGoal', 'autosave'].includes(key))) throw fail(400, 'Unknown writing preference.');
    if (writing.dailyGoal !== undefined) next.writing.dailyGoal = integer(writing.dailyGoal, 100, 10000, 'Daily word goal');
    if (writing.autosave !== undefined) next.writing.autosave = boolean(writing.autosave, 'Autosave');
  }
  if (body.dashboard !== undefined) {
    const dashboard = body.dashboard;
    if (!dashboard || typeof dashboard !== 'object' || Array.isArray(dashboard)) throw fail(400, 'Dashboard preferences must be an object.');
    if (Object.keys(dashboard).some(key => !Object.keys(DEFAULT_PREFERENCES.dashboard).includes(key))) throw fail(400, 'Unknown dashboard preference.');
    for (const [key, value] of Object.entries(dashboard)) next.dashboard[key] = boolean(value, `Dashboard ${key}`);
  }
  return next;
}

export function attachFoundation(app, store) {
  const route = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next);
  const account = req => req.inkverseAuth?.user || null;
  const userPublic = user => ({
    id: user.id,
    name: user.name,
    penName: user.penName || '',
    email: user.email,
    role: user.role,
    bio: user.bio || '',
    pronouns: user.pronouns || '',
    website: user.website || '',
    avatarUrl: user.avatarUrl || '',
    verified: user.verified !== false,
    created: user.created || null,
  });

  const profileOf = user => ({ name: user.name, penName: user.penName || '', bio: user.bio || '', pronouns: user.pronouns || '', website: user.website || '', avatarUrl: user.avatarUrl || '' });

  const journalSection = (userId, preferences, today) => {
    const entries = (store.data.journals || []).filter(entry => entry.ownerId === userId).map(entry => journalSummary(entry, store.file));
    const stats = computeJournalStats(entries, today);
    const latest = entries.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))[0] || null;
    return {
      enabled: preferences.dashboard.journal !== false,
      count: entries.length,
      streak: stats.currentStreak || 0,
      thisWeek: stats.thisWeek || 0,
      latest: latest ? { id: latest.id, title: latest.title, date: latest.date || null, mood: latest.mood || '', privacy: latest.privacy || 'private' } : null,
    };
  };

  const readingSection = (userId, novels, preferences) => {
    const records = (store.data.reading || []).filter(record => record.userId === userId);
    const rows = records
      .map(record => {
        const novel = novels.find(item => item.id === record.novelId) || (store.data.novels || []).find(item => item.id === record.novelId);
        if (!novel || !readableBy(store, novel, userId)) return null;
        const chapters = chaptersOf(novel);
        const chapter = chapters.find(item => item.id === record.chapterId);
        const total = chapters.length || 1;
        const index = Math.max(0, chapters.findIndex(item => item.id === record.chapterId));
        const percent = Number.isFinite(Number(record.progress)) && Number(record.progress) > 0
          ? Math.round(Number(record.progress))
          : Math.round(((index + 1) / total) * 100);
        return {
          novelId: novel.id,
          title: novel.title,
          cover: novel.cover || '',
          author: publicAuthor(store, novel),
          chapterId: record.chapterId || null,
          chapterTitle: chapter?.title || chapterTitle(novel, record.chapterId),
          chapters: chapters.length,
          progress: Math.max(0, Math.min(100, percent)),
          bookmarked: record.bookmarked === true,
          updated: record.updated || null,
          readable: novel.publication?.visibility === 'public',
        };
      })
      .filter(Boolean)
      .sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
    const savedIds = new Set(rows.filter(row => row.bookmarked).map(row => row.novelId));
    for (const collection of (store.data.collections || []).filter(item => item.userId === userId)) {
      for (const novelId of collection.novelIds || []) {
        if (savedIds.has(novelId)) continue;
        const novel = (store.data.novels || []).find(item => item.id === novelId);
        if (!novel || !readableBy(store, novel, userId)) continue;
        savedIds.add(novelId);
        rows.push({ novelId, title: novel.title, cover: novel.cover || '', author: publicAuthor(store, novel), chapterId: null, chapterTitle: '', chapters: chaptersOf(novel).length, progress: 0, bookmarked: true, updated: null, readable: novel.publication?.visibility === 'public', collection: collection.name });
      }
    }
    return {
      enabled: preferences.dashboard.reading !== false,
      history: preferences.dashboard.reading === false ? [] : rows.filter(row => !row.collection).slice(0, 6),
      saved: preferences.dashboard.saved === false ? [] : rows.filter(row => row.bookmarked).slice(0, 6),
      count: rows.length,
    };
  };

  const characterSection = (userId, novels, activity, preferences) => {
    const characters = novels.flatMap(novel => entitiesOf(novel)
      .filter(entity => entity.type === 'Character')
      .map(entity => ({ id: entity.id, name: entity.name || 'Unnamed character', role: entity.role || '', avatar: entity.avatar || '', novelId: novel.id, novelTitle: novel.title })));
    const recentIds = activity.filter(event => event.kind === 'character').map(event => event.refId).filter(Boolean);
    const recent = [...new Set(recentIds)].map(id => characters.find(character => character.id === id)).filter(Boolean).slice(0, 4);
    const fallback = characters.filter(character => !recent.some(item => item.id === character.id)).slice(0, Math.max(0, 4 - recent.length));
    return { enabled: preferences.dashboard.characters !== false, count: characters.length, recent: preferences.dashboard.characters === false ? [] : [...recent, ...fallback] };
  };

  const worldSection = (userId, novels, activity, preferences) => {
    const entities = novels.flatMap(novel => [...entitiesOf(novel)
      .filter(entity => ['Location', 'Organization', 'Historical', 'Object', 'Plot thread'].includes(entity.type))
      .map(entity => ({ id: entity.id, name: entity.name || 'Unnamed place', kind: entity.type, detail: entity.description || '', novelId: novel.id, novelTitle: novel.title })),
    ...(novel.worlds3d || []).map(world => ({ id: world.id, name: world.name || '3D world', kind: '3D world', detail: world.terrain || '', novelId: novel.id, novelTitle: novel.title }))]);
    const recentIds = activity.filter(event => event.kind === 'world').map(event => event.refId).filter(Boolean);
    const recent = [...new Set(recentIds)].map(id => entities.find(entity => entity.id === id)).filter(Boolean).slice(0, 4);
    const fallback = entities.filter(entity => !recent.some(item => item.id === entity.id)).slice(0, Math.max(0, 4 - recent.length));
    return { enabled: preferences.dashboard.worlds !== false, count: entities.length, recent: preferences.dashboard.worlds === false ? [] : [...recent, ...fallback] };
  };

  const continueWriting = (userId, novels, activity, preferences, today) => {
    if (preferences.dashboard.continueWriting === false) return null;
    const candidates = [];
    for (const event of activity) {
      if (!['chapter', 'story', 'manga'].includes(event.kind)) continue;
      const novel = novels.find(item => item.id === event.novelId);
      if (!novel) continue;
      candidates.push({ event, novel });
    }
    const latestByNovel = new Map();
    for (const candidate of candidates) if (!latestByNovel.has(candidate.novel.id)) latestByNovel.set(candidate.novel.id, candidate);
    for (const novel of [...novels].sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')))) {
      if (!latestByNovel.has(novel.id)) latestByNovel.set(novel.id, { event: null, novel });
    }
    const first = [...latestByNovel.values()][0];
    if (!first) return null;
    const chapters = chaptersOf(first.novel).slice().sort((a, b) => Number(a.number || 0) - Number(b.number || 0));
    const chapter = (first.event?.chapterId && chapters.find(item => item.id === first.event.chapterId)) || chapters.at(-1) || null;
    const summary = novelSummary(first.novel);
    const remaining = Math.max(0, (preferences.writing.dailyGoal || 0) - (chaptersToday(chapters, today) || 0));
    return {
      novelId: first.novel.id,
      novelTitle: first.novel.title,
      branchId: branchOf(first.novel).id,
      chapterId: chapter?.id || null,
      chapterTitle: chapter?.title || 'Start the first chapter',
      chapterNumber: chapter?.number || chapters.length + 1,
      chapters: chapters.length,
      words: summary.words,
      updated: first.event?.created || first.novel.updated || null,
      dailyGoal: preferences.writing.dailyGoal || 0,
      remaining,
    };
  };

  const chaptersToday = (chapters, today) => chapters.reduce((sum, chapter) => String(chapter.updatedAt || chapter.updated || '').slice(0, 10) === today ? sum + chapterWords(chapter) : sum, 0);

  const dashboard = (req, userId) => {
    const user = account(req);
    // Calendar-day windows (daily goal, journal streak) follow the reader's
    // time zone, not the server's UTC date.
    const today = clientToday(req.query.today);
    const preferences = resolvePreferences(user?.preferences);
    const novels = ownedNovels(store, userId);
    const activity = (store.data.activity || []).filter(event => event.userId === userId).sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')));
    const summaries = novels.map(novel => novelSummary(novel)).sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
    const reading = readingSection(userId, novels, preferences);
    const notifications = (store.data.notifications || []).filter(item => item.userId === userId);
    const characters = characterSection(userId, novels, activity, preferences);
    const worlds = worldSection(userId, novels, activity, preferences);
    const journal = journalSection(userId, preferences, today);
    const manga = novels.flatMap(novel => mangaOf(novel));
    const totals = {
      stories: novels.length,
      chapters: summaries.reduce((sum, item) => sum + item.chapters, 0),
      words: summaries.reduce((sum, item) => sum + item.words, 0),
      characters: characters.count,
      worlds: worlds.count,
      mangaPanels: manga.reduce((sum, project) => sum + (project.panels?.length || 0), 0),
      journalEntries: journal.count,
      reading: reading.count,
    };
    const unread = notifications.filter(item => item.read !== true).length;
    return {
      user: user ? userPublic(user) : { id: userId, name: 'Storyteller', penName: '', role: 'both', email: '' },
      accountMode: ACCOUNTS_MODE(),
      preferences,
      greeting: greetingFor(),
      continueWriting: continueWriting(userId, novels, activity, preferences, today),
      recentStories: summaries.slice(0, 5),
      characters,
      worlds,
      reading,
      journal,
      notifications: {
        enabled: preferences.dashboard.notifications !== false,
        unread,
        latest: preferences.dashboard.notifications === false ? [] : notifications.slice().sort((a, b) => String(b.created || '').localeCompare(String(a.created || ''))).slice(0, 4).map(item => ({ id: item.id, message: item.message || item.title || 'Notification', read: item.read === true, created: item.created || null, kind: item.kind || 'info' })),
      },
      stats: totals,
      recentActivity: activity.slice(0, 8).map(event => ({ id: event.id, kind: event.kind, refId: event.refId || null, novelId: event.novelId || null, label: event.label || '', created: event.created })),
      empty: {
        stories: novels.length === 0,
        characters: characters.count === 0,
        worlds: worlds.count === 0,
        reading: reading.count === 0,
        journal: journal.count === 0,
        notifications: unread === 0,
      },
    };
  };

  app.get('/api/dashboard', route((req, res) => {
    const userId = requireIdentity(req);
    res.json(dashboard(req, userId));
  }));

  app.get('/api/activity', route((req, res) => {
    const userId = requireIdentity(req);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const events = (store.data.activity || []).filter(event => event.userId === userId)
      .sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')))
      .slice(0, limit);
    res.json({ events });
  }));

  app.post('/api/activity', route((req, res) => {
    const userId = requireIdentity(req);
    const body = req.body || {};
    const kind = oneOf(body.kind, ACTIVITY_KINDS, 'activity kind');
    const refId = body.refId === undefined || body.refId === null || body.refId === '' ? null : (cleanText(body.refId, 120) ? body.refId.trim() : (() => { throw fail(400, 'Activity reference is invalid.'); })());
    const novelId = body.novelId === undefined || body.novelId === null || body.novelId === '' ? null : body.novelId;
    const chapterId = body.chapterId === undefined || body.chapterId === null || body.chapterId === '' ? null : body.chapterId;
    let novel = null;
    if (novelId) {
      novel = ownedNovels(store, userId).find(item => item.id === novelId) || null;
      if (!novel) throw fail(404, 'Story not found.');
    }
    const label = body.label === undefined ? '' : (clean(body.label, 160) ? String(body.label).trim() : (() => { throw fail(400, 'Activity label is invalid.'); })());
    store.data.activity ||= [];
    const recent = store.data.activity.filter(event => event.userId === userId && event.kind === kind && event.refId === refId
      && (Date.now() - new Date(event.created).getTime()) < 5 * 60 * 1000);
    const event = recent.at(-1);
    if (event) {
      event.created = nowIso();
      if (chapterId) event.chapterId = chapterId;
      if (label) event.label = label;
    } else {
      store.data.activity.push({ id: uid('activity'), userId, kind, refId, novelId, chapterId, label, created: nowIso() });
    }
    const mine = store.data.activity.filter(item => item.userId === userId).sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')));
    const keep = new Set(mine.slice(0, 120).map(item => item.id));
    store.data.activity = store.data.activity.filter(item => item.userId !== userId || keep.has(item.id));
    store.save();
    res.status(201).json({ ok: true, tracked: event ? 'updated' : 'created' });
  }));

  app.delete('/api/activity', route((req, res) => {
    const userId = requireIdentity(req);
    store.data.activity = (store.data.activity || []).filter(event => event.userId !== userId);
    store.save();
    res.json({ ok: true });
  }));

  app.get('/api/profile', route((req, res) => {
    const user = account(req);
    if (!user) { const userId = identityOf(req); if (!userId) throw fail(401, 'Sign in to continue.'); return res.json({ user: { id: userId, name: 'Storyteller', role: 'both' }, profile: { name: 'Storyteller', penName: '', bio: '', pronouns: '', website: '', avatarUrl: '' }, preferences: resolvePreferences(null) }); }
    res.json({ user: userPublic(user), profile: profileOf(user), preferences: resolvePreferences(user.preferences) });
  }));

  app.patch('/api/profile', route((req, res) => {
    const user = account(req);
    if (!user) throw fail(401, 'Sign in to continue.');
    const body = req.body || {};
    const allowed = ['name', 'penName', 'bio', 'pronouns', 'website', 'avatarUrl'];
    if (!Object.keys(body).length) throw fail(400, 'Send the profile fields to update.');
    if (Object.keys(body).some(key => !allowed.includes(key))) throw fail(400, 'Unknown profile field.');
    if (body.name !== undefined) user.name = requiredText(body.name, 80, 'Display name');
    if (body.penName !== undefined) { if (!clean(body.penName, 80)) throw fail(400, 'Pen name must be 80 characters or fewer.'); user.penName = String(body.penName).trim(); }
    if (body.bio !== undefined) { if (!clean(body.bio, 500)) throw fail(400, 'Bio must be 500 characters or fewer.'); user.bio = String(body.bio).trim(); }
    if (body.pronouns !== undefined) { if (!clean(body.pronouns, 40)) throw fail(400, 'Pronouns must be 40 characters or fewer.'); user.pronouns = String(body.pronouns).trim(); }
    if (body.website !== undefined) user.website = httpUrl(body.website, 'Website');
    if (body.avatarUrl !== undefined) user.avatarUrl = httpUrl(body.avatarUrl, 'Avatar URL');
    user.profileUpdatedAt = nowIso();
    store.save();
    res.json({ user: userPublic(user), profile: profileOf(user), preferences: resolvePreferences(user.preferences) });
  }));

  app.get('/api/preferences', route((req, res) => {
    const user = account(req);
    const userId = identityOf(req);
    if (!user && !userId) throw fail(401, 'Sign in to continue.');
    res.json({ preferences: resolvePreferences(user?.preferences) });
  }));

  app.patch('/api/preferences', route((req, res) => {
    const user = account(req);
    if (!user) throw fail(401, 'Sign in to continue to save preferences.');
    user.preferences = mergePreferences(user.preferences, req.body);
    user.preferencesUpdatedAt = nowIso();
    store.save();
    res.json({ preferences: resolvePreferences(user.preferences) });
  }));
}

/** Time-of-day greeting used by the dashboard header. Pure and testable. */
export function greetingFor(date = new Date()) {
  const hour = date.getHours();
  if (hour < 5) return 'Still writing';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}
