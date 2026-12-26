import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Link2, Milestone, Plus, Sparkles, Trash2, Wand2, X } from 'lucide-react';
import { api } from './api';
import { useApp } from './context';
import { Badge, Button, EmptyState, Field, Modal, PageHeading } from './ui';

interface PlotNode { id: string; beat: string; title: string; summary: string; chapterId: string | null; connectsTo: string[]; order: number; x: number; y: number; }
interface PlotVersion { id: string; name: string; branchId: string | null; nodes: PlotNode[]; createdAt: string; }
interface Pacing { chapters: { id: string; number: number; title: string; words: number }[]; warnings: { type: string; chapter?: number; message: string }[]; cliffhanger: { chapter: number; signal: string; note: string } | null; flatArcs: { characterId: string; name: string; reason: string }[]; }

const BEATS: [string, string][] = [
  ['beginning', 'Beginning'], ['inciting', 'Inciting incident'], ['rising', 'Rising action'], ['conflict', 'Major conflict'],
  ['twist', 'Twist'], ['subplot', 'Subplot'], ['climax', 'Climax'], ['cliffhanger', 'Cliffhanger'],
  ['resolution', 'Resolution'], ['ending', 'Ending'], ['custom', 'Custom'],
];

export default function PlotBoardPage() {
  const { story, toast } = useApp();
  const [versions, setVersions] = useState<PlotVersion[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [pacing, setPacing] = useState<Pacing | null>(null);
  const [busy, setBusy] = useState('');
  const [premise, setPremise] = useState('');
  const [newName, setNewName] = useState('');
  const [editor, setEditor] = useState<{ open: boolean; node: PlotNode | null; beat: string }>({ open: false, node: null, beat: 'rising' });
  const [form, setForm] = useState({ title: '', summary: '', beat: 'rising', chapterId: '' });
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const version = versions.find(v => v.id === selectedId) || versions[0];

  const load = async () => {
    try {
      const [plot, pace] = await Promise.all([
        api<{ versions: PlotVersion[] }>(`/novels/${story.id}/plot`),
        api<Pacing>(`/novels/${story.id}/plot-analysis?branchId=${story.branchId}`),
      ]);
      setVersions(plot.versions);
      setPacing(pace);
      setSelectedId(current => plot.versions.some(v => v.id === current) ? current : (plot.versions[0]?.id || ''));
    } catch (e: any) { toast(e.message, 'error'); }
  };
  useEffect(() => { void load(); }, [story.id, story.branchId]);

  const createVersion = async () => {
    if (!newName.trim()) return toast('Name the plot version first.', 'error');
    try {
      const result = await api<{ version: PlotVersion }>(`/novels/${story.id}/plot`, { method: 'POST', body: JSON.stringify({ name: newName.trim(), branchId: story.branchId }) });
      setNewName(''); setSelectedId(result.version.id);
      toast('Plot version created. Add beats, or derive an outline from your chapters.');
      await load();
    } catch (e: any) { toast(e.message, 'error'); }
  };

  const deleteVersion = async () => {
    if (!version || !confirm(`Delete plot version “${version.name}” and all its nodes?`)) return;
    try { await api(`/novels/${story.id}/plot/${version.id}`, { method: 'DELETE', body: '{}' }); setSelectedId(''); toast('Plot version deleted.'); await load(); }
    catch (e: any) { toast(e.message, 'error'); }
  };

  const derive = async () => {
    if (!version) return;
    setBusy('derive');
    try {
      const result = await api<{ version: PlotVersion; derived: boolean }>(`/novels/${story.id}/plot/${version.id}/derive`, { method: 'POST', body: JSON.stringify({ branchId: story.branchId }) });
      toast(result.derived ? 'Derived outline saved as a new version (this one was kept intact).' : 'Outline derived from your chapters and timeline.');
      setSelectedId(result.version.id);
      await load();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(''); }
  };

  const generate = async () => {
    setBusy('generate');
    try {
      const result = await api<{ version: PlotVersion; provider: string }>(`/novels/${story.id}/plot/generate`, { method: 'POST', body: JSON.stringify({ premise, branchId: story.branchId }) });
      toast(result.provider === 'local-skeleton' ? 'No AI provider configured — built a skeleton from your chapters instead.' : 'Outline generated with your AI provider.');
      setPremise('');
      setSelectedId(result.version.id);
      await load();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(''); }
  };

  const patchNode = async (node: PlotNode, body: Record<string, any>, silent = false) => {
    if (!version) return;
    try {
      const result = await api<{ version: PlotVersion }>(`/novels/${story.id}/plot/${version.id}/nodes/${node.id}`, { method: 'PATCH', body: JSON.stringify({ branchId: story.branchId, ...body }) });
      setVersions(list => list.map(v => v.id === version.id ? result.version : v));
      if (!silent) toast('Plot node saved.');
    } catch (e: any) { toast(e.message, 'error'); }
  };

  const openEditor = (node: PlotNode | null, beat = 'rising') => {
    setForm({ title: node?.title || '', summary: node?.summary || '', beat: node?.beat || beat, chapterId: node?.chapterId || '' });
    setEditor({ open: true, node, beat });
  };

  const saveNode = async () => {
    if (!version || !form.title.trim()) return toast('Give the beat a title.', 'error');
    setBusy('node');
    try {
      if (editor.node) {
        await patchNode(editor.node, { title: form.title, summary: form.summary, beat: form.beat, chapterId: form.chapterId || null });
      } else {
        const result = await api<{ version: PlotVersion }>(`/novels/${story.id}/plot/${version.id}/nodes`, { method: 'POST', body: JSON.stringify({ branchId: story.branchId, title: form.title, summary: form.summary, beat: form.beat, chapterId: form.chapterId || null }) });
        setVersions(list => list.map(v => v.id === version.id ? result.version : v));
        toast('Beat added.');
      }
      setEditor({ open: false, node: null, beat: 'rising' });
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(''); }
  };

  const deleteNode = async (node: PlotNode) => {
    if (!version || !confirm(`Delete beat “${node.title}”?`)) return;
    try {
      const result = await api<{ version: PlotVersion }>(`/novels/${story.id}/plot/${version.id}/nodes/${node.id}`, { method: 'DELETE', body: JSON.stringify({ branchId: story.branchId }) });
      setVersions(list => list.map(v => v.id === version.id ? result.version : v));
      toast('Beat deleted.');
    } catch (e: any) { toast(e.message, 'error'); }
  };

  const move = async (node: PlotNode, direction: 1 | -1) => {
    if (!version) return;
    const siblings = version.nodes.filter(n => n.beat === node.beat).sort((a, b) => a.order - b.order);
    const index = siblings.findIndex(n => n.id === node.id);
    const neighbour = siblings[index + direction];
    if (!neighbour) return;
    await patchNode(node, { order: neighbour.order }, true);
    await patchNode(neighbour, { order: node.order }, true);
    toast('Beat reordered.');
  };

  const dropOnBeat = async (beat: string) => {
    if (!draggingId || !version) return;
    const node = version.nodes.find(n => n.id === draggingId);
    setDraggingId(null);
    if (!node || node.beat === beat) return;
    const inBeat = version.nodes.filter(n => n.beat === beat);
    const order = inBeat.length ? Math.max(...inBeat.map(n => n.order)) + 1 : 0;
    await patchNode(node, { beat, order }, true);
    toast(`Moved to ${BEATS.find(([b]) => b === beat)?.[1] || beat}.`);
  };

  const connectTo = async (target: PlotNode) => {
    if (!version || !linkingId || linkingId === target.id) return;
    try {
      const result = await api<{ version: PlotVersion }>(`/novels/${story.id}/plot/${version.id}/nodes/${linkingId}/connect`, { method: 'POST', body: JSON.stringify({ branchId: story.branchId, targetNodeId: target.id }) });
      setVersions(list => list.map(v => v.id === version.id ? result.version : v));
      toast('Beats connected.');
    } catch (e: any) { toast(e.message, 'error'); } finally { setLinkingId(null); }
  };

  const columns = useMemo(() => BEATS.map(([beat, label]) => ({
    beat, label,
    nodes: (version?.nodes || []).filter(n => n.beat === beat).sort((a, b) => a.order - b.order),
  })).filter(column => column.nodes.length || ['beginning', 'inciting', 'rising', 'conflict', 'climax', 'resolution'].includes(column.beat)), [version]);

  const chapterLabel = (id: string | null) => {
    if (!id) return null;
    const chapter = story.data.chapters.find(c => c.id === id);
    return chapter ? `Ch. ${chapter.number} · ${chapter.title}` : 'Missing chapter';
  };
  const nodeTitle = (id: string) => version?.nodes.find(n => n.id === id)?.title || '…';
  const maxWords = Math.max(1, ...(pacing?.chapters.map(c => c.words) || [1]));

  return (
    <>
      <PageHeading eyebrow="CREATIVE INTELLIGENCE" title="Plot board" description="Plan the arc beat by beat. Drag beats between stages, connect them, attach chapters — versions keep alternatives side by side."
        action={<Button icon={Milestone} variant="primary" onClick={() => openEditor(null, 'rising')} disabled={!version}>Add beat</Button>} />

      <div className="card plot-toolbar">
        <Field label="Plot version">
          <select value={version?.id || ''} onChange={e => setSelectedId(e.target.value)} aria-label="Plot version">
            {versions.length === 0 && <option value="">No versions yet</option>}
            {versions.map(v => <option key={v.id} value={v.id}>{v.name} ({v.nodes.length} beats)</option>)}
          </select>
        </Field>
        <Field label="New version name"><input value={newName} onChange={e => setNewName(e.target.value)} placeholder="e.g. Alternate ending arc" /></Field>
        <div className="plot-toolbar-actions">
          <Button icon={Plus} onClick={createVersion}>Create version</Button>
          {version && <Button icon={Trash2} variant="danger" onClick={deleteVersion}>Delete version</Button>}
          <Button icon={Sparkles} loading={busy === 'derive'} disabled={!version} onClick={derive}>Derive from story</Button>
        </div>
        <Field label="Premise for AI outline (optional)"><input value={premise} onChange={e => setPremise(e.target.value)} placeholder="A ferryman discovers the tide returns stolen memories…" /></Field>
        <Button icon={Wand2} loading={busy === 'generate'} onClick={generate}>Generate outline</Button>
      </div>

      {linkingId && (
        <div className="plot-linking" role="status">
          <span>Connecting from “{nodeTitle(linkingId)}” — click the beat it should lead to.</span>
          <Button icon={X} onClick={() => setLinkingId(null)}>Cancel</Button>
        </div>
      )}

      {!version || version.nodes.length === 0 ? (
        <EmptyState icon={Milestone} title="No plot beats yet" description="Create a version, derive an outline from your existing chapters, or generate one with AI from a premise. Beats you arrange here never rewrite the manuscript by themselves." action={<Button icon={Sparkles} onClick={derive} disabled={!version}>Derive from story</Button>} />
      ) : (
        <div className="plot-board" aria-label="Plot beats by narrative stage">
          {columns.map(column => (
            <section className="plot-column" key={column.beat}
              onDragOver={e => e.preventDefault()}
              onDrop={e => { e.preventDefault(); void dropOnBeat(column.beat); }}
              aria-label={column.label}>
              <header><span>{column.label}</span><Badge tone="neutral">{column.nodes.length}</Badge></header>
              {column.nodes.map(node => (
                <article className={`plot-node-card${linkingId === node.id ? ' linking-source' : ''}`} key={node.id}
                  draggable onDragStart={() => setDraggingId(node.id)} onDragEnd={() => setDraggingId(null)}
                  onClick={() => { if (linkingId && linkingId !== node.id) void connectTo(node); }}>
                  <h3>{node.title}</h3>
                  {node.summary && <p>{node.summary}</p>}
                  <div className="plot-node-meta">
                    {chapterLabel(node.chapterId) && <Badge tone="blue">{chapterLabel(node.chapterId)}</Badge>}
                    {(node.connectsTo || []).map(id => <span className="plot-link" key={id}>→ {nodeTitle(id)}</span>)}
                  </div>
                  <div className="plot-node-actions" onClick={e => e.stopPropagation()}>
                    <Button icon={Link2} onClick={() => setLinkingId(node.id)}>Link</Button>
                    <Button icon={ChevronUp} onClick={() => move(node, -1)}>Up</Button>
                    <Button icon={ChevronDown} onClick={() => move(node, 1)}>Down</Button>
                    <Button onClick={() => openEditor(node)}>Edit</Button>
                    <Button icon={Trash2} variant="danger" onClick={() => deleteNode(node)}>Delete</Button>
                  </div>
                </article>
              ))}
              <button className="plot-add" onClick={() => openEditor(null, column.beat)}><Plus size={14} /> Add {column.label.toLowerCase()}</button>
            </section>
          ))}
        </div>
      )}

      {pacing && (
        <div className="card plot-pacing">
          <div className="heading-title"><span className="heading-icon"><Sparkles size={18} /></span><h2>Pacing & arc health</h2></div>
          <p className="muted small">Heuristic signals from chapter lengths, timeline density and character state movement — prompts for your judgement, not verdicts.</p>
          {pacing.cliffhanger && <p><Badge tone={pacing.cliffhanger.signal === 'strong' ? 'teal' : pacing.cliffhanger.signal === 'moderate' ? 'amber' : 'purple'}>Ending hook: {pacing.cliffhanger.signal}</Badge> <span className="muted small">{pacing.cliffhanger.note}</span></p>}
          {pacing.warnings.length ? <ul className="plot-warnings">{pacing.warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul> : <p className="muted small">No pacing warnings detected.</p>}
          {pacing.flatArcs.length > 0 && (
            <div><h3 className="form-section-title">Possibly flat arcs</h3><ul className="plot-warnings">{pacing.flatArcs.map(arc => <li key={arc.characterId}><strong>{arc.name}</strong> — {arc.reason}</li>)}</ul></div>
          )}
          <div className="pacing-bars" aria-label="Words per chapter">
            {pacing.chapters.map(chapter => (
              <div className="pacing-bar-row" key={chapter.id} title={`Chapter ${chapter.number}: ${chapter.title} — ${chapter.words} words`}>
                <span>Ch. {chapter.number}</span>
                <div className="pacing-bar-track"><div className="pacing-bar-fill" style={{ width: `${Math.max(3, Math.round(chapter.words / maxWords * 100))}%` }} /></div>
                <span>{chapter.words}w</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {editor.open && (
        <Modal title={editor.node ? 'Edit beat' : 'Add beat'} subtitle="Attach the beat to a chapter when it exists on the page." onClose={() => setEditor({ open: false, node: null, beat: 'rising' })}>
          <Field label="Beat title"><input autoFocus value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></Field>
          <Field label="Narrative stage"><select value={form.beat} onChange={e => setForm({ ...form, beat: e.target.value })}>{BEATS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
          <Field label="Summary"><textarea rows={4} value={form.summary} onChange={e => setForm({ ...form, summary: e.target.value })} /></Field>
          <Field label="Linked chapter (optional)"><select value={form.chapterId} onChange={e => setForm({ ...form, chapterId: e.target.value })}><option value="">None</option>{story.data.chapters.map(c => <option key={c.id} value={c.id}>Chapter {c.number} · {c.title}</option>)}</select></Field>
          <div className="memory-actions">
            <Button variant="primary" loading={busy === 'node'} onClick={saveNode}>{editor.node ? 'Save beat' : 'Add beat'}</Button>
            <Button onClick={() => setEditor({ open: false, node: null, beat: 'rising' })}>Cancel</Button>
          </div>
        </Modal>
      )}
    </>
  );
}
