import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, MessageSquare, PencilLine, Plus, Send, Trash2, Users, X } from 'lucide-react';
import { api } from './api';
import { useApp } from './context';
import { Badge, Button, Field, PageHeading } from './ui';

interface Member { userId: string; name: string; role: 'owner' | 'editor' | 'viewer'; joinedAt: string; }
interface RoomComment { id: string; userId: string; name: string; text: string; chapterId: string | null; resolved: boolean; createdAt: string; }
interface Suggestion {
  id: string; userId: string; name: string; chapterId: string;
  originalText: string; suggestedText: string; status: 'pending' | 'accepted' | 'rejected'; createdAt: string;
}
interface Room {
  id: string; novelId: string; branchId: string; name: string; chapterId: string | null;
  createdBy: string; members: Member[]; comments: RoomComment[]; suggestions: Suggestion[];
  createdAt: string; updatedAt: string;
}
interface PresenceEntry { userId: string; name: string; role: string; chapterId: string | null; at: string; }

const ROLE_TONE: Record<string, string> = { owner: 'purple', editor: 'neutral', viewer: 'neutral' };

export default function RoomsPage() {
  const { story, toast } = useApp();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [room, setRoom] = useState<Room | null>(null);
  const [present, setPresent] = useState<PresenceEntry[]>([]);
  const [busy, setBusy] = useState('');
  const [newName, setNewName] = useState('');
  const [newChapter, setNewChapter] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [commentText, setCommentText] = useState('');
  const [suggChapter, setSuggChapter] = useState('');
  const [suggOriginal, setSuggOriginal] = useState('');
  const [suggReplacement, setSuggReplacement] = useState('');
  const sourceRef = useRef<EventSource | null>(null);

  const loadRooms = useCallback(async () => {
    const result: any = await api(`/rooms?novelId=${story.id}`).catch(() => ({ rooms: [] }));
    setRooms(result.rooms || []);
    return result.rooms || [];
  }, [story.id]);

  const loadRoom = useCallback(async (id: string) => {
    const result: any = await api(`/rooms/${id}`);
    setRoom(result.room);
    return result.room as Room;
  }, []);

  const loadPresence = useCallback(async (id: string) => {
    const result: any = await api(`/rooms/${id}/presence`).catch(() => null);
    if (result) setPresent(result.present || []);
  }, []);

  useEffect(() => {
    void loadRooms().then(list => { if (list[0]) void loadRoom(list[0].id); });
  }, [loadRooms, loadRoom]);

  // Presence heartbeat + polling fallback + SSE live updates while a room is open.
  useEffect(() => {
    if (!room) return;
    const roomId = room.id;
    void loadPresence(roomId);
    const beat = async () => {
      await api(`/rooms/${roomId}/presence`, { method: 'POST', body: JSON.stringify({ chapterId: room.chapterId || null }) }).catch(() => undefined);
    };
    void beat();
    const beatTimer = window.setInterval(() => void beat(), 12000);
    const pollTimer = window.setInterval(() => { void loadPresence(roomId); void loadRoom(roomId).catch(() => undefined); }, 5000);
    try {
      const source = new EventSource(`/api/rooms/${roomId}/events`, { withCredentials: true });
      sourceRef.current = source;
      source.onmessage = event => {
        try {
          const payload = JSON.parse(event.data);
          if (payload.present) setPresent(payload.present);
          if (payload.type && payload.type !== 'presence') void loadRoom(roomId).catch(() => undefined);
        } catch { /* keep polling */ }
      };
      source.onerror = () => { source.close(); if (sourceRef.current === source) sourceRef.current = null; };
    } catch { /* polling covers it */ }
    return () => {
      window.clearInterval(beatTimer);
      window.clearInterval(pollTimer);
      sourceRef.current?.close();
      sourceRef.current = null;
    };
  }, [room?.id, loadPresence, loadRoom]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn: () => Promise<void>) => {
    setBusy('…');
    try { await fn(); } catch (error: any) { toast(error?.message || 'Something went wrong.', 'error'); }
    setBusy('');
  };

  const applyRoom = (next: Room | undefined) => { if (next) { setRoom(next); setRooms(current => current.map(r => (r.id === next.id ? next : r))); } };

  const createRoom = () => act(async () => {
    if (!newName.trim()) return;
    const result: any = await api('/rooms', { method: 'POST', body: JSON.stringify({ novelId: story.id, branchId: story.branchId, name: newName.trim(), chapterId: newChapter || null }) });
    setNewName('');
    setNewChapter('');
    setRoom(result.room);
    setRooms(current => [result.room, ...current]);
    toast('Writing room created — invite collaborators by email.');
  });

  const invite = () => act(async () => {
    if (!room || !inviteEmail.trim()) return;
    const result: any = await api(`/rooms/${room.id}/members`, { method: 'POST', body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }) });
    applyRoom(result.room);
    setInviteEmail('');
    toast('Member invited.');
  });

  const setRole = (member: Member, role: string) => act(async () => {
    if (!room) return;
    const result: any = await api(`/rooms/${room.id}/members/${member.userId}`, { method: 'PATCH', body: JSON.stringify({ role }) });
    applyRoom(result.room);
  });

  const removeMember = (member: Member) => act(async () => {
    if (!room) return;
    if (!confirm(`Remove ${member.name} from this room?`)) return;
    const result: any = await api(`/rooms/${room.id}/members/${member.userId}`, { method: 'DELETE' });
    applyRoom(result.room);
  });

  const addComment = () => act(async () => {
    if (!room || !commentText.trim()) return;
    const result: any = await api(`/rooms/${room.id}/comments`, { method: 'POST', body: JSON.stringify({ text: commentText.trim(), chapterId: room.chapterId || null }) });
    applyRoom(result.room);
    setCommentText('');
  });

  const toggleResolve = (comment: RoomComment) => act(async () => {
    if (!room) return;
    const result: any = await api(`/rooms/${room.id}/comments/${comment.id}`, { method: 'PATCH', body: JSON.stringify({ resolved: !comment.resolved }) });
    applyRoom(result.room);
  });

  const deleteComment = (comment: RoomComment) => act(async () => {
    if (!room) return;
    const result: any = await api(`/rooms/${room.id}/comments/${comment.id}`, { method: 'DELETE' });
    applyRoom(result.room);
  });

  const propose = () => act(async () => {
    if (!room || !suggOriginal.trim() || !suggReplacement.trim()) return;
    const result: any = await api(`/rooms/${room.id}/suggestions`, { method: 'POST', body: JSON.stringify({ chapterId: suggChapter || room.chapterId, originalText: suggOriginal, suggestedText: suggReplacement }) });
    applyRoom(result.room);
    setSuggOriginal('');
    setSuggReplacement('');
    toast('Suggestion proposed.');
  });

  const decide = (suggestion: Suggestion, status: 'accepted' | 'rejected') => act(async () => {
    if (!room) return;
    const result: any = await api(`/rooms/${room.id}/suggestions/${suggestion.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
    applyRoom(result.room);
    toast(status === 'accepted' ? 'Suggestion accepted and applied to the chapter.' : 'Suggestion rejected.');
  });

  const withdraw = (suggestion: Suggestion) => act(async () => {
    if (!room) return;
    const result: any = await api(`/rooms/${room.id}/suggestions/${suggestion.id}`, { method: 'DELETE' });
    applyRoom(result.room);
  });

  const chapterTitle = (id: string | null) => id ? story.data.chapters.find(c => c.id === id)?.title || 'a chapter' : 'the whole story';

  return (
    <>
      <PageHeading eyebrow="PHASE 3 · COLLABORATIVE WRITING ROOMS" title="Writing rooms" description="Shared chapters with people you trust: members with owner/editor/viewer roles, live presence, comments and text suggestions. Suggestions only touch the manuscript when an editor or owner accepts them — and always with a version snapshot first." />
      <div className="studio3d-layout">
        <section className="card studio3d-main">
          <div className="studio3d-toolbar">
            <Field label="Room"><select value={room?.id || ''} onChange={e => { const found = rooms.find(r => r.id === e.target.value); if (found) setRoom(found); void loadRoom(e.target.value).catch(() => undefined); }} aria-label="Choose writing room">{rooms.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
            {room && <Badge tone="neutral"><Users size={12} /> {room.members.length} member(s) · here now: {present.length}</Badge>}
          </div>

          {room ? (
            <>
              <div className="chip-row" aria-label="Who is present">
                {present.length === 0 && <span className="muted small">Nobody else is here right now — your presence heartbeat keeps this list fresh while the room is open.</span>}
                {present.map(p => (
                  <span key={p.userId} className="chip"><span className="chip-dot" style={{ background: '#60dfbd' }} />{p.name} · {p.role}{p.chapterId ? ` · ${chapterTitle(p.chapterId)}` : ''}</span>
                ))}
              </div>

              <h3 className="studio3d-subtitle"><MessageSquare size={15} /> Comments {room.chapterId ? `· ${chapterTitle(room.chapterId)}` : ''}</h3>
              <div className="stack-list">
                {(room.comments || []).map(comment => (
                  <div key={comment.id} className={`room-entry ${comment.resolved ? 'room-entry-resolved' : ''}`}>
                    <div className="room-entry-head">
                      <strong>{comment.name}</strong>
                      <span className="muted small">{new Date(comment.createdAt).toLocaleString()}{comment.chapterId ? ` · ${chapterTitle(comment.chapterId)}` : ''}</span>
                      <span className="button-row tight">
                        <Button icon={comment.resolved ? X : Check} onClick={() => void toggleResolve(comment)}>{comment.resolved ? 'Reopen' : 'Resolve'}</Button>
                        <Button icon={Trash2} variant="danger" onClick={() => void deleteComment(comment)}>Delete</Button>
                      </span>
                    </div>
                    <p>{comment.text}</p>
                  </div>
                ))}
                {(room.comments || []).length === 0 && <p className="muted small">No comments yet — start the conversation below.</p>}
              </div>
              <div className="inline-form">
                <Field label="Add a comment"><input value={commentText} onChange={e => setCommentText(e.target.value)} placeholder="Thoughts on this chapter…" onKeyDown={e => { if (e.key === 'Enter') void addComment(); }} /></Field>
                <Button icon={Send} variant="primary" onClick={addComment} disabled={!commentText.trim() || Boolean(busy)}>Post comment</Button>
              </div>

              <h3 className="studio3d-subtitle"><PencilLine size={15} /> Suggestions</h3>
              <div className="stack-list">
                {(room.suggestions || []).map(suggestion => (
                  <div key={suggestion.id} className="room-entry">
                    <div className="room-entry-head">
                      <strong>{suggestion.name}</strong>
                      <Badge tone={suggestion.status === 'accepted' ? 'purple' : suggestion.status === 'rejected' ? 'neutral' : 'amber'}>{suggestion.status}</Badge>
                      <span className="muted small">{chapterTitle(suggestion.chapterId)} · {new Date(suggestion.createdAt).toLocaleString()}</span>
                    </div>
                    <p className="sugg-diff"><span className="sugg-before">− {suggestion.originalText}</span><span className="sugg-after">+ {suggestion.suggestedText}</span></p>
                    {suggestion.status === 'pending' && (
                      <div className="button-row tight">
                        <Button icon={Check} variant="primary" onClick={() => void decide(suggestion, 'accepted')}>Accept &amp; apply</Button>
                        <Button icon={X} onClick={() => void decide(suggestion, 'rejected')}>Reject</Button>
                        <Button icon={Trash2} variant="danger" onClick={() => void withdraw(suggestion)}>Withdraw</Button>
                      </div>
                    )}
                  </div>
                ))}
                {(room.suggestions || []).length === 0 && <p className="muted small">No suggestions yet. Editors and the owner can propose exact text replacements below.</p>}
              </div>
              <div className="sugg-form">
                <Field label="Chapter"><select value={suggChapter || room.chapterId || ''} onChange={e => setSuggChapter(e.target.value)}>{story.data.chapters.map(ch => <option key={ch.id} value={ch.id}>Ch {ch.number} · {ch.title}</option>)}</select></Field>
                <Field label="Original text (exact)"><textarea rows={2} value={suggOriginal} onChange={e => setSuggOriginal(e.target.value)} placeholder="Paste the exact passage to replace…" /></Field>
                <Field label="Suggested replacement"><textarea rows={2} value={suggReplacement} onChange={e => setSuggReplacement(e.target.value)} placeholder="Your improved version…" /></Field>
                <Button icon={Plus} variant="primary" onClick={propose} disabled={Boolean(busy) || !suggOriginal.trim() || !suggReplacement.trim()}>Propose suggestion</Button>
                <p className="muted small">Viewers can read and comment, but proposing and accepting need editor or owner rights (the server enforces this). Accepting replaces the first exact match and snapshots the previous chapter version.</p>
              </div>
            </>
          ) : (
            <p className="muted">No rooms for this story yet. Create one on the right — you become its owner, and can invite collaborators by their Inkverse email.</p>
          )}
        </section>

        <aside className="studio3d-side">
          <section className="card">
            <h3>Create a room</h3>
            <Field label="Room name"><input value={newName} onChange={e => setNewName(e.target.value)} placeholder="Crossing — chapter room" /></Field>
            <Field label="Focus chapter (optional)"><select value={newChapter} onChange={e => setNewChapter(e.target.value)}><option value="">Whole story</option>{story.data.chapters.map(ch => <option key={ch.id} value={ch.id}>Ch {ch.number} · {ch.title}</option>)}</select></Field>
            <Button icon={Plus} variant="primary" onClick={createRoom} disabled={!newName.trim() || Boolean(busy)}>Create room</Button>
            <p className="muted small">Rooms you belong to (including ones others invited you to, in other stories) appear in the selector once created. Only room members can open a room.</p>
          </section>

          {room && (
            <section className="card">
              <h3>Members</h3>
              <div className="stack-list">
                {room.members.map(member => (
                  <div key={member.userId} className="list-row">
                    <span><strong>{member.name}</strong><span className="muted small"> · joined {new Date(member.joinedAt).toLocaleDateString()}</span></span>
                    <span className="button-row tight">
                      <Badge tone={ROLE_TONE[member.role] || 'neutral'}>{member.role}</Badge>
                      {member.role !== 'owner' && <>
                        <select aria-label={`Role for ${member.name}`} value={member.role} onChange={e => void setRole(member, e.target.value)}>
                          <option value="editor">editor</option><option value="viewer">viewer</option>
                        </select>
                        <Button icon={Trash2} variant="danger" onClick={() => void removeMember(member)}>Remove</Button>
                      </>}
                    </span>
                  </div>
                ))}
              </div>
              <div className="inline-form">
                <Field label="Invite by email"><input type="email" value={inviteEmail} onChange={e => setInviteEmail(e.target.value)} placeholder="collaborator@example.com" /></Field>
                <Field label="Role"><select value={inviteRole} onChange={e => setInviteRole(e.target.value as 'editor' | 'viewer')}><option value="editor">editor</option><option value="viewer">viewer</option></select></Field>
                <Button icon={Plus} onClick={invite} disabled={!inviteEmail.trim() || Boolean(busy)}>Invite</Button>
              </div>
              <p className="muted small">Only the room owner can invite or change roles. Presence and room events stream live (SSE) with polling fallback; simultaneous chapter typing uses revision checks rather than silent merges.</p>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}
