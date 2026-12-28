import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays, ChevronLeft, ChevronRight, Download, ImagePlus, LockKeyhole,
  Mic, MicOff, Plus, Save, Search, ShieldCheck, Sparkles, SquarePen, Trash2, Unlock,
} from 'lucide-react';
import { api, downloadUrl } from './api';
import { Button, Field, PageHeading } from './ui';
import { decryptJournalPayload, encryptJournalPayload, type ClientCipher, type ClientJournalPayload } from './journalCrypto';
import './journal.css';

interface Attachment { id: string; name: string; type: string; size: number; dataUrl: string; }
interface Entry {
  id: string;
  title: string;
  content: string;
  notes: string;
  date: string;
  tags: string[];
  mood: string;
  attachments: Attachment[];
  aiConsent: boolean;
  clientEncrypted: boolean;
  locked?: boolean;
  cipher?: ClientCipher | null;
  createdAt?: string;
  updatedAt?: string;
}

const today = () => new Date().toISOString().slice(0, 10);
const blank = (date = today()): Entry => ({
  id: '', title: '', content: '', notes: '', date, tags: [], mood: '', attachments: [],
  aiConsent: false, clientEncrypted: false, locked: false,
});
const MOODS = ['Calm', 'Grateful', 'Hopeful', 'Reflective', 'Joyful', 'Tired', 'Anxious', 'Frustrated'];
const PROMPTS = ['What deserves a little more of my attention?', 'What did I notice today that I usually walk past?', 'What would I tell a friend who had my kind of day?', 'What is one small thing I can make easier tomorrow?'];
const AI_ACTIONS = [
  ['grammar', 'Grammar & clarity'], ['summarize', 'Summarize'], ['reflection', 'Reflection'],
  ['prompt', 'Reflection prompts'], ['assist', 'Writing assistance'], ['themes', 'Themes'],
] as const;

const monthLabel = (month: string) => new Date(`${month}-01T00:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
const dateLabel = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const bytesOfDataUrl = (value: string) => { const data = value.split(',')[1] || ''; return Math.floor(data.length * 3 / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0); };
const safeName = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70) || 'journal-entry';

function downloadText(name: string, text: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function imageAttachment(file: File): Promise<Attachment> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Choose a PNG, JPEG, or WebP image.');
  const read = () => new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('Could not read that image.')); reader.readAsDataURL(file); });
  let dataUrl = await read();
  let type = file.type;
  if (file.size > 1_200_000) {
    const image = new Image();
    image.src = dataUrl;
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('Could not read that image.')); });
    const scale = Math.min(1, 1400 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser cannot resize journal images.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    type = 'image/jpeg';
  }
  if (bytesOfDataUrl(dataUrl) > 1_800_000) throw new Error('Each journal image must be 1.8 MB or smaller.');
  return { id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: file.name.slice(0, 160), type, size: bytesOfDataUrl(dataUrl), dataUrl };
}

export default function JournalPage({ notify }: { notify: (message: string, type?: string) => void }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [draft, setDraft] = useState<Entry>(blank);
  const [selectedId, setSelectedId] = useState('');
  const [query, setQuery] = useState('');
  const [month, setMonth] = useState(today().slice(0, 7));
  const [dayFilter, setDayFilter] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [unlocked, setUnlocked] = useState<Record<string, ClientJournalPayload>>({});
  const [unlocking, setUnlocking] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [aiAction, setAiAction] = useState('reflection');
  const [aiResult, setAiResult] = useState('');
  const [aiTitle, setAiTitle] = useState('');
  const [listening, setListening] = useState(false);
  const [promptIndex, setPromptIndex] = useState(0);
  const recognition = useRef<any>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const readable = (entry: Entry): Entry => {
    if (!entry.clientEncrypted) return entry;
    const payload = unlocked[entry.id];
    return payload ? { ...entry, ...payload, locked: false } : { ...entry, locked: true, title: 'Encrypted journal entry', content: '', notes: '', tags: [], mood: '', attachments: [] };
  };
  const readableEntries = useMemo(() => entries.map(readable), [entries, unlocked]);
  const hasLocked = entries.some(entry => entry.clientEncrypted);
  const isLocked = Boolean(draft.id) && draft.clientEncrypted && !unlocked[draft.id];

  const load = async () => {
    try {
      const rows = await api<Entry[]>('/journal');
      setEntries(rows);
      setError('');
      const nextId = rows.some(entry => entry.id === selectedId) ? selectedId : rows[0]?.id || '';
      if (nextId) {
        const next = rows.find(entry => entry.id === nextId)!;
        setSelectedId(next.id);
        const payload = unlocked[next.id];
        setDraft(payload ? { ...next, ...payload, locked: false } : { ...next, locked: next.clientEncrypted && !payload, title: next.clientEncrypted && !payload ? 'Encrypted journal entry' : next.title, content: next.clientEncrypted && !payload ? '' : next.content });
      } else {
        setSelectedId('');
        setDraft(blank(dayFilter || today()));
      }
    } catch (e: any) { setError(e.message); }
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { recognition.current?.stop?.(); }, []);

  const select = (entry: Entry) => {
    const value = readable(entry);
    setSelectedId(entry.id);
    setDraft(value);
    setAiResult(''); setAiTitle(''); setDayFilter(entry.date); setMonth(entry.date.slice(0, 7));
  };

  const unlock = async () => {
    if (!passphrase || passphrase.length < 8) { notify('Use a passphrase of at least 8 characters.', 'info'); return; }
    setUnlocking(true);
    const next: Record<string, ClientJournalPayload> = {};
    let failed = 0;
    for (const entry of entries.filter(item => item.clientEncrypted && item.cipher)) {
      try { next[entry.id] = await decryptJournalPayload(entry.cipher!, passphrase); }
      catch { failed += 1; }
    }
    setUnlocked(previous => ({ ...previous, ...next }));
    setUnlocking(false);
    if (Object.keys(next).length) {
      notify(`Unlocked ${Object.keys(next).length} encrypted ${Object.keys(next).length === 1 ? 'entry' : 'entries'}.`, failed ? 'info' : undefined);
      const target = entries.find(entry => entry.id === selectedId) || entries.find(entry => next[entry.id]);
      if (target) {
        const value = next[target.id] ? { ...target, ...next[target.id], locked: false } : readable(target);
        setDraft(value);
        if (target.id) setSelectedId(target.id);
      }
    }
    if (failed) notify(`${failed} ${failed === 1 ? 'entry' : 'entries'} could not be unlocked. Check the passphrase.`, 'error');
  };

  const save = async () => {
    if (!draft.title.trim()) { notify('Give this entry a title.', 'error'); return; }
    if (draft.clientEncrypted && !passphrase) { notify('Enter your journal passphrase to encrypt this entry on this device.', 'error'); return; }
    // Vercel Functions reject request bodies above 4.5 MB before the API runs.
    // The encrypted path has its own cipher limit; unencrypted entries need the
    // same guard because image data URLs are embedded in the JSON body.
    const attachmentChars = draft.attachments.reduce((sum, attachment) => sum + attachment.dataUrl.length, 0);
    if (!draft.clientEncrypted && attachmentChars > 3_200_000) { notify('This entry is too large to save with Vercel. Remove one image (or enable device encryption) and try again.', 'error'); return; }
    setBusy('save');
    try {
      const body: any = { date: draft.date, aiConsent: draft.aiConsent };
      if (draft.clientEncrypted) {
        const cipher = await encryptJournalPayload({ title: draft.title, content: draft.content, notes: draft.notes, tags: draft.tags, mood: draft.mood, attachments: draft.attachments }, passphrase);
        if (cipher.data.length > 2_800_000) throw new Error('This entry is too large for device encryption. Remove an image or shorten the entry, then save again.');
        body.clientEncrypted = true; body.clientCipher = cipher;
      } else {
        Object.assign(body, { title: draft.title, content: draft.content, notes: draft.notes, tags: draft.tags, mood: draft.mood, attachments: draft.attachments });
        if (entries.find(entry => entry.id === draft.id)?.clientEncrypted) body.clientEncrypted = false;
      }
      const result = await api<Entry>(draft.id ? `/journal/${draft.id}` : '/journal', { method: draft.id ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      setEntries(previous => draft.id ? previous.map(entry => entry.id === result.id ? result : entry) : [result, ...previous]);
      setSelectedId(result.id);
      if (draft.clientEncrypted) setUnlocked(previous => ({ ...previous, [result.id]: { title: draft.title, content: draft.content, notes: draft.notes, tags: draft.tags, mood: draft.mood, attachments: draft.attachments } }));
      setDraft({ ...result, ...(draft.clientEncrypted ? { title: draft.title, content: draft.content, notes: draft.notes, tags: draft.tags, mood: draft.mood, attachments: draft.attachments } : {}), locked: false });
      setDayFilter(draft.date);
      setMonth(draft.date.slice(0, 7));
      setAiResult('');
      notify(draft.clientEncrypted ? 'Encrypted journal entry saved.' : 'Journal entry saved.');
    } catch (e: any) { notify(e.message, 'error'); }
    setBusy('');
  };

  const remove = async () => {
    if (!draft.id || !confirm('Permanently delete this journal entry? Its encrypted payload will be removed and cannot be recovered.')) return;
    try {
      await api(`/journal/${draft.id}`, { method: 'DELETE' });
      setEntries(previous => previous.filter(entry => entry.id !== draft.id));
      setUnlocked(previous => { const next = { ...previous }; delete next[draft.id]; return next; });
      setSelectedId(''); setDraft(blank(dayFilter || today())); setAiResult(''); notify('Journal entry deleted.');
    } catch (e: any) { notify(e.message, 'error'); }
  };

  const attach = async (files: FileList | null) => {
    if (!files?.length) return;
    const next = [...draft.attachments];
    for (const file of Array.from(files).slice(0, 3 - next.length)) {
      try { next.push(await imageAttachment(file)); }
      catch (e: any) { notify(e.message, 'error'); }
    }
    setDraft({ ...draft, attachments: next });
    if (fileInput.current) fileInput.current.value = '';
  };

  const startVoice = () => {
    const Recognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Recognition) { notify('Voice-to-text is not supported in this browser. You can still type your entry.', 'info'); return; }
    try {
      const instance = new Recognition();
      instance.continuous = true; instance.interimResults = false; instance.lang = navigator.language || 'en-US';
      instance.onresult = (event: any) => {
        let transcript = '';
        for (let index = event.resultIndex; index < event.results.length; index++) if (event.results[index].isFinal) transcript += event.results[index][0].transcript;
        if (transcript) setDraft(current => ({ ...current, content: `${current.content}${current.content && !/\s$/.test(current.content) ? ' ' : ''}${transcript.trim()}` }));
      };
      instance.onerror = () => { setListening(false); notify('Voice-to-text stopped. Check microphone permission and try again.', 'error'); };
      instance.onend = () => setListening(false);
      recognition.current = instance; instance.start(); setListening(true);
    } catch { setListening(false); notify('Voice-to-text could not start in this browser.', 'error'); }
  };
  const stopVoice = () => { recognition.current?.stop?.(); setListening(false); };

  const assistant = async (action = aiAction) => {
    if (!draft.id) { notify('Save the entry before using the assistant.', 'info'); return; }
    if (!draft.aiConsent) { notify('Enable AI consent for this entry first.', 'info'); return; }
    if (draft.clientEncrypted) { notify('The server cannot read a client-encrypted entry. Unlock and save it as a server-encrypted entry before using AI.', 'info'); return; }
    if (!confirm('Send this private entry to the configured AI provider? Only the text you see in this entry is sent, it is not saved, and it never enters story memory, characters, public search, or reader recommendations.')) return;
    setBusy(`ai:${action}`);
    try {
      const saved = entries.find(entry => entry.id === draft.id);
      if (!saved?.aiConsent) await api(`/journal/${draft.id}`, { method: 'PATCH', body: JSON.stringify({ aiConsent: true }) });
      const result = await api<{ result: string; label: string; notice: string }>(`/journal/${draft.id}/assist`, { method: 'POST', body: JSON.stringify({ action, consent: true }) });
      setAiResult(result.result); setAiTitle(result.label); notify('The assistant replied. Nothing was saved automatically.');
    } catch (e: any) { notify(e.message, 'error'); }
    setBusy('');
  };

  const monthly = async (action: 'monthly-summary' | 'themes-month') => {
    if (!entries.some(entry => entry.aiConsent && !entry.clientEncrypted)) { notify('Enable AI consent on at least one readable entry in this month first.', 'info'); return; }
    if (!confirm('Send the entries in this month that have AI consent to the configured provider? The result is not saved and never enters stories or story memory.')) return;
    setBusy(`monthly:${action}`);
    try {
      const result = await api<{ result: string; label?: string; entries: number; month: string }>('/journal/assistant', { method: 'POST', body: JSON.stringify({ action, month, consent: true }) });
      setAiResult(result.result); setAiTitle(action === 'themes-month' ? `Themes in ${monthLabel(result.month)}` : `Monthly summary — ${monthLabel(result.month)}`); notify(`${result.entries} ${result.entries === 1 ? 'entry' : 'entries'} processed. Nothing was saved automatically.`);
    } catch (e: any) { notify(e.message, 'error'); }
    setBusy('');
  };

  const exportEntry = async (format: 'txt' | 'json' | 'md') => {
    if (!draft.id) return;
    if (draft.clientEncrypted) {
      if (!unlocked[draft.id]) { notify('Unlock this entry before exporting it.', 'info'); return; }
      const payload = unlocked[draft.id];
      if (format === 'json') downloadText(`${safeName(draft.title)}-${draft.date}.json`, JSON.stringify({ ...draft, ...payload, clientEncrypted: true, note: 'Exported from the unlocked browser session.' }, null, 2));
      else if (format === 'md') downloadText(`${safeName(draft.title)}-${draft.date}.md`, `# ${draft.title}\n\nDate: ${draft.date}\n\n${payload.content}\n${payload.notes ? `\n## Personal notes\n\n${payload.notes}\n` : ''}`, 'text/markdown');
      else downloadText(`${safeName(draft.title)}-${draft.date}.txt`, `${draft.title}\n${draft.date}\n\n${payload.content}\n${payload.notes ? `\nPersonal notes:\n${payload.notes}\n` : ''}`, 'text/plain');
      notify('Decrypted export prepared.');
      return;
    }
    try { await downloadUrl(`/journal/${draft.id}/export?format=${format}`, `${safeName(draft.title)}-${draft.date}.${format}`); }
    catch (e: any) { notify(e.message, 'error'); }
  };

  const exportAll = async () => {
    try { await downloadUrl('/journal/export?format=json', `journal-export-${today()}.json`); notify('Journal export prepared. Locked entries remain encrypted envelopes.'); }
    catch (e: any) { notify(e.message, 'error'); }
  };

  const filtered = readableEntries.filter(entry => {
    if (dayFilter && entry.date !== dayFilter && !query.trim()) return false;
    if (!query.trim()) return true;
    if (entry.locked) return false;
    return `${entry.title} ${entry.content} ${entry.notes} ${entry.tags.join(' ')} ${entry.mood}`.toLowerCase().includes(query.toLowerCase().trim());
  }).sort((a, b) => b.date.localeCompare(a.date) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

  const monthDate = new Date(`${month}-01T00:00:00`);
  const leading = monthDate.getDay();
  const daysInMonth = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0).getDate();
  const counts = readableEntries.reduce<Record<string, number>>((all, entry) => { all[entry.date] = (all[entry.date] || 0) + 1; return all; }, {});
  const shiftMonth = (offset: number) => {
    const next = new Date(monthDate.getFullYear(), monthDate.getMonth() + offset, 1);
    setMonth(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`);
  };
  const selectDay = (date: string) => {
    setDayFilter(date);
    const existing = readableEntries.find(entry => entry.date === date);
    if (existing) select(existing); else { setSelectedId(''); setDraft(blank(date)); setAiResult(''); }
  };
  const startToday = () => {
    const date = today(); setDayFilter(date); setMonth(date.slice(0, 7)); setSelectedId(''); setDraft(blank(date)); setAiResult('');
  };

  return <>
    <PageHeading
      eyebrow="PRIVATE JOURNAL"
      title="Personal journal"
      description="A private place to notice, remember, and make sense of your days. Entries are for you alone."
      action={<div className="journal-heading-actions"><Button icon={CalendarDays} onClick={startToday}>Today’s entry</Button><Button icon={Plus} variant="primary" onClick={() => { setSelectedId(''); setDraft(blank(dayFilter || today())); setAiResult(''); }}>New entry</Button></div>}
    />
    <section className="journal-privacy-banner" aria-label="Journal privacy">
      <ShieldCheck size={20} aria-hidden="true"/>
      <div><strong>Private to you, encrypted at rest.</strong><p>Journal text is owner-only and never enters stories, story memory, character profiles, public search, or reader recommendations. Optional AI assistance sends text only after your explicit consent.</p></div>
    </section>
    {error && <p className="info-banner" role="alert">{error}</p>}
    <div className="journal-layout">
      <aside className="card journal-list" aria-label="Journal entries and calendar">
        <div className="card-heading"><div className="heading-title"><SquarePen size={18} aria-hidden="true"/><h2>Entries</h2></div><span>{entries.length}</span></div>
        <div className="search-field"><Search size={16} aria-hidden="true"/><input aria-label="Search journal" placeholder="Search entries, moods, or tags…" value={query} onChange={event => setQuery(event.target.value)}/></div>

        <section className="journal-calendar" aria-label="Journal calendar">
          <div className="journal-calendar-head">
            <Button icon={ChevronLeft} aria-label="Previous month" onClick={() => shiftMonth(-1)}>Previous</Button>
            <strong>{monthLabel(month)}</strong>
            <Button icon={ChevronRight} aria-label="Next month" onClick={() => shiftMonth(1)}>Next</Button>
          </div>
          <div className="journal-calendar-weekdays" aria-hidden="true">{['S','M','T','W','T','F','S'].map((day, index) => <span key={`${day}-${index}`}>{day}</span>)}</div>
          <div className="journal-calendar-grid" role="group" aria-label={`Calendar for ${monthLabel(month)}`}>
            {Array.from({ length: leading }, (_, index) => <span key={`blank-${index}`} className="journal-calendar-blank"/>)}
            {Array.from({ length: daysInMonth }, (_, index) => {
              const day = index + 1;
              const date = `${month}-${String(day).padStart(2, '0')}`;
              const count = counts[date] || 0;
              return <button key={date} type="button" className={`journal-calendar-day ${dayFilter === date ? 'active' : ''} ${date === today() ? 'today' : ''} ${count ? 'has-entry' : ''}`} aria-label={`${dateLabel(date)}, ${count} ${count === 1 ? 'entry' : 'entries'}`} aria-pressed={dayFilter === date} onClick={() => selectDay(date)}><span>{day}</span>{count > 0 && <i aria-hidden="true">{count}</i>}</button>;
            })}
          </div>
          {dayFilter && <button type="button" className="journal-clear-day" onClick={() => { setDayFilter(''); setMonth(month); }}>Show all entries</button>}
        </section>

        {hasLocked && <section className="journal-unlock" aria-label="Unlock encrypted entries">
          <h3><LockKeyhole size={16} aria-hidden="true"/> Encrypted on this device</h3>
          <p className="muted small">{Object.keys(unlocked).length} of {entries.filter(entry => entry.clientEncrypted).length} unlocked. Your passphrase never leaves this tab.</p>
          <Field label="Journal passphrase"><input type="password" value={passphrase} onChange={event => setPassphrase(event.target.value)} autoComplete="current-password" placeholder="Your client-side passphrase"/></Field>
          <Button icon={Unlock} onClick={() => void unlock()} disabled={unlocking}>{unlocking ? 'Unlocking…' : 'Unlock entries'}</Button>
        </section>}

        <div className="journal-list-entries">
          {filtered.length ? filtered.map(entry => <button className={`journal-entry ${draft.id === entry.id ? 'active' : ''}`} key={entry.id} onClick={() => select(entry)}>
            <strong>{entry.locked ? <><LockKeyhole size={13} aria-hidden="true"/> Locked entry</> : entry.title}</strong>
            <small>{entry.date}{entry.mood ? ` · ${entry.mood}` : ''}{entry.clientEncrypted ? ' · device-encrypted' : ''}</small>
          </button>) : <p className="muted small">{query ? 'No entries match this search.' : dayFilter ? 'No entry on this day yet. Start writing below.' : 'Your first entry starts here.'}</p>}
        </div>
      </aside>

      <section className="card journal-editor" aria-label="Journal editor">
        {isLocked ? <div className="journal-locked-panel">
          <LockKeyhole size={30} aria-hidden="true"/>
          <h2>This entry is encrypted on this device</h2>
          <p>The server cannot read its title, text, notes, mood, tags, or images. Enter your passphrase in the panel to unlock it in this tab.</p>
        </div> : <>
          <Field label="Entry title"><input value={draft.title} maxLength={160} onChange={event => setDraft({ ...draft, title: event.target.value })} placeholder="What do you want to remember?"/></Field>
          <div className="form-grid journal-meta-grid">
            <Field label="Date"><input type="date" value={draft.date} onChange={event => setDraft({ ...draft, date: event.target.value })}/></Field>
            <Field label="Mood"><input list="journal-moods" value={draft.mood} maxLength={40} onChange={event => setDraft({ ...draft, mood: event.target.value })} placeholder="How are you feeling?"/><datalist id="journal-moods">{MOODS.map(mood => <option key={mood} value={mood}/>)}</datalist></Field>
          </div>
          <div className="journal-mood-chips" role="group" aria-label="Quick mood tags">{MOODS.map(mood => <button key={mood} type="button" className={draft.mood === mood ? 'active' : ''} aria-pressed={draft.mood === mood} onClick={() => setDraft({ ...draft, mood: draft.mood === mood ? '' : mood })}>{mood}</button>)}</div>
          <div className="journal-writing-head"><span id="journal-entry-label">Journal entry</span><Button icon={listening ? MicOff : Mic} onClick={listening ? stopVoice : startVoice} aria-pressed={listening}>{listening ? 'Stop voice input' : 'Voice to text'}</Button></div>
          <textarea className="journal-body" aria-labelledby="journal-entry-label" rows={12} value={draft.content} maxLength={100000} onChange={event => setDraft({ ...draft, content: event.target.value })} placeholder="There is no wrong place to begin…"/>
          <Field label="Personal notes"><textarea rows={3} value={draft.notes} maxLength={20000} onChange={event => setDraft({ ...draft, notes: event.target.value })} placeholder="A private note just for you…"/></Field>
          <div className="form-grid">
            <Field label="Tags (comma separated)"><input value={draft.tags.join(', ')} onChange={event => setDraft({ ...draft, tags: event.target.value.split(',').map(tag => tag.trim()).filter(Boolean).slice(0, 20) })}/></Field>
            <div className="field"><span>Attach images</span><div className="journal-attach-row"><input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" multiple aria-label="Attach journal images" onChange={event => void attach(event.target.files)}/><Button icon={ImagePlus} onClick={() => fileInput.current?.click()} disabled={draft.attachments.length >= 3}>Add image</Button><small className="muted">PNG, JPEG, or WebP · up to 1.8 MB each</small></div></div>
          </div>
          {draft.attachments.length > 0 && <div className="journal-attachments">{draft.attachments.map(attachment => <figure key={attachment.id}><img src={attachment.dataUrl} alt={attachment.name}/><button type="button" aria-label={`Remove attachment ${attachment.name}`} onClick={() => setDraft({ ...draft, attachments: draft.attachments.filter(item => item.id !== attachment.id) })}>Remove</button></figure>)}</div>}
          <div className="journal-privacy-options">
            <div className="journal-consent"><input id="journal-client-encryption" type="checkbox" checked={draft.clientEncrypted} onChange={event => { if (event.target.checked && !passphrase) { notify('Enter a device passphrase below before enabling device encryption.', 'info'); } setDraft({ ...draft, clientEncrypted: event.target.checked }); }}/><label htmlFor="journal-client-encryption">Also encrypt this entry on this device with my passphrase. The server will store only ciphertext.</label></div>
            {draft.clientEncrypted && <Field label="Device encryption passphrase" hint="At least 8 characters. It never leaves this browser tab."><input type="password" value={passphrase} onChange={event => setPassphrase(event.target.value)} autoComplete="new-password" placeholder="Your client-side passphrase"/></Field>}
            <div className="journal-consent"><input id="journal-ai-consent" type="checkbox" checked={draft.aiConsent} onChange={event => setDraft({ ...draft, aiConsent: event.target.checked })}/><label htmlFor="journal-ai-consent">I explicitly allow this entry to be sent to the configured AI provider when I press an assistant button. It will not enter story memory.</label></div>
          </div>
          <div className="journal-editor-actions">
            <Button icon={Save} variant="primary" disabled={busy === 'save'} onClick={() => void save()}>Save entry</Button>
            {draft.id && <>
              <Button icon={Download} onClick={() => void exportEntry('txt')}>Export TXT</Button>
              <Button icon={Download} onClick={() => void exportEntry('md')}>Export Markdown</Button>
              <Button icon={Download} onClick={() => void exportEntry('json')}>Export JSON</Button>
              <Button icon={Trash2} onClick={() => void remove()}>Delete</Button>
            </>}
            {entries.length > 0 && <Button icon={Download} onClick={() => void exportAll()}>Export all</Button>}
            <Button icon={Sparkles} onClick={() => { setPromptIndex((promptIndex + 1) % PROMPTS.length); setAiResult(PROMPTS[(promptIndex + 1) % PROMPTS.length]); setAiTitle('A gentle prompt'); }}>Prompt me</Button>
          </div>

          <section className="journal-assistant" aria-labelledby="journal-assistant-title">
            <div className="journal-assistant-head"><div><h3 id="journal-assistant-title"><Sparkles size={17} aria-hidden="true"/> Journal assistant <span className="muted small">optional</span></h3><p className="muted small">Nothing is sent unless the entry has AI consent and you confirm the action. Results are never saved automatically.</p></div></div>
            <div className="journal-ai-actions">
              <Field label="Assistant action"><select value={aiAction} onChange={event => setAiAction(event.target.value)}>{AI_ACTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
              <Button icon={Sparkles} disabled={!draft.id || busy.startsWith('ai:')} onClick={() => void assistant()}>{busy.startsWith('ai:') ? 'Thinking…' : 'Ask about this entry'}</Button>
              <Button icon={CalendarDays} disabled={busy.startsWith('monthly:')} onClick={() => void monthly('monthly-summary')}>Monthly summary</Button>
              <Button icon={Sparkles} disabled={busy.startsWith('monthly:')} onClick={() => void monthly('themes-month')}>Monthly themes</Button>
            </div>
            {aiResult && <div className="journal-ai-result" aria-live="polite"><div><strong>{aiTitle}</strong><p>{aiResult}</p></div><div className="journal-ai-result-actions">{draft.id && aiAction === 'grammar' && <Button onClick={() => { setDraft({ ...draft, content: aiResult }); notify('Applied to this draft. Save when you are ready.'); }}>Use in draft</Button>}<Button onClick={() => { setAiResult(''); setAiTitle(''); }}>Dismiss</Button></div></div>}
          </section>
          {!draft.id && <p className="muted small"><LockKeyhole size={13} aria-hidden="true"/> New entries are private by default and encrypted at rest.</p>}
        </>}
      </section>
    </div>
  </>;
}
