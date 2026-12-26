import { useState } from 'react';
import { Check, CircleStop, FileSearch, LoaderCircle, Sparkles, X } from 'lucide-react';
import { studioApi, AiStreamError, type RoughAnalysis } from '../modules/writer/studio';
import { Badge, Button, Field } from '../ui';
import { useApp } from '../context';

type ApplyWhere = 'selection' | 'append' | 'chapter';

/**
 * Rough work → story. The offline analyser names what is on the page (cast,
 * places, events, conflict, emotions, progression, gaps); the transformation
 * step then asks the provider for polished prose grounded in that analysis.
 * Without a provider the analysis still works and the panel says so.
 */
export default function RoughPanel({ chapterId, chapterContent, onApply }: {
  chapterId: string;
  chapterContent: string;
  onApply: (text: string, where: ApplyWhere, selection?: string) => Promise<void>;
}) {
  const { story, toast } = useApp();
  const [rough, setRough] = useState('');
  const [analysis, setAnalysis] = useState<RoughAnalysis | null>(null);
  const [providerConfigured, setProviderConfigured] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState('');
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');
  const [generationId, setGenerationId] = useState('');
  const [controller, setController] = useState<AbortController | null>(null);

  const analyze = async (text?: string) => {
    const source = text ?? rough;
    setBusy('analyze');
    setError('');
    try {
      const result = await studioApi.analyzeRough(story.id, source.trim() ? { text: source } : { chapterId });
      setAnalysis(result.analysis);
      setProviderConfigured(result.providerConfigured);
      if (!source.trim()) setRough(chapterContent ? chapterContent.replace(/<[^>]*>/g, ' ').slice(0, 8000) : '');
    } catch (problem: any) {
      setError(problem.message);
    } finally { setBusy(''); }
  };

  const transform = async () => {
    if (!analysis) { toast('Analyse the notes first.', 'info'); return; }
    const next = new AbortController();
    setController(next);
    setBusy('transform');
    setError('');
    setOutput('');
    setGenerationId('');
    try {
      const result = await studioApi.transformRough(story.id, { text: rough, instruction: instruction || undefined }, {
        signal: next.signal,
        onStart: info => setGenerationId(info.generationId),
        onToken: (_delta, text) => setOutput(text),
      });
      setOutput(result.text);
      setGenerationId(result.generationId);
    } catch (problem: any) {
      if (problem instanceof AiStreamError && problem.code === 'cancelled') { /* keep partial text visible */ }
      else setError(problem?.message || 'The transformation failed.');
    } finally { setBusy(''); setController(null); }
  };

  const accept = async () => {
    if (!output.trim()) return;
    await onApply(output, 'append');
    if (generationId) await studioApi.setGenerationStatus(story.id, generationId, 'accepted').catch(() => null);
    toast('Polished prose added to the chapter.');
  };

  return (
    <div className="studio-rough">
      <section className="studio-panel-card">
        <div className="studio-panel-head">
          <h2><FileSearch size={16} />Rough material</h2>
          {analysis && <Badge tone="neutral">offline analysis</Badge>}
        </div>
        <div className="studio-panel-head">
          <span className="studio-hint">Fragments, bullets, dialogue notes, loose ideas — anything goes.</span>
          <button type="button" className="studio-link" onClick={() => analyze()}>Analyse chapter instead</button>
        </div>
        <Field label="Your rough notes">
          <textarea aria-label="Rough notes" rows={10} value={rough} onChange={event => setRough(event.target.value)} placeholder={'- Mira at the harbour wall, late tide\n- Ivo said he would come, but he fears the water\n- they argue, she takes the boat keys'} />
        </Field>
        <div className="studio-run">
          <Button icon={busy === 'analyze' ? LoaderCircle : Sparkles} onClick={() => analyze()} loading={busy === 'analyze'} disabled={!rough.trim()}>Analyse</Button>
          {analysis && <span className="studio-hint">{analysis.stats.words} words · {analysis.stats.sentences} sentences · {analysis.stats.dialogueLines} quoted lines</span>}
        </div>
        {error && <p className="studio-error" role="alert">{error}</p>}
      </section>

      {analysis && (
        <section className="studio-analysis" aria-label="Analysis results">
          <div className="studio-analysis-grid">
            <article><h3>Characters</h3>{analysis.characters.length ? <ul>{analysis.characters.map(character => <li key={character.name}><strong>{character.name}</strong>{character.known ? ' · in the bible' : ' · inferred'}{character.role ? <small>{character.role}</small> : null}</li>)}</ul> : <p className="studio-empty">None detected.</p>}</article>
            <article><h3>Locations</h3>{analysis.locations.length ? <ul>{analysis.locations.map(place => <li key={place.name}>{place.name}</li>)}</ul> : <p className="studio-empty">None detected.</p>}</article>
            <article><h3>Events</h3>{analysis.events.length ? <ul>{analysis.events.map(event => <li key={event.index}>{event.text}</li>)}</ul> : <p className="studio-empty">Nothing happens yet.</p>}</article>
            <article><h3>Conflict</h3>{analysis.conflict.length ? <ul>{analysis.conflict.map(item => <li key={item.index}><em>{item.signal}</em> — {item.text}</li>)}</ul> : <p className="studio-empty">No friction detected.</p>}</article>
            <article><h3>Emotions</h3>{analysis.emotions.length ? <ul>{analysis.emotions.map(item => <li key={item.emotion}><strong>{item.emotion}</strong><small>{item.evidence}</small></li>)}</ul> : <p className="studio-empty">None detected.</p>}</article>
            <article><h3>Progression</h3>{analysis.progression.length ? <ol>{analysis.progression.map(stage => <li key={stage.stage}><strong>{stage.stage}</strong><small>{stage.beats[stage.beats.length - 1]}</small></li>)}</ol> : <p className="studio-empty">No movement yet.</p>}</article>
          </div>
          <article className="studio-gaps">
            <h3>Missing details</h3>
            {analysis.missing.length ? (
              <ul>{analysis.missing.map(gap => <li key={gap.kind}><strong>{gap.kind}</strong><span>{gap.detail}</span><small>{gap.hint}</small></li>)}</ul>
            ) : <p className="studio-empty">Nothing obvious missing — read it aloud before you trust that.</p>}
          </article>

          <div className="studio-transform">
            <Field label="Transformation instruction (optional)">
              <input value={instruction} onChange={event => setInstruction(event.target.value)} placeholder="e.g. keep it intimate third person, no new events" />
            </Field>
            <div className="studio-run">
              <Button icon={busy === 'transform' ? LoaderCircle : Sparkles} onClick={transform} loading={busy === 'transform'} disabled={!providerConfigured || busy === 'transform'}>Transform into polished prose</Button>
              {busy === 'transform' && <Button icon={CircleStop} onClick={() => controller?.abort()}>Cancel</Button>}
              {!providerConfigured && <span className="studio-note">Transformation needs a provider. The analysis above is offline and always available.</span>}
            </div>
            {(output || busy === 'transform') && (
              <div className="studio-compare-grid">
                <article className="studio-compare-pane"><h3>Rough material</h3><div className="studio-compare-body" tabIndex={0}>{rough.slice(0, 4000)}</div></article>
                <article className="studio-compare-pane ai"><h3>Polished prose</h3><div className="studio-compare-body" aria-live="polite" tabIndex={0}>{output || '…'}</div></article>
              </div>
            )}
            {output && (
              <div className="studio-accept-actions">
                <Button icon={Check} onClick={accept}>Add to chapter</Button>
                <Button icon={X} onClick={() => setOutput('')}>Discard</Button>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
