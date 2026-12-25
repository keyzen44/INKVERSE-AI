import { useEffect, useMemo, useState } from 'react';
import { Brain, Check, Eye, History, Pin, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';
import { api } from './api';
import { useApp } from './context';
import { Badge, Button, EmptyState, Field, PageHeading } from './ui';

interface Memory {
  id: string; kind: string; title: string; body: string; importance: number; pinned: boolean;
  chapterId: string | null; branchId: string | null; status: string; source: string;
  createdAt: string; updatedAt: string; versions: { title: string; body: string; kind: string; importance: number; at: string }[];
}
interface UsedEntry { id: string; kind: string; title: string; importance: number; pinned: boolean; score: number; }

const KINDS = ['character', 'relationship', 'world', 'location', 'event', 'object', 'rule', 'style', 'fact'];
const blank = (): Memory => ({ id: '', kind: 'fact', title: '', body: '', importance: 3, pinned: false, chapterId: null, branchId: null, status: 'active', source: 'manual', createdAt: '', updatedAt: '', versions: [] });

export default function MemoryPage() {
  const { story, toast } = useApp();
  const [memories, setMemories] = useState<Memory[]>([]);
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState('');
  const [draft, setDraft] = useState<Memory>(blank);
  const [busy, setBusy] = useState(false);
  const [previewText, setPreviewText] = useState('');
  const [preview, setPreview] = useState<UsedEntry[] | null>(null);

  const load = async () => {
    try {
      const result = await api<{ memories: Memory[] }>(`/novels/${story.id}/memories`);
      setMemories(result.memories);
    } catch (e: any) { toast(e.message, 'error'); }
  };
  useEffect(() => { void load(); }, [story.id]);

  const visible = useMemo(() => memories.filter(m =>
    (!kindFilter || m.kind === kindFilter) &&
    (!query || `${m.title} ${m.body}`.toLowerCase().includes(query.toLowerCase())),
  ), [memories, query, kindFilter]);
  const active = visible.filter(m => m.status === 'active');
  const suggested = visible.filter(m => m.status === 'suggested');

  const save = async () => {
    if (!draft.title.trim() || !draft.body.trim()) return toast('Give the memory a title and some content.', 'error');
    setBusy(true);
    try {
      const payload = { kind: draft.kind, title: draft.title, body: draft.body, importance: draft.importance, pinned: draft.pinned, chapterId: draft.chapterId || null, branchId: draft.branchId || story.branchId };
      if (draft.id) await api(`/novels/${story.id}/memories/${draft.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
      else await api(`/novels/${story.id}/memories`, { method: 'POST', body: JSON.stringify(payload) });
      toast('Memory saved.');
      setDraft(blank());
      await load();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };

  const patch = async (memory: Memory, body: Record<string, any>, message: string) => {
    try { await api(`/novels/${story.id}/memories/${memory.id}`, { method: 'PATCH', body: JSON.stringify(body) }); toast(message); await load(); }
    catch (e: any) { toast(e.message, 'error'); }
  };

  const remove = async (memory: Memory) => {
    if (!confirm(`Delete memory “${memory.title}”?`)) return;
    try { await api(`/novels/${story.id}/memories/${memory.id}`, { method: 'DELETE', body: '{}' }); toast('Memory deleted.'); if (draft.id === memory.id) setDraft(blank()); await load(); }
    catch (e: any) { toast(e.message, 'error'); }
  };

  const suggest = async () => {
    setBusy(true);
    try {
      const result = await api<{ created: Memory[] }>(`/novels/${story.id}/memories/suggest`, { method: 'POST', body: JSON.stringify({ branchId: story.branchId }) });
      toast(result.created.length ? `${result.created.length} suggestion${result.created.length === 1 ? '' : 's'} found. Review them below before activating.` : 'No new recurring names found in the manuscript yet.');
      await load();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };

  const runPreview = async () => {
    try {
      const result = await api<{ used: UsedEntry[] }>(`/novels/${story.id}/memory-context?text=${encodeURIComponent(previewText)}&branchId=${story.branchId}`);
      setPreview(result.used);
    } catch (e: any) { toast(e.message, 'error'); }
  };

  const chapterLabel = (id: string | null) => {
    if (!id) return 'No source chapter';
    const chapter = story.data.chapters.find(c => c.id === id);
    return chapter ? `Chapter ${chapter.number} · ${chapter.title}` : 'Source chapter missing';
  };

  const renderMemory = (memory: Memory) => (
    <article className="card memory-card" key={memory.id}>
      <div className="memory-card-head">
        <div>
          <Badge tone="teal">{memory.kind}</Badge>{' '}
          <Badge tone={memory.importance >= 4 ? 'amber' : 'neutral'}>Importance {memory.importance}/5</Badge>{' '}
          {memory.pinned && <Badge tone="purple"><Pin size={11} /> Pinned</Badge>}{' '}
          {memory.status === 'suggested' && <Badge tone="blue">Suggested — inactive</Badge>}
          <h3>{memory.title}</h3>
        </div>
      </div>
      <p>{memory.body}</p>
      <p className="muted small">{chapterLabel(memory.chapterId)} · {memory.source === 'manual' ? 'Added by you' : 'Suggested from manuscript'}</p>
      <div className="memory-actions">
        {memory.status === 'suggested' && <Button icon={Check} variant="primary" onClick={() => patch(memory, { status: 'active' }, 'Memory activated — it can now inform generation.')}>Activate</Button>}
        {memory.status === 'suggested' && <Button icon={X} onClick={() => patch(memory, { status: 'dismissed' }, 'Suggestion dismissed.')}>Dismiss</Button>}
        <Button onClick={() => setDraft(memory)}>Edit</Button>
        <Button icon={Pin} onClick={() => patch(memory, { pinned: !memory.pinned }, memory.pinned ? 'Unpinned.' : 'Pinned — always included in AI context.')}>{memory.pinned ? 'Unpin' : 'Pin'}</Button>
        <Button icon={Trash2} variant="danger" onClick={() => remove(memory)}>Delete</Button>
      </div>
      {memory.versions?.length > 0 && (
        <details className="consistency-history">
          <summary><History size={14} /> Version history ({memory.versions.length})</summary>
          <ul>{[...memory.versions].reverse().map((v, i) => <li key={i}><time>{new Date(v.at).toLocaleString()}</time> · <strong>{v.title}</strong> — {v.body}</li>)}</ul>
        </details>
      )}
    </article>
  );

  return (
    <>
      <PageHeading eyebrow="CREATIVE INTELLIGENCE" title="Project memory" description="Everything the AI is allowed to remember about this story — searchable, editable, and kept strictly inside this project."
        action={<><Button icon={Sparkles} loading={busy} onClick={suggest}>Suggest from manuscript</Button><Button icon={Plus} variant="primary" onClick={() => setDraft(blank())}>New memory</Button></>} />

      <div className="card memory-preview">
        <div className="heading-title"><span className="heading-icon"><Eye size={18} /></span><h2>What will the AI use?</h2></div>
        <p className="muted small">Describe what you are about to write. Only these memories from this project would be included — nothing from other stories, nothing suggested-but-inactive.</p>
        <div className="memory-preview-row">
          <input aria-label="Preview query" placeholder="e.g. Kael uses ember magic at the harbor…" value={previewText} onChange={e => setPreviewText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void runPreview(); }} />
          <Button icon={Brain} onClick={runPreview}>Preview context</Button>
        </div>
        {preview && (
          preview.length ? <ul className="memory-used">{preview.map(entry => <li key={entry.id}><Badge tone="teal">{entry.kind}</Badge> <strong>{entry.title}</strong> <span className="muted small">relevance {entry.score.toFixed(2)}{entry.pinned ? ' · pinned' : ''}</span></li>)}</ul>
          : <p className="muted small">No active memories match yet.</p>
        )}
      </div>

      <div className="memory-layout">
        <div className="memory-list">
          <div className="memory-filters">
            <label className="memory-search"><Search size={16} /><span className="sr-only">Search memories</span><input placeholder="Search memories…" value={query} onChange={e => setQuery(e.target.value)} /></label>
            <select aria-label="Filter by kind" value={kindFilter} onChange={e => setKindFilter(e.target.value)}>
              <option value="">All kinds</option>
              {KINDS.map(kind => <option key={kind} value={kind}>{kind}</option>)}
            </select>
          </div>
          {suggested.length > 0 && (
            <section aria-label="Memory suggestions">
              <h2 className="form-section-title">Suggestions from your manuscript</h2>
              <p className="muted small">Recurring names/concepts found in chapters. Review and activate — they do nothing until you do.</p>
              {suggested.map(renderMemory)}
            </section>
          )}
          <section aria-label="Active memories">
            <h2 className="form-section-title">Active memory ({active.length})</h2>
            {active.length ? active.map(renderMemory) : <EmptyState icon={Brain} title="No memories yet" description="Add the facts, rules and style notes the AI should carry into every generation for this project." />}
          </section>
        </div>

        <aside className="card memory-editor" aria-label={draft.id ? 'Edit memory' : 'New memory'}>
          <h2>{draft.id ? 'Edit memory' : 'New memory'}</h2>
          <Field label="Kind"><select value={draft.kind} onChange={e => setDraft({ ...draft, kind: e.target.value })}>{KINDS.map(kind => <option key={kind} value={kind}>{kind}</option>)}</select></Field>
          <Field label="Title"><input value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} placeholder="e.g. The Ember Pact" /></Field>
          <Field label="Memory"><textarea rows={6} value={draft.body} onChange={e => setDraft({ ...draft, body: e.target.value })} placeholder="What should the AI remember?" /></Field>
          <Field label={`Importance · ${draft.importance}/5`}><input type="range" min={1} max={5} step={1} value={draft.importance} onChange={e => setDraft({ ...draft, importance: Number(e.target.value) })} /></Field>
          <Field label="Source chapter (optional)"><select value={draft.chapterId || ''} onChange={e => setDraft({ ...draft, chapterId: e.target.value || null })}><option value="">None</option>{story.data.chapters.map(c => <option key={c.id} value={c.id}>Chapter {c.number} · {c.title}</option>)}</select></Field>
          <label className="memory-pin"><input type="checkbox" checked={draft.pinned} onChange={e => setDraft({ ...draft, pinned: e.target.checked })} /> Pin — always include in AI context</label>
          <div className="memory-actions">
            <Button icon={Check} variant="primary" loading={busy} onClick={save}>{draft.id ? 'Save changes' : 'Add memory'}</Button>
            {draft.id && <Button onClick={() => setDraft(blank())}>Cancel edit</Button>}
          </div>
          {draft.id && draft.versions?.length > 0 && (
            <details className="consistency-history">
              <summary><History size={14} /> Edit history ({draft.versions.length})</summary>
              <ul>{[...draft.versions].reverse().map((v, i) => <li key={i}><time>{new Date(v.at).toLocaleString()}</time> · {v.body}</li>)}</ul>
            </details>
          )}
        </aside>
      </div>
    </>
  );
}
