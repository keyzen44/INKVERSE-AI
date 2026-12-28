/*
 * Phase 7 — Reader universe and publishing.
 *
 * The original reader module owns the public catalogue and chapter
 * visibility rules. This module layers the reader-facing universe on top of
 * those same rules so discovery, recommendations, history, shares and
 * reading lists can never see a story that `visible()` / `publicChapters()`
 * would hide.
 *
 * Everything returned here is a public projection: no manuscript text for
 * unpublished chapters, no private notes, secrets, journal entries or
 * character vault data. Writer-facing publishing controls only ever look at
 * stories owned by the signed-in author.
 */
import crypto from 'node:crypto';
import { fail } from './security.js';
import { validateRequest } from './validation.js';
import { accountSession } from './accounts.js';
import { __phase3Helpers } from './reader.js';
import { publishedMangaProjects } from './manga.js';

const { publicChapters, visible, summary, genres } = __phase3Helpers;
const uid = prefix => `${prefix}-${crypto.randomUUID()}`;
const nowIso = () => new Date().toISOString();
const NOW = () => Date.now();

export function attachReaderUniverse(app, store) {
  const route = fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);
  // Sharing is intentionally public (readers do not need an account), but it
  // still writes a storyShares counter to disk. Bound that unauthenticated
  // write per client so a loop cannot turn it into a storage/CPU amplifier.
  const shareHits = new Map();
  const shareWindowMs = 15 * 60 * 1000;
  const configuredShareLimit = Number(process.env.INKVERSE_SHARE_RATE_LIMIT);
  const shareLimit = Number.isInteger(configuredShareLimit) && configuredShareLimit > 0 && configuredShareLimit <= 10000 ? configuredShareLimit : 30;
  const throttleShare = (req, res) => {
    const key = req.ip || 'local';
    const now = Date.now();
    const recent = (shareHits.get(key) || []).filter(at => now - at < shareWindowMs);
    if (recent.length >= shareLimit) {
      res.setHeader('Retry-After', String(Math.ceil(shareWindowMs / 1000)));
      throw fail(429, 'Too many share requests. Please try again later.');
    }
    recent.push(now); shareHits.set(key, recent);
    for (const [id, hits] of shareHits) if (!hits.length || now - hits.at(-1) >= shareWindowMs) shareHits.delete(id);
  };
  const userOf = req => accountSession(store, req) || req.inkverseAuth?.user || null;
  const identityOf = req => userOf(req)?.id || (process.env.INKVERSE_AUTH_MODE === 'accounts' ? null : 'local');
  const requireIdentity = req => {
    const id = identityOf(req);
    if (!id) throw fail(401, 'Sign in to use reader features.');
    return id;
  };
  const isPublicNovel = novel => Boolean(novel && visible(novel, '') && (publicChapters(novel).length || publishedMangaProjects(novel).length));
  const publicNovels = () => (store.data.novels || []).filter(isPublicNovel);
  const findPublicNovel = id => publicNovels().find(novel => novel.id === id) || null;
  const accessible = (id, token) => {
    const novel = (store.data.novels || []).find(item => item.id === id);
    if (!novel || !visible(novel, token) || (!publicChapters(novel).length && !publishedMangaProjects(novel).length)) throw fail(404, 'Story not found.');
    return novel;
  };
  const chapterView = chapter => ({ id: chapter.id, number: chapter.number, title: chapter.title, wordCount: chapter.wordCount, updated: chapter.updated || null });
  const latestChapterOf = novel => publicChapters(novel).slice().sort((a, b) => (b.number || 0) - (a.number || 0))[0] || null;
  const activityOf = novel => {
    const latest = latestChapterOf(novel);
    return String(latest?.updated || novel.updated || novel.publishedAt || '');
  };
  const ratingOf = novelId => {
    const ratings = (store.data.community || []).filter(item => item.novelId === novelId && item.type === 'rating' && !item.hidden && Number.isInteger(item.rating));
    return {
      average: ratings.length ? Math.round((ratings.reduce((sum, item) => sum + item.rating, 0) / ratings.length) * 100) / 100 : null,
      count: ratings.length,
    };
  };
  const readerCountOf = novelId => (store.data.reading || []).filter(record => record.novelId === novelId).length;
  const trendScoreOf = novel => {
    const community = store.data.community || [];
    const likes = community.filter(item => item.novelId === novel.id && item.type === 'like').length;
    const comments = community.filter(item => item.novelId === novel.id && item.type === 'comment' && !item.hidden).length;
    const ratings = community.filter(item => item.novelId === novel.id && item.type === 'rating' && !item.hidden && Number.isInteger(item.rating));
    const reviews = community.filter(item => item.novelId === novel.id && item.type === 'review' && !item.hidden).length;
    const readers = readerCountOf(novel.id);
    const chapterCount = publicChapters(novel).length;
    const latest = Date.parse(activityOf(novel)) || 0;
    const ageDays = latest ? Math.max(0, (NOW() - latest) / 86400000) : 365;
    const recency = ageDays <= 7 ? 1.25 : ageDays <= 30 ? 1.1 : ageDays <= 90 ? 1.02 : 1;
    const raw = likes * 4 + comments * 2 + reviews * 3 + ratings.length * 2 + (ratings.reduce((sum, item) => sum + item.rating, 0) || 0) + readers + chapterCount * 1.5;
    return Math.round(raw * recency * 100) / 100;
  };
  const enriched = novel => {
    const rating = ratingOf(novel.id);
    const latest = latestChapterOf(novel);
    return {
      ...summary(store, novel),
      rating,
      readers: readerCountOf(novel.id),
      trendScore: trendScoreOf(novel),
      latestChapter: latest ? chapterView(latest) : null,
      publishedAt: novel.publishedAt || latest?.updated || '',
      updated: latest?.updated || novel.updated || '',
    };
  };
  const sortByRecent = (a, b) => (Date.parse(b.updated || b.publishedAt || '') || 0) - (Date.parse(a.updated || a.publishedAt || '') || 0);
  const sortByTrending = (a, b) => (b.trendScore - a.trendScore) || sortByRecent(a, b);
  const categoriesOf = (items = publicNovels()) => {
    const counts = new Map();
    for (const novel of items) {
      const names = [...new Set([novel.collection, ...genres(novel)].filter(Boolean))];
      if (!names.length) names.push('Other');
      for (const name of names) counts.set(name, (counts.get(name) || 0) + 1);
    }
    return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => (b.count - a.count) || a.name.localeCompare(b.name));
  };
  const followingIds = userId => new Set((store.data.community || []).filter(item => item.type === 'follow' && item.userId === userId && item.authorId).map(item => item.authorId));
  const followersOfAuthor = authorId => new Set((store.data.community || []).filter(item => item.type === 'follow' && item.authorId === authorId).map(item => item.userId)).size;
  const accountOf = authorId => (store.data.accounts || []).find(account => account.id === authorId) || null;
  const publicAuthor = authorId => {
    const account = accountOf(authorId);
    if (authorId === 'inkverse-originals') return { id: 'inkverse-originals', name: 'INKVERSE Originals', penName: '', bio: 'Platform-managed original fiction.', avatar: '', joined: null };
    if (!account) return null;
    return { id: account.id, name: account.penName || account.name, penName: account.penName || '', bio: account.bio || '', avatar: account.avatarUrl || '', joined: account.created || null };
  };
  const authors = () => {
    const groups = new Map();
    for (const novel of publicNovels()) {
      const key = novel.platformManaged ? 'inkverse-originals' : (novel.ownerId || 'local');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(novel);
    }
    return [...groups.entries()].map(([id, novels]) => {
      const author = publicAuthor(id) || { id: null, name: 'Inkverse storyteller', penName: '', bio: '', avatar: '', joined: null };
      const ratings = novels.flatMap(novel => (store.data.community || []).filter(item => item.novelId === novel.id && item.type === 'rating' && !item.hidden && Number.isInteger(item.rating)));
      const followers = id === 'local' ? 0 : followersOfAuthor(id);
      const likes = novels.reduce((sum, novel) => sum + (store.data.community || []).filter(item => item.novelId === novel.id && item.type === 'like').length, 0);
      return {
        ...author,
        followers,
        stories: novels.length,
        likes,
        readers: novels.reduce((sum, novel) => sum + readerCountOf(novel.id), 0),
        rating: { average: ratings.length ? Math.round((ratings.reduce((sum, item) => sum + item.rating, 0) / ratings.length) * 100) / 100 : null, count: ratings.length },
        latest: novels.map(enriched).sort(sortByRecent)[0] || null,
        novels: novels.map(enriched).sort(sortByRecent),
      };
    }).sort((a, b) => (b.followers - a.followers) || (b.likes - a.likes) || (b.readers - a.readers) || a.name.localeCompare(b.name));
  };
  const recommendationReason = (novel, weights, followed) => {
    if (followed.has(novel.ownerId)) return `Because you follow ${summary(store, novel).author}`;
    const matching = genres(novel).filter(genre => weights.has(genre)).sort((a, b) => weights.get(b) - weights.get(a))[0];
    return matching ? `Because you read ${matching}` : 'Trending with readers';
  };
  const recommendationsFor = userId => {
    const items = publicNovels();
    if (!userId) return items.map(enriched).sort(sortByTrending).slice(0, 8).map(item => ({ ...item, reason: 'Trending with readers' }));
    const weights = new Map();
    const followed = followingIds(userId);
    const add = (name, weight) => { if (name) weights.set(name, (weights.get(name) || 0) + weight); };
    for (const record of (store.data.reading || []).filter(item => item.userId === userId)) {
      const novel = findPublicNovel(record.novelId);
      if (novel) genres(novel).forEach(name => add(name, record.progress >= 100 ? 1 : 2));
    }
    for (const item of (store.data.community || []).filter(entry => entry.userId === userId && ['like', 'rating', 'review'].includes(entry.type))) {
      const novel = findPublicNovel(item.novelId);
      if (novel) genres(novel).forEach(name => add(name, item.type === 'rating' ? Math.max(1, item.rating) : 3));
    }
    const readIds = new Set((store.data.reading || []).filter(item => item.userId === userId).map(item => item.novelId));
    const scored = items.filter(novel => !readIds.has(novel.id)).map(novel => {
      const genreWeight = genres(novel).reduce((sum, name) => sum + (weights.get(name) || 0), 0);
      const followWeight = followed.has(novel.ownerId) ? 12 : 0;
      const score = genreWeight * 4 + followWeight + trendScoreOf(novel) / 10 + (novel.featured ? 2 : 0);
      return { novel, score, genreWeight };
    }).filter(item => item.score > 0).sort((a, b) => b.score - a.score || sortByRecent(enriched(a.novel), enriched(b.novel)));
    const chosen = scored.length ? scored : items.map(novel => ({ novel, score: trendScoreOf(novel), genreWeight: 0 })).sort((a, b) => b.score - a.score);
    return chosen.slice(0, 8).map(item => ({ ...enriched(item.novel), reason: recommendationReason(item.novel, weights, followed) }));
  };
  const historyOf = userId => {
    const events = (store.data.readingHistory || []).filter(item => item.userId === userId);
    const records = (store.data.reading || []).filter(item => item.userId === userId);
    const rows = events.length ? events : records.filter(item => item.chapterId).map(item => ({ id: item.id, userId, novelId: item.novelId, chapterId: item.chapterId, progress: item.progress, readAt: item.lastReadAt || item.updated || null }));
    return rows.map(event => {
      const novel = findPublicNovel(event.novelId);
      if (!novel) return null;
      const chapter = publicChapters(novel).find(item => item.id === event.chapterId) || null;
      if (!chapter) return null;
      return {
        id: event.id,
        novelId: novel.id,
        chapterId: chapter.id,
        progress: Number.isFinite(event.progress) ? event.progress : null,
        readAt: event.readAt || null,
        story: enriched(novel),
        chapter: chapterView(chapter),
      };
    }).filter(Boolean).sort((a, b) => String(b.readAt || '').localeCompare(String(a.readAt || '')));
  };
  const listsOf = userId => {
    store.data.collections ||= [];
    return store.data.collections.filter(list => list.userId === userId);
  };
  const listView = list => {
    const stories = (list.novelIds || []).map(findPublicNovel).filter(Boolean).map(enriched);
    return {
      id: list.id,
      name: list.name,
      description: list.description || '',
      createdAt: list.createdAt || null,
      updatedAt: list.updatedAt || list.createdAt || null,
      count: stories.length,
      stories,
    };
  };
  const findList = (userId, id) => {
    const list = listsOf(userId).find(item => item.id === id);
    if (!list) throw fail(404, 'Reading list not found.');
    return list;
  };
  const ownedNovel = req => {
    const novel = (store.data.novels || []).find(item => item.id === req.params.id);
    if (!novel) throw fail(404, 'Story not found.');
    if (process.env.INKVERSE_AUTH_MODE === 'accounts' && !req.inkverseAuth?.admin && novel.ownerId !== req.inkverseAuth?.user?.id) throw fail(404, 'Story not found.');
    return novel;
  };
  const publicationOf = novel => {
    novel.publication ||= { visibility: 'private', chapters: {}, warnings: [] };
    novel.publication.chapters ||= {};
    novel.publication.warnings ||= [];
    return novel.publication;
  };
  const notifyFollowersOf = (novel) => {
    if (publicationOf(novel).visibility !== 'public' || !publicChapters(novel).length) return 0;
    const signature = publicChapters(novel).map(chapter => chapter.id).join(',');
    let created = 0;
    for (const follower of (store.data.community || []).filter(item => item.type === 'follow' && item.authorId === novel.ownerId)) {
      const key = `publication:${novel.id}:${signature}`;
      if (!(store.data.notifications || []).some(item => item.userId === follower.userId && item.key === key)) {
        store.data.notifications.push({ id: uid('note'), userId: follower.userId, key, message: `New chapters are available in ${novel.title}.`, created: nowIso(), read: false });
        created += 1;
      }
    }
    return created;
  };
  const chapterSettings = (novel, chapterId) => {
    const chapter = (novel.branches.find(branch => branch.id === novel.mainBranchId)?.data.chapters || []).find(item => item.id === chapterId);
    if (!chapter) throw fail(404, 'Chapter not found in the main storyline.');
    return chapter;
  };

  /* ---------------------------------------------------------------- discovery */

  app.get('/api/reader/discover', route((req, res) => {
    const viewer = identityOf(req);
    const all = publicNovels();
    const featured = all.filter(novel => novel.featured).map(enriched).sort((a, b) => (a.featuredOrder || 999) - (b.featuredOrder || 999));
    const trending = all.map(enriched).sort(sortByTrending).slice(0, 12);
    const recent = all.map(enriched).sort(sortByRecent).slice(0, 12);
    const genresList = categoriesOf(all);
    const popularAuthors = authors().slice(0, 12);
    const recommendations = recommendationsFor(viewer);
    res.json({
      total: all.length,
      generatedAt: nowIso(),
      viewer: { signedIn: Boolean(viewer), personalized: Boolean(viewer && recommendations.some(item => item.reason !== 'Trending with readers')), following: viewer ? followingIds(viewer).size : 0 },
      featured,
      trending,
      recent,
      categories: genresList,
      popularAuthors,
      recommendations,
      note: 'Trending is an honest engagement score from public chapters, likes, ratings, reviews and saved reading progress — not page-view analytics. Private and unlisted stories are excluded.',
    });
  }));

  app.get('/api/reader/trending', route((req, res) => {
    const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 12));
    res.json({ items: publicNovels().map(enriched).sort(sortByTrending).slice(0, limit) });
  }));

  app.get('/api/reader/recent', route((req, res) => {
    const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 12));
    res.json({ items: publicNovels().map(enriched).sort(sortByRecent).slice(0, limit) });
  }));

  app.get('/api/reader/categories', route((req, res) => {
    const items = publicNovels();
    res.json({ categories: categoriesOf(items), genres: [...new Set(items.flatMap(genres))].sort() });
  }));

  app.get('/api/reader/popular-authors', route((req, res) => {
    const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 12));
    res.json({ authors: authors().slice(0, limit) });
  }));

  app.get('/api/reader/recommendations', route((req, res) => {
    const viewer = identityOf(req);
    const items = recommendationsFor(viewer);
    res.json({ items, personalized: Boolean(viewer && items.some(item => item.reason !== 'Trending with readers')), reason: viewer ? 'Based on your public reading history, likes, ratings and followed authors.' : 'Trending with readers until you sign in.' });
  }));

  app.get('/api/reader/catalog', route((req, res) => {
    const query = String(req.query.q || '').toLowerCase().trim();
    const genre = String(req.query.genre || '');
    const category = String(req.query.category || '').toLowerCase().trim();
    const format = ['manga', 'novel'].includes(String(req.query.format || '')) ? String(req.query.format) : '';
    const sort = String(req.query.sort || 'recent');
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 12));
    const list = publicNovels().filter(novel => {
      if (format && (format === 'manga' ? !publishedMangaProjects(novel).length : !publicChapters(novel).length)) return false;
      if (genre && !genres(novel).some(name => name.toLowerCase() === genre.toLowerCase())) return false;
      if (category && ![...genres(novel), novel.collection].filter(Boolean).some(name => String(name).toLowerCase() === category)) return false;
      if (query && !`${novel.title} ${novel.description || ''} ${novel.synopsis || ''} ${summary(store, novel).author} ${genres(novel).join(' ')}`.toLowerCase().includes(query)) return false;
      return true;
    }).map(enriched);
    if (sort === 'trending') list.sort(sortByTrending);
    else if (sort === 'popular') list.sort((a, b) => (b.likes + b.readers + b.rating.count) - (a.likes + a.readers + a.rating.count) || sortByRecent(a, b));
    else if (sort === 'featured') list.sort((a, b) => (a.featuredOrder || 999) - (b.featuredOrder || 999));
    else list.sort(sortByRecent);
    res.json({ items: list.slice((page - 1) * limit, page * limit), total: list.length, page, limit, categories: categoriesOf(publicNovels()) });
  }));

  /* ------------------------------------------------------------------- reading */

  app.post('/api/reader/:id/progress', route((req, res) => {
    const b = req.body || {};
    const novel = accessible(req.params.id, b.token);
    const who = requireIdentity(req);
    const chapters = publicChapters(novel);
    const chapter = chapters.find(item => item.id === b.chapterId);
    if (!chapter) throw fail(404, 'Chapter not found.');
    const computed = chapters.length ? (chapter.number >= chapters[chapters.length - 1].number ? 100 : Math.round((chapter.number - 1) / chapters.length * 100)) : 0;
    const progress = b.progress === undefined ? computed : b.progress;
    store.data.reading ||= [];
    let record = store.data.reading.find(item => item.userId === who && item.novelId === novel.id);
    if (!record) { record = { id: uid('read'), userId: who, novelId: novel.id, bookmarked: false, progress: 0, startedAt: nowIso() }; store.data.reading.push(record); }
    record.chapterId = chapter.id;
    record.progress = Math.max(0, Math.min(100, progress));
    record.lastReadAt = nowIso();
    record.updated = record.lastReadAt;
    record.chaptersRead ||= [];
    if (!record.chaptersRead.includes(chapter.id)) record.chaptersRead.push(chapter.id);
    store.data.readingHistory ||= [];
    const event = { id: uid('history'), userId: who, novelId: novel.id, chapterId: chapter.id, progress: record.progress, readAt: record.lastReadAt };
    store.data.readingHistory.push(event);
    const mine = store.data.readingHistory.filter(item => item.userId === who);
    if (mine.length > 500) {
      const keep = new Set(mine.sort((a, b) => String(b.readAt).localeCompare(String(a.readAt))).slice(0, 500).map(item => item.id));
      store.data.readingHistory = store.data.readingHistory.filter(item => item.userId !== who || keep.has(item.id));
    }
    store.save();
    res.json({ record, event: { ...event, story: summary(store, novel), chapter: chapterView(chapter) } });
  }));

  app.get('/api/reader/history', route((req, res) => {
    const who = requireIdentity(req);
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
    const items = historyOf(who);
    res.json({ items: items.slice(0, limit), total: items.length, note: 'History is private to your account and only lists chapters that are still public.' });
  }));

  app.post('/api/reader/:id/share', route((req, res) => {
    throttleShare(req, res);
    const b = req.body || {};
    const novel = accessible(req.params.id, b.token);
    const visibility = publicationOf(novel).visibility;
    const origin = String(req.get('origin') || process.env.INKVERSE_APP_URL || 'http://localhost:5173').replace(/\/$/, '');
    const params = new URLSearchParams({ story: novel.id });
    if (visibility === 'unlisted' && novel.publication.previewToken) params.set('token', novel.publication.previewToken);
    const url = `${origin}/#reader?${params.toString()}`;
    store.data.storyShares ||= [];
    let share = store.data.storyShares.find(item => item.novelId === novel.id);
    if (!share) { share = { id: uid('share'), novelId: novel.id, count: 0, lastChannel: null, lastSharedAt: null }; store.data.storyShares.push(share); }
    share.count += 1;
    share.lastChannel = b.channel || 'copy';
    share.lastSharedAt = nowIso();
    store.save();
    res.json({ url, title: novel.title, text: `Read ${novel.title} on Inkverse AI`, channel: share.lastChannel, shares: share.count });
  }));

  /* ---------------------------------------------------------------- following */

  app.get('/api/reader/authors/:authorId/follow', route((req, res) => {
    const viewer = identityOf(req);
    const followers = followersOfAuthor(req.params.authorId);
    res.json({ following: viewer ? followingIds(viewer).has(req.params.authorId) : false, followers });
  }));

  app.post('/api/reader/authors/:authorId/follow', route((req, res) => {
    const who = requireIdentity(req);
    const authorId = req.params.authorId;
    const author = accountOf(authorId);
    const hasStories = (store.data.novels || []).some(novel => novel.ownerId === authorId);
    if (!author && !hasStories) throw fail(404, 'Author not found.');
    store.data.community ||= [];
    const existing = store.data.community.filter(item => item.type === 'follow' && item.userId === who && item.authorId === authorId);
    let following;
    if (existing.length) {
      store.data.community = store.data.community.filter(item => !(item.type === 'follow' && item.userId === who && item.authorId === authorId));
      following = false;
    } else {
      const representative = (store.data.novels || []).find(novel => novel.ownerId === authorId && isPublicNovel(novel));
      store.data.community.push({ id: uid('follow'), novelId: representative?.id || null, authorId, userId: who, author: userOf(req)?.name || 'Local reader', type: 'follow', created: nowIso(), hidden: false });
      following = true;
      const key = `follow:${who}:${authorId}`;
      if (authorId !== who && author && !(store.data.notifications || []).some(item => item.userId === authorId && item.key === key)) store.data.notifications.push({ id: uid('note'), userId: authorId, key, message: `${userOf(req)?.name || 'A reader'} followed your author profile.`, created: nowIso(), read: false });
    }
    store.save();
    res.json({ following, followers: followersOfAuthor(authorId) });
  }));

  app.get('/api/reader/following', route((req, res) => {
    const who = requireIdentity(req);
    const followed = followingIds(who);
    const feed = publicNovels().filter(novel => followed.has(novel.ownerId)).map(novel => {
      const latest = latestChapterOf(novel);
      return { ...enriched(novel), latestChapter: latest ? chapterView(latest) : null };
    }).sort(sortByRecent);
    const authorsList = [...followed].map(authorId => {
      const novels = publicNovels().filter(novel => novel.ownerId === authorId);
      return { ...(publicAuthor(authorId) || { id: authorId, name: 'Inkverse storyteller', bio: '' }), followers: followersOfAuthor(authorId), novels: novels.map(enriched).sort(sortByRecent) };
    }).filter(author => author.novels.length);
    res.json({ following: authorsList.length, authors: authorsList, feed, note: 'Stories from authors you follow. Nothing unpublished is included.' });
  }));

  /* ------------------------------------------------------------- reading lists */

  app.get('/api/reading-lists', route((req, res) => {
    const who = requireIdentity(req);
    res.json({ lists: listsOf(who).map(listView).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))) });
  }));

  app.post('/api/reading-lists', route((req, res) => {
    const who = requireIdentity(req);
    store.data.collections ||= [];
    const list = { id: uid('list'), userId: who, name: req.body.name, description: req.body.description || '', novelIds: [], createdAt: nowIso(), updatedAt: nowIso() };
    store.data.collections.push(list);
    store.save();
    res.status(201).json({ list: listView(list) });
  }));

  app.patch('/api/reading-lists/:id', route((req, res) => {
    const who = requireIdentity(req);
    const list = findList(who, req.params.id);
    if (req.body.name !== undefined) list.name = req.body.name;
    if (req.body.description !== undefined) list.description = req.body.description;
    list.updatedAt = nowIso();
    store.save();
    res.json({ list: listView(list) });
  }));

  app.delete('/api/reading-lists/:id', route((req, res) => {
    const who = requireIdentity(req);
    findList(who, req.params.id);
    store.data.collections = store.data.collections.filter(item => !(item.userId === who && item.id === req.params.id));
    store.save();
    res.json({ ok: true });
  }));

  app.post('/api/reading-lists/:id/stories', route((req, res) => {
    const who = requireIdentity(req);
    const list = findList(who, req.params.id);
    if (!findPublicNovel(req.body.novelId)) throw fail(404, 'Story not found in the public catalogue.');
    list.novelIds ||= [];
    if (!list.novelIds.includes(req.body.novelId)) list.novelIds.push(req.body.novelId);
    list.updatedAt = nowIso();
    store.save();
    res.json({ list: listView(list) });
  }));

  app.delete('/api/reading-lists/:id/stories/:novelId', route((req, res) => {
    const who = requireIdentity(req);
    const list = findList(who, req.params.id);
    list.novelIds = (list.novelIds || []).filter(id => id !== req.params.novelId);
    list.updatedAt = nowIso();
    store.save();
    res.json({ list: listView(list) });
  }));

  /* ---------------------------------------------------------------- publishing */

  const studioNovel = novel => {
    const publication = publicationOf(novel);
    const main = novel.branches.find(branch => branch.id === novel.mainBranchId);
    const chapters = (main?.data.chapters || []).map(chapter => {
      const settings = publication.chapters[chapter.id] || {};
      const publishAt = settings.publishAt || null;
      const scheduled = Boolean(settings.published === true && publishAt && Date.parse(publishAt) > NOW());
      return { id: chapter.id, number: chapter.number, title: chapter.title, status: chapter.status || 'Draft', published: settings.published === true, publishAt, scheduled, wordCount: chapter.content?.trim().split(/\s+/u).filter(Boolean).length || 0, updated: chapter.updated || null };
    });
    return {
      id: novel.id,
      title: novel.title,
      genre: novel.genre,
      cover: novel.cover,
      visibility: publication.visibility || 'private',
      warnings: publication.warnings || [],
      previewToken: publication.previewToken || null,
      publishedAt: novel.publishedAt || null,
      updated: novel.updated || null,
      publicChapters: publicChapters(novel).length,
      scheduledChapters: chapters.filter(chapter => chapter.scheduled).length,
      draftChapters: chapters.filter(chapter => !chapter.published).length,
      chapters,
    };
  };

  app.get('/api/publishing/studio', route((req, res) => {
    const who = requireIdentity(req);
    const admin = req.inkverseAuth?.admin === true;
    const novels = (store.data.novels || []).filter(novel => process.env.INKVERSE_AUTH_MODE !== 'accounts' || admin || novel.ownerId === who);
    res.json({ stories: novels.map(studioNovel).sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || ''))), note: 'Only stories you own appear here. Drafts and scheduled chapters are never exposed to readers.' });
  }));

  app.post('/api/publishing/stories/:id/publish', route((req, res) => {
    const novel = ownedNovel(req);
    const publication = publicationOf(novel);
    const visibility = req.body.visibility || 'public';
    publication.visibility = visibility;
    if (req.body.warnings) publication.warnings = req.body.warnings;
    if (visibility === 'unlisted' && !publication.previewToken) publication.previewToken = crypto.randomBytes(24).toString('hex');
    if (visibility === 'public') novel.publishedAt ||= nowIso();
    novel.updated = nowIso();
    notifyFollowersOf(novel);
    store.save();
    res.json({ publication, story: studioNovel(novel) });
  }));

  app.post('/api/publishing/stories/:id/unpublish', route((req, res) => {
    const novel = ownedNovel(req);
    const publication = publicationOf(novel);
    publication.visibility = 'private';
    novel.updated = nowIso();
    store.save();
    res.json({ publication, story: studioNovel(novel), note: 'The story is now a private draft. Its chapters remain stored, and followers are not notified.' });
  }));

  app.post('/api/publishing/stories/:id/chapters/:chapterId/publish', route((req, res) => {
    const novel = ownedNovel(req);
    chapterSettings(novel, req.params.chapterId);
    const publication = publicationOf(novel);
    const publishAt = req.body.publishAt || null;
    if (publishAt && Number.isNaN(Date.parse(publishAt))) throw fail(400, 'Enter a valid release date.');
    publication.chapters[req.params.chapterId] = { published: true, publishAt };
    novel.updated = nowIso();
    if (publication.visibility === 'public' && !publishAt) novel.publishedAt ||= nowIso();
    notifyFollowersOf(novel);
    store.save();
    const story = studioNovel(novel);
    res.json({ story, chapter: story.chapters.find(chapter => chapter.id === req.params.chapterId), note: publishAt && Date.parse(publishAt) > NOW() ? 'Chapter scheduled. It becomes readable at the release time.' : 'Chapter published.' });
  }));

  app.post('/api/publishing/stories/:id/chapters/:chapterId/unpublish', route((req, res) => {
    const novel = ownedNovel(req);
    chapterSettings(novel, req.params.chapterId);
    const publication = publicationOf(novel);
    publication.chapters[req.params.chapterId] = { published: false, publishAt: null };
    novel.updated = nowIso();
    store.save();
    const story = studioNovel(novel);
    res.json({ story, chapter: story.chapters.find(chapter => chapter.id === req.params.chapterId), note: 'Chapter returned to draft. Readers can no longer open it.' });
  }));
}
