/*
 * F5 — Community layer (marketplace groundwork, no payments).
 *
 * Builds on the existing reader community items (comments, reviews,
 * ratings, likes, follows in store.data.community) rather than replacing
 * them. Phase 3 adds:
 *  - rating summaries with distribution (the catalog summary only had likes),
 *  - named collections (curated lists beyond the single library bookmark),
 *  - a following feed (recent chapters/reviews from followed authors).
 * Money stays out of this module entirely — see monetization.js.
 */
import crypto from 'node:crypto';
import { fail } from './security.js';
import { validateRequest } from './validation.js';
import { accountSession } from './accounts.js';
import { __phase3Helpers } from './reader.js';

const { publicChapters, visible, summary } = __phase3Helpers;
const uid = prefix => `${prefix}-${crypto.randomUUID()}`;
const nowIso = () => new Date().toISOString();

export function attachCommunity(app, store) {
  const route = fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);
  const userOf = req => accountSession(store, req) || req.inkverseAuth?.user || null;
  const identityOf = req => userOf(req)?.id || (process.env.INKVERSE_AUTH_MODE === 'accounts' ? null : 'local');
  const requireIdentity = req => {
    const id = identityOf(req);
    if (!id) throw fail(401, 'Sign in to use community features.');
    return id;
  };
  const accessibleNovel = req => {
    const token = String(req.query.token || req.body?.token || '');
    const novel = (store.data.novels || []).find(n => n.id === req.params.id);
    if (!novel || !visible(novel, token) || !publicChapters(novel).length) throw fail(404, 'Story not found.');
    return novel;
  };
  const isPublicNovel = novel => Boolean(novel && visible(novel, '') && publicChapters(novel).length);

  // ---- rating summary (public GET under /api/reader) ----
  app.get('/api/reader/:id/rating-summary', route((req, res) => {
    const novel = accessibleNovel(req);
    const ratings = (store.data.community || []).filter(c => c.novelId === novel.id && c.type === 'rating' && !c.hidden && Number.isInteger(c.rating));
    const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const r of ratings) distribution[r.rating] = (distribution[r.rating] || 0) + 1;
    const average = ratings.length ? Math.round((ratings.reduce((sum, r) => sum + r.rating, 0) / ratings.length) * 100) / 100 : null;
    const me = identityOf(req);
    const mine = me ? ratings.find(r => r.userId === me)?.rating ?? null : null;
    res.json({ novelId: novel.id, average, count: ratings.length, distribution, mine });
  }));

  // ---- collections ----
  const collectionsOf = userId => {
    store.data.collections ||= [];
    return store.data.collections.filter(c => c.userId === userId);
  };
  const findCollection = (userId, id) => {
    const collection = collectionsOf(userId).find(c => c.id === id);
    if (!collection) throw fail(404, 'Collection not found.');
    return collection;
  };
  const publicCollection = collection => ({
    ...collection,
    stories: (collection.novelIds || []).map(id => (store.data.novels || []).find(n => n.id === id)).filter(isPublicNovel).map(novel => summary(store, novel)),
  });

  app.get('/api/collections', route((req, res) => {
    const userId = requireIdentity(req);
    res.json({ collections: collectionsOf(userId).map(publicCollection) });
  }));

  app.post('/api/collections', route((req, res) => {
    const userId = requireIdentity(req);
    store.data.collections ||= [];
    const collection = { id: uid('coll'), userId, name: req.body.name, novelIds: [], createdAt: nowIso(), updatedAt: nowIso() };
    store.data.collections.push(collection);
    store.save();
    res.status(201).json({ collection: publicCollection(collection) });
  }));

  app.patch('/api/collections/:collectionId', route((req, res) => {
    const userId = requireIdentity(req);
    const collection = findCollection(userId, req.params.collectionId);
    collection.name = req.body.name;
    collection.updatedAt = nowIso();
    store.save();
    res.json({ collection: publicCollection(collection) });
  }));

  app.delete('/api/collections/:collectionId', route((req, res) => {
    const userId = requireIdentity(req);
    findCollection(userId, req.params.collectionId);
    store.data.collections = store.data.collections.filter(c => c.id !== req.params.collectionId);
    store.save();
    res.json({ ok: true });
  }));

  app.post('/api/collections/:collectionId/items', route((req, res) => {
    const userId = requireIdentity(req);
    const collection = findCollection(userId, req.params.collectionId);
    const novel = (store.data.novels || []).find(n => n.id === req.body.novelId);
    if (!isPublicNovel(novel)) throw fail(404, 'Story not found in the public catalog.');
    collection.novelIds ||= [];
    if (!collection.novelIds.includes(novel.id)) collection.novelIds.push(novel.id);
    collection.updatedAt = nowIso();
    store.save();
    res.json({ collection: publicCollection(collection) });
  }));

  app.delete('/api/collections/:collectionId/items/:novelId', route((req, res) => {
    const userId = requireIdentity(req);
    const collection = findCollection(userId, req.params.collectionId);
    collection.novelIds = (collection.novelIds || []).filter(id => id !== req.params.novelId);
    collection.updatedAt = nowIso();
    store.save();
    res.json({ collection: publicCollection(collection) });
  }));

  // ---- creator dashboard (own stories: audience, ratings, chapter reach) ----
  app.get('/api/community/creator-dashboard', route((req, res) => {
    const userId = requireIdentity(req);
    const myNovels = (store.data.novels || []).filter(n => n.ownerId === userId);
    const community = store.data.community || [];
    const followersOfMe = new Set(community.filter(c => c.type === 'follow' && c.authorId === userId).map(c => c.userId));
    let ratingsReceived = 0, reviewsReceived = 0, readersTotal = 0;
    const novels = myNovels.map(novel => {
      const ratings = community.filter(c => c.novelId === novel.id && c.type === 'rating' && !c.hidden && Number.isInteger(c.rating));
      const reviews = community.filter(c => c.novelId === novel.id && c.type === 'review' && !c.hidden).length;
      const likes = community.filter(c => c.novelId === novel.id && c.type === 'like').length;
      const followers = new Set(community.filter(c => c.type === 'follow' && c.authorId === userId && c.novelId === novel.id).map(c => c.userId)).size;
      const reading = (store.data.reading || []).filter(r => r.novelId === novel.id);
      ratingsReceived += ratings.length;
      reviewsReceived += reviews;
      readersTotal += reading.length;
      const chapterReach = {};
      for (const record of reading) if (record.chapterId) chapterReach[record.chapterId] = (chapterReach[record.chapterId] || 0) + 1;
      const chaptersPerformance = isPublicNovel(novel)
        ? publicChapters(novel).map(c => ({ id: c.id, number: c.number, title: c.title, readersReached: chapterReach[c.id] || 0 }))
        : [];
      return {
        id: novel.id, title: novel.title,
        visibility: novel.publication?.visibility || 'private',
        publicChapters: isPublicNovel(novel) ? publicChapters(novel).length : 0,
        likes, followers,
        ratings: { average: ratings.length ? Math.round((ratings.reduce((sum, r) => sum + r.rating, 0) / ratings.length) * 100) / 100 : null, count: ratings.length },
        reviews, readers: reading.length,
        chaptersPerformance,
        updated: novel.updated || null,
      };
    }).sort((a, b) => (b.likes + b.readers) - (a.likes + a.readers));
    res.json({
      totals: {
        stories: novels.length,
        publishedStories: novels.filter(n => n.visibility === 'public').length,
        followers: followersOfMe.size,
        ratingsReceived, reviewsReceived, readersTotal,
      },
      novels,
      note: 'Chapter reach counts reading-library records whose current chapter is that chapter — an honest proxy from stored progress, not page-view analytics.',
    });
  }));

  // ---- following feed ----
  app.get('/api/community/feed', route((req, res) => {
    const userId = requireIdentity(req);
    const followed = [...new Set((store.data.community || []).filter(c => c.userId === userId && c.type === 'follow' && c.authorId).map(c => c.authorId))];
    const mine = new Set((store.data.novels || []).filter(n => n.ownerId === userId).map(n => n.id));
    const feed = (store.data.novels || [])
      .filter(n => followed.includes(n.ownerId) && isPublicNovel(n))
      .map(novel => {
        const chapters = publicChapters(novel);
        const latest = chapters[chapters.length - 1] || null;
        const recentReviews = (store.data.community || [])
          .filter(c => c.novelId === novel.id && c.type === 'review' && !c.hidden)
          .sort((a, b) => String(b.created).localeCompare(String(a.created)))
          .slice(0, 3)
          .map(c => ({ id: c.id, author: c.author, text: c.text, rating: c.rating ?? null, created: c.created }));
        return {
          ...summary(store, novel),
          latestChapter: latest ? { id: latest.id, number: latest.number, title: latest.title, updated: latest.updated } : null,
          recentReviews,
        };
      })
      .sort((a, b) => String(b.latestChapter?.updated || b.publishedAt || '').localeCompare(String(a.latestChapter?.updated || a.publishedAt || '')))
      .slice(0, 30);
    const suggestions = followed.length ? [] : (store.data.novels || [])
      .filter(n => isPublicNovel(n) && !mine.has(n.id))
      .sort((a, b) => String(b.publishedAt || b.updated || '').localeCompare(String(a.publishedAt || a.updated || '')))
      .slice(0, 5)
      .map(novel => summary(store, novel));
    res.json({ following: followed.length, feed, suggestions });
  }));
}
