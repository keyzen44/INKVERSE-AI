import { useEffect, useState } from 'react';
import { ArchiveRestore, Check, FolderOpen, LoaderCircle, Plus, Save, Trash2 } from 'lucide-react';
import { studioApi, type TrashItem } from '../modules/writer/studio';
import { Badge, Button, Field } from '../ui';
import { useApp } from '../context';
import { api } from '../api';

const CATEGORIES = ['Fantasy', 'Science fiction', 'Mystery', 'Thriller', 'Horror', 'Romance', 'Historical', 'Literary', 'Young adult', 'Adventure', 'Fan fiction', 'Experimental', 'Short story collection', 'Non-fiction'];
const STATUSES = ['draft', 'in-progress', 'revising', 'complete', 'archived'];

/**
 * Story management: details, category, tags and recoverable deletion. Deleting
 * moves a story to the trash with its chapters intact; restoring brings it back,
 * and a permanent purge needs an explicit confirmation with the title typed.
 */
export default function StoriesPanel() {
  const { story, novels, selectNovel, createNovel, toast, refresh } = useApp();
  const [title, setTitle] = useState(story.title);
  const [genre, setGenre] = useState(story.genre);
  const [description, setDescription] = useState(story.description || '');
  const [category, setCategory] = useState((story as any).category || '');
  const [tags, setTags] = useState<string>(((story as any).tags || []).join(', '));
  const [series, setSeries] = useState((story as any).series || '');
  const [status, setStatus] = useState((story as any).status || 'draft');
  const [saving, setSaving] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [trash, setTrash] = useState<TrashItem[]>([]);
  const [confirming, setConfirming] = useState<string>('');
  const [typed, setTyped] = useState('');
  const [restoring, setRestoring] = useState('');

  const loadTrash = () => studioApi.trash().then(result => setTrash(result.trash)).catch(() => setTrash([]));
  // Selecting a story normally jumps to the overview; inside the studio the
  // writer should stay where they are (trash, restore, new story).
  const switchStory = async (id: string) => {
    await selectNovel(id);
    window.location.hash = 'aiStudio';
  };
  useEffect(() => { void loadTrash(); }, [story.id]);

  const save = async () => {
    setSaving(true);
    try {
      await studioApi.updateMeta(story.id, {
        title, genre, description, category: category || '', series,
        tags: tags.split(',').map(tag => tag.trim()).filter(Boolean).slice(0, 10),
        status,
      });
      await refresh();
      toast('Story details saved.');
    } catch (error: any) { toast(error.message, 'error'); } finally { setSaving(false); }
  };

  const moveToTrash = async () => {
    if (!window.confirm(`Move “${story.title}” to the trash? You can restore it from this panel.`)) return;
    try {
      await api(`/novels/${encodeURIComponent(story.id)}`, { method: 'DELETE' });
      toast('Story moved to the trash. Nothing was destroyed.', 'info');
      const remaining = novels.filter(novel => novel.id !== story.id);
      if (remaining.length) await switchStory(remaining[0].id);
      await loadTrash();
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const restore = async (item: TrashItem) => {
    setRestoring(item.id);
    try {
      await studioApi.restoreFromTrash(item.id);
      toast(`“${item.title}” restored.`);
      await loadTrash();
      await switchStory(item.id);
    } catch (error: any) { toast(error.message, 'error'); } finally { setRestoring(''); }
  };

  const purge = async (item: TrashItem) => {
    if (typed.trim() !== item.title.trim()) { toast('Type the title exactly to confirm permanent deletion.', 'error'); return; }
    try {
      await studioApi.purge(item.id);
      setConfirming('');
      setTyped('');
      toast('Story permanently deleted.', 'info');
      await loadTrash();
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const addStory = async () => {
    if (!newTitle.trim()) return;
    try {
      await createNovel(newTitle.trim(), genre || 'Fantasy');
      setNewTitle('');
      toast('Story created.');
      await loadTrash();
    } catch (error: any) { toast(error.message, 'error'); }
  };

  return (
    <div className="studio-stories">
      <section className="studio-panel-card">
        <div className="studio-panel-head"><h2><FolderOpen size={16} />Story details</h2><Badge tone="neutral">{novels.length} in the workspace</Badge></div>
        <div className="studio-stories-grid">
          <Field label="Title"><input value={title} onChange={event => setTitle(event.target.value)} /></Field>
          <Field label="Genre"><input value={genre} onChange={event => setGenre(event.target.value)} /></Field>
          <Field label="Category" hint="Used for grouping in the workspace.">
            <select value={category} onChange={event => setCategory(event.target.value)}>
              <option value="">Uncategorised</option>
              {CATEGORIES.map(item => <option key={item} value={item}>{item}</option>)}
            </select>
          </Field>
          <Field label="Status">
            <select value={status} onChange={event => setStatus(event.target.value)}>
              {STATUSES.map(item => <option key={item} value={item}>{item}</option>)}
            </select>
          </Field>
          <Field label="Series (optional)"><input value={series} onChange={event => setSeries(event.target.value)} /></Field>
          <Field label="Tags" hint="Comma separated, up to 10."><input value={tags} onChange={event => setTags(event.target.value)} /></Field>
          <Field label="Description"><textarea rows={4} value={description} onChange={event => setDescription(event.target.value)} /></Field>
        </div>
        <div className="studio-structure-actions">
          <Button icon={Save} onClick={save} loading={saving}>Save details</Button>
          <Button icon={Trash2} onClick={moveToTrash}>Move story to trash</Button>
        </div>
      </section>

      <section className="studio-panel-card">
        <div className="studio-panel-head"><h2><Plus size={16} />New story</h2><span className="studio-hint">Same account, separate project.</span></div>
        <div className="studio-stories-inline">
          <input aria-label="New story title" value={newTitle} onChange={event => setNewTitle(event.target.value)} placeholder="Working title" />
          <Button onClick={addStory} disabled={!newTitle.trim()}>Create</Button>
        </div>
      </section>

      <section className="studio-panel-card" aria-label="Trash">
        <div className="studio-panel-head">
          <h2><Trash2 size={16} />Trash</h2>
          <span className="studio-hint">Deleted stories keep their chapters and can be restored.</span>
        </div>
        {!trash.length ? <p className="studio-empty">The trash is empty.</p> : (
          <ul className="studio-trash-list">
            {trash.map(item => (
              <li key={item.id}>
                <div className="studio-trash-copy">
                  <strong>{item.title}</strong>
                  <small>{item.genre || 'Unclassified'} · {item.chapters} chapters · deleted {new Date(item.trashedAt).toLocaleString()}</small>
                </div>
                <Button icon={restoring === item.id ? LoaderCircle : ArchiveRestore} onClick={() => restore(item)} loading={restoring === item.id}>Restore</Button>
                {confirming === item.id ? (
                  <div className="studio-purge">
                    <input aria-label={`Type ${item.title} to confirm deletion`} value={typed} onChange={event => setTyped(event.target.value)} placeholder={`Type “${item.title}”`} />
                    <Button onClick={() => purge(item)} disabled={typed.trim() !== item.title.trim()}><Check size={14} />Delete forever</Button>
                    <button type="button" className="studio-link" onClick={() => { setConfirming(''); setTyped(''); }}>Cancel</button>
                  </div>
                ) : (
                  <Button onClick={() => { setConfirming(item.id); setTyped(''); }}>Delete forever…</Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
