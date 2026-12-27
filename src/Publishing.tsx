import { useEffect, useRef, useState } from 'react';
import { BookOpen, Clock3, Copy, FilePenLine, Globe2, LockKeyhole, Send, Trash2 } from 'lucide-react';
import { api } from './api';
import { useApp } from './context';
import { Badge, Button, Field } from './ui';

interface PublishedChapter { published: boolean; publishAt?: string | null; }
interface PublicationSettings { visibility: string; chapters: Record<string, PublishedChapter>; warnings: string[]; previewToken?: string; }
interface StudioChapter { id: string; number: number; title: string; status: string; published: boolean; publishAt: string | null; scheduled: boolean; wordCount: number; updated?: string | null; }
interface StudioStory { id: string; title: string; visibility: string; warnings: string[]; previewToken?: string | null; publishedAt?: string | null; publicChapters: number; scheduledChapters: number; draftChapters: number; chapters: StudioChapter[]; }
interface MangaProject { id: string; title: string; panels: number; publication?: { published?: boolean; synopsis?: string } | null; }
interface QueueItem { id: string; novelId: string; novelTitle: string; type: string; author: string; text: string; reports?: number; hidden?: boolean; }

const localDate = (value?: string | null) => value ? value.slice(0, 16) : '';

export default function Publishing() {
  const { story, toast } = useApp();
  const [settings, setSettings] = useState<PublicationSettings>({ visibility: 'private', chapters: {}, warnings: [] });
  const [studio, setStudio] = useState<StudioStory | null>(null);
  const [busy, setBusy] = useState('');
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [manga, setManga] = useState<MangaProject[]>([]);
  const [editId, setEditId] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const dateInputs = useRef<Record<string, HTMLInputElement | null>>({});

  const loadPublication = async () => {
    try {
      const [value, workspace] = await Promise.all([
        api<PublicationSettings>(`/novels/${story.id}/publication`),
        api<{ stories: StudioStory[] }>('/publishing/studio'),
      ]);
      setSettings(value);
      setStudio(workspace.stories.find(item => item.id === story.id) || null);
    } catch (e: any) { toast(e.message, 'error'); }
  };
  const loadManga = () => api(`/novels/${story.id}/manga?branchId=${encodeURIComponent(story.branchId)}`).then((value: any) => setManga(value.projects || [])).catch(() => setManga([]));
  const loadQueue = () => api('/reader/moderation').then((value: any) => setQueue(value.items || [])).catch(() => setQueue([]));
  useEffect(() => { void loadPublication(); void loadManga(); void loadQueue(); }, [story.id, story.branchId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Publication always applies to the main storyline, even when the writer
  // opened the modal from another branch.
  const mainBranch = story.branches.find(branch => branch.id === story.mainBranchId);
  const publishingChapters = mainBranch?.data?.chapters || story.data.chapters;
  const selectedChapter = publishingChapters.find(chapter => chapter.id === editId) || publishingChapters[0] || null;
  useEffect(() => { if (!selectedChapter) return; setEditId(selectedChapter.id); setEditTitle(selectedChapter.title); setEditContent(selectedChapter.content || ''); }, [selectedChapter?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setBusy('save');
    try { const value = await api<PublicationSettings>(`/novels/${story.id}/publication`, { method: 'PATCH', body: JSON.stringify({ visibility: settings.visibility, chapters: settings.chapters, warnings: settings.warnings }) }); setSettings(value); toast('Publication settings saved.'); await loadPublication(); }
    catch (e: any) { toast(e.message, 'error'); }
    setBusy('');
  };
  const publishStory = async () => {
    setBusy('publish');
    try { const value = await api<{ publication: PublicationSettings }>(`/publishing/stories/${story.id}/publish`, { method: 'POST', body: JSON.stringify({ visibility: settings.visibility === 'unlisted' ? 'unlisted' : 'public', warnings: settings.warnings }) }); setSettings(value.publication); toast('Story published. Followers receive a new-chapter notification when public chapters are live.'); await loadPublication(); }
    catch (e: any) { toast(e.message, 'error'); }
    setBusy('');
  };
  const unpublishStory = async () => {
    setBusy('unpublish');
    try { const value = await api<{ publication: PublicationSettings }>(`/publishing/stories/${story.id}/unpublish`, { method: 'POST', body: '{}' }); setSettings(value.publication); toast('Story unpublished. Readers can no longer open it.'); await loadPublication(); }
    catch (e: any) { toast(e.message, 'error'); }
    setBusy('');
  };
  const publishChapter = async (chapterId: string, publishAt: string | null = null) => {
    setBusy(`chapter:${chapterId}`);
    try { await api(`/publishing/stories/${story.id}/chapters/${chapterId}/publish`, { method: 'POST', body: JSON.stringify(publishAt ? { publishAt } : {}) }); toast(publishAt ? 'Chapter scheduled.' : 'Chapter published.'); await loadPublication(); }
    catch (e: any) { toast(e.message, 'error'); }
    setBusy('');
  };
  const scheduleChapter = async (chapterId: string) => {
    const raw = dateInputs.current[chapterId]?.value;
    if (!raw) { toast('Choose a release date first.', 'info'); return; }
    await publishChapter(chapterId, new Date(raw).toISOString());
  };
  const unpublishChapter = async (chapterId: string) => {
    setBusy(`chapter:${chapterId}`);
    try { await api(`/publishing/stories/${story.id}/chapters/${chapterId}/unpublish`, { method: 'POST', body: '{}' }); toast('Chapter returned to draft.'); await loadPublication(); }
    catch (e: any) { toast(e.message, 'error'); }
    setBusy('');
  };
  const saveChapter = async () => {
    if (!selectedChapter) return;
    setBusy('chapter-save');
    try {
      await api(`/novels/${story.id}/chapters/${selectedChapter.id}`, { method: 'PATCH', body: JSON.stringify({ branchId: story.mainBranchId, title: editTitle, content: editContent }) });
      toast('Published content updated. Readers see the revision immediately.');
      await loadPublication();
    } catch (e: any) { toast(e.message, 'error'); }
    setBusy('');
  };
  const toggleManga = async (project: MangaProject) => {
    try {
      await api(`/novels/${story.id}/manga/${project.id}/publication`, { method: 'PATCH', body: JSON.stringify({ branchId: story.branchId, published: project.publication?.published !== true }) });
      toast(project.publication?.published ? 'Manga chapter unpublished.' : 'Manga chapter published to readers.');
      await loadManga();
    } catch (e: any) { toast(e.message, 'error'); }
  };
  const moderate = async (item: QueueItem, hidden: boolean) => {
    try { await api(`/reader/${item.novelId}/moderate/${item.id}`, { method: 'PATCH', body: JSON.stringify({ hidden }) }); toast(hidden ? 'Item hidden from readers.' : 'Item restored.'); await loadQueue(); }
    catch (e: any) { toast(e.message, 'error'); }
  };
  const preview = settings.previewToken ? `${window.location.origin}/#reader?story=${story.id}&token=${settings.previewToken}` : '';
  const draftCount = studio?.draftChapters ?? publishingChapters.filter(chapter => !settings.chapters[chapter.id]?.published).length;
  const scheduledCount = studio?.scheduledChapters ?? 0;
  const publicCount = studio?.publicChapters ?? publishingChapters.filter(chapter => settings.chapters[chapter.id]?.published).length;

  return <div className="publishing-studio">
    <section className="publishing-summary" aria-label="Publication status">
      <div className="publishing-summary-head"><div><p className="eyebrow">PUBLISHING CONTROLS</p><h3>{story.title}</h3><p className="muted small">Only explicitly published chapters from the main storyline are visible. Branches, drafts and unpublished chapters stay private.</p></div><Badge tone={settings.visibility === 'public' ? 'teal' : settings.visibility === 'unlisted' ? 'amber' : 'neutral'}>{settings.visibility === 'public' ? 'Public' : settings.visibility === 'unlisted' ? 'Unlisted preview' : 'Private draft'}</Badge></div>
      <div className="publishing-stats"><span><strong>{publicCount}</strong> public</span><span><strong>{scheduledCount}</strong> scheduled</span><span><strong>{draftCount}</strong> draft</span>{studio?.publishedAt && <span><strong>{new Date(studio.publishedAt).toLocaleDateString()}</strong> first published</span>}</div>
      <div className="account-actions"><Button variant="primary" icon={Globe2} disabled={Busy(busy)} onClick={() => void publishStory()}>Publish story</Button>{settings.visibility !== 'private' && <Button icon={LockKeyhole} disabled={Busy(busy)} onClick={() => void unpublishStory()}>Unpublish story</Button>}{preview && <Button icon={Copy} onClick={() => navigator.clipboard.writeText(preview).then(() => toast('Preview link copied.')).catch(() => toast('Could not copy the preview link.', 'error'))}>Copy preview link</Button>}</div>
    </section>

    <Field label="Visibility"><select value={settings.visibility} onChange={e => setSettings({ ...settings, visibility: e.target.value })}><option value="private">Private drafts</option><option value="unlisted">Unlisted preview</option><option value="public">Public</option></select></Field>
    <Field label="Content warnings (comma separated)"><input value={settings.warnings.join(', ')} onChange={e => setSettings({ ...settings, warnings: e.target.value.split(',').map(value => value.trim()).filter(Boolean) })} /></Field>

    <section aria-labelledby="publishing-chapters-title">
      <h3 id="publishing-chapters-title" className="form-section-title">Chapter publication &amp; scheduling</h3>
      <p className="muted small">A future release date is a scheduled chapter: it stays hidden until that moment. Drafts are saved automatically in Writing studio; saving publication settings never publishes new text on its own.</p>
      {publishingChapters.map(chapter => {
        const state = settings.chapters[chapter.id];
        const studioChapter = studio?.chapters.find(item => item.id === chapter.id);
        return <div className="publication-chapter publishing-chapter" key={chapter.id}>
          <div className="publishing-chapter-copy"><label><input type="checkbox" checked={state?.published || false} onChange={e => setSettings({ ...settings, chapters: { ...settings.chapters, [chapter.id]: { ...settings.chapters[chapter.id], published: e.target.checked } } })} /><span><strong>Chapter {chapter.number}: {chapter.title}</strong><small>{studioChapter?.scheduled ? `Scheduled for ${new Date(studioChapter.publishAt!).toLocaleString()}` : studioChapter?.published ? 'Public now' : 'Draft — readers cannot see this chapter'} · {studioChapter?.wordCount?.toLocaleString('en-US') || 0} words</small></span></label></div>
          <div className="publishing-chapter-actions">
            <input ref={element => { dateInputs.current[chapter.id] = element; }} aria-label={`Publish date for ${chapter.title}`} type="datetime-local" value={localDate(state?.publishAt)} onChange={e => setSettings({ ...settings, chapters: { ...settings.chapters, [chapter.id]: { published: settings.chapters[chapter.id]?.published || false, publishAt: e.target.value ? new Date(e.target.value).toISOString() : null } } })} />
            <Button icon={Send} disabled={Busy(busy)} onClick={() => void publishChapter(chapter.id, null)}>Publish now</Button>
            <Button icon={Clock3} disabled={Busy(busy)} onClick={() => void scheduleChapter(chapter.id)}>Schedule</Button>
            {state?.published && <Button icon={Trash2} disabled={Busy(busy)} onClick={() => void unpublishChapter(chapter.id)}>Unpublish</Button>}
          </div>
        </div>;
      })}
      <div className="account-actions"><Button icon={FilePenLine} variant="primary" disabled={Busy(busy)} onClick={() => void save()}>Save publication settings</Button></div>
      {preview && <p className="muted small">Anyone with the unlisted preview link can read published chapters. Rotate the token if a link has been shared too widely.</p>}
    </section>

    <section aria-labelledby="publishing-edit-title">
      <h3 id="publishing-edit-title" className="form-section-title">Update published content</h3>
      <p className="muted small">Edits to a published chapter are visible to readers immediately. Updated text is never generated or applied without this explicit save.</p>
      {selectedChapter ? <div className="publishing-editor">
        <Field label="Chapter to edit"><select value={editId} onChange={e => { setEditId(e.target.value); const found = publishingChapters.find(chapter => chapter.id === e.target.value); if (found) { setEditTitle(found.title); setEditContent(found.content || ''); } }}>{publishingChapters.map(chapter => <option key={chapter.id} value={chapter.id}>Chapter {chapter.number}: {chapter.title}</option>)}</select></Field>
        <Field label="Chapter title"><input value={editTitle} onChange={e => setEditTitle(e.target.value)} /></Field>
        <Field label="Published chapter text"><textarea rows={10} value={editContent} onChange={e => setEditContent(e.target.value)} /></Field>
        <Button icon={FilePenLine} variant="primary" disabled={Busy(busy) || !editTitle.trim() || !editContent.trim()} onClick={() => void saveChapter()}>Save chapter revision</Button>
      </div> : <p className="muted small">This storyline has no chapters yet.</p>}
    </section>

    <section aria-labelledby="publishing-manga-title">
      <h3 id="publishing-manga-title" className="form-section-title">Manga chapters</h3>
      {manga.length ? manga.map(project => <div className="publication-chapter" key={project.id}><span><strong>{project.title}</strong> · {project.panels} panel{project.panels === 1 ? '' : 's'}{project.publication?.published ? ' · published to readers' : ' · studio only'}{project.publication?.synopsis ? <><br /><span className="muted small">{project.publication.synopsis}</span></> : null}</span><Button icon={project.publication?.published ? BookOpen : Globe2} onClick={() => void toggleManga(project)}>{project.publication?.published ? 'Unpublish' : 'Publish'}</Button></div>) : <p className="muted small">Build a storyboard in Assets &amp; visuals → Manga studio to publish illustrated chapters. Manga is published separately from prose chapters.</p>}
    </section>

    <section aria-labelledby="publishing-moderation-title">
      <h3 id="publishing-moderation-title" className="form-section-title">Moderation queue</h3>
      {queue.length ? queue.map(item => <div className="publication-chapter" key={item.id}><span><strong>{item.novelTitle}</strong> · {item.type} by {item.author}{item.reports ? ` · ${item.reports} report${item.reports === 1 ? '' : 's'}` : ''}{item.hidden ? ' · hidden' : ''}<br /><span className="muted small">{item.text}</span></span><Button onClick={() => void moderate(item, !item.hidden)}>{item.hidden ? 'Restore' : 'Hide'}</Button></div>) : <p className="muted small">Nothing needs moderation. Reported or hidden reader feedback on your stories appears here.</p>}
    </section>
  </div>;
}

const Busy = (value: string) => Boolean(value);
