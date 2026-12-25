/*
 * F3 — Collaborative Writing Rooms.
 *
 * A room is a shared workspace around one chapter of a novel: members with
 * owner/editor/viewer roles, presence (who is here, on which chapter),
 * threaded comments, and text suggestions. Accepting a suggestion is the
 * only path that writes into the manuscript — it applies the exact
 * original→suggested replacement to the chapter (with the normal version
 * snapshot + revision bump) and only for editors/owners. Viewers can read
 * and comment but cannot propose or accept changes.
 *
 * Transport honesty: presence and room events stream over Server-Sent
 * Events, and the UI also polls — this is near-real-time collaboration,
 * not operational-transform co-typing. Concurrent chapter saves use the
 * existing revision check (409) rather than merging silently.
 *
 * Routes live under /api/rooms (not /api/novels) because the security
 * middleware scopes /api/novels/* to project owners; room membership is
 * enforced here instead, with 404s so non-members cannot probe room ids.
 */
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { fail } from './security.js';
import { validateRequest } from './validation.js';
import { accountSession } from './accounts.js';

const uid = prefix => `${prefix}-${crypto.randomUUID()}`;
const nowIso = () => new Date().toISOString();
const PRESENCE_TTL_MS = 45_000;

export function attachRooms(app, store) {
  const route = fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);
  const userOf = req => accountSession(store, req) || req.inkverseAuth?.user || null;
  const identityOf = req => userOf(req)?.id || (process.env.INKVERSE_AUTH_MODE === 'accounts' ? null : 'local');
  const touch = novel => { novel.updated = nowIso(); store.save(); };
  const ensureRoomStore = novel => { novel.rooms ||= []; return novel; };

  const presence = new Map(); // roomId -> Map(userId -> {at, chapterId, cursorStart, name})
  const emitters = new Map(); // roomId -> EventEmitter
  const emitterFor = roomId => {
    if (!emitters.has(roomId)) emitters.set(roomId, new EventEmitter());
    return emitters.get(roomId);
  };
  const broadcast = (roomId, type, payload) => emitterFor(roomId).emit('event', { type, ...payload, at: nowIso() });

  const findNovel = id => {
    const novel = (store.data.novels || []).find(n => n.id === id);
    if (!novel) throw fail(404, 'Story not found.');
    return ensureRoomStore(novel);
  };
  const findRoom = roomId => {
    for (const novel of store.data.novels || []) {
      const room = (novel.rooms || []).find(r => r.id === roomId);
      if (room) return { novel, room };
    }
    throw fail(404, 'Room not found.');
  };
  const memberOf = (room, userId) => (room.members || []).find(m => m.userId === userId) || null;
  const requireIdentity = req => {
    const id = identityOf(req);
    if (!id) throw fail(401, 'Sign in to use writing rooms.');
    return id;
  };
  const requireMember = (req, room) => {
    const userId = requireIdentity(req);
    const member = memberOf(room, userId);
    if (!member) throw fail(404, 'Room not found.');
    return member;
  };
  const requireRole = (req, room, roles) => {
    const member = requireMember(req, room);
    if (!roles.includes(member.role)) throw fail(403, `This action needs role: ${roles.join(' or ')}. Your role: ${member.role}.`);
    return member;
  };
  const nameFor = (userId, fallback) => {
    const account = (store.data.accounts || []).find(a => a.id === userId);
    return account?.name || fallback || (userId === 'local' ? 'Local author' : 'Member');
  };
  const publicRoom = room => ({
    ...room,
    members: (room.members || []).map(m => ({ ...m, name: nameFor(m.userId, m.name) })),
  });
  const notify = (userId, message) => {
    if (!userId || userId === 'local') return;
    store.data.notifications ||= [];
    store.data.notifications.push({ id: uid('note'), userId, key: `room:${uid('k')}`, message, created: nowIso(), read: false });
  };

  app.post('/api/rooms', route((req, res) => {
    const userId = requireIdentity(req);
    const novel = findNovel(req.body.novelId);
    const isOwner = process.env.INKVERSE_AUTH_MODE !== 'accounts' || req.inkverseAuth?.admin || novel.ownerId === userId;
    if (!isOwner) throw fail(404, 'Story not found.');
    const branch = store.branch(novel, req.body.branchId);
    if (req.body.chapterId && !(branch.data.chapters || []).some(c => c.id === req.body.chapterId)) throw fail(400, 'Linked chapter not found in this branch.');
    const room = {
      id: uid('room'), novelId: novel.id, branchId: branch.id,
      name: req.body.name, chapterId: req.body.chapterId || null,
      createdBy: userId, members: [{ userId, name: nameFor(userId), role: 'owner', joinedAt: nowIso() }],
      comments: [], suggestions: [], createdAt: nowIso(), updatedAt: nowIso(),
    };
    novel.rooms.push(room);
    touch(novel);
    res.status(201).json({ room: publicRoom(room) });
  }));

  app.get('/api/rooms', route((req, res) => {
    const userId = requireIdentity(req);
    const novelId = req.query.novelId ? String(req.query.novelId) : null;
    const rooms = [];
    for (const novel of store.data.novels || []) {
      if (novelId && novel.id !== novelId) continue;
      for (const room of novel.rooms || []) {
        if (memberOf(room, userId)) rooms.push(publicRoom(room));
      }
    }
    res.json({ rooms });
  }));

  app.get('/api/rooms/:roomId', route((req, res) => {
    const { room } = findRoom(req.params.roomId);
    requireMember(req, room);
    res.json({ room: publicRoom(room) });
  }));

  app.patch('/api/rooms/:roomId', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    requireRole(req, room, ['owner', 'editor']);
    if (req.body.name !== undefined) room.name = req.body.name;
    if (req.body.chapterId !== undefined) {
      if (req.body.chapterId) {
        const branch = store.branch(novel, room.branchId);
        if (!(branch.data.chapters || []).some(c => c.id === req.body.chapterId)) throw fail(400, 'Linked chapter not found in this branch.');
      }
      room.chapterId = req.body.chapterId;
    }
    room.updatedAt = nowIso();
    touch(novel);
    broadcast(room.id, 'room-updated', { room: publicRoom(room) });
    res.json({ room: publicRoom(room) });
  }));

  // ---- presence (ephemeral, in-memory) ----
  app.post('/api/rooms/:roomId/presence', route((req, res) => {
    const { room } = findRoom(req.params.roomId);
    const member = requireMember(req, room);
    const userId = member.userId;
    if (!presence.has(room.id)) presence.set(room.id, new Map());
    presence.get(room.id).set(userId, {
      userId, name: nameFor(userId, member.name), role: member.role,
      chapterId: req.body.chapterId ?? null, cursorStart: req.body.cursorStart ?? null,
      at: Date.now(),
    });
    broadcast(room.id, 'presence', { present: presentList(room.id) });
    res.json({ present: presentList(room.id) });
  }));

  function presentList(roomId) {
    const now = Date.now();
    const entries = [...(presence.get(roomId)?.values() || [])].filter(p => now - p.at <= PRESENCE_TTL_MS);
    return entries.map(p => ({ userId: p.userId, name: p.name, role: p.role, chapterId: p.chapterId, cursorStart: p.cursorStart, at: new Date(p.at).toISOString() }));
  }

  app.get('/api/rooms/:roomId/presence', route((req, res) => {
    const { room } = findRoom(req.params.roomId);
    requireMember(req, room);
    res.json({ present: presentList(room.id) });
  }));

  // ---- live event stream (SSE) ----
  app.get('/api/rooms/:roomId/events', (req, res) => {
    let room;
    try {
      room = findRoom(req.params.roomId).room;
      requireMember(req, room);
    } catch (error) { return failResponse(res, error); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const send = payload => res.write(`data: ${JSON.stringify(payload)}\n\n`);
    send({ type: 'presence', present: presentList(room.id), at: nowIso() });
    const listener = payload => send(payload);
    emitterFor(room.id).on('event', listener);
    const heartbeat = setInterval(() => { try { res.write(': heartbeat\n\n'); } catch { /* closed */ } }, 25000);
    req.on('close', () => { clearInterval(heartbeat); emitterFor(room.id).off('event', listener); });
  });
  function failResponse(res, error) {
    const status = error.status || 500;
    res.status(status).json({ error: error.message || 'Request failed.' });
  }

  // ---- members ----
  app.post('/api/rooms/:roomId/members', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    requireRole(req, room, ['owner']);
    const account = (store.data.accounts || []).find(a => String(a.email || '').toLowerCase() === String(req.body.email).toLowerCase());
    if (!account) throw fail(404, 'No account uses that email yet — invite them to create an Inkverse account first.');
    if (memberOf(room, account.id)) throw fail(409, 'That person is already in this room.');
    const member = { userId: account.id, name: account.name, role: req.body.role || 'editor', joinedAt: nowIso() };
    room.members.push(member);
    room.updatedAt = nowIso();
    touch(novel);
    notify(account.id, `You were invited to the writing room “${room.name}”.`);
    broadcast(room.id, 'member-joined', { member: { ...member, name: account.name } });
    res.status(201).json({ room: publicRoom(room) });
  }));

  app.patch('/api/rooms/:roomId/members/:userId', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    requireRole(req, room, ['owner']);
    const member = memberOf(room, req.params.userId);
    if (!member) throw fail(404, 'Member not found.');
    if (member.role === 'owner') throw fail(400, 'The room owner’s role cannot be changed here.');
    member.role = req.body.role;
    room.updatedAt = nowIso();
    touch(novel);
    broadcast(room.id, 'member-updated', { member: { ...member, name: nameFor(member.userId, member.name) } });
    res.json({ room: publicRoom(room) });
  }));

  app.delete('/api/rooms/:roomId/members/:userId', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    const actor = requireMember(req, room);
    const target = memberOf(room, req.params.userId);
    if (!target) throw fail(404, 'Member not found.');
    if (actor.role !== 'owner' && actor.userId !== target.userId) throw fail(403, 'Only the owner can remove other members.');
    if (target.role === 'owner') throw fail(400, 'The room owner cannot leave or be removed.');
    room.members = room.members.filter(m => m.userId !== target.userId);
    presence.get(room.id)?.delete(target.userId);
    room.updatedAt = nowIso();
    touch(novel);
    broadcast(room.id, 'member-left', { userId: target.userId });
    res.json({ room: publicRoom(room) });
  }));

  // ---- comments ----
  app.post('/api/rooms/:roomId/comments', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    const member = requireMember(req, room);
    const comment = {
      id: uid('comment'), userId: member.userId, name: nameFor(member.userId, member.name),
      text: req.body.text, chapterId: req.body.chapterId || null,
      resolved: false, createdAt: nowIso(),
    };
    room.comments ||= [];
    room.comments.push(comment);
    room.updatedAt = nowIso();
    touch(novel);
    if (room.createdBy && room.createdBy !== member.userId) notify(room.createdBy, `New comment in “${room.name}”.`);
    broadcast(room.id, 'comment-added', { comment });
    res.status(201).json({ room: publicRoom(room), comment });
  }));

  app.patch('/api/rooms/:roomId/comments/:commentId', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    const member = requireMember(req, room);
    const comment = (room.comments || []).find(c => c.id === req.params.commentId);
    if (!comment) throw fail(404, 'Comment not found.');
    if (req.body.resolved !== undefined) {
      if (comment.userId !== member.userId && !['owner', 'editor'].includes(member.role)) throw fail(403, 'Only the author, an editor, or the owner can resolve this comment.');
      comment.resolved = req.body.resolved;
    }
    if (req.body.text !== undefined) {
      if (comment.userId !== member.userId) throw fail(403, 'Only the author can edit this comment.');
      comment.text = req.body.text;
    }
    room.updatedAt = nowIso();
    touch(novel);
    broadcast(room.id, 'comment-updated', { comment });
    res.json({ room: publicRoom(room), comment });
  }));

  app.delete('/api/rooms/:roomId/comments/:commentId', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    const member = requireMember(req, room);
    const comment = (room.comments || []).find(c => c.id === req.params.commentId);
    if (!comment) throw fail(404, 'Comment not found.');
    if (comment.userId !== member.userId && member.role !== 'owner') throw fail(403, 'Only the author or the room owner can delete this comment.');
    room.comments = room.comments.filter(c => c.id !== comment.id);
    room.updatedAt = nowIso();
    touch(novel);
    broadcast(room.id, 'comment-deleted', { commentId: comment.id });
    res.json({ room: publicRoom(room) });
  }));

  // ---- suggestions ----
  app.post('/api/rooms/:roomId/suggestions', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    const member = requireRole(req, room, ['owner', 'editor']);
    const branch = store.branch(novel, room.branchId);
    if (!(branch.data.chapters || []).some(c => c.id === req.body.chapterId)) throw fail(400, 'The suggested chapter is not in this room’s branch.');
    const suggestion = {
      id: uid('sugg'), userId: member.userId, name: nameFor(member.userId, member.name),
      chapterId: req.body.chapterId, originalText: req.body.originalText, suggestedText: req.body.suggestedText,
      status: 'pending', createdAt: nowIso(),
    };
    room.suggestions ||= [];
    room.suggestions.push(suggestion);
    room.updatedAt = nowIso();
    touch(novel);
    if (room.createdBy && room.createdBy !== member.userId) notify(room.createdBy, `New writing suggestion in “${room.name}”.`);
    broadcast(room.id, 'suggestion-added', { suggestion });
    res.status(201).json({ room: publicRoom(room), suggestion });
  }));

  app.patch('/api/rooms/:roomId/suggestions/:suggestionId', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    const member = requireRole(req, room, ['owner', 'editor']);
    const suggestion = (room.suggestions || []).find(s => s.id === req.params.suggestionId);
    if (!suggestion) throw fail(404, 'Suggestion not found.');
    if (suggestion.status !== 'pending') throw fail(409, `This suggestion was already ${suggestion.status}.`);
    if (req.body.status === 'rejected') {
      suggestion.status = 'rejected';
      suggestion.decidedBy = member.userId;
      suggestion.decidedAt = nowIso();
    } else {
      const branch = store.branch(novel, room.branchId);
      const chapter = (branch.data.chapters || []).find(c => c.id === suggestion.chapterId);
      if (!chapter) throw fail(404, 'Chapter not found in this branch.');
      const at = chapter.content.indexOf(suggestion.originalText);
      if (at < 0) throw fail(409, 'The original text no longer appears verbatim in the chapter — it may have been edited elsewhere. The suggestion stays pending for the author to adjust.');
      // Mirror the chapter save path: snapshot previous version, bump revision.
      chapter.versions = chapter.versions || [];
      if (chapter.content || chapter.title) chapter.versions.unshift({ id: uid('version'), title: chapter.title, content: chapter.content || '', created: nowIso(), revision: chapter.revision || 1 });
      chapter.versions = chapter.versions.slice(0, 30);
      chapter.revision = (chapter.revision || 1) + 1;
      chapter.content = chapter.content.slice(0, at) + suggestion.suggestedText + chapter.content.slice(at + suggestion.originalText.length);
      chapter.updated = nowIso();
      suggestion.status = 'accepted';
      suggestion.decidedBy = member.userId;
      suggestion.decidedAt = nowIso();
      suggestion.appliedAt = nowIso();
    }
    room.updatedAt = nowIso();
    touch(novel);
    broadcast(room.id, 'suggestion-updated', { suggestion });
    res.json({ room: publicRoom(room), suggestion });
  }));

  app.delete('/api/rooms/:roomId/suggestions/:suggestionId', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    const member = requireMember(req, room);
    const suggestion = (room.suggestions || []).find(s => s.id === req.params.suggestionId);
    if (!suggestion) throw fail(404, 'Suggestion not found.');
    if (suggestion.userId !== member.userId && member.role !== 'owner') throw fail(403, 'Only the author or the room owner can withdraw this suggestion.');
    room.suggestions = room.suggestions.filter(s => s.id !== suggestion.id);
    room.updatedAt = nowIso();
    touch(novel);
    broadcast(room.id, 'suggestion-deleted', { suggestionId: suggestion.id });
    res.json({ room: publicRoom(room) });
  }));
}
