/*
 * F4 — AI Reading Companion (spoiler-safe by construction).
 *
 * The companion works only with PUBLISHED chapters the reader has actually
 * reached (their reading record's current chapter is the boundary). Q&A
 * answers are extractive — sentences from that allowed corpus, cited by
 * chapter — so future or unpublished plot cannot leak: it is never loaded
 * into the answer path. The boundary is per reader and per story, and the
 * UI shows it ("You have read up to chapter N — answers only use these").
 *
 * Marks, highlights, notes and questions live in store.data.companion,
 * keyed by user+novel, fully isolated between readers.
 */
import crypto from 'node:crypto';
import { fail } from './security.js';
import { validateRequest } from './validation.js';
import { accountSession } from './accounts.js';
import { tokenize, jaccard } from './memory.js';
import { __phase3Helpers } from './reader.js';

const { publicChapters, visible } = __phase3Helpers;
const uid = prefix => `${prefix}-${crypto.randomUUID()}`;
const nowIso = () => new Date().toISOString();
const LEVELS = { simple: 2, standard: 3, detailed: 5, off: 0 };

export function attachCompanion(app, store) {
  const route = fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);
  const userOf = req => accountSession(store, req) || req.inkverseAuth?.user || null;
  const identityOf = req => userOf(req)?.id || (process.env.INKVERSE_AUTH_MODE === 'accounts' ? null : 'local');
  const requireIdentity = req => {
    const id = identityOf(req);
    if (!id) throw fail(401, 'Sign in to use the reading companion.');
    return id;
  };
  const accessibleNovel = req => {
    const token = String(req.query.token || req.body?.token || '');
    const novel = (store.data.novels || []).find(n => n.id === req.params.id);
    if (!novel || !visible(novel, token) || !publicChapters(novel).length) throw fail(404, 'Story not found.');
    return novel;
  };
  const companionOf = (userId, novelId, create = true) => {
    store.data.companion ||= {};
    const key = `${userId}:${novelId}`;
    if (!store.data.companion[key]) {
      if (!create) return null;
      store.data.companion[key] = { marks: [], highlights: [], notes: [], questions: [], level: 'standard' };
    }
    const entry = store.data.companion[key];
    entry.marks ||= []; entry.highlights ||= []; entry.notes ||= []; entry.questions ||= [];
    entry.level = LEVELS[entry.level] !== undefined ? entry.level : 'standard';
    return entry;
  };
  const readingRecord = (userId, novelId) =>
    (store.data.reading || []).find(r => r.userId === userId && r.novelId === novelId) || null;
  const boundaryOf = (novel, userId) => {
    const chapters = publicChapters(novel);
    const record = readingRecord(userId, novel.id);
    const reached = record?.chapterId ? chapters.find(c => c.id === record.chapterId) : null;
    const number = reached ? Number(reached.number) || 0 : 0;
    return {
      chapterId: reached?.id || null,
      chapterNumber: number,
      title: reached?.title || null,
      allowed: number > 0 ? chapters.filter(c => Number(c.number) <= number) : [],
      publishedCount: chapters.length,
    };
  };
  const publicState = (req, novel) => {
    const userId = requireIdentity(req);
    const entry = companionOf(userId, novel.id);
    const boundary = boundaryOf(novel, userId);
    return {
      boundary: { chapterId: boundary.chapterId, chapterNumber: boundary.chapterNumber, title: boundary.title, publishedCount: boundary.publishedCount },
      level: entry.level,
      marks: entry.marks, highlights: entry.highlights, notes: entry.notes, questions: entry.questions,
    };
  };

  app.get('/api/reader/:id/companion', route((req, res) => {
    const novel = accessibleNovel(req);
    res.json(publicState(req, novel));
  }));

  app.put('/api/reader/:id/companion/progress', route((req, res) => {
    const novel = accessibleNovel(req);
    const userId = requireIdentity(req);
    const chapters = publicChapters(novel);
    const chapter = chapters.find(c => c.id === req.body.chapterId);
    if (!chapter) throw fail(404, 'That chapter is not published (or does not exist).');
    store.data.reading ||= [];
    let record = readingRecord(userId, novel.id);
    if (!record) {
      record = { id: uid('read'), userId, novelId: novel.id, bookmarked: false, progress: 0 };
      store.data.reading.push(record);
    }
    record.chapterId = chapter.id;
    const reachedCount = chapters.filter(c => Number(c.number) <= Number(chapter.number)).length;
    record.progress = chapters.length ? Math.round((reachedCount / chapters.length) * 100) : 0;
    store.save();
    res.json(publicState(req, novel));
  }));

  app.put('/api/reader/:id/companion/level', route((req, res) => {
    const novel = accessibleNovel(req);
    const userId = requireIdentity(req);
    companionOf(userId, novel.id).level = req.body.level;
    store.save();
    res.json(publicState(req, novel));
  }));

  // ---- marks (positional bookmarks with optional excerpt) ----
  app.post('/api/reader/:id/companion/marks', route((req, res) => {
    const novel = accessibleNovel(req);
    const userId = requireIdentity(req);
    const chapters = publicChapters(novel);
    if (!chapters.some(c => c.id === req.body.chapterId)) throw fail(404, 'That chapter is not published (or does not exist).');
    const entry = companionOf(userId, novel.id);
    const mark = { id: uid('mark'), chapterId: req.body.chapterId, label: req.body.label || '', excerpt: req.body.excerpt || '', createdAt: nowIso() };
    entry.marks.push(mark);
    store.save();
    res.status(201).json({ mark, state: publicState(req, novel) });
  }));

  app.patch('/api/reader/:id/companion/marks/:markId', route((req, res) => {
    const novel = accessibleNovel(req);
    const userId = requireIdentity(req);
    const entry = companionOf(userId, novel.id, false);
    const mark = entry?.marks.find(m => m.id === req.params.markId);
    if (!mark) throw fail(404, 'Bookmark not found.');
    if (req.body.label !== undefined) mark.label = req.body.label;
    if (req.body.excerpt !== undefined) mark.excerpt = req.body.excerpt;
    mark.updatedAt = nowIso();
    store.save();
    res.json({ mark, state: publicState(req, novel) });
  }));

  app.delete('/api/reader/:id/companion/marks/:markId', route((req, res) => {
    const novel = accessibleNovel(req);
    const userId = requireIdentity(req);
    const entry = companionOf(userId, novel.id, false);
    if (!entry || !entry.marks.some(m => m.id === req.params.markId)) throw fail(404, 'Bookmark not found.');
    entry.marks = entry.marks.filter(m => m.id !== req.params.markId);
    store.save();
    res.json({ state: publicState(req, novel) });
  }));

  // ---- highlights ----
  app.post('/api/reader/:id/companion/highlights', route((req, res) => {
    const novel = accessibleNovel(req);
    const userId = requireIdentity(req);
    const chapters = publicChapters(novel);
    if (!chapters.some(c => c.id === req.body.chapterId)) throw fail(404, 'That chapter is not published (or does not exist).');
    const entry = companionOf(userId, novel.id);
    const highlight = { id: uid('hl'), chapterId: req.body.chapterId, text: req.body.text, note: req.body.note || '', createdAt: nowIso() };
    entry.highlights.push(highlight);
    store.save();
    res.status(201).json({ highlight, state: publicState(req, novel) });
  }));

  app.patch('/api/reader/:id/companion/highlights/:highlightId', route((req, res) => {
    const novel = accessibleNovel(req);
    const userId = requireIdentity(req);
    const entry = companionOf(userId, novel.id, false);
    const highlight = entry?.highlights.find(h => h.id === req.params.highlightId);
    if (!highlight) throw fail(404, 'Highlight not found.');
    if (req.body.text !== undefined) highlight.text = req.body.text;
    if (req.body.note !== undefined) highlight.note = req.body.note;
    highlight.updatedAt = nowIso();
    store.save();
    res.json({ highlight, state: publicState(req, novel) });
  }));

  app.delete('/api/reader/:id/companion/highlights/:highlightId', route((req, res) => {
    const novel = accessibleNovel(req);
    const userId = requireIdentity(req);
    const entry = companionOf(userId, novel.id, false);
    if (!entry || !entry.highlights.some(h => h.id === req.params.highlightId)) throw fail(404, 'Highlight not found.');
    entry.highlights = entry.highlights.filter(h => h.id !== req.params.highlightId);
    store.save();
    res.json({ state: publicState(req, novel) });
  }));

  // ---- notes ----
  app.post('/api/reader/:id/companion/notes', route((req, res) => {
    const novel = accessibleNovel(req);
    const userId = requireIdentity(req);
    if (req.body.chapterId && !publicChapters(novel).some(c => c.id === req.body.chapterId)) throw fail(404, 'That chapter is not published (or does not exist).');
    const entry = companionOf(userId, novel.id);
    const note = { id: uid('note'), chapterId: req.body.chapterId || null, text: req.body.text, createdAt: nowIso() };
    entry.notes.push(note);
    store.save();
    res.status(201).json({ note, state: publicState(req, novel) });
  }));

  app.patch('/api/reader/:id/companion/notes/:noteId', route((req, res) => {
    const novel = accessibleNovel(req);
    const userId = requireIdentity(req);
    const entry = companionOf(userId, novel.id, false);
    const note = entry?.notes.find(n => n.id === req.params.noteId);
    if (!note) throw fail(404, 'Note not found.');
    note.text = req.body.text;
    note.updatedAt = nowIso();
    store.save();
    res.json({ note, state: publicState(req, novel) });
  }));

  app.delete('/api/reader/:id/companion/notes/:noteId', route((req, res) => {
    const novel = accessibleNovel(req);
    const userId = requireIdentity(req);
    const entry = companionOf(userId, novel.id, false);
    if (!entry || !entry.notes.some(n => n.id === req.params.noteId)) throw fail(404, 'Note not found.');
    entry.notes = entry.notes.filter(n => n.id !== req.params.noteId);
    store.save();
    res.json({ state: publicState(req, novel) });
  }));

  // ---- questions (extractive, boundary-filtered) ----
  app.post('/api/reader/:id/companion/questions', route((req, res) => {
    const novel = accessibleNovel(req);
    const userId = requireIdentity(req);
    const entry = companionOf(userId, novel.id);
    const boundary = boundaryOf(novel, userId);
    let answer;
    if (entry.level === 'off') {
      answer = {
        sentences: [],
        note: 'Reading assistance is turned off for this story, so no answer was generated. You can re-enable it in the companion depth setting.',
      };
    } else if (boundary.chapterNumber === 0) {
      answer = {
        sentences: [],
        note: 'You have not reached any published chapter yet — read a little further, then ask. The companion only answers from chapters you have already read.',
      };
    } else {
      const questionTokens = new Set(tokenize(req.body.text));
      const scored = [];
      for (const chapter of boundary.allowed) {
        const sentences = String(chapter.content || '').match(/[^.!?]+[.!?]+|[^.!?]+$/g)?.map(s => s.trim()).filter(s => s.length > 12) || [];
        for (const sentence of sentences) {
          const score = jaccard(questionTokens, new Set(tokenize(sentence)));
          if (score > 0.04) scored.push({ score, chapterNumber: chapter.number, chapterTitle: chapter.title, sentence: sentence.slice(0, 400) });
        }
      }
      scored.sort((a, b) => b.score - a.score);
      const picked = scored.slice(0, LEVELS[entry.level] || 3);
      answer = {
        sentences: picked.map(({ chapterNumber, chapterTitle, sentence }) => ({ chapterNumber, chapterTitle, sentence })),
        note: picked.length
          ? `Answered only from published chapters 1–${boundary.chapterNumber} (your reading progress). Nothing beyond that was consulted.`
          : `Nothing in the chapters you have read (up to chapter ${boundary.chapterNumber}) seems to answer that yet. It may come later — the companion will not guess ahead.`,
      };
    }
    const question = {
      id: uid('q'), text: req.body.text, chapterId: req.body.chapterId || null,
      boundaryChapterNumber: boundary.chapterNumber, at: nowIso(), answer,
    };
    entry.questions.push(question);
    entry.questions = entry.questions.slice(-50);
    store.save();
    res.status(201).json({ question, state: publicState(req, novel) });
  }));

  // Related public stories (same genre) — discovery aid, no boundary involved.
  app.get('/api/reader/:id/companion/related', route((req, res) => {
    const novel = accessibleNovel(req);
    const { genres } = __phase3Helpers;
    const mine = new Set(genres(novel).map(g => String(g).toLowerCase()));
    const related = (store.data.novels || [])
      .filter(n => n.id !== novel.id && visible(n, '') && __phase3Helpers.publicChapters(n).length)
      .map(n => ({ novel: n, overlap: genres(n).filter(g => mine.has(String(g).toLowerCase())).length }))
      .filter(x => x.overlap > 0)
      .sort((a, b) => b.overlap - a.overlap || String(b.novel.publishedAt || '').localeCompare(String(a.novel.publishedAt || '')))
      .slice(0, 6)
      .map(({ novel: n }) => ({ id: n.id, title: n.title, author: n.ownerId ? ((store.data.accounts || []).find(a => a.id === n.ownerId)?.name || 'Inkverse storyteller') : 'Inkverse storyteller', genre: n.genre, chapters: __phase3Helpers.publicChapters(n).length, likes: (store.data.community || []).filter(c => c.novelId === n.id && c.type === 'like').length }));
    res.json({ related });
  }));

  // Character introductions strictly within the reader's boundary.
  app.get('/api/reader/:id/companion/characters', route((req, res) => {
    const novel = accessibleNovel(req);
    const userId = requireIdentity(req);
    const boundary = boundaryOf(novel, userId);
    const main = (novel.branches || []).find(b => b.id === novel.mainBranchId);
    const chapters = __phase3Helpers.publicChapters(novel);
    const characters = (main?.data.entities || [])
      .filter(e => e.type === 'Character')
      .map(entity => {
        const first = chapters.find(c => String(c.content || '').toLowerCase().includes(entity.name.toLowerCase())
          || entity.name.split(/\s+/).some(part => part.length > 3 && String(c.content || '').toLowerCase().includes(part.toLowerCase())));
        return first ? { entity, first } : null;
      })
      .filter(Boolean)
      .filter(({ first }) => Number(first.number) <= boundary.chapterNumber)
      .slice(0, 50)
      .map(({ entity, first }) => ({
        id: entity.id, name: entity.name, role: entity.role || '',
        description: String(entity.description || '').slice(0, 400),
        firstChapter: { number: first.number, title: first.title },
      }))
      .sort((a, b) => a.firstChapter.number - b.firstChapter.number);
    res.json({ boundaryChapterNumber: boundary.chapterNumber, characters });
  }));

  app.delete('/api/reader/:id/companion/questions/:questionId', route((req, res) => {
    const novel = accessibleNovel(req);
    const userId = requireIdentity(req);
    const entry = companionOf(userId, novel.id, false);
    if (!entry || !entry.questions.some(q => q.id === req.params.questionId)) throw fail(404, 'Question not found.');
    entry.questions = entry.questions.filter(q => q.id !== req.params.questionId);
    store.save();
    res.json({ state: publicState(req, novel) });
  }));
}
