/*
 * F3 — Collaborative Writing Rooms.
 *
 * A room is a shared workspace around one chapter of a novel: members with
 * ranked roles (owner > administrator > editor > contributor > viewer),
 * presence (who is here, on which chapter), threaded comments, text
 * suggestions, expiring email invitations, and an activity log.
 * Accepting a suggestion is the only path that writes into the manuscript
 * — it applies the exact original→suggested replacement to the chapter
 * (with the normal version snapshot + revision bump) and requires
 * editor+ rights. Contributors can propose; viewers can read and comment.
 *
 * Transport honesty: presence and room events stream over Server-Sent
 * Events, and the UI also polls — this is near-real-time collaboration,
 * not operational-transform co-typing. Concurrent chapter saves use the
 * existing revision check (409) rather than merging silently.
 *
 * Invitations: creating one returns a one-time token (only its SHA-256
 * hash is stored); the invitee must accept while signed in as the invited
 * email account, before expiry. Invites can be revoked by admins+.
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
const ROLE_RANK = { viewer: 0, contributor: 1, editor: 2, admin: 3, owner: 4 };
const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');

export function attachRooms(app, store) {
  const route = fn => (req, res, next) => Promise.resolve().then(() => { validateRequest(req, store); return fn(req, res); }).catch(next);
  const userOf = req => accountSession(store, req) || req.inkverseAuth?.user || null;
  const identityOf = req => userOf(req)?.id || (process.env.INKVERSE_AUTH_MODE === 'accounts' ? null : 'local');
  const touch = novel => { novel.updated = nowIso(); store.save(); };
  const ensureRoomStore = novel => { novel.rooms ||= []; return novel; };

  const presence = new Map(); // roomId -> Map(userId -> {at, chapterId, cursorStart, name, role})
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
  const requireMinRole = (req, room, minRole) => {
    const member = requireMember(req, room);
    if ((ROLE_RANK[member.role] ?? -1) < ROLE_RANK[minRole]) {
      throw fail(403, `This action needs the ${minRole} role or above. Your role: ${member.role}.`);
    }
    return member;
  };
  const nameFor = (userId, fallback) => {
    const account = (store.data.accounts || []).find(a => a.id === userId);
    return account?.name || fallback || (userId === 'local' ? 'Local author' : 'Member');
  };
  const logActivity = (room, member, action, detail) => {
    room.activity ||= [];
    room.activity.push({ id: uid('act'), userId: member?.userId || null, name: member ? nameFor(member.userId, member.name) : 'System', action, detail: detail || '', at: nowIso() });
    if (room.activity.length > 200) room.activity = room.activity.slice(-200);
  };
  const publicInvite = invite => ({
    id: invite.id, email: invite.email, role: invite.role, status: invite.status,
    expiresAt: invite.expiresAt, createdAt: invite.createdAt, acceptedAt: invite.acceptedAt || null,
  });
  const publicRoom = room => ({
    id: room.id, novelId: room.novelId, branchId: room.branchId, name: room.name, chapterId: room.chapterId || null,
    createdBy: room.createdBy, createdAt: room.createdAt, updatedAt: room.updatedAt,
    members: (room.members || []).map(m => ({ ...m, name: nameFor(m.userId, m.name) })),
    invites: (room.invites || []).map(publicInvite),
    comments: room.comments || [], suggestions: room.suggestions || [], activity: room.activity || [],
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
      invites: [], comments: [], suggestions: [], activity: [], createdAt: nowIso(), updatedAt: nowIso(),
    };
    novel.rooms.push(room);
    logActivity(room, room.members[0], 'room-created', `“${room.name}”`);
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
    const member = requireMinRole(req, room, 'editor');
    if (req.body.name !== undefined) room.name = req.body.name;
    if (req.body.chapterId !== undefined) {
      if (req.body.chapterId) {
        const branch = store.branch(novel, room.branchId);
        if (!(branch.data.chapters || []).some(c => c.id === req.body.chapterId)) throw fail(400, 'Linked chapter not found in this branch.');
      }
      room.chapterId = req.body.chapterId;
    }
    room.updatedAt = nowIso();
    logActivity(room, member, 'room-updated', room.name);
    touch(novel);
    broadcast(room.id, 'room-updated', { room: publicRoom(room) });
    res.json({ room: publicRoom(room) });
  }));

  // ---- presence (ephemeral, in-memory) ----
  function presentList(roomId) {
    const now = Date.now();
    const entries = [...(presence.get(roomId)?.values() || [])].filter(p => now - p.at <= PRESENCE_TTL_MS);
    return entries.map(p => ({ userId: p.userId, name: p.name, role: p.role, chapterId: p.chapterId, cursorStart: p.cursorStart, at: new Date(p.at).toISOString() }));
  }
  app.post('/api/rooms/:roomId/presence', route((req, res) => {
    const { room } = findRoom(req.params.roomId);
    const member = requireMember(req, room);
    if (!presence.has(room.id)) presence.set(room.id, new Map());
    presence.get(room.id).set(member.userId, {
      userId: member.userId, name: nameFor(member.userId, member.name), role: member.role,
      chapterId: req.body.chapterId ?? null, cursorStart: req.body.cursorStart ?? null,
      at: Date.now(),
    });
    broadcast(room.id, 'presence', { present: presentList(room.id) });
    res.json({ present: presentList(room.id) });
  }));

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
    } catch (error) {
      const status = error.status || 500;
      return res.status(status).json({ error: error.message || 'Request failed.' });
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const send = payload => res.write(`data: ${JSON.stringify(payload)}\n\n`);
    send({ type: 'presence', present: presentList(room.id), at: nowIso() });
    const listener = payload => send(payload);
    emitterFor(room.id).on('event', listener);
    const heartbeat = setInterval(() => { try { res.write(': heartbeat\n\n'); } catch { /* closed */ } }, 25000);
    req.on('close', () => { clearInterval(heartbeat); emitterFor(room.id).off('event', listener); });
  });

  // ---- invitations (expiring, token-based) ----
  app.post('/api/rooms/:roomId/invites', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    const member = requireMinRole(req, room, 'admin');
    const email = String(req.body.email).toLowerCase();
    const account = (store.data.accounts || []).find(a => String(a.email || '').toLowerCase() === email);
    if (!account && process.env.INKVERSE_AUTH_MODE === 'accounts') throw fail(404, 'No account uses that email yet — invite them to create an Inkverse account first.');
    if (account && memberOf(room, account.id)) throw fail(409, 'That person is already in this room.');
    room.invites ||= [];
    const hours = Math.min(720, Math.max(1, Number(req.body.expiresHours) || 72));
    const token = crypto.randomBytes(24).toString('base64url');
    const invite = {
      id: uid('invite'), email, role: req.body.role || 'contributor',
      tokenHash: hashToken(token), status: 'pending',
      expiresAt: new Date(Date.now() + hours * 3600_000).toISOString(),
      invitedBy: member.userId, createdAt: nowIso(),
    };
    room.invites.push(invite);
    room.updatedAt = nowIso();
    logActivity(room, member, 'invite-created', `${email} (${invite.role})`);
    touch(novel);
    if (account) notify(account.id, `You were invited to the writing room “${room.name}”. Accept with your invite token before ${new Date(invite.expiresAt).toLocaleString()}.`);
    broadcast(room.id, 'invite-created', { invite: publicInvite(invite) });
    // The raw token is returned exactly once, to the inviter, for sharing.
    res.status(201).json({ room: publicRoom(room), invite: publicInvite(invite), token });
  }));

  const acceptInvite = (req, novel, room, invite) => {
    const userId = requireIdentity(req);
    const user = userOf(req);
    if (invite.status === 'revoked') throw fail(400, 'This invitation was revoked.');
    if (invite.status === 'accepted') throw fail(409, 'This invitation was already used.');
    if (Date.parse(invite.expiresAt) <= Date.now()) throw fail(400, 'This invitation has expired. Ask the room owner for a fresh one.');
    const localMode = process.env.INKVERSE_AUTH_MODE !== 'accounts';
    if (!localMode && String(user?.email || '').toLowerCase() !== invite.email) {
      throw fail(403, 'This invitation was issued to a different email account. Sign in with the invited account to accept it.');
    }
    invite.status = 'accepted';
    invite.acceptedAt = nowIso();
    invite.acceptedBy = userId;
    let member = memberOf(room, userId);
    if (!member) {
      member = { userId, name: nameFor(userId, user?.name), role: invite.role, joinedAt: nowIso() };
      room.members.push(member);
    }
    room.updatedAt = nowIso();
    logActivity(room, member, 'invite-accepted', invite.email);
    touch(novel);
    if (room.createdBy && room.createdBy !== userId) notify(room.createdBy, `${member.name} joined “${room.name}” via invite.`);
    broadcast(room.id, 'member-joined', { member: { ...member, name: nameFor(userId, member.name) } });
    return member;
  };

  app.post('/api/rooms/:roomId/invites/accept', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    room.invites ||= [];
    const invite = room.invites.find(i => i.tokenHash === hashToken(String(req.body.token || '')));
    if (!invite) throw fail(404, 'Invitation not found. Check the token and that you opened the right room link.');
    const member = acceptInvite(req, novel, room, invite);
    res.json({ room: publicRoom(room), member: { ...member, name: nameFor(member.userId, member.name) } });
  }));

  // Token-only accept: invitees are not members yet, so they cannot list or open
  // the room first. The one-time token is the credential (plus a signed-in
  // account matching the invited email in accounts mode).
  app.post('/api/rooms/accept-invite', route((req, res) => {
    requireIdentity(req);
    const tokenHash = hashToken(String(req.body.token || ''));
    for (const novel of store.data.novels || []) {
      for (const room of novel.rooms || []) {
        const invite = (room.invites || []).find(i => i.tokenHash === tokenHash);
        if (!invite) continue;
        const member = acceptInvite(req, novel, room, invite);
        return res.json({ room: publicRoom(room), member: { ...member, name: nameFor(member.userId, member.name) } });
      }
    }
    throw fail(404, 'Invitation not found. Check the token and try again.');
  }));

  app.delete('/api/rooms/:roomId/invites/:inviteId', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    const member = requireMinRole(req, room, 'admin');
    const invite = (room.invites || []).find(i => i.id === req.params.inviteId);
    if (!invite) throw fail(404, 'Invitation not found.');
    if (invite.status !== 'pending') throw fail(409, `This invitation is already ${invite.status}.`);
    invite.status = 'revoked';
    room.updatedAt = nowIso();
    logActivity(room, member, 'invite-revoked', invite.email);
    touch(novel);
    broadcast(room.id, 'invite-revoked', { invite: publicInvite(invite) });
    res.json({ room: publicRoom(room) });
  }));

  // ---- members ----
  app.patch('/api/rooms/:roomId/members/:userId', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    const actor = requireMinRole(req, room, 'admin');
    const member = memberOf(room, req.params.userId);
    if (!member) throw fail(404, 'Member not found.');
    if (member.role === 'owner') throw fail(400, 'The room owner’s role cannot be changed here.');
    if (member.userId === actor.userId && req.body.role !== 'admin') {
      // An admin demoting themselves is allowed only to editor/contributor/viewer via owner; keep simple: admins cannot change their own role.
      throw fail(400, 'Ask the owner to change your own role.');
    }
    member.role = req.body.role;
    room.updatedAt = nowIso();
    logActivity(room, actor, 'member-role-changed', `${nameFor(member.userId, member.name)} → ${member.role}`);
    touch(novel);
    broadcast(room.id, 'member-updated', { member: { ...member, name: nameFor(member.userId, member.name) } });
    res.json({ room: publicRoom(room) });
  }));

  app.delete('/api/rooms/:roomId/members/:userId', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    const actor = requireMember(req, room);
    const target = memberOf(room, req.params.userId);
    if (!target) throw fail(404, 'Member not found.');
    if (target.role === 'owner') throw fail(400, 'The room owner cannot leave or be removed.');
    if (actor.userId !== target.userId && (ROLE_RANK[actor.role] ?? -1) < ROLE_RANK.admin) throw fail(403, 'Only an administrator+ can remove other members, or leave yourself.');
    room.members = room.members.filter(m => m.userId !== target.userId);
    presence.get(room.id)?.delete(target.userId);
    room.updatedAt = nowIso();
    logActivity(room, actor, 'member-removed', nameFor(target.userId, target.name));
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
    logActivity(room, member, 'comment-added', String(comment.text).slice(0, 80));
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
      if (comment.userId !== member.userId && (ROLE_RANK[member.role] ?? -1) < ROLE_RANK.editor) throw fail(403, 'Only the author, an editor+, or the owner can resolve this comment.');
      comment.resolved = req.body.resolved;
      logActivity(room, member, comment.resolved ? 'comment-resolved' : 'comment-reopened', String(comment.text).slice(0, 60));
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
    if (comment.userId !== member.userId && (ROLE_RANK[member.role] ?? -1) < ROLE_RANK.admin) throw fail(403, 'Only the author or an administrator+ can delete this comment.');
    room.comments = room.comments.filter(c => c.id !== comment.id);
    room.updatedAt = nowIso();
    logActivity(room, member, 'comment-deleted', String(comment.text).slice(0, 60));
    touch(novel);
    broadcast(room.id, 'comment-deleted', { commentId: comment.id });
    res.json({ room: publicRoom(room) });
  }));

  // ---- suggestions ----
  app.post('/api/rooms/:roomId/suggestions', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    const member = requireMinRole(req, room, 'contributor');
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
    logActivity(room, member, 'suggestion-added', String(suggestion.originalText).slice(0, 60));
    touch(novel);
    if (room.createdBy && room.createdBy !== member.userId) notify(room.createdBy, `New writing suggestion in “${room.name}”.`);
    broadcast(room.id, 'suggestion-added', { suggestion });
    res.status(201).json({ room: publicRoom(room), suggestion });
  }));

  app.patch('/api/rooms/:roomId/suggestions/:suggestionId', route((req, res) => {
    const { novel, room } = findRoom(req.params.roomId);
    const member = requireMinRole(req, room, 'editor');
    const suggestion = (room.suggestions || []).find(s => s.id === req.params.suggestionId);
    if (!suggestion) throw fail(404, 'Suggestion not found.');
    if (suggestion.status !== 'pending') throw fail(409, `This suggestion was already ${suggestion.status}.`);
    if (req.body.status === 'rejected') {
      suggestion.status = 'rejected';
      suggestion.decidedBy = member.userId;
      suggestion.decidedAt = nowIso();
      logActivity(room, member, 'suggestion-rejected', String(suggestion.originalText).slice(0, 60));
    } else {
      const branch = store.branch(novel, room.branchId);
      const chapter = (branch.data.chapters || []).find(c => c.id === suggestion.chapterId);
      if (!chapter) throw fail(404, 'Chapter not found in this branch.');
      const at = chapter.content.indexOf(suggestion.originalText);
      if (at < 0) throw fail(409, 'The original text no longer appears verbatim in the chapter — it may have been edited elsewhere. The suggestion stays pending for the author to adjust.');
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
      logActivity(room, member, 'suggestion-accepted', String(suggestion.originalText).slice(0, 60));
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
    if (suggestion.userId !== member.userId && (ROLE_RANK[member.role] ?? -1) < ROLE_RANK.admin) throw fail(403, 'Only the author or an administrator+ can withdraw this suggestion.');
    room.suggestions = room.suggestions.filter(s => s.id !== suggestion.id);
    room.updatedAt = nowIso();
    logActivity(room, member, 'suggestion-withdrawn', String(suggestion.originalText).slice(0, 60));
    touch(novel);
    broadcast(room.id, 'suggestion-deleted', { suggestionId: suggestion.id });
    res.json({ room: publicRoom(room) });
  }));
}
