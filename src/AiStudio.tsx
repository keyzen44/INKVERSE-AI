import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight, Check, CircleCheck, CloudOff, FileText, History, ListTree, LoaderCircle, Plus, RotateCcw,
  Save, Sparkles, Wand2, X,
} from 'lucide-react';
import { useApp } from './context';
import { countWords, plainText } from './RichEditor';
import RichEditor from './RichEditor';
import { studioApi, type ChapterVersion } from './modules/writer/studio';
import { Button, IconButton, PageHeading } from './ui';
import ToolsPanel from './studio/ToolsPanel';
import StructurePanel from './studio/StructurePanel';
import RoughPanel from './studio/RoughPanel';
import StoriesPanel from './studio/StoriesPanel';
import SettingsPanel from './studio/SettingsPanel';
import type { Chapter } from './types';
import './aistudio.css';

type Tab = 'compose' | 'tools' | 'structure' | 'rough' | 'stories' | 'settings';

const TABS: { id: Tab; label: string; icon: typeof FileText }[] = [
  { id: 'compose', label: 'Compose', icon: FileText },
  { id: 'tools', label: 'AI tools', icon: Wand2 },
  { id: 'structure', label: 'Structure', icon: ListTree },
  { id: 'rough', label: 'Rough work', icon: Sparkles },
  { id: 'stories', label: 'Stories', icon: ArrowLeftRight },
  { id: 'settings', label: 'AI settings', icon: CircleCheck },
];

/**
 * Phase 2 — the advanced AI writer studio.
 *
 * One surface for the professional writing loop: compose with full formatting
 * and autosave, compare AI suggestions side by side and apply them yourself,
 * generate or hand-edit a story structure, turn rough notes into narrative, and
 * manage stories (including recoverable deletion). The manuscript is only ever
 * changed by an explicit author action — the AI panels write nothing on their own.
 */
export default function AiStudio() {
  const { story, novels, selectNovel, refresh, mutate, toast } = useApp();
  const [tab, setTab] = useState<Tab>('compose');
  const [chapterId, setChapterId] = useState<string>(() => story.data.chapters.at(-1)?.id || '');
  const [rich, setRich] = useState(true);
  const [content, setContent] = useState('');
  const [title, setTitle] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [saveError, setSaveError] = useState('');
  const [versions, setVersions] = useState<ChapterVersion[]>([]);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [previous, setPrevious] = useState<{ content: string; title: string } | null>(null);
  const [sceneTitle, setSceneTitle] = useState('');

  const chapter: Chapter | undefined = story.data.chapters.find(item => item.id === chapterId);
  const latest = useRef({ content, title, chapterId });
  latest.current = { content, title, chapterId };
  const revision = useRef(chapter?.revision || 1);

  // Keep the editor in sync with the selected chapter (or the newest one).
  useEffect(() => {
    const target = story.data.chapters.some(item => item.id === chapterId) ? chapter : story.data.chapters.at(-1);
    if (target && target.id !== chapterId) setChapterId(target.id);
  }, [story.data.chapters, chapterId, chapter]);

  useEffect(() => {
    setContent(chapter?.content ?? '');
    setTitle(chapter?.title ?? '');
    setDirty(false);
    setSaveError('');
    revision.current = chapter?.revision || 1;
    setPrevious(null);
  }, [chapter?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the ref in step synchronously: an apply-then-save must save the new
  // text, not the value React has not rendered yet.
  const change = (next: string, heading = title) => {
    latest.current = { content: next, title: heading, chapterId };
    setContent(next);
    setTitle(heading);
    setDirty(true);
    setSaveError('');
  };

  const save = useCallback(async (manual = false) => {
    const { content: body, title: heading, chapterId: id } = latest.current;
    if (!id && !body.trim() && !heading.trim()) return;
    setSaving(true);
    try {
      if (id) {
        const result = await mutate(`/chapters/${id}`, 'PATCH', { title: heading || 'Untitled chapter', content: body, status: chapter?.status === 'Complete' ? 'Complete' : chapter?.status || 'In progress', expectedRevision: revision.current });
        const savedChapter = result.data.chapters.find((item: Chapter) => item.id === id);
        if (savedChapter) revision.current = savedChapter.revision || revision.current + 1;
      } else {
        const result = await mutate('/chapters', 'POST', { title: heading || 'Untitled chapter', content: body, status: 'Draft' });
        const created = result.data.chapters.at(-1);
        if (created) { setChapterId(created.id); revision.current = created.revision || 1; }
      }
      if (latest.current.content === body && latest.current.title === heading && latest.current.chapterId === id) setDirty(false);
      setSaveError('');
      setSavedAt(new Date());
      if (manual) toast('Chapter saved.');
      if (id) void loadVersions(id);
    } catch (error: any) {
      setSaveError(error.status === 409 ? 'This chapter changed elsewhere. Your text is safe here — open version history to merge.' : error.message);
      if (manual) toast(error.message, 'error');
    } finally {
      setSaving(false);
    }
  }, [chapter?.status, mutate, toast]); // eslint-disable-line react-hooks/exhaustive-deps

  // Autosave: debounce edits, never fight an error state.
  useEffect(() => {
    if (!dirty || saveError) return;
    const timer = setTimeout(() => { void save(); }, 1500);
    return () => clearTimeout(timer);
  }, [content, title, dirty, saveError, save]);

  const loadVersions = async (id = chapterId) => {
    if (!id) return;
    try { setVersions((await studioApi.versions(story.id, id)).versions); } catch { setVersions([]); }
  };
  useEffect(() => { if (versionsOpen && chapterId) void loadVersions(chapterId); }, [versionsOpen, chapterId]); // eslint-disable-line react-hooks/exhaustive-deps

  const restoreVersion = async (version: ChapterVersion) => {
    if (!chapterId) return;
    try {
      await studioApi.restoreVersion(story.id, chapterId, version.id);
      await refresh();
      setDirty(false);
      setVersionsOpen(false);
      toast('Version restored. The replaced text is still in history.');
    } catch (error: any) { toast(error.message, 'error'); }
  };

  /** Apply AI text — the only path that changes the manuscript from a suggestion. */
  const applySuggestion = async (text: string, where: 'selection' | 'append' | 'chapter', selection?: string) => {
    const before = { content, title };
    let next = text;
    if (where === 'append') next = `${plainText(content).trimEnd()}\n\n${text}`.trimStart();
    else if (where === 'selection' && selection) next = content.includes(selection) ? content.replace(selection, text) : `${content}\n${text}`;
    setPrevious(before);
    change(next);
    await save();
    toast(where === 'append' ? 'Continuation added to the chapter.' : 'Suggestion applied. Undo restores the previous text.');
  };

  const undoApply = async () => {
    if (!previous) { toast('Nothing to undo in this session.', 'info'); return; }
    change(previous.content, previous.title);
    setPrevious(null);
    await save();
    toast('Reverted to the text before the suggestion.');
  };

  const addChapter = async () => {
    try {
      const result = await mutate('/chapters', 'POST', { title: `Chapter ${story.data.chapters.length + 1}`, content: '', status: 'Draft' });
      await refresh();
      const created = result.data.chapters.at(-1);
      if (created) setChapterId(created.id);
      toast('Chapter added.');
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const addScene = async () => {
    if (!chapterId) return;
    const name = sceneTitle.trim() || `Scene ${(chapter?.scenes?.length || 0) + 1}`;
    try {
      await mutate(`/chapters/${chapterId}/scenes`, 'POST', { title: name, content: '' });
      setSceneTitle('');
      toast('Scene added.');
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const deleteScene = async (sceneId: string) => {
    if (!chapterId) return;
    try { await mutate(`/chapters/${chapterId}/scenes/${sceneId}`, 'DELETE', {}); } catch (error: any) { toast(error.message, 'error'); }
  };

  const words = useMemo(() => countWords(content), [content]);

  return (
    <div className="studio-page">
      <PageHeading
        eyebrow="AI writer studio"
        title={story.title}
        description="Write with full formatting and autosave. Use AI as a partner: compare, accept, reject — your manuscript only changes when you say so."
        action={<>
          <select aria-label="Switch story" className="studio-story-select" value={story.id} onChange={event => selectNovel(event.target.value).catch((error: any) => toast(error.message, 'error'))}>
            {novels.map(novel => <option key={novel.id} value={novel.id}>{novel.title}</option>)}
          </select>
          <Button icon={Save} onClick={() => save(true)} loading={saving} disabled={!dirty}>Save</Button>
        </>}
      />

      <div className="studio-tabs" role="tablist" aria-label="Studio sections">
        {TABS.map(item => (
          <button key={item.id} role="tab" aria-selected={tab === item.id} className={`studio-tab ${tab === item.id ? 'active' : ''}`} onClick={() => setTab(item.id)}>
            <item.icon size={15} />{item.label}
          </button>
        ))}
      </div>

      {tab === 'compose' && (
        <div className="studio-compose">
          <aside className="studio-rail" aria-label="Chapters and scenes">
            <div className="studio-rail-head"><span>Chapters</span><IconButton icon={Plus} label="Add chapter" onClick={addChapter} /></div>
            <ol className="studio-chapters">
              {story.data.chapters.map(item => (
                <li key={item.id}>
                  <button className={`studio-chapter ${item.id === chapterId ? 'active' : ''}`} onClick={() => setChapterId(item.id)}>
                    <span className="studio-chapter-number">{item.number}</span>
                    <span className="studio-chapter-copy"><strong>{item.title || 'Untitled'}</strong><small>{countWords(item.content || '')} words · {item.status}</small></span>
                  </button>
                </li>
              ))}
              {!story.data.chapters.length && <li className="studio-empty">No chapters yet.</li>}
            </ol>
            <div className="studio-scenes">
              <div className="studio-rail-head"><span>Scenes in this chapter</span></div>
              {(chapter?.scenes || []).map(scene => (
                <div key={scene.id} className="studio-scene">
                  <span>{scene.title}</span>
                  <IconButton icon={X} label={`Delete scene ${scene.title}`} onClick={() => deleteScene(scene.id)} />
                </div>
              ))}
              {chapterId && (
                <div className="studio-scene-add">
                  <input aria-label="New scene title" placeholder="New scene" value={sceneTitle} onChange={event => setSceneTitle(event.target.value)} />
                  <IconButton icon={Plus} label="Add scene" onClick={addScene} />
                </div>
              )}
            </div>
          </aside>

          <section className="studio-editor" aria-label="Manuscript editor">
            <div className="studio-editor-bar">
              <input className="studio-title-input" aria-label="Chapter title" value={title} onChange={event => change(content, event.target.value)} placeholder="Chapter title" />
              <span className="studio-status">
                {saving ? <><LoaderCircle size={14} className="spin" />Saving…</> : dirty ? <><CloudOff size={14} />Unsaved changes</> : savedAt ? <><Check size={14} />Saved {savedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</> : <><Check size={14} />Up to date</>}
              </span>
              <div className="studio-editor-actions">
                <button type="button" className={`studio-ghost ${rich ? 'active' : ''}`} aria-pressed={rich} onClick={() => setRich(value => !value)}>Formatting</button>
                <button type="button" className="studio-ghost" onClick={() => setVersionsOpen(open => !open)} aria-expanded={versionsOpen}><History size={15} />Versions</button>
                <button type="button" className="studio-ghost" disabled={!previous} onClick={undoApply} title="Undo the last applied suggestion"><RotateCcw size={15} />Undo</button>
              </div>
            </div>
            {saveError && <p className="studio-error" role="alert">{saveError}</p>}
            {chapterId ? (
              <RichEditor value={content} onChange={next => change(next)} rich={rich} onSave={() => save(true)} />
            ) : (
              <div className="studio-empty-state">
                <h3>No chapter yet</h3>
                <p>Create a chapter, or generate a story structure and turn it into chapters.</p>
                <Button onClick={addChapter}>Add the first chapter</Button>
              </div>
            )}
            <div className="studio-wordcount">
              <span>{words.toLocaleString()} words</span>
              <span>{plainText(content).length.toLocaleString()} characters</span>
              <span>{Math.max(0, Math.ceil(words / 250))} min read</span>
            </div>
            {versionsOpen && (
              <div className="studio-versions" aria-label="Version history">
                <div className="studio-versions-head"><strong>Version history</strong><button type="button" className="studio-link" onClick={() => setVersionsOpen(false)}>Close</button></div>
                {versions.map(version => (
                  <div key={version.id} className="studio-version">
                    <div><strong>{new Date(version.created).toLocaleString()}</strong><small>{version.words} words · revision {version.revision}</small></div>
                    <Button onClick={() => restoreVersion(version)}>Restore</Button>
                  </div>
                ))}
                {!versions.length && <p className="studio-empty">Versions appear after the first save.</p>}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'tools' && <ToolsPanel key={story.id} content={content} chapterId={chapterId} onApply={applySuggestion} onUndo={undoApply} canUndo={Boolean(previous)} />}
      {tab === 'structure' && <StructurePanel key={`structure-${story.id}`} onGenerated={async () => { await refresh(); }} />}
      {tab === 'rough' && <RoughPanel chapterId={chapterId} chapterContent={content} onApply={applySuggestion} />}
      {tab === 'stories' && <StoriesPanel />}
      {tab === 'settings' && <SettingsPanel />}
    </div>
  );
}
