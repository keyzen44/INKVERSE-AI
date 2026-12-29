import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight, BookMarked, Bookmark, Brain, Check, ChevronRight, CircleHelp, Copy, Download,
  EyeOff, GitBranch, ImagePlus, KeyRound, LoaderCircle, MessageCircle, Plus, RefreshCw, Send,
  ShieldCheck, Sparkles, Trash2, Upload, Users, Waypoints,
} from 'lucide-react';
import { useApp } from './context';
import { api } from './api';
import { Avatar, Badge, Button, EmptyState, Field, PageHeading } from './ui';
import { characterLabApi, KNOWLEDGE_STATES, type GraphEdge, type LabPayload, type VaultSecret, type VaultPayload } from './modules/writer/characterLab';
import './characterlab.css';

const MODES = ['In Character', 'Character Interview', 'Psychological Exploration', 'Relationship Simulation', 'Alternative Timeline'];

const TABS = [
  { id: 'identity', label: 'Identity', icon: Users },
  { id: 'psychology', label: 'Psychology', icon: Brain },
  { id: 'vault', label: 'Secret vault', icon: KeyRound },
  { id: 'simulate', label: 'Simulate', icon: MessageCircle },
  { id: 'relationships', label: 'Relationships', icon: Waypoints },
  { id: 'visual', label: 'Visual identity', icon: ImagePlus },
] as const;
type TabId = typeof TABS[number]['id'];
type Notify = (message: string, type?: 'success' | 'error' | 'info') => void;

const KIND_TONE: Record<string, string> = {
  family: 'teal', friendship: 'blue', rivalry: 'red', romantic: 'purple',
  alliance: 'teal', betrayal: 'red', secret: 'amber',
};

const KIND_COLOR: Record<string, string> = {
  family: 'var(--teal)', friendship: 'var(--blue)', rivalry: 'var(--red)', romantic: 'var(--purple)',
  alliance: 'var(--teal)', betrayal: 'var(--red)', secret: 'var(--amber)',
};

const PROMPTS = ['What do you want most?', 'What are you afraid to admit?', 'Who do you trust, and why?', 'What would you do if your best friend betrayed you?'];
const SIMULATION_MODES = [
  { id: 'auto', label: 'Auto' },
  { id: 'local', label: 'Offline reasoning' },
  { id: 'ai', label: 'AI model' },
];

const emptySecret = (kind: string) => ({
  title: '', kind, description: '', revealConditions: '', revealChapter: 1,
  revealedChapter: '', storyEvents: [] as string[], knowledge: {} as Record<string, string>,
});

export default function CharacterLabPage() {
  const { story, refresh, toast, openModal } = useApp();
  const characters = story.data.entities.filter(entity => entity.type === 'Character');
  const [characterId, setCharacterId] = useState(() => sessionStorage.getItem('inkverse.labCharacter') || '');
  const character = characters.find(item => item.id === characterId) || characters[0];
  const [tab, setTab] = useState<TabId>('identity');
  const [lab, setLab] = useState<LabPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (!character && characters.length) setCharacterId(characters[0].id);
  }, [character, characters]);
  useEffect(() => { if (character) sessionStorage.setItem('inkverse.labCharacter', character.id); }, [character]);

  const loadLab = useCallback(async () => {
    if (!character) { setLab(null); return; }
    setLoading(true);
    try { setLab(await characterLabApi.lab(story.id, character.id, story.branchId)); }
    catch (error: any) { toast(error.message, 'error'); setLab(null); }
    finally { setLoading(false); }
  }, [character?.id, story.id, story.branchId]);

  useEffect(() => { void loadLab(); }, [loadLab]);

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = TABS.findIndex(item => item.id === tab);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1
      : (index + (event.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length;
    setTab(TABS[next].id);
    tabRefs.current[TABS[next].id]?.focus();
  };

  if (!characters.length) {
    return <>
      <PageHeading eyebrow="CHARACTER LAB" title="Character lab" description="Build a person, then keep every private truth about them straight." />
      <EmptyState icon={Users} title="No characters yet" description="Create a character to unlock the identity, psychology, vault, simulation and relationship tools." action={<Button icon={Plus} onClick={() => openModal('entity', { type: 'Character' })}>Add character</Button>} />
    </>;
  }

  // The active tab can be waiting on `loadLab()`; keep a hidden aria-controls
  // target for it too, not only for the inactive tabs.
  const activePanelReady = Boolean(character && (lab || tab === 'vault' || tab === 'relationships'));

  return <>
    <PageHeading
      eyebrow="CHARACTER LAB"
      title="Character lab"
      description="Identity, psychology, private truths, simulation and the relationships that change as the story moves."
      action={<Badge tone="amber"><EyeOff size={13} /> Vault is author-only</Badge>}
    />
    <div className="cl-layout">
      <aside className="card cl-rail" aria-label="Characters">
        <div className="cl-rail-head"><h2>Characters</h2><Button icon={Plus} onClick={() => openModal('entity', { type: 'Character' })} aria-label="Add character to lab">Add</Button></div>
        <div className="cl-rail-list">
          {characters.map(item => (
            <button key={item.id} type="button" className={`cl-character ${character?.id === item.id ? 'active' : ''}`} aria-pressed={character?.id === item.id} onClick={() => setCharacterId(item.id)}>
              <Avatar entity={item} size={36} />
              <span><strong>{item.name}</strong><small>{item.role || 'Character'}</small></span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          ))}
        </div>
        {lab && <dl className="cl-rail-stats">
          <div><dt>Vault entries</dt><dd>{lab.summary.vaultSecrets}</dd></div>
          <div><dt>Connections</dt><dd>{lab.summary.relationships}</dd></div>
          <div><dt>Simulations</dt><dd>{lab.summary.simulations}</dd></div>
        </dl>}
      </aside>

      <section className="cl-main">
        <div className="cl-tabs" role="tablist" aria-label="Character lab sections" onKeyDown={onTabKeyDown}>
          {TABS.map(item => (
            <button
              key={item.id}
              ref={node => { tabRefs.current[item.id] = node; }}
              role="tab"
              type="button"
              id={`cl-tab-${item.id}`}
              aria-selected={tab === item.id}
              aria-controls={`cl-panel-${item.id}`}
              tabIndex={tab === item.id ? 0 : -1}
              className={`cl-tab ${tab === item.id ? 'active' : ''}`}
              onClick={() => setTab(item.id)}
            >
              <item.icon size={15} aria-hidden="true" />{item.label}
            </button>
          ))}
        </div>

        {/* Keep every tab's aria-controls target in the DOM while its panel is inactive. */}
        {TABS.filter(item => item.id !== tab || !activePanelReady).map(item => <div key={item.id} id={`cl-panel-${item.id}`} hidden />)}

        {loading && !lab && <div className="card cl-loading"><LoaderCircle size={18} className="spin" aria-hidden="true" />Loading {character?.name}…</div>}

        {tab === 'identity' && lab && character && <IdentityPanel key={`identity-${character.id}`} lab={lab} story={story} characterId={character.id} toast={toast} onSaved={loadLab} />}
        {tab === 'psychology' && lab && character && <PsychologyPanel key={`psych-${character.id}`} lab={lab} story={story} characterId={character.id} toast={toast} onSaved={loadLab} />}
        {tab === 'vault' && character && <VaultPanel key={`vault-${character.id}`} story={story} characterId={character.id} toast={toast} onChanged={loadLab} />}
        {tab === 'simulate' && lab && character && <SimulatePanel key={`sim-${character.id}`} lab={lab} story={story} character={character} refresh={refresh} toast={toast} onSaved={loadLab} />}
        {tab === 'relationships' && character && <RelationshipsPanel key={`graph-${character.id}`} story={story} characterId={character.id} toast={toast} />}
        {tab === 'visual' && lab && character && <VisualPanel key={`visual-${character.id}`} lab={lab} story={story} characterId={character.id} toast={toast} onSaved={loadLab} refresh={refresh} />}
      </section>
    </div>
  </>;
}

/* ------------------------------------------------------------- identity */

function IdentityPanel({ lab, story, characterId, toast, onSaved }: { lab: LabPayload; story: any; characterId: string; toast: Notify; onSaved: () => Promise<void> }) {
  const [form, setForm] = useState<Record<string, string>>(() => ({ ...lab.identity }));
  const [saving, setSaving] = useState(false);
  const dirty = useMemo(() => Object.keys(form).some(key => (form[key] || '') !== ((lab.identity as any)[key] || '')), [form, lab.identity]);
  const save = async () => {
    setSaving(true);
    try {
      await characterLabApi.saveIdentity(story.id, characterId, { ...form, name: form.name, role: form.role || '' } as any, story.branchId);
      toast('Character identity saved.');
      await onSaved();
    } catch (error: any) { toast(error.message, 'error'); } finally { setSaving(false); }
  };
  return (
    <div className="card cl-panel" role="tabpanel" id="cl-panel-identity" aria-labelledby="cl-tab-identity">
      <div className="cl-panel-head">
        <div><h2>Identity</h2><p>Sixteen fields plus the name. Everything here is canon the story can rely on.</p></div>
        <div className="cl-panel-actions">
          <span className={`cl-save-state ${dirty ? 'dirty' : ''}`}>{dirty ? 'Unsaved changes' : 'Saved'}</span>
          <Button icon={Check} variant="primary" loading={saving} onClick={save} disabled={!dirty}>Save identity</Button>
        </div>
      </div>
      <div className="cl-form-grid">
        <Field label="Character name"><input value={form.name || ''} onChange={event => setForm({ ...form, name: event.target.value })} aria-label="Character name" /></Field>
        <Field label="Story role"><input value={form.role || ''} onChange={event => setForm({ ...form, role: event.target.value })} aria-label="Story role" placeholder="Protagonist, antagonist, mentor…" /></Field>
      </div>
      <div className="cl-form-grid">
        {lab.identityFields.map(field => (
          <Field key={field.key} label={field.label} hint={field.hint}>
            {field.multiline
              ? <textarea rows={3} value={form[field.key] || ''} onChange={event => setForm({ ...form, [field.key]: event.target.value })} aria-label={field.label} />
              : <input value={form[field.key] || ''} onChange={event => setForm({ ...form, [field.key]: event.target.value })} aria-label={field.label} />}
          </Field>
        ))}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------- psychology */

function PsychologyPanel({ lab, story, characterId, toast, onSaved }: { lab: LabPayload; story: any; characterId: string; toast: Notify; onSaved: () => Promise<void> }) {
  const [form, setForm] = useState<Record<string, string>>(() => ({ ...lab.psychology }));
  const [mode, setMode] = useState<'auto' | 'local' | 'ai'>('auto');
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const dirty = useMemo(() => Object.keys(form).some(key => (form[key] || '') !== (lab.psychology[key] || '')), [form, lab.psychology]);
  const generate = async () => {
    setGenerating(true);
    try {
      const result = await characterLabApi.generatePsychology(story.id, characterId, mode, story.branchId);
      setForm(result.psychology);
      toast(`Psychological profile generated (${result.mode === 'ai' ? `AI · ${result.provider}` : 'offline reasoning'}). Edit anything you disagree with.`);
      await onSaved();
    } catch (error: any) { toast(error.message, 'error'); } finally { setGenerating(false); }
  };
  const save = async () => {
    setSaving(true);
    try {
      await characterLabApi.savePsychology(story.id, characterId, form, story.branchId);
      toast('Psychological profile saved.');
      await onSaved();
    } catch (error: any) { toast(error.message, 'error'); } finally { setSaving(false); }
  };
  return (
    <div className="card cl-panel" role="tabpanel" id="cl-panel-psychology" aria-labelledby="cl-tab-psychology">
      <div className="cl-panel-head">
        <div><h2>Psychological profile</h2><p>Generated from the identity above — then fully editable. Generation saves the draft.</p></div>
        <div className="cl-panel-actions">
          <label className="cl-inline-field">Generate with
            <select value={mode} onChange={event => setMode(event.target.value as any)} aria-label="Psychology generation mode">
              {SIMULATION_MODES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <Button icon={Sparkles} onClick={generate} loading={generating}>Generate profile</Button>
          <Button icon={Check} variant="primary" onClick={save} loading={saving} disabled={!dirty}>Save profile</Button>
        </div>
      </div>
      <p className="cl-note"><ShieldCheck size={14} aria-hidden="true" /> Offline reasoning works with no model configured. With a provider, the AI draft still lands in these editable fields.</p>
      <div className="cl-psych-grid">
        {lab.psychologyFields.map(field => (
          <Field key={field.key} label={field.label}>
            <textarea rows={field.key === 'personalityAnalysis' ? 4 : 3} value={form[field.key] || ''} onChange={event => setForm({ ...form, [field.key]: event.target.value })} aria-label={field.label} placeholder="Generate a profile, or write it yourself." />
          </Field>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- vault */

function VaultPanel({ story, characterId, toast, onChanged }: { story: any; characterId: string; toast: Notify; onChanged: () => Promise<void> }) {
  const [vault, setVault] = useState<VaultPayload | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState(() => emptySecret('Unrevealed information'));
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await characterLabApi.vault(story.id, story.branchId);
      setVault(result);
      setSelectedId(current => current && result.secrets.some(secret => secret.id === current) ? current : (result.secrets[0]?.id || ''));
      return result;
    } catch (error: any) { toast(error.message, 'error'); return null; }
  }, [story.id, story.branchId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const secret = vault?.secrets.find(item => item.id === selectedId);
    if (!secret) { setDraft(emptySecret('Unrevealed information')); setCreating(vault ? !vault.secrets.length : false); return; }
    setCreating(false);
    setDraft({
      title: secret.title, kind: secret.kind, description: secret.description,
      revealConditions: secret.revealConditions, revealChapter: secret.revealChapter || 1,
      revealedChapter: secret.revealedChapter ? String(secret.revealedChapter) : '',
      storyEvents: secret.storyEvents, knowledge: { ...secret.knowledge },
    });
  }, [selectedId, vault]);

  const save = async () => {
    if (!draft.title.trim()) { toast('Give this secret a title.', 'error'); return; }
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        title: draft.title, kind: draft.kind, description: draft.description,
        revealConditions: draft.revealConditions, revealChapter: Number(draft.revealChapter) || 1,
        storyEvents: draft.storyEvents, knowledge: draft.knowledge,
      };
      if (draft.revealedChapter) payload.revealedChapter = Number(draft.revealedChapter);
      if (creating) {
        const result = await characterLabApi.createSecret(story.id, payload, story.branchId);
        toast('Secret added to the vault. Only you can read it.');
        setSelectedId(result.secret.id);
        setCreating(false);
      } else {
        await characterLabApi.updateSecret(story.id, selectedId, payload, story.branchId);
        toast('Vault secret saved.');
      }
      await load();
      await onChanged();
    } catch (error: any) { toast(error.message, 'error'); } finally { setSaving(false); }
  };

  const remove = async () => {
    if (!selectedId) return;
    if (!window.confirm('Delete this vault secret? This cannot be undone.')) return;
    setDeleting(true);
    try {
      await characterLabApi.deleteSecret(story.id, selectedId, story.branchId);
      toast('Secret deleted.', 'info');
      setSelectedId('');
      await load();
      await onChanged();
    } catch (error: any) { toast(error.message, 'error'); } finally { setDeleting(false); }
  };

  const setKnowledge = (id: string, state: string) => setDraft(current => ({ ...current, knowledge: { ...current.knowledge, [id]: state } }));
  const selected = vault?.secrets.find(item => item.id === selectedId) || null;

  return (
    <div className="cl-vault" role="tabpanel" id="cl-panel-vault" aria-labelledby="cl-tab-vault">
      <aside className="card cl-vault-list" aria-label="Vault secrets">
        <div className="cl-panel-head compact">
          <div><h2>Secret vault</h2><p>{vault ? `${vault.stats.total} secrets · ${vault.stats.hidden} hidden · ${vault.stats.revealed} revealed` : 'Loading…'}</p></div>
          <Button icon={Plus} onClick={() => { setCreating(true); setSelectedId(''); setDraft(emptySecret(vault?.kinds[0] || 'Unrevealed information')); }}>New secret</Button>
        </div>
        {!vault ? <p className="cl-note"><LoaderCircle size={14} className="spin" aria-hidden="true" /> Loading the vault…</p>
          : !vault.secrets.length && !creating ? <p className="cl-empty">The vault is empty. Add the first truth your readers cannot see yet.</p>
            : <ul className="cl-secret-list">
              {vault.secrets.map(secret => (
                <li key={secret.id}>
                  <button type="button" className={`cl-secret ${secret.id === selectedId && !creating ? 'active' : ''}`} aria-pressed={secret.id === selectedId && !creating}
                    onClick={() => { setSelectedId(secret.id); setCreating(false); }}>
                    <span className="cl-secret-title">{secret.title}</span>
                    <span className="cl-secret-meta"><Badge tone={KIND_TONE[secret.kind] || 'neutral'}>{secret.kind}</Badge>{secret.revealed ? <small>Revealed in {secret.revealedChapter || secret.revealChapter}</small> : <small>Hidden until {secret.revealChapter || '—'}</small>}</span>
                  </button>
                </li>
              ))}
            </ul>}
      </aside>

      <section className="card cl-vault-editor">
        <div className="cl-panel-head">
          <div><h2>{creating ? 'New vault secret' : selected ? 'Edit secret' : 'Vault secret'}</h2><p>Author-only. Never published to readers, exports of public chapters, or reader APIs.</p></div>
          <div className="cl-panel-actions">
            {!creating && selected && <Button icon={Trash2} variant="danger" onClick={remove} loading={deleting}>Delete secret</Button>}
            <Button icon={Check} variant="primary" onClick={save} loading={saving} disabled={!draft.title.trim()}>{creating ? 'Add to vault' : 'Save secret'}</Button>
          </div>
        </div>
        {!creating && !selected ? <p className="cl-empty">Select a secret, or create one.</p> : <>
          <div className="cl-form-grid">
            <Field label="Secret title"><input value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} aria-label="Secret title" /></Field>
            <Field label="Secret type">
              <select value={draft.kind} onChange={event => setDraft({ ...draft, kind: event.target.value })} aria-label="Secret type">
                {(vault?.kinds || []).map(kind => <option key={kind} value={kind}>{kind}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Description"><textarea rows={4} value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} aria-label="Secret description" /></Field>
          <div className="cl-form-grid">
            <Field label="Reveal conditions" hint="What must happen on the page for this to surface."><textarea rows={3} value={draft.revealConditions} onChange={event => setDraft({ ...draft, revealConditions: event.target.value })} aria-label="Reveal conditions" /></Field>
            <div className="cl-form-stack">
              <Field label="Reveal chapter (planned)"><input type="number" min={1} value={draft.revealChapter} onChange={event => setDraft({ ...draft, revealChapter: Number(event.target.value) })} aria-label="Reveal chapter" /></Field>
              <Field label="Revealed in chapter (actual)" hint="Set once the chapter is written."><input type="number" min={1} value={draft.revealedChapter} onChange={event => setDraft({ ...draft, revealedChapter: event.target.value })} aria-label="Revealed chapter" placeholder="Not yet revealed" /></Field>
            </div>
          </div>
          <Field label="Related story events" hint="Link the timeline beats this secret depends on.">
            <div className="cl-checks">
              {(vault?.events || []).map(event => (
                <label key={event.id} className="cl-check">
                  <input type="checkbox" checked={draft.storyEvents.includes(event.id)}
                    onChange={() => setDraft(current => ({ ...current, storyEvents: current.storyEvents.includes(event.id) ? current.storyEvents.filter(id => id !== event.id) : [...current.storyEvents, event.id] }))} />
                  <span>{event.title}<small>Chapter {event.chapter}</small></span>
                </label>
              ))}
              {!vault?.events.length && <p className="cl-hint">No timeline events yet.</p>}
            </div>
          </Field>
          <div className="cl-knowledge">
            <h3>Who knows</h3>
            <p className="cl-hint">Knowers, suspects and unaware characters are derived from this matrix.</p>
            <div className="cl-knowledge-grid">
              {(vault?.characters || []).map(person => (
                <div key={person.id} className="cl-knowledge-row">
                  <span><Avatar entity={person as any} size={26} />{person.name}{person.id === characterId ? ' (this character)' : ''}</span>
                  <select value={draft.knowledge[person.id] || 'Does not know'} onChange={event => setKnowledge(person.id, event.target.value)} aria-label={`What ${person.name} knows`}>
                    {KNOWLEDGE_STATES.map(state => <option key={state} value={state}>{state}</option>)}
                  </select>
                </div>
              ))}
            </div>
            {selected && <div className="cl-vault-summary">
              <Badge tone="teal">Knows: {selected.knowers.map(item => item.name).join(', ') || 'nobody'}</Badge>
              <Badge tone="amber">Suspects: {selected.suspects.map(item => item.name).join(', ') || 'nobody'}</Badge>
              <Badge tone="neutral">Unaware: {selected.unaware.map(item => item.name).join(', ') || 'nobody'}</Badge>
            </div>}
          </div>
        </>}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------ simulate */

function SimulatePanel({ lab, story, character, refresh, toast, onSaved }: { lab: LabPayload; story: any; character: any; refresh: () => Promise<void>; toast: Notify; onSaved: () => Promise<void> }) {
  const [question, setQuestion] = useState('');
  const [mode, setMode] = useState<'auto' | 'local' | 'ai'>('auto');
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState(lab.simulations[0] || null);
  const [history, setHistory] = useState(lab.simulations);
  const [chatMode, setChatMode] = useState(MODES[0]);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const messages = story.data.chats[character.id] || [];

  const ask = async (text = question) => {
    if (!text.trim()) return;
    setAsking(true);
    try {
      const answer = await characterLabApi.simulate(story.id, character.id, text.trim(), mode, story.branchId);
      setResult(answer.simulation);
      setHistory(answer.history);
      toast('Prediction ready. Nothing was written to the manuscript.');
      await onSaved();
    } catch (error: any) { toast(error.message, 'error'); } finally { setAsking(false); }
  };

  const send = async (text = message) => {
    if (!text.trim()) return;
    setSending(true);
    setMessage('');
    try {
      await api(`/novels/${story.id}/chat`, { method: 'POST', body: JSON.stringify({ characterId: character.id, message: text, mode: chatMode, branchId: story.branchId }) });
      await refresh();
    } catch (error: any) { toast(error.message, 'error'); setMessage(text); } finally { setSending(false); }
  };

  const saveChat = async (id: string, kind: 'notes' | 'canon') => {
    try {
      await api(`/novels/${story.id}/chat/${id}/${kind}`, { method: 'POST', body: JSON.stringify({ characterId: character.id, branchId: story.branchId }) });
      toast(kind === 'notes' ? 'Saved to character notes.' : 'Added to canonical story memory.');
      await refresh();
    } catch (error: any) { toast(error.message, 'error'); }
  };

  return (
    <div className="cl-simulate" role="tabpanel" id="cl-panel-simulate" aria-labelledby="cl-tab-simulate">
      <section className="card cl-panel">
        <div className="cl-panel-head">
          <div><h2>Character simulation</h2><p>Ask what {character.name.split(' ')[0]} would do. Answers are predictions from established material, never canon.</p></div>
          <label className="cl-inline-field">Reason with
            <select value={mode} onChange={event => setMode(event.target.value as any)} aria-label="Simulation mode">
              {SIMULATION_MODES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
        </div>
        <Field label="Character question"><textarea rows={3} value={question} onChange={event => setQuestion(event.target.value)} aria-label="Character question" placeholder="What would this character do if their best friend betrayed them?" /></Field>
        <div className="cl-chip-row">
          {PROMPTS.map(prompt => <button key={prompt} type="button" className="cl-chip" onClick={() => { setQuestion(prompt); void ask(prompt); }} disabled={asking}>{prompt}<ArrowRight size={12} aria-hidden="true" /></button>)}
        </div>
        <div className="cl-panel-actions">
          <Button icon={Sparkles} variant="primary" onClick={() => ask()} loading={asking} disabled={!question.trim()}>Ask what {character.name.split(' ')[0]} would do</Button>
        </div>
        {result ? <article className="cl-answer" aria-live="polite">
          <header><h3>{result.question}</h3><Badge tone={result.mode === 'ai' ? 'purple' : 'teal'}>{result.mode === 'ai' ? `AI · ${result.provider}` : 'Offline reasoning'}</Badge></header>
          <div className="cl-answer-body">{result.answer.split('\n\n').map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div>
          {result.reasoning.length > 0 && <><h4>Why this reading</h4><ul className="cl-reasoning">{result.reasoning.map(item => <li key={item}>{item}</li>)}</ul></>}
          {result.grounding.length > 0 && <><h4>Grounded in</h4><ul className="cl-grounding">{result.grounding.map(item => <li key={item.label}><strong>{item.label}</strong><span>{item.value}</span></li>)}</ul></>}
        </article> : <p className="cl-empty">No prediction yet. Ask a question above, or try a prompt.</p>}
        {history.length > 0 && <div className="cl-history">
          <h3>Earlier questions</h3>
          <ul>{history.slice(0, 8).map(item => <li key={item.id}><button type="button" onClick={() => { setResult(item); setQuestion(item.question); }}>{item.question}<small>{new Date(item.created).toLocaleString()} · {item.mode === 'ai' ? 'AI' : 'offline'}</small></button></li>)}</ul>
        </div>}
      </section>

      <section className="card cl-panel">
        <div className="cl-panel-head">
          <div><h2>In-character interview</h2><p>Speak as {character.name.split(' ')[0]}, grounded in psychology and what they actually know. Exploratory until you make it canon.</p></div>
          <Badge tone="purple"><Sparkles size={13} /> Exploratory</Badge>
        </div>
        <div className="cl-modes" role="group" aria-label="Interview mode">
          {MODES.map(item => <button key={item} type="button" className={chatMode === item ? 'active' : ''} aria-pressed={chatMode === item} onClick={() => setChatMode(item)}>{item}</button>)}
        </div>
        <div className="cl-chat" role="log" aria-label="Character conversation" aria-live="polite">
          {!messages.length && <div className="cl-chat-empty">
            <p>What would you like to ask {character.name.split(' ')[0]}?</p>
            <div className="cl-prompts">{PROMPTS.slice(0, 3).map(prompt => <button key={prompt} type="button" disabled={sending} onClick={() => send(prompt)}>{prompt}<ArrowRight size={12} aria-hidden="true" /></button>)}</div>
          </div>}
          {messages.map((item: any) => (
            <div key={item.id} className={`cl-message ${item.role}`}>
              <div className="cl-message-head"><strong>{item.role === 'character' ? character.name : 'You'}</strong>{item.mode && <Badge tone="neutral">{item.mode}</Badge>}</div>
              <p>{item.text}</p>
              {item.role === 'character' && <div className="cl-message-actions">
                <button type="button" disabled={item.saved} onClick={() => saveChat(item.id, 'notes')}><Bookmark size={12} aria-hidden="true" />{item.saved ? 'Saved to notes' : 'Save to Character Notes'}</button>
                <button type="button" className="canon-action" disabled={item.canon} onClick={() => saveChat(item.id, 'canon')}><Check size={12} aria-hidden="true" />{item.canon ? 'Made canon' : 'Make Canon'}</button>
              </div>}
            </div>
          ))}
          {sending && <div className="cl-typing"><span /><span /><span /><small>{character.name.split(' ')[0]} is thinking…</small></div>}
        </div>
        <div className="cl-chat-input">
          <textarea rows={2} aria-label="Message character" placeholder={`Ask ${character.name.split(' ')[0]} anything…`} value={message} onChange={event => setMessage(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }} />
          <button type="button" className="cl-send" aria-label="Send message" disabled={sending || !message.trim()} onClick={() => send()}><Send size={16} aria-hidden="true" /></button>
        </div>
        <p className="cl-note"><ShieldCheck size={14} aria-hidden="true" /> Conversations stay exploratory until you choose to make them canon.</p>
      </section>
    </div>
  );
}

/* --------------------------------------------------------- relationships */

function RelationshipsPanel({ story, characterId, toast }: { story: any; characterId: string; toast: Notify }) {
  const [graph, setGraph] = useState<Awaited<ReturnType<typeof characterLabApi.graph>> | null>(null);
  const [chapter, setChapter] = useState<number | ''>('');
  const [selectedEdge, setSelectedEdge] = useState<GraphEdge | null>(null);
  const [focus, setFocus] = useState('');
  const [evolve, setEvolve] = useState({ chapter: 1, kind: 'betrayal', label: '', note: '' });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try { setGraph(await characterLabApi.graph(story.id, chapter === '' ? null : Number(chapter), story.branchId)); }
    catch (error: any) { toast(error.message, 'error'); }
  }, [story.id, story.branchId, chapter]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!selectedEdge) return;
    setEvolve({ chapter: graph?.chapters.at(-1) || 1, kind: selectedEdge.kind, label: selectedEdge.label, note: '' });
  }, [selectedEdge?.id, graph?.chapters.length]);

  const positions = useMemo(() => {
    const nodes = graph?.nodes || [];
    const radius = nodes.length <= 2 ? 110 : 165;
    return nodes.map((node, index) => {
      const angle = (index / Math.max(1, nodes.length)) * Math.PI * 2 - Math.PI / 2;
      return { ...node, x: 340 + radius * Math.cos(angle), y: 210 + radius * Math.sin(angle) };
    });
  }, [graph?.nodes]);

  const visibleEdges = (graph?.edges || []).filter(edge => !focus || edge.from === focus || edge.to === focus);
  const nameOf = (id: string) => graph?.nodes.find(node => node.id === id)?.name || 'Unknown';

  const downloadFamilyTree = async () => {
    try {
      const value = await api(`/novels/${story.id}/family-tree?branchId=${story.branchId}`);
      const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'family-tree.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('Family tree downloaded.');
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const submitEvolution = async () => {
    if (!selectedEdge) return;
    setSaving(true);
    try {
      await characterLabApi.evolve(story.id, selectedEdge.id, { chapter: Number(evolve.chapter) || 1, kind: evolve.kind, label: evolve.label || selectedEdge.label, note: evolve.note }, story.branchId);
      toast('Relationship updated at that chapter. Earlier chapters keep the old connection.');
      setSelectedEdge(null);
      await load();
    } catch (error: any) { toast(error.message, 'error'); } finally { setSaving(false); }
  };

  return (
    <div className="cl-graph" role="tabpanel" id="cl-panel-relationships" aria-labelledby="cl-tab-relationships">
      <section className="card cl-graph-card">
        <div className="cl-panel-head">
          <div><h2>Relationship graph</h2><p>Family, friendship, rivalry, romance, alliance, betrayal and secret connections — as they stand at a chosen chapter.</p></div>
          <div className="cl-panel-actions">
            <label className="cl-inline-field">At chapter
              <select value={chapter} onChange={event => { setChapter(event.target.value === '' ? '' : Number(event.target.value)); setSelectedEdge(null); }} aria-label="Chapter to view">
                <option value="">Latest</option>
                {(graph?.chapters || []).map(value => <option key={value} value={value}>Chapter {value}</option>)}
              </select>
            </label>
            <Button icon={GitBranch} onClick={downloadFamilyTree}>Family tree</Button>
            <Button icon={RefreshCw} onClick={() => load()}>Refresh</Button>
          </div>
        </div>
        <div className="cl-graph-body">
          {!graph ? <p className="cl-note"><LoaderCircle size={14} className="spin" aria-hidden="true" /> Loading the graph…</p>
            : !graph.nodes.length ? <p className="cl-empty">No characters yet.</p>
              : <svg viewBox="0 0 680 420" role="group" aria-labelledby="cl-graph-title" className="cl-graph-svg">
                <title id="cl-graph-title">Relationship graph for {story.title}</title>
                {visibleEdges.map(edge => {
                  const from = positions.find(node => node.id === edge.from);
                  const to = positions.find(node => node.id === edge.to);
                  if (!from || !to) return null;
                  const active = selectedEdge?.id === edge.id;
                  return <g key={edge.id} role="button" tabIndex={0} aria-label={`${nameOf(edge.from)} — ${nameOf(edge.to)}: ${edge.label} (${edge.kind})`}
                    className={`cl-edge ${active ? 'active' : ''}`} onClick={() => setSelectedEdge(edge)}
                    onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedEdge(edge); } }}>
                    <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke={KIND_COLOR[edge.kind] || 'var(--muted)'} strokeWidth={active ? 4 : 2.2} strokeDasharray={edge.secret ? '7 5' : undefined} />
                    <text x={(from.x + to.x) / 2} y={(from.y + to.y) / 2 - 6} className="cl-edge-label">{edge.label}</text>
                  </g>;
                })}
                {positions.map(node => (
                  <g key={node.id} role="button" tabIndex={0} aria-label={`${node.name}, ${node.role || 'character'}, ${node.connections} connections`}
                    aria-pressed={focus === node.id} className={`cl-node ${focus === node.id ? 'active' : ''} ${node.id === characterId ? 'current' : ''}`}
                    onClick={() => setFocus(current => current === node.id ? '' : node.id)}
                    onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setFocus(current => current === node.id ? '' : node.id); } }}>
                    <circle cx={node.x} cy={node.y} r={30} />
                    <text x={node.x} y={node.y + 4} className="cl-node-initial">{node.name.split(/\s+/).map(part => part[0]).join('').slice(0, 2)}</text>
                    <text x={node.x} y={node.y + 48} className="cl-node-name">{node.name}</text>
                  </g>
                ))}
              </svg>}
          <div className="cl-legend" aria-label="Relationship kinds">
            {(graph?.kinds || []).map(kind => <span key={kind}><i style={{ background: KIND_COLOR[kind] }} aria-hidden="true" />{kind}</span>)}
            <span><i className="dashed" aria-hidden="true" />secret line</span>
          </div>
        </div>
      </section>

      <section className="card cl-panel">
        <div className="cl-panel-head compact"><div><h2>Connections</h2><p>{visibleEdges.length} shown{focus ? ` around ${nameOf(focus)}` : ''}</p></div>{focus && <Button onClick={() => setFocus('')}>Show all</Button>}</div>
        <ul className="cl-edge-list">
          {visibleEdges.map(edge => (
            <li key={edge.id}>
              <button type="button" className={`cl-edge-row ${selectedEdge?.id === edge.id ? 'active' : ''}`} onClick={() => setSelectedEdge(edge)} aria-pressed={selectedEdge?.id === edge.id}>
                <span className="cl-edge-pair"><strong>{nameOf(edge.from)}</strong> → <strong>{nameOf(edge.to)}</strong></span>
                <Badge tone={KIND_TONE[edge.kind] || 'neutral'}>{edge.kind}</Badge>
                <span className="cl-edge-label-text">{edge.label}</span>
                <small>since chapter {edge.sinceChapter || 1}{edge.history.length ? ` · ${edge.history.length} change${edge.history.length === 1 ? '' : 's'}` : ''}</small>
              </button>
            </li>
          ))}
          {!visibleEdges.length && <li className="cl-empty">No connections yet. Add them in Story graph, then evolve them here.</li>}
        </ul>
        {selectedEdge && <div className="cl-evolve">
          <h3>Evolve “{selectedEdge.label}”</h3>
          <p className="cl-hint">Changes apply from the chosen chapter onward. Earlier chapters keep the original connection.</p>
          <div className="cl-form-grid">
            <Field label="From chapter"><input type="number" min={0} value={evolve.chapter} onChange={event => setEvolve({ ...evolve, chapter: Number(event.target.value) })} aria-label="Evolution chapter" /></Field>
            <Field label="New kind">
              <select value={evolve.kind} onChange={event => setEvolve({ ...evolve, kind: event.target.value })} aria-label="Evolution kind">
                {(graph?.kinds || []).map(kind => <option key={kind} value={kind}>{kind}</option>)}
              </select>
            </Field>
          </div>
          <Field label="New label"><input value={evolve.label} onChange={event => setEvolve({ ...evolve, label: event.target.value })} aria-label="Evolution label" /></Field>
          <Field label="What changes"><textarea rows={2} value={evolve.note} onChange={event => setEvolve({ ...evolve, note: event.target.value })} aria-label="Evolution note" placeholder="Sera sells the ledger to the harbour council." /></Field>
          <div className="cl-panel-actions">
            <Button onClick={() => setSelectedEdge(null)}>Cancel</Button>
            <Button icon={GitBranch} variant="primary" onClick={submitEvolution} loading={saving}>Save evolution</Button>
          </div>
          {selectedEdge.history.length > 0 && <ol className="cl-edge-history">
            {selectedEdge.history.map(entry => <li key={`${entry.chapter}-${entry.kind}`}><strong>Chapter {entry.chapter}</strong> — {entry.kind}: {entry.label}{entry.note ? <small>{entry.note}</small> : null}</li>)}
          </ol>}
        </div>}
      </section>
    </div>
  );
}

/* --------------------------------------------------------------- visual */

function VisualPanel({ lab, story, characterId, toast, onSaved, refresh }: { lab: LabPayload; story: any; characterId: string; toast: Notify; onSaved: () => Promise<void>; refresh: () => Promise<void> }) {
  const [form, setForm] = useState(() => ({ ...lab.visual }));
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [prompt, setPrompt] = useState(lab.referencePrompt);
  const [copied, setCopied] = useState(false);
  const dirty = useMemo(() => (lab.visualFields as string[]).some(key => (form as any)[key] !== (lab.visual as any)[key]) || (form.portrait || '') !== (lab.visual.portrait || ''), [form, lab.visual]);

  // Only the editable fields are sent; the read-only timestamp and prompt are
  // derived on the server.
  const payload = (extra: Record<string, string>) => {
    const value: Record<string, string> = { ...extra };
    for (const key of [...(lab.visualFields as string[]), 'portrait']) {
      if (key in (extra as any)) continue;
      const item = (form as any)[key];
      if (typeof item === 'string') value[key] = item;
    }
    return value;
  };
  const save = async (patch?: Record<string, string>) => {
    setSaving(true);
    try {
      const result = await characterLabApi.saveVisual(story.id, characterId, payload(patch || {}) as any, story.branchId);
      setForm({ ...result.visual });
      setPrompt(result.referencePrompt);
      toast('Visual identity saved. Future portraits can reuse the reference.');
      await onSaved();
      await refresh();
    } catch (error: any) { toast(error.message, 'error'); } finally { setSaving(false); }
  };

  const upload = (file?: File | null) => {
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) { toast('Use a PNG, JPEG, WebP or GIF image.', 'error'); return; }
    if (file.size > 2 * 1024 * 1024) { toast('Portrait images must be under 2 MB.', 'error'); return; }
    const reader = new FileReader();
    reader.onload = () => { const value = String(reader.result || ''); setForm(current => ({ ...current, portrait: value })); void save({ portrait: value }); };
    reader.onerror = () => toast('That file could not be read.', 'error');
    reader.readAsDataURL(file);
  };

  const generatePortrait = async () => {
    setGenerating(true);
    try {
      await characterLabApi.portrait(story.id, characterId, story.branchId);
      toast('Portrait generated and attached to this character.');
      await refresh();
      await onSaved();
    } catch (error: any) { toast(error.message, 'error'); } finally { setGenerating(false); }
  };

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      toast('Reference prompt copied. Paste it into any image model for consistent results.');
    } catch { toast('Copy failed — select the prompt text instead.', 'error'); }
  };

  const downloadSheet = async () => {
    try {
      const sheet = await api(`/novels/${story.id}/characters/${characterId}/reference-sheet?branchId=${story.branchId}`);
      const blob = new Blob([JSON.stringify(sheet, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${(lab.identity.name || 'character').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-reference-sheet.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('Reference sheet downloaded. It includes only what this character knows.');
    } catch (error: any) { toast(error.message, 'error'); }
  };

  return (
    <div className="cl-visual" role="tabpanel" id="cl-panel-visual" aria-labelledby="cl-tab-visual">
      <section className="card cl-portrait-card">
        <div className="cl-portrait-frame">
          {form.portrait ? <img src={form.portrait} alt={`Portrait of ${lab.identity.name}`} /> : <Avatar entity={story.data.entities.find((entity: any) => entity.id === characterId)} size={120} />}
        </div>
        <div className="cl-portrait-actions">
          <label className="button cl-upload">
            <Upload size={15} aria-hidden="true" /> Upload portrait
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label="Upload portrait" onChange={event => upload(event.target.files?.[0])} hidden />
          </label>
          <Button icon={Sparkles} onClick={generatePortrait} loading={generating}>Generate portrait</Button>
          <Button icon={Download} onClick={downloadSheet}>Download reference sheet</Button>
        </div>
        <p className="cl-note"><ShieldCheck size={14} aria-hidden="true" /> Uploads stay under 2 MB and are stored with the story. Generated portraits need an image provider.</p>
      </section>

      <section className="card cl-panel">
        <div className="cl-panel-head">
          <div><h2>Visual identity</h2><p>Wardrobe, hair, expressions and proportions that must stay identical in every image.</p></div>
          <Button icon={Check} variant="primary" onClick={() => save()} loading={saving} disabled={!dirty}>Save visual identity</Button>
        </div>
        <div className="cl-form-grid">
          <Field label="Clothing references"><textarea rows={3} value={form.clothing || ''} onChange={event => setForm({ ...form, clothing: event.target.value })} aria-label="Clothing references" placeholder="Faded green healer’s coat over oilskin." /></Field>
          <Field label="Hairstyles"><textarea rows={3} value={form.hairstyle || ''} onChange={event => setForm({ ...form, hairstyle: event.target.value })} aria-label="Hairstyles" placeholder="Dark hair, pinned back with a bone comb." /></Field>
          <Field label="Facial expressions"><textarea rows={3} value={form.expressions || ''} onChange={event => setForm({ ...form, expressions: event.target.value })} aria-label="Facial expressions" placeholder="Wry half-smile; flat stare when frightened." /></Field>
          <Field label="Body proportions"><textarea rows={3} value={form.proportions || ''} onChange={event => setForm({ ...form, proportions: event.target.value })} aria-label="Body proportions" placeholder="Tall, long-limbed, slightly stooped." /></Field>
        </div>
        <Field label="Always include" hint="Marks, props or colour cues that must appear in every reference.">
          <textarea rows={2} value={form.notes || ''} onChange={event => setForm({ ...form, notes: event.target.value })} aria-label="Always include" />
        </Field>
        <div className="cl-reference">
          <div className="cl-reference-head">
            <h3><BookMarked size={15} aria-hidden="true" /> Reference prompt</h3>
            <Button icon={copied ? Check : Copy} onClick={copyPrompt}>{copied ? 'Copied' : 'Copy prompt'}</Button>
          </div>
          <pre aria-label="Character reference prompt">{prompt}</pre>
          <p className="cl-hint">Every image generation can reuse this. It is rebuilt whenever the identity or visual fields change.</p>
        </div>
        <details className="cl-details">
          <summary><CircleHelp size={14} aria-hidden="true" /> How consistency is enforced</summary>
          <p>The prompt pins name, age, species, occupation, build, hair, wardrobe, expressions and bearing. Portrait generation passes it to the image provider so the same person comes back instead of a new one. Reference assets uploaded in Assets & visuals remain available for cover and manga work.</p>
        </details>
      </section>
    </div>
  );
}
