import { useEffect, useState } from 'react';
import { CheckCircle2, Cpu, LoaderCircle, PlugZap, Save, XCircle } from 'lucide-react';
import { studioApi, type AiRuntime } from '../modules/writer/studio';
import { Badge, Button, Field } from '../ui';
import { useApp } from '../context';

/**
 * AI settings: which provider is in use, which models it serves, the model and
 * temperature saved for this account, and a real connection test. Everything is
 * optional — the studio keeps working with no provider at all.
 */
export default function SettingsPanel() {
  const { toast } = useApp();
  const [runtime, setRuntime] = useState<AiRuntime | null>(null);
  const [model, setModel] = useState('');
  const [temperature, setTemperature] = useState(0.75);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; detail: string } | null>(null);

  const load = () => studioApi.runtime().then(result => {
    setRuntime(result);
    setModel(result.config.model);
    setTemperature(result.config.temperature);
  }).catch(() => setRuntime(null));
  useEffect(() => { void load(); }, []);

  const save = async () => {
    setSaving(true);
    try {
      const result = await studioApi.saveRuntime({ model, temperature });
      setRuntime(current => current ? { ...current, config: result.config } : current);
      toast('AI preferences saved.');
    } catch (error: any) { toast(error.message, 'error'); } finally { setSaving(false); }
  };

  const test = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await studioApi.testRuntime();
      const text = result.text;
      setTestResult({ ok: Boolean(text?.ok), detail: text?.ok ? `${text.provider} answered in ${text.latencyMs ?? '—'} ms · ${(text.models || []).length} model(s) available` : `${text?.provider || 'provider'} did not answer.` });
    } catch (error: any) {
      setTestResult({ ok: false, detail: error.message });
    } finally { setTesting(false); }
  };

  if (!runtime) return <div className="studio-panel-card"><LoaderCircle className="spin" size={18} />Loading AI settings…</div>;
  const provider = runtime.provider.text;

  return (
    <div className="studio-settings">
      <section className="studio-panel-card">
        <div className="studio-panel-head">
          <h2><Cpu size={16} />AI provider</h2>
          <Badge tone={runtime.configured ? 'teal' : 'amber'}>{runtime.configured ? 'configured' : 'not configured'}</Badge>
        </div>
        <dl className="studio-provider">
          <div><dt>Provider</dt><dd>{provider.provider}</dd></div>
          <div><dt>Server model</dt><dd>{provider.model || '—'}</dd></div>
          <div><dt>Status</dt><dd>{provider.configured ? <><CheckCircle2 size={14} /> ready</> : <><XCircle size={14} /> manual writing only</>}</dd></div>
        </dl>
        {!runtime.configured && (
          <p className="studio-note">
            AI is optional. To enable the writing tools, set <code>INKVERSE_TEXT_PROVIDER=ollama</code> with <code>OLLAMA_BASE_URL</code>/<code>OLLAMA_MODEL</code>,
            or an OpenAI-compatible endpoint with <code>OPENAI_BASE_URL</code>/<code>OPENAI_API_KEY</code>, then restart the server.
          </p>
        )}

        <div className="studio-settings-grid">
          <Field label="Model" hint={runtime.modelError ? `Could not list models: ${runtime.modelError}` : 'Listed from your provider; leave empty to use the server default.'}>
            {runtime.models.length ? (
              <select value={model} onChange={event => setModel(event.target.value)}>
                <option value="">Server default ({provider.model || 'unset'})</option>
                {runtime.models.map(name => <option key={name} value={name}>{name}</option>)}
              </select>
            ) : (
              <input value={model} onChange={event => setModel(event.target.value)} placeholder={provider.model || 'e.g. llama3.1'} />
            )}
          </Field>
          <Field label={`Temperature — ${temperature.toFixed(2)}`} hint="0 is literal, 1.5 is adventurous.">
            <input type="range" min={0} max={1.5} step={0.05} value={temperature} onChange={event => setTemperature(Number(event.target.value))} />
          </Field>
        </div>
        <div className="studio-structure-actions">
          <Button icon={Save} onClick={save} loading={saving}>Save AI preferences</Button>
          <Button icon={testing ? LoaderCircle : PlugZap} onClick={test} loading={testing}>Test connection</Button>
          {testResult && <span className={`studio-note ${testResult.ok ? 'ok' : 'bad'}`}>{testResult.detail}</span>}
        </div>
      </section>

      <section className="studio-panel-card">
        <div className="studio-panel-head"><h2>Tools available</h2><span className="studio-hint">{runtime.tools.length} tools · every one streams and can be cancelled</span></div>
        <ul className="studio-tool-list">
          {runtime.tools.map(tool => <li key={tool.id}><strong>{tool.label}</strong><small>{tool.hint}</small><Badge tone="neutral">{tool.mode}</Badge></li>)}
        </ul>
      </section>
    </div>
  );
}
