import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, CircleStop, History, LoaderCircle, RefreshCw, Sparkles, Trash2, Wand2, X } from 'lucide-react';
import { studioApi, AiStreamError, type AiRuntime, type AiTool, type StudioGeneration } from '../modules/writer/studio';
import { Badge, Button, Field } from '../ui';
import { useApp } from '../context';

type ApplyWhere = 'selection' | 'append' | 'chapter';

const WHERE_LABEL: Record<ApplyWhere, string> = {
  selection: 'Replace the selected text',
  append: 'Add to the end of the chapter',
  chapter: 'Replace the whole chapter body',
};

/**
 * AI tools with full author control: stream a suggestion, compare it to the
 * original side by side, then accept, reject, regenerate or undo. Nothing is
 * written to the manuscript until Accept — and every apply is a saved version.
 */
export default function ToolsPanel({ content, chapterId, onApply, onUndo, canUndo }: {
  content: string;
  chapterId: string;
  onApply: (text: string, where: ApplyWhere, selection?: string) => Promise<void>;
  onUndo: () => Promise<void>;
  canUndo: boolean;
}) {
  const { story, toast, refresh } = useApp();
  const [runtime, setRuntime] = useState<AiRuntime | null>(null);
  const [tool, setTool] = useState<AiTool | null>(null);
  const [instruction, setInstruction] = useState('');
  const [tone, setTone] = useState('');
  const [model, setModel] = useState('');
  const [selection, setSelection] = useState('');
  const [output, setOutput] = useState('');
  const [phase, setPhase] = useState<'idle' | 'streaming' | 'done' | 'error'>('idle');
  const [error, setError] = useState<{ message: string; code: string } | null>(null);
  const [generationId, setGenerationId] = useState('');
  const [where, setWhere] = useState<ApplyWhere>('chapter');
  const [history, setHistory] = useState<StudioGeneration[]>([]);
  const [applied, setApplied] = useState(false);
  const controller = useRef<AbortController | null>(null);

  const tools = runtime?.tools || [];
  const original = selection || content;

  useEffect(() => {
    studioApi.runtime().then(next => {
      setRuntime(next);
      setModel(next.config.model);
      setTool(next.tools.find(item => item.id === 'enhance-narration') || next.tools[0] || null);
    }).catch(() => setRuntime(null));
    studioApi.history(story.id).then(result => setHistory(result.history)).catch(() => setHistory([]));
  }, [story.id]);

  useEffect(() => { if (tool?.mode === 'append') setWhere('append'); else if (selection) setWhere('selection'); else setWhere('chapter'); }, [tool?.id, selection]); // eslint-disable-line react-hooks/exhaustive-deps

  const captureSelection = () => {
    const text = window.getSelection()?.toString().trim() || '';
    if (!text) { toast('Select a passage in the Compose tab first, or run on the whole chapter.', 'info'); return; }
    setSelection(text);
  };

  const run = async (toolId = tool?.id) => {
    if (!toolId) return;
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setOutput('');
    setError(null);
    setApplied(false);
    setPhase('streaming');
    setGenerationId('');
    try {
      const result = await studioApi.runTool(story.id, toolId, {
        chapterId: chapterId || undefined,
        selection: selection || undefined,
        instruction: instruction || undefined,
        tone: tone || undefined,
        model: model || undefined,
      }, {
        signal: next.signal,
        onStart: info => setGenerationId(info.generationId),
        onToken: (_delta, text) => setOutput(text),
      });
      setOutput(result.text);
      setGenerationId(result.generationId);
      setPhase('done');
      const latest = await studioApi.history(story.id).catch(() => null);
      if (latest) setHistory(latest.history);
    } catch (problem: any) {
      if (problem instanceof AiStreamError && problem.code === 'cancelled') { setPhase('idle'); return; }
      setPhase('error');
      setError({ message: problem?.message || 'The AI request failed.', code: problem?.code || 'unknown' });
    } finally {
      controller.current = null;
    }
  };

  const cancel = () => { controller.current?.abort(); setPhase(output ? 'done' : 'idle'); };

  const accept = async () => {
    if (!output.trim()) return;
    await onApply(output, where, where === 'selection' ? selection : undefined);
    setApplied(true);
    if (generationId) {
      await studioApi.setGenerationStatus(story.id, generationId, 'accepted').catch(() => null);
      const latest = await studioApi.history(story.id).catch(() => null);
      if (latest) setHistory(latest.history);
    }
    await refresh().catch(() => null);
    toast('Suggestion applied. Undo brings the original text back.');
  };

  const reject = async () => {
    if (generationId) {
      await studioApi.setGenerationStatus(story.id, generationId, 'rejected').catch(() => null);
      const latest = await studioApi.history(story.id).catch(() => null);
      if (latest) setHistory(latest.history);
    }
    setOutput('');
    setPhase('idle');
    setApplied(false);
    toast('Suggestion rejected — the manuscript was not touched.', 'info');
  };

  const clearHistory = async () => {
    await studioApi.clearHistory(story.id).catch(() => null);
    setHistory([]);
    toast('Suggestion history cleared.', 'info');
  };

  const grouped = useMemo(() => tools.filter(item => item.id !== 'chapter-titles'), [tools]);

  return (
    <div className="studio-tools">
      <section className="studio-tool-picker" aria-label="Writing tools">
        <div className="studio-panel-head"><h2><Wand2 size={16} />Writing tools</h2><span className="studio-hint">{runtime?.configured ? `${runtime.provider.text.provider} · ${runtime.config.model || runtime.provider.text.model || 'server default'}` : 'No AI provider configured'}</span></div>
        <div className="studio-tool-grid">
          {grouped.map(item => (
            <button key={item.id} type="button" className={`studio-tool ${tool?.id === item.id ? 'active' : ''}`} aria-pressed={tool?.id === item.id} onClick={() => setTool(item)}>
              <strong>{item.label}</strong>
              <small>{item.hint}</small>
            </button>
          ))}
        </div>
        <div className="studio-tool-options">
          <Field label="Extra instruction (optional)">
            <input value={instruction} onChange={event => setInstruction(event.target.value)} placeholder="e.g. keep it intimate third person" />
          </Field>
          <Field label="Tone (optional)">
            <input value={tone} onChange={event => setTone(event.target.value)} placeholder="e.g. colder, more urgent" />
          </Field>
          {runtime?.models?.length ? (
            <Field label="Model" hint="From your provider; saved per account.">
              <select value={model} onChange={event => setModel(event.target.value)}>
                <option value="">Server default</option>
                {runtime.models.map(name => <option key={name} value={name}>{name}</option>)}
              </select>
            </Field>
          ) : null}
          <Field label="Passage">
            <div className="studio-passage">
              <button type="button" className="studio-ghost" onClick={captureSelection}>Use selected text</button>
              <button type="button" className={`studio-ghost ${!selection ? 'active' : ''}`} onClick={() => setSelection('')}>Whole chapter</button>
              {selection && <button type="button" className="studio-ghost" onClick={() => setSelection('')}><X size={14} />Clear selection</button>}
            </div>
          </Field>
        </div>
        <div className="studio-run">
          <Button icon={phase === 'streaming' ? LoaderCircle : Sparkles} onClick={() => run()} disabled={!tool || phase === 'streaming' || !runtime?.configured}>
            {phase === 'streaming' ? 'Generating…' : output ? 'Generate again' : 'Generate'}
          </Button>
          {phase === 'streaming' && <Button icon={CircleStop} onClick={cancel}>Cancel</Button>}
          {!runtime?.configured && <p className="studio-note"><AlertTriangle size={14} />AI tools need a provider. Add Ollama or an OpenAI-compatible endpoint in <strong>AI settings</strong>; manual writing, structure templates and rough-work analysis work without one.</p>}
        </div>
      </section>

      <section className="studio-compare" aria-label="Compare original and suggestion">
        <div className="studio-panel-head"><h2><RefreshCw size={16} />Side-by-side comparison</h2><span className="studio-hint">The manuscript only changes when you accept.</span></div>
        <div className="studio-compare-grid">
          <article className="studio-compare-pane">
            <h3>Original {selection ? '(selection)' : '(chapter)'}</h3>
            <div className="studio-compare-body" tabIndex={0}>{original || 'Nothing here yet — write in Compose, then come back.'}</div>
          </article>
          <article className="studio-compare-pane ai">
            <h3>AI suggestion {phase === 'streaming' && <span className="studio-live">streaming</span>}</h3>
            <div className="studio-compare-body" aria-live="polite" tabIndex={0}>{output || (phase === 'streaming' ? '…' : 'No suggestion yet.')}</div>
          </article>
        </div>
        {error && (
          <div className="studio-error" role="alert">
            <strong>{error.code === 'provider_unconfigured' ? 'No AI provider' : error.code === 'provider_error' ? 'Provider failed' : 'Generation failed'}</strong>
            <span>{error.message}</span>
            <Button onClick={() => run()}>Try again</Button>
          </div>
        )}
        {output && (
          <div className="studio-accept">
            <Field label="When accepted" hint={WHERE_LABEL[where]}>
              <select value={where} onChange={event => setWhere(event.target.value as ApplyWhere)}>
                <option value="chapter">Replace the whole chapter body</option>
                {selection && <option value="selection">Replace the selected text</option>}
                <option value="append">Add to the end of the chapter</option>
              </select>
            </Field>
            <div className="studio-accept-actions">
              <Button icon={Check} onClick={accept} className="primary">Accept</Button>
              <Button icon={X} onClick={reject}>Reject</Button>
              <Button icon={RefreshCw} onClick={() => run()} disabled={phase === 'streaming'}>Regenerate</Button>
              {canUndo && <Button icon={History} onClick={() => onUndo()}>Undo previous apply</Button>}
              {applied && <span className="studio-applied"><Check size={14} />Applied — saved as a new version</span>}
            </div>
          </div>
        )}
      </section>

      <section className="studio-history" aria-label="Suggestion history">
        <div className="studio-panel-head">
          <h2><History size={16} />Generation history</h2>
          {history.length > 0 && <button type="button" className="studio-link" onClick={clearHistory}><Trash2 size={14} />Clear</button>}
        </div>
        {history.length === 0 ? <p className="studio-empty">Nothing generated for this story yet. Every suggestion is kept here, even after you apply it.</p> : (
          <ul className="studio-history-list">
            {history.slice(0, 12).map(generation => (
              <li key={generation.id}>
                <div className="studio-history-copy">
                  <strong>{tools.find(item => item.id === generation.tool)?.label || generation.tool}</strong>
                  <small>{new Date(generation.created).toLocaleString()} · {generation.model || generation.provider} · {generation.output.length.toLocaleString()} chars</small>
                </div>
                <Badge tone={generation.status === 'accepted' ? 'teal' : generation.status === 'rejected' ? 'rose' : generation.status === 'error' ? 'rose' : 'neutral'}>{generation.status}</Badge>
                {generation.output && <Button onClick={() => { setOutput(generation.output); setGenerationId(generation.id); setPhase('done'); setApplied(false); }}>Open</Button>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
