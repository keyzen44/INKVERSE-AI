import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Aperture, Crop, Download, Image as ImageIcon, Layers, LoaderCircle, LockKeyhole, Palette, RefreshCw,
  ShieldCheck, SlidersHorizontal, Sparkles, Star, Trash2, Type, Upload, Wand2, X,
} from 'lucide-react';
import { api, downloadUrl } from './api';
import { useApp } from './context';
import { Badge, Button, EmptyState, Field, PageHeading, Progress, SectionHeading } from './ui';
import './imagestudio.css';

const providerLabel = (provider?: string) => provider === 'local' ? 'built-in renderer' : provider || 'built-in renderer';

/*
 * Phase 5 — AI Image Generation Studio.
 *
 * One surface for cover concepts, character art (portraits, full-body sheets,
 * expressions, clothing and poses), scene illustrations from chapters, uploads
 * and derived edits. The server owns generation jobs, provider configuration
 * and storage; this page is a thin, honest client over those APIs:
 *
 *   • jobs are queued and polled — the author can cancel or retry any job
 *   • generated artwork never contains text; title/author typography is edited
 *     separately and travels with the image as metadata
 *   • locked attributes + reference images are chosen here and recorded on
 *     every generated character image
 */

type ProviderInfo = { id: string; label: string; configured: boolean; requiresBaseUrl?: boolean; supportsWorkflow?: boolean; supportsReferenceUpload?: boolean };
type Storage = { images: number; bytes: number; limitBytes: number; percent: number };
type ProviderStatus = {
  active: string; model?: string | null; providers: ProviderInfo[]; storage: Storage;
  settings: { provider?: string; retries?: number; comfyui?: Record<string, any>; openai?: Record<string, any> };
  workflow?: string | null; defaults?: { negative?: string };
  views: string[]; lockable: string[]; sizes: string[];
};
type ImageRecord = {
  id: string; fileId: string; url: string; name: string; kind: string; source: string; view?: string | null;
  width: number; height: number; bytes: number; mime: string; provider: string; model?: string | null; seed?: number;
  prompt?: string; negative?: string; consistency?: any; referenceNames?: string[]; referenceIds?: string[];
  editMode?: string | null; parentId?: string | null; starred?: boolean; tags?: string[]; created: string;
  typography?: { title?: string; author?: string; visible?: boolean; font?: string; position?: string; colour?: string } | null;
};
type Job = {
  id: string; kind: string; status: string; progress: number; count: number; imageIds: string[];
  provider: string; model?: string | null; error?: { code: string; message: string } | null;
  attempts: number; maxAttempts: number; editMode?: string | null; createdAt: string;
};
type LockInfo = { lock: { attributes?: string[]; referenceAssetIds?: string[]; notes?: string } | null; candidates: { id: string; name: string; url: string; source: string }[] };
type Tab = 'covers' | 'characters' | 'scenes' | 'library' | 'engine';
type Toast = (message: string, type?: 'success' | 'error' | 'info') => void;

const TABS: { id: Tab; label: string; icon: any }[] = [
  { id: 'covers', label: 'Cover concepts', icon: ImageIcon },
  { id: 'characters', label: 'Character art', icon: Aperture },
  { id: 'scenes', label: 'Scene illustrations', icon: Layers },
  { id: 'library', label: 'Library & editing', icon: SlidersHorizontal },
  { id: 'engine', label: 'Providers & storage', icon: Palette },
];

const VIEW_LABELS: Record<string, string> = {
  portrait: 'Portrait', 'full-body': 'Full body', sheet: 'Character sheet', expressions: 'Expressions', clothing: 'Clothing variations', pose: 'Poses',
};
const STATUS_TONE: Record<string, string> = { succeeded: 'teal', running: 'amber', queued: 'neutral', failed: 'rose', cancelled: 'neutral' };
const bytes = (value: number) => value > 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(value / 1024))} KB`;
const commaList = (value: string) => value.split(',').map(item => item.trim()).filter(Boolean);

export default function ImageStudioPage() {
  const { story, toast, refresh } = useApp();
  const novelId = story.id;
  const branchId = story.branchId;
  const [tab, setTab] = useState<Tab>('covers');
  const [status, setStatus] = useState<ProviderStatus | null>(null);
  const [images, setImages] = useState<ImageRecord[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [busy, setBusy] = useState('');
  const pollRef = useRef<number | null>(null);

  const characters = useMemo(() => (story.data.entities || []).filter((entity: any) => entity.type === 'Character'), [story.data.entities]);
  const chapters = useMemo(() => (story.data.chapters || []), [story.data.chapters]);
  const locations = useMemo(() => {
    const fromWorld = ((story.data as any).locations || []).map((item: any) => ({ id: item.id, name: item.name }));
    const fromEntities = (story.data.entities || []).filter((entity: any) => entity.type === 'Location').map((entity: any) => ({ id: entity.id, name: entity.name }));
    return [...fromWorld, ...fromEntities].filter((item, index, all) => all.findIndex(other => other.id === item.id) === index);
  }, [story.data]);

  const selected = images.find(image => image.id === selectedId) || null;
  const activeJobs = jobs.filter(job => ['queued', 'running'].includes(job.status));

  const load = useCallback(async () => {
    const [providers, list, queue] = await Promise.all([
      api<ProviderStatus>('/images/providers'),
      api<{ images: ImageRecord[] }>(`/novels/${novelId}/images?branchId=${encodeURIComponent(branchId)}`),
      api<{ jobs: Job[] }>(`/novels/${novelId}/images/jobs?branchId=${encodeURIComponent(branchId)}`),
    ]);
    setStatus(providers);
    setImages(list.images);
    setJobs(queue.jobs);
  }, [novelId, branchId]);

  useEffect(() => { load().catch(error => toast(error.message, 'error')); }, [load, toast]);
  useEffect(() => {
    if (!activeJobs.length) return;
    const timer = window.setInterval(() => { load().catch(() => {}); }, 2000);
    pollRef.current = timer;
    return () => { if (pollRef.current) window.clearInterval(pollRef.current); };
  }, [activeJobs.length, load]);

  const queueJob = async (path: string, body: Record<string, any>, label: string) => {
    setBusy(path);
    try {
      const result = await api<{ job: Job }>(`/novels/${novelId}${path}`, { method: 'POST', body: JSON.stringify({ ...body, branchId }) });
      setJobs(previous => [result.job, ...previous.filter(job => job.id !== result.job.id)]);
      toast(`${label} queued — watch the job panel for progress.`, 'success');
      return result.job;
    } catch (error: any) {
      toast(error.message, 'error');
      return null;
    } finally { setBusy(''); }
  };

  const ensureSelected = (image: ImageRecord) => { setSelectedId(image.id); setTab('library'); };
  const refreshStory = () => refresh().catch(() => {});

  return <div className="imagestudio">
    <PageHeading
      eyebrow="Phase 5 · Visual studio"
      title="AI image generation"
      description="Cover concepts, consistent character art and scene illustrations — generated through a provider you choose, edited, and stored with your story."
      action={<Button icon={RefreshCw} onClick={() => load().catch(error => toast(error.message, 'error'))}>Refresh</Button>}
    />

    {status?.active === 'local' && <div className="info-banner" role="note"><ImageIcon size={18}/><span><strong>Built-in offline renderer.</strong> Artwork is drawn locally as illustrative placeholders and does not follow your prompt, characters or colour palette precisely. Open the Engine tab to configure ComfyUI or an OpenAI-compatible image provider for prompt-accurate art.</span></div>}
    <div className="filter-tabs imagestudio-tabs" role="tablist" aria-label="Image studio sections">
      {TABS.map(item => <button key={item.id} role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'active' : ''} onClick={() => setTab(item.id)}><item.icon size={15}/>{item.label}</button>)}
    </div>

    <JobPanel jobs={jobs.slice(0, 8)} images={images} onCancel={async job => {
      try { await api(`/novels/${novelId}/images/jobs/${job.id}/cancel?branchId=${encodeURIComponent(branchId)}`, { method: 'POST', body: JSON.stringify({ branchId }) }); toast('Generation cancelled.'); await load(); }
      catch (error: any) { toast(error.message, 'error'); }
    }} onRetry={async job => {
      try { await api(`/novels/${novelId}/images/jobs/${job.id}/retry`, { method: 'POST', body: JSON.stringify({ branchId }) }); toast('Job queued again.'); await load(); }
      catch (error: any) { toast(error.message, 'error'); }
    }} />

    {tab === 'covers' && <CoverPanel story={story} characters={characters} busy={busy} onGenerate={(body, label) => queueJob('/images/cover', body, label)} onOpen={ensureSelected} images={images.filter(image => image.kind === 'cover')} />}
    {tab === 'characters' && <CharacterPanel novelId={novelId} branchId={branchId} characters={characters} lockable={status?.lockable || []} views={status?.views || []} busy={busy} images={images} onQueue={queueJob} onChanged={() => { load().catch(() => {}); refreshStory(); }} onOpen={ensureSelected} toast={toast} />}
    {tab === 'scenes' && <ScenePanel chapters={chapters} characters={characters} locations={locations} busy={busy} images={images.filter(image => image.kind === 'scene')} onGenerate={(body, label) => queueJob('/images/scene', body, label)} onOpen={ensureSelected} />}
    {tab === 'library' && <LibraryPanel novelId={novelId} branchId={branchId} images={images} selected={selected} characters={characters} busy={busy} onSelect={setSelectedId} onChanged={async () => { await load(); }} onQueue={queueJob} toast={toast} refreshStory={refreshStory} />}
    {tab === 'engine' && status && <EnginePanel novelId={novelId} status={status} onSaved={async () => { await load(); }} toast={toast} />}
  </div>;
}

/* --------------------------------------------------------------- job panel */

function JobPanel({ jobs, images, onCancel, onRetry }: { jobs: Job[]; images: ImageRecord[]; onCancel: (job: Job) => void; onRetry: (job: Job) => void }) {
  if (!jobs.length) return null;
  return <section className="imagestudio-jobs card" aria-label="Generation jobs">
    <SectionHeading title="Generation queue" subtitle="Jobs keep running while you work elsewhere on the page." />
    <ul>
      {jobs.map(job => {
        const done = (job.imageIds || []).map(id => images.find(image => image.id === id)).filter(Boolean) as ImageRecord[];
        return <li key={job.id}>
          <div className="imagestudio-job-main">
            <Badge tone={STATUS_TONE[job.status] || 'neutral'} dot>{job.status}</Badge>
            <strong>{job.kind}{job.editMode ? ` · ${job.editMode}` : ''}</strong>
            <span className="imagestudio-muted">{job.provider}{job.model ? ` · ${job.model}` : ''} · {job.count} image{job.count === 1 ? '' : 's'} · attempt {job.attempts}/{job.maxAttempts}</span>
            {job.error && <span className={job.status === 'failed' ? 'imagestudio-error' : 'imagestudio-muted'}>{job.error.message}</span>}
          </div>
          {['queued', 'running'].includes(job.status) && <Progress value={job.progress} label={`${job.kind} job progress`} />}
          <div className="imagestudio-job-side">
            {done.map(image => <img key={image.id} src={image.url} alt={image.name} />)}
            {['queued', 'running'].includes(job.status) && <Button variant="ghost" icon={X} onClick={() => onCancel(job)}>Cancel</Button>}
            {['failed', 'cancelled'].includes(job.status) && <Button variant="secondary" icon={RefreshCw} onClick={() => onRetry(job)}>Retry</Button>}
          </div>
        </li>;
      })}
    </ul>
  </section>;
}

/* ------------------------------------------------------------------ covers */

function CoverPanel({ story, characters, images, busy, onGenerate, onOpen }: {
  story: any; characters: any[]; images: ImageRecord[]; busy: string;
  onGenerate: (body: Record<string, any>, label: string) => Promise<Job | null>; onOpen: (image: ImageRecord) => void;
}) {
  const [form, setForm] = useState({
    title: story.title || '', author: '', genre: story.genre || '', synopsis: story.data?.synopsis || story.data?.premise || '',
    mainCharacter: '', environment: '', artStyle: 'Cinematic painted illustration', palette: '', mood: '', size: '1024x1536', count: 2,
  });
  const set = (key: string, value: any) => setForm(current => ({ ...current, [key]: value }));
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const job = await onGenerate({ ...form, palette: commaList(form.palette), count: Number(form.count) }, `Cover concepts (${form.count})`);
    if (job) setForm(current => ({ ...current }));
  };
  return <div className="imagestudio-grid">
    <form className="card imagestudio-form" onSubmit={submit}>
      <SectionHeading title="Cover generator" subtitle="Every field feeds the prompt. Generate two or more concepts, then keep the one that feels like the book." />
      <div className="imagestudio-fields">
        <Field label="Book title"><input value={form.title} onChange={event => set('title', event.target.value)} maxLength={160} required /></Field>
        <Field label="Author"><input value={form.author} onChange={event => set('author', event.target.value)} maxLength={120} /></Field>
        <Field label="Genre"><input value={form.genre} onChange={event => set('genre', event.target.value)} maxLength={80} /></Field>
        <Field label="Mood"><input value={form.mood} onChange={event => set('mood', event.target.value)} placeholder="Melancholy, hopeful, tense" maxLength={60} /></Field>
      </div>
      <Field label="Synopsis" hint="The strongest single input for cover composition."><textarea value={form.synopsis} onChange={event => set('synopsis', event.target.value)} rows={3} maxLength={3000} /></Field>
      <div className="imagestudio-fields">
        <Field label="Main character"><input value={form.mainCharacter} onChange={event => set('mainCharacter', event.target.value)} placeholder="Lantern keeper with silver hair" maxLength={600} /></Field>
        <Field label="Environment"><input value={form.environment} onChange={event => set('environment', event.target.value)} placeholder="Harbour of glass towers" maxLength={600} /></Field>
        <Field label="Art style"><input value={form.artStyle} onChange={event => set('artStyle', event.target.value)} maxLength={120} /></Field>
        <Field label="Colour palette" hint="Comma separated hex codes or colour words."><input value={form.palette} onChange={event => set('palette', event.target.value)} placeholder="#0d1b2a, #e0c38c, teal" /></Field>
        <Field label="Size"><select value={form.size} onChange={event => set('size', event.target.value)}>{['1024x1536', '1536x1024', '1024x1024', '768x1024', '512x768', '1280x720'].map(size => <option key={size} value={size}>{size.replace('x', ' × ')}</option>)}</select></Field>
        <Field label="Concepts"><select value={form.count} onChange={event => set('count', Number(event.target.value))}>{[1, 2, 3, 4].map(count => <option key={count} value={count}>{count}</option>)}</select></Field>
      </div>
      {characters.length > 0 && <p className="imagestudio-muted">Tip: describe a character here, then generate matching full art in the Character art tab.</p>}
      <div className="imagestudio-actions">
        <Button type="submit" variant="primary" icon={Sparkles} loading={busy === '/images/cover'}>Generate cover concepts</Button>
      </div>
      <p className="imagestudio-note"><Type size={14}/> Artwork is generated without text. The title and author are added as editable typography later — on the image, in the reader, and in exports.</p>
    </form>
    <ImageGrid images={images} onOpen={onOpen} empty={<EmptyState icon={ImageIcon} title="No cover concepts yet" description="Fill the form and generate at least two concepts to compare them side by side." />} />
  </div>;
}

/* -------------------------------------------------------------- characters */

function CharacterPanel({ novelId, branchId, characters, lockable, views, images, busy, onQueue, onChanged, onOpen, toast }: {
  novelId: string; branchId: string; characters: any[]; lockable: string[]; views: string[]; images: ImageRecord[]; busy: string;
  onQueue: (path: string, body: Record<string, any>, label: string) => Promise<Job | null>;
  onChanged: () => void; onOpen: (image: ImageRecord) => void; toast: Toast;
}) {
  const [characterId, setCharacterId] = useState(characters[0]?.id || '');
  const character = characters.find(item => item.id === characterId);
  const [info, setInfo] = useState<LockInfo | null>(null);
  const [lock, setLock] = useState<{ attributes: string[]; referenceAssetIds: string[]; notes: string }>({ attributes: [], referenceAssetIds: [], notes: '' });
  const [form, setForm] = useState({ view: 'portrait', outfit: '', expression: '', pose: '', artStyle: 'Character concept art', palette: '', mood: '', size: '768x1024', count: 1 });
  const set = (key: string, value: any) => setForm(current => ({ ...current, [key]: value }));

  const loadLock = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const result = await api<LockInfo>(`/novels/${novelId}/characters/${id}/image-lock?branchId=${encodeURIComponent(branchId)}`);
      setInfo(result);
      setLock({ attributes: result.lock?.attributes || [], referenceAssetIds: result.lock?.referenceAssetIds || [], notes: result.lock?.notes || '' });
    } catch (error: any) { toast(error.message, 'error'); }
  }, [novelId, branchId, toast]);
  useEffect(() => { loadLock(characterId).catch(() => {}); }, [characterId, loadLock]);

  const toggle = (key: 'attributes' | 'referenceAssetIds', value: string) => setLock(current => ({
    ...current,
    [key]: current[key].includes(value) ? current[key].filter(item => item !== value) : [...current[key], value],
  }));

  const saveLock = async () => {
    try {
      await api(`/novels/${novelId}/characters/${characterId}/image-lock`, { method: 'PUT', body: JSON.stringify({ ...lock, branchId }) });
      toast('Visual lock saved. Every later image uses it.', 'success');
      onChanged();
      await loadLock(characterId);
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const generate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!characterId) { toast('Create a character first.', 'error'); return; }
    await onQueue('/images/character', { ...form, characterId, palette: commaList(form.palette), count: Number(form.count) }, `${character?.name || 'Character'} ${VIEW_LABELS[form.view] || form.view}`);
  };

  const gallery = images.filter(image => image.kind === 'character' && (!characterId || image.consistency?.entityId === characterId || image.referenceNames?.length));
  if (!characters.length) return <EmptyState icon={Aperture} title="No characters yet" description="Create a character in the Character Lab, then return to design their portrait, sheet and outfits." />;

  return <div className="imagestudio-grid">
    <form className="card imagestudio-form" onSubmit={generate}>
      <SectionHeading title="Character art" subtitle="Identity stays consistent through locked attributes and reference images recorded on every render." />
      <div className="imagestudio-fields">
        <Field label="Character"><select value={characterId} onChange={event => setCharacterId(event.target.value)}>{characters.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
        <Field label="View"><select value={form.view} onChange={event => set('view', event.target.value)}>{views.map(view => <option key={view} value={view}>{VIEW_LABELS[view] || view}</option>)}</select></Field>
        <Field label="Outfit"><input value={form.outfit} onChange={event => set('outfit', event.target.value)} placeholder="Oil-stained coat, harbour boots" maxLength={400} /></Field>
        <Field label="Expression"><input value={form.expression} onChange={event => set('expression', event.target.value)} placeholder="Wary, amused, grieving" maxLength={200} /></Field>
        <Field label="Pose"><input value={form.pose} onChange={event => set('pose', event.target.value)} placeholder="Leaning on a lantern pole" maxLength={200} /></Field>
        <Field label="Art style"><input value={form.artStyle} onChange={event => set('artStyle', event.target.value)} maxLength={120} /></Field>
        <Field label="Colour palette"><input value={form.palette} onChange={event => set('palette', event.target.value)} placeholder="Silver, sea-green, lamp amber" /></Field>
        <Field label="Mood"><input value={form.mood} onChange={event => set('mood', event.target.value)} maxLength={60} /></Field>
        <Field label="Size"><select value={form.size} onChange={event => set('size', event.target.value)}>{['768x1024', '1024x1024', '1024x1536', '512x768', '1280x720'].map(size => <option key={size} value={size}>{size.replace('x', ' × ')}</option>)}</select></Field>
        <Field label="Images"><select value={form.count} onChange={event => set('count', Number(event.target.value))}>{[1, 2, 3, 4].map(count => <option key={count} value={count}>{count}</option>)}</select></Field>
      </div>
      <p className="imagestudio-muted">{character ? `Canonical appearance: ${character.profile?.appearance || character.description || 'Add a description in the Character Lab.'}` : ''}</p>
      <div className="imagestudio-actions"><Button type="submit" variant="primary" icon={Sparkles} loading={busy === '/images/character'}>Generate character art</Button></div>

      <hr className="imagestudio-rule" />
      <SectionHeading title="Visual consistency lock" subtitle="Locked attributes are written into the prompt and recorded on each image." action={<ShieldCheck size={18}/>} />
      <div className="imagestudio-lockgrid" role="group" aria-label="Locked visual attributes">
        {lockable.map(attribute => <label key={attribute} className={lock.attributes.includes(attribute) ? 'imagestudio-check locked' : 'imagestudio-check'}>
          <input type="checkbox" checked={lock.attributes.includes(attribute)} onChange={() => toggle('attributes', attribute)} />
          <span>{attribute}</span>
        </label>)}
      </div>
      <fieldset className="imagestudio-group">
        <legend>Reference images</legend>
        <small>{info?.candidates.length ? 'Select the images that define this character.' : 'Upload a reference below or generate character art first.'}</small>
        <div className="imagestudio-references">
          {(info?.candidates || []).map(candidate => <label key={candidate.id} className={lock.referenceAssetIds.includes(candidate.id) ? 'imagestudio-ref selected' : 'imagestudio-ref'}>
            <input type="checkbox" aria-label={candidate.name} checked={lock.referenceAssetIds.includes(candidate.id)} onChange={() => toggle('referenceAssetIds', candidate.id)} />
            <img src={candidate.url} alt="" />
            <span>{candidate.name}</span>
          </label>)}
        </div>
      </fieldset>
      <Field label="Lock notes"><input value={lock.notes} onChange={event => setLock(current => ({ ...current, notes: event.target.value }))} maxLength={500} placeholder="Silver hair is a birthmark of the tide line." /></Field>
      <div className="imagestudio-actions">
        <Button icon={LockKeyhole} onClick={saveLock} disabled={!characterId}>Save visual lock</Button>
        <Button variant="ghost" icon={Upload} onClick={() => { setTabForUpload(); }}>Upload reference below</Button>
      </div>
      <UploadInline novelId={novelId} branchId={branchId} referenceFor={characterId} onUploaded={() => { onChanged(); loadLock(characterId).catch(() => {}); }} toast={toast} />
    </form>
    <ImageGrid images={gallery} onOpen={onOpen} empty={<EmptyState icon={Aperture} title="No character art yet" description="Choose a view and generate a portrait, sheet, expressions or clothing variations." />} />
  </div>;
  function setTabForUpload() {
    document.getElementById('imagestudio-upload')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.getElementById('imagestudio-upload-input')?.focus();
  }
}

function UploadInline({ novelId, branchId, referenceFor, onUploaded, toast }: { novelId: string; branchId: string; referenceFor?: string; onUploaded: () => void; toast: Toast }) {
  const [busy, setBusy] = useState(false);
  const upload = async (file: File) => {
    if (file.size > 8 * 1024 * 1024) { toast('Images are limited to 8 MB.', 'error'); return; }
    setBusy(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file); });
      await api(`/novels/${novelId}/images/upload`, { method: 'POST', body: JSON.stringify({ dataUrl, name: file.name, ...(referenceFor ? { referenceFor } : {}), branchId }) });
      toast('Image stored with your story.', 'success');
      onUploaded();
    } catch (error: any) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  return <div className="imagestudio-upload" id="imagestudio-upload">
    <label htmlFor="imagestudio-upload-input" className="imagestudio-upload-label"><Upload size={16}/> Upload an image{referenceFor ? ' as a reference' : ''}</label>
    <input id="imagestudio-upload-input" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={event => { const file = event.target.files?.[0]; if (file) upload(file).catch(() => {}); event.target.value = ''; }} />
    {busy && <LoaderCircle size={16} className="spin" aria-hidden="true"/>}
  </div>;
}

/* ------------------------------------------------------------------ scenes */

function ScenePanel({ chapters, characters, locations, images, busy, onGenerate, onOpen }: {
  chapters: any[]; characters: any[]; locations: { id: string; name: string }[]; images: ImageRecord[]; busy: string;
  onGenerate: (body: Record<string, any>, label: string) => Promise<Job | null>; onOpen: (image: ImageRecord) => void;
}) {
  const [form, setForm] = useState({ chapterId: chapters[0]?.id || '', text: '', characterIds: [] as string[], locationId: '', artStyle: 'Cinematic painted illustration', mood: '', palette: '', size: '1536x1024', count: 1 });
  const set = (key: string, value: any) => setForm(current => ({ ...current, [key]: value }));
  const chapter = chapters.find(item => item.id === form.chapterId);
  const excerpt = String(chapter?.content || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.chapterId && !form.text.trim()) return;
    await onGenerate({ ...form, chapterId: form.chapterId || null, locationId: form.locationId || null, palette: commaList(form.palette), count: Number(form.count), text: form.text || undefined }, 'Scene illustration');
  };
  return <div className="imagestudio-grid">
    <form className="card imagestudio-form" onSubmit={submit}>
      <SectionHeading title="Scene illustration" subtitle="Pick a chapter (or paste a passage) and the characters present. The selected chapter text becomes the scene brief." />
      <div className="imagestudio-fields">
        <Field label="Chapter"><select value={form.chapterId} onChange={event => set('chapterId', event.target.value)}><option value="">No chapter — describe below</option>{chapters.map(item => <option key={item.id} value={item.id}>Ch. {item.number} · {item.title}</option>)}</select></Field>
        <Field label="Location"><select value={form.locationId} onChange={event => set('locationId', event.target.value)}><option value="">Not specified</option>{locations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}</select></Field>
        <Field label="Mood"><input value={form.mood} onChange={event => set('mood', event.target.value)} maxLength={60} /></Field>
        <Field label="Art style"><input value={form.artStyle} onChange={event => set('artStyle', event.target.value)} maxLength={120} /></Field>
        <Field label="Colour palette"><input value={form.palette} onChange={event => set('palette', event.target.value)} placeholder="#1b1b2f, ember orange" /></Field>
        <Field label="Size"><select value={form.size} onChange={event => set('size', event.target.value)}>{['1536x1024', '1024x1024', '1024x1536', '1280x720'].map(size => <option key={size} value={size}>{size.replace('x', ' × ')}</option>)}</select></Field>
        <Field label="Images"><select value={form.count} onChange={event => set('count', Number(event.target.value))}>{[1, 2, 3, 4].map(count => <option key={count} value={count}>{count}</option>)}</select></Field>
      </div>
      <fieldset className="imagestudio-group">
        <legend>Characters present</legend>
        <small>Their canonical descriptions are added to the prompt.</small>
        <div className="imagestudio-lockgrid">
          {characters.map(item => <label key={item.id} className={form.characterIds.includes(item.id) ? 'imagestudio-check locked' : 'imagestudio-check'}>
            <input type="checkbox" checked={form.characterIds.includes(item.id)} onChange={() => set('characterIds', form.characterIds.includes(item.id) ? form.characterIds.filter(id => id !== item.id) : [...form.characterIds, item.id])} />
            <span>{item.name}</span>
          </label>)}
        </div>
      </fieldset>
      <Field label="Scene description or passage" hint={excerpt ? `Chapter excerpt: ${excerpt}…` : 'Optional when a chapter is selected.'}><textarea value={form.text} onChange={event => set('text', event.target.value)} rows={4} maxLength={4000} placeholder="The lanterns go out one by one along the causeway…" /></Field>
      <div className="imagestudio-actions"><Button type="submit" variant="primary" icon={Sparkles} loading={busy === '/images/scene'}>Generate scene</Button></div>
    </form>
    <ImageGrid images={images} onOpen={onOpen} empty={<EmptyState icon={Layers} title="No scene illustrations yet" description="Choose a chapter or write a passage, then generate the moment you want to see." />} />
  </div>;
}

/* ----------------------------------------------------------------- library */

function LibraryPanel({ novelId, branchId, images, selected, characters, busy, onSelect, onChanged, onQueue, toast, refreshStory }: {
  novelId: string; branchId: string; images: ImageRecord[]; selected: ImageRecord | null; characters: any[]; busy: string;
  onSelect: (id: string) => void; onChanged: () => Promise<void>;
  onQueue: (path: string, body: Record<string, any>, label: string) => Promise<Job | null>;
  toast: Toast; refreshStory: () => void;
}) {
  const [filter, setFilter] = useState('all');
  const [uploading, setUploading] = useState(false);
  const [edit, setEdit] = useState({ background: '', x: '0', y: '0', width: '', height: '', fit: 'cover', resizeWidth: '', resizeHeight: '', variations: 2 });
  const [type, setType] = useState({ title: '', author: '', font: 'serif', position: 'top', colour: '#f6efe2', visible: true });
  const [asset, setAsset] = useState({ entityId: '', type: 'Character portrait' });
  const filtered = images.filter(image => filter === 'all' || (filter === 'starred' ? image.starred : image.kind === filter));

  useEffect(() => {
    if (!selected) return;
    setType({
      title: selected.typography?.title || '', author: selected.typography?.author || '', font: selected.typography?.font || 'serif',
      position: selected.typography?.position || 'top', colour: selected.typography?.colour || '#f6efe2', visible: selected.typography?.visible !== false,
    });
    setEdit(current => ({ ...current, x: '0', y: '0', width: String(selected.width), height: String(selected.height), resizeWidth: String(selected.width), resizeHeight: String(selected.height), background: '' }));
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = async (body: Record<string, any>, message: string) => {
    if (!selected) return;
    try { await api(`/novels/${novelId}/images/${selected.id}`, { method: 'PATCH', body: JSON.stringify({ ...body, branchId }) }); toast(message, 'success'); await onChanged(); }
    catch (error: any) { toast(error.message, 'error'); }
  };
  const action = async (path: string, body: Record<string, any>, message: string) => {
    if (!selected) return;
    try { await api(`/novels/${novelId}/images/${selected.id}/${path}`, { method: 'POST', body: JSON.stringify({ ...body, branchId }) }); toast(message, 'success'); await onChanged(); refreshStory(); }
    catch (error: any) { toast(error.message, 'error'); }
  };
  const upload = async (file: File) => {
    if (file.size > 8 * 1024 * 1024) { toast('Images are limited to 8 MB.', 'error'); return; }
    setUploading(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file); });
      await api(`/novels/${novelId}/images/upload`, { method: 'POST', body: JSON.stringify({ dataUrl, name: file.name, branchId }) });
      toast('Upload stored.', 'success');
      await onChanged();
    } catch (error: any) { toast(error.message, 'error'); } finally { setUploading(false); }
  };

  return <div className="imagestudio-library">
    <div className="card imagestudio-library-main">
      <SectionHeading title="Asset library" subtitle="Every generated, uploaded and derived image for this story." action={<div className="imagestudio-upload-inline">
        <label htmlFor="imagestudio-library-upload" className="button secondary"><Upload size={16}/> Upload</label>
        <input id="imagestudio-library-upload" type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading} onChange={event => { const file = event.target.files?.[0]; if (file) upload(file).catch(() => {}); event.target.value = ''; }} />
      </div>} />
      <div className="imagestudio-filter" role="group" aria-label="Filter images">
        {[['all', 'All'], ['cover', 'Covers'], ['character', 'Characters'], ['scene', 'Scenes'], ['upload', 'Uploads'], ['starred', 'Starred']].map(([id, label]) => <button key={id} className={filter === id ? 'active' : ''} onClick={() => setFilter(id)} aria-pressed={filter === id}>{label}</button>)}
      </div>
      {!filtered.length ? <EmptyState icon={ImageIcon} title="Nothing here yet" description="Generate a cover concept, character sheet or scene — or upload an existing image." /> :
        <div className="imagestudio-grid-images">{filtered.map(image => <button key={image.id} className={`imagestudio-thumb ${selected?.id === image.id ? 'selected' : ''}`} onClick={() => onSelect(image.id)} aria-pressed={selected?.id === image.id}>
          <img src={image.url} alt="" loading="lazy" />
          <span className="imagestudio-thumb-meta"><strong>{image.name}</strong><small>{image.kind}{image.view ? ` · ${VIEW_LABELS[image.view] || image.view}` : ''} · {providerLabel(image.provider)} · {bytes(image.bytes)}</small></span>
          {image.starred && <Star size={14} className="imagestudio-star" aria-hidden="true"/>}
        </button>)}</div>}
    </div>

    {selected ? <div className="card imagestudio-detail">
      <div className="imagestudio-detail-head">
        <div><h2>{selected.name}</h2><p>{selected.width} × {selected.height} · {bytes(selected.bytes)} · {selected.mime} · {providerLabel(selected.provider)}{selected.model ? ` / ${selected.model}` : ''}</p></div>
        <Button variant="ghost" icon={X} onClick={() => onSelect('')} aria-label="Close image details">Close</Button>
      </div>
      <img className="imagestudio-preview" src={selected.url} alt={selected.name} />
      <div className="imagestudio-actions">
        <Button icon={Star} onClick={() => patch({ starred: !selected.starred }, selected.starred ? 'Star removed.' : 'Starred.')}>{selected.starred ? 'Unstar' : 'Star'}</Button>
        <Button icon={Download} onClick={() => downloadUrl(selected.url.replace(/^\/api/, ''), `${selected.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`).catch(error => toast(error.message, 'error'))}>Download</Button>
        <Button icon={Trash2} onClick={async () => {
          try { await api(`/novels/${novelId}/images/${selected.id}`, { method: 'DELETE', body: JSON.stringify({ branchId }) }); toast('Image deleted.'); onSelect(''); await onChanged(); }
          catch (error: any) { toast(error.message, 'error'); }
        }}>Delete</Button>
      </div>

      {selected.consistency && <div className="imagestudio-consistency">
        <ShieldCheck size={15}/>
        <span>{selected.consistency.characterName || 'Character'} · locked: {(selected.consistency.locked || []).join(', ') || 'none'}{selected.referenceNames?.length ? ` · references: ${selected.referenceNames.join(', ')}` : ''}</span>
      </div>}
      {selected.prompt && <details className="imagestudio-prompt"><summary>Prompt used</summary><p>{selected.prompt}</p>{selected.negative && <p className="imagestudio-muted">Negative: {selected.negative}</p>}<p className="imagestudio-muted">Seed {selected.seed} · {selected.provider} · {selected.editMode || selected.source}</p></details>}

      <hr className="imagestudio-rule" />
      <SectionHeading title="Typography overlay" subtitle="Title and author are editable separately from the artwork — nothing is burned into the image." />
      <div className="imagestudio-fields">
        <Field label="Title text"><input value={type.title} onChange={event => setType(current => ({ ...current, title: event.target.value }))} maxLength={160} /></Field>
        <Field label="Author text"><input value={type.author} onChange={event => setType(current => ({ ...current, author: event.target.value }))} maxLength={120} /></Field>
        <Field label="Font"><select value={type.font} onChange={event => setType(current => ({ ...current, font: event.target.value }))}>{['serif', 'sans-serif', 'display', 'monospace'].map(font => <option key={font} value={font}>{font}</option>)}</select></Field>
        <Field label="Position"><select value={type.position} onChange={event => setType(current => ({ ...current, position: event.target.value }))}>{['top', 'center', 'bottom'].map(position => <option key={position} value={position}>{position}</option>)}</select></Field>
        <Field label="Colour"><input type="color" value={type.colour} onChange={event => setType(current => ({ ...current, colour: event.target.value }))} /></Field>
        <Field label="Show overlay"><select value={type.visible ? 'yes' : 'no'} onChange={event => setType(current => ({ ...current, visible: event.target.value === 'yes' }))}><option value="yes">Visible</option><option value="no">Hidden</option></select></Field>
      </div>
      <div className="imagestudio-actions">
        <Button icon={Type} onClick={() => patch({ typography: type }, 'Typography saved.')}>Save typography</Button>
        <Button variant="primary" icon={ImageIcon} onClick={() => action('apply-cover', { title: type.title, author: type.author }, 'Cover applied to this story.')}>Use as story cover</Button>
        <Button icon={Layers} onClick={() => action('apply-asset', { entityId: asset.entityId || null, type: asset.type }, 'Linked as a visual asset.')}>Save as asset</Button>
      </div>
      <div className="imagestudio-fields">
        <Field label="Asset type"><select value={asset.type} onChange={event => setAsset(current => ({ ...current, type: event.target.value }))}>{['Character portrait', 'Reference', 'Cover'].map(item => <option key={item} value={item}>{item}</option>)}</select></Field>
        <Field label="Attach to entity"><select value={asset.entityId} onChange={event => setAsset(current => ({ ...current, entityId: event.target.value }))}><option value="">Not attached</option>{characters.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
      </div>

      <hr className="imagestudio-rule" />
      <SectionHeading title="Regenerate & edit" subtitle="Edits never overwrite the original: derived images are stored as new versions with their parent recorded." />
      <div className="imagestudio-actions">
        <Button icon={Wand2} onClick={async () => { await onQueue(`/images/${selected.id}/regenerate`, { count: 1 }, 'Regeneration'); }}>Regenerate</Button>
        <Button icon={Layers} onClick={async () => { await onQueue(`/images/${selected.id}/variations`, { count: Number(edit.variations) }, 'Variations'); }}>Variations ({edit.variations})</Button>
        <Field label="Variations count"><select value={edit.variations} onChange={event => setEdit(current => ({ ...current, variations: Number(event.target.value) }))}>{[1, 2, 3, 4].map(value => <option key={value} value={value}>{value}</option>)}</select></Field>
      </div>
      <div className="imagestudio-editrow">
        <Field label="New background" hint="Re-renders with a new environment; ComfyUI uses its img2img workflow."><input value={edit.background} onChange={event => setEdit(current => ({ ...current, background: event.target.value }))} maxLength={600} /></Field>
        <Button icon={Palette} onClick={() => action('background', { background: edit.background }, 'Background change queued.')} disabled={!edit.background.trim()}>Change background</Button>
      </div>

      <div className="imagestudio-fields">
        <Field label="Crop x"><input type="number" min={0} value={edit.x} onChange={event => setEdit(current => ({ ...current, x: event.target.value }))} /></Field>
        <Field label="Crop y"><input type="number" min={0} value={edit.y} onChange={event => setEdit(current => ({ ...current, y: event.target.value }))} /></Field>
        <Field label="Crop width"><input type="number" min={1} value={edit.width} onChange={event => setEdit(current => ({ ...current, width: event.target.value }))} /></Field>
        <Field label="Crop height"><input type="number" min={1} value={edit.height} onChange={event => setEdit(current => ({ ...current, height: event.target.value }))} /></Field>
      </div>
      <Button icon={Crop} onClick={() => action('crop', { x: Number(edit.x), y: Number(edit.y), width: Number(edit.width), height: Number(edit.height) }, 'Crop saved as a new image.')}>Crop image</Button>

      <div className="imagestudio-fields">
        <Field label="Resize width"><input type="number" min={32} max={4096} value={edit.resizeWidth} onChange={event => setEdit(current => ({ ...current, resizeWidth: event.target.value }))} /></Field>
        <Field label="Resize height"><input type="number" min={32} max={4096} value={edit.resizeHeight} onChange={event => setEdit(current => ({ ...current, resizeHeight: event.target.value }))} /></Field>
        <Field label="Fit"><select value={edit.fit} onChange={event => setEdit(current => ({ ...current, fit: event.target.value }))}><option value="cover">Cover</option><option value="contain">Contain</option></select></Field>
      </div>
      <Button icon={SlidersHorizontal} onClick={() => action('resize', { width: Number(edit.resizeWidth), height: Number(edit.resizeHeight), fit: edit.fit }, 'Resized copy saved.')}>Resize image</Button>
      {busy && <p className="imagestudio-muted"><LoaderCircle size={14} className="spin"/> Working…</p>}
    </div> : <div className="card imagestudio-detail imagestudio-detail-empty"><EmptyState icon={SlidersHorizontal} title="Select an image" description="Choose any thumbnail to edit it: typography, regeneration, variations, background, crop and resize." /></div>}
  </div>;
}

/* ------------------------------------------------------------------ engine */

function EnginePanel({ novelId, status, onSaved, toast }: { novelId: string; status: ProviderStatus; onSaved: () => Promise<void>; toast: Toast }) {
  const [provider, setProvider] = useState(status.settings.provider || 'auto');
  const [retries, setRetries] = useState(status.settings.retries ?? 1);
  const [comfy, setComfy] = useState({
    baseUrl: status.settings.comfyui?.baseUrl || '', checkpoint: status.settings.comfyui?.checkpoint || '',
    workflow: status.settings.comfyui?.workflow || '', negative: status.settings.comfyui?.negative || '',
    steps: status.settings.comfyui?.steps ?? 24, cfg: status.settings.comfyui?.cfg ?? 6.5, denoise: status.settings.comfyui?.denoise ?? 0.75,
  });
  const [openai, setOpenai] = useState({ model: status.settings.openai?.model || 'gpt-image-1', baseUrl: status.settings.openai?.baseUrl || '' });
  const [models, setModels] = useState<string[] | null>(null);
  const [storage, setStorage] = useState<Storage>(status.storage);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      const result = await api<any>('/images/settings', { method: 'PUT', body: JSON.stringify({ provider, retries: Number(retries), comfyui: comfy, openai }) });
      const summary = await api<Storage>('/images/storage');
      setStorage(summary);
      toast(`Saved. Active provider: ${result.active}.`, 'success');
      await onSaved();
    } catch (error: any) { toast(error.message, 'error'); } finally { setBusy(false); }
  };
  const loadModels = async (id: string) => {
    try {
      const result = await api<{ models: string[] }>(`/images/providers/${id}/models`);
      setModels(result.models);
      toast(result.models.length ? `${result.models.length} models available.` : 'This provider reported no models — the configured default will be used.', result.models.length ? 'success' : 'info');
    } catch (error: any) { toast(error.message, 'error'); }
  };

  return <div className="imagestudio-grid">
    <section className="card imagestudio-form">
      <SectionHeading title="Provider configuration" subtitle="No provider is hardcoded: ComfyUI workflows are editable, OpenAI-compatible endpoints are optional, and the built-in renderer always works offline." />
      <div className="imagestudio-providers">
        {status.providers.map(item => <div key={item.id} className={`imagestudio-provider ${status.active === item.id ? 'active' : ''}`}>
          <div><strong>{item.label}</strong><small>{item.id}{item.supportsWorkflow ? ' · editable workflow' : ''}{item.supportsReferenceUpload ? ' · reference upload' : ''}</small></div>
          <Badge tone={item.id === status.active ? 'teal' : item.configured ? 'amber' : 'neutral'} dot>{item.id === status.active ? 'active' : item.configured ? 'configured' : 'not configured'}</Badge>
          {item.id !== 'local' && <Button variant="ghost" icon={Sparkles} onClick={() => loadModels(item.id)}>List models</Button>}
        </div>)}
      </div>
      {models && <p className="imagestudio-muted">Models: {models.slice(0, 24).join(', ') || 'none reported'}</p>}
      <div className="imagestudio-fields">
        <Field label="Generation provider"><select value={provider} onChange={event => setProvider(event.target.value)}>
          <option value="auto">Auto — ComfyUI, then OpenAI, then built-in</option>
          <option value="comfyui">ComfyUI (self-hosted)</option>
          <option value="openai">OpenAI-compatible images</option>
          <option value="local">Built-in renderer (offline)</option>
        </select></Field>
        <Field label="Automatic retries"><select value={retries} onChange={event => setRetries(Number(event.target.value))}>{[0, 1, 2, 3].map(value => <option key={value} value={value}>{value}</option>)}</select></Field>
      </div>
      <details className="imagestudio-settings" open>
        <summary>ComfyUI</summary>
        <div className="imagestudio-fields">
          <Field label="Base URL" hint="e.g. http://127.0.0.1:8188"><input value={comfy.baseUrl} onChange={event => setComfy(current => ({ ...current, baseUrl: event.target.value }))} placeholder="http://127.0.0.1:8188" /></Field>
          <Field label="Checkpoint" hint="Checkpoint filename advertised by ComfyUI."><input value={comfy.checkpoint} onChange={event => setComfy(current => ({ ...current, checkpoint: event.target.value }))} /></Field>
          <Field label="Default negative prompt"><input value={comfy.negative} onChange={event => setComfy(current => ({ ...current, negative: event.target.value }))} /></Field>
          <Field label="Steps"><input type="number" min={1} max={150} value={comfy.steps} onChange={event => setComfy(current => ({ ...current, steps: Number(event.target.value) }))} /></Field>
          <Field label="CFG"><input type="number" step="0.1" min={0} max={30} value={comfy.cfg} onChange={event => setComfy(current => ({ ...current, cfg: Number(event.target.value) }))} /></Field>
          <Field label="Denoise"><input type="number" step="0.05" min={0} max={1} value={comfy.denoise} onChange={event => setComfy(current => ({ ...current, denoise: Number(event.target.value) }))} /></Field>
        </div>
        <Field label="Workflow template (JSON)" hint="Placeholders: {{prompt}} {{negative}} {{width}} {{height}} {{seed}} {{steps}} {{cfg}} {{denoise}} {{checkpoint}} {{image}}">
          <textarea value={comfy.workflow} onChange={event => setComfy(current => ({ ...current, workflow: event.target.value }))} rows={8} spellCheck={false} placeholder="Leave empty to use the built-in txt2img workflow" />
        </Field>
        <Button icon={RefreshCw} onClick={() => setComfy(current => ({ ...current, workflow: '' }))}>Use built-in workflow</Button>
      </details>
      <details className="imagestudio-settings">
        <summary>OpenAI-compatible images</summary>
        <div className="imagestudio-fields">
          <Field label="Model"><input value={openai.model} onChange={event => setOpenai(current => ({ ...current, model: event.target.value }))} /></Field>
          <Field label="Base URL" hint="Optional — point at any compatible endpoint."><input value={openai.baseUrl} onChange={event => setOpenai(current => ({ ...current, baseUrl: event.target.value }))} placeholder="https://api.openai.com/v1" /></Field>
        </div>
        <p className="imagestudio-muted">Set OPENAI_API_KEY on the server. Keys are never stored in the story document.</p>
      </details>
      <div className="imagestudio-actions"><Button variant="primary" onClick={save} loading={busy}>Save provider settings</Button></div>
    </section>

    <section className="card imagestudio-storage">
      <SectionHeading title="Storage" subtitle="Generated images are stored through the configured backend (local disk or S3) and served via /api/files." />
      <Progress value={storage.percent} label="Image storage used" />
      <p><strong>{bytes(storage.bytes)}</strong> of {bytes(storage.limitBytes)} used · {storage.images} images</p>
      <p className="imagestudio-muted">Quota is set with INKVERSE_IMAGE_QUOTA_MB. Derived crops/resizes and uploads count too.</p>
      <Button icon={Trash2} onClick={async () => {
        try { const result = await api<any>('/images/storage/prune', { method: 'POST', body: JSON.stringify({ keepNewest: 20 }) }); setStorage(result.storage); toast(`Removed ${result.removed} unstarred images.`, 'success'); await onSaved(); }
        catch (error: any) { toast(error.message, 'error'); }
      }}>Prune old unstarred images</Button>
      <hr className="imagestudio-rule" />
      <p className="imagestudio-muted">Story: {novelId}</p>
    </section>
  </div>;
}

/* --------------------------------------------------------------- image grid */

function ImageGrid({ images, onOpen, empty }: { images: ImageRecord[]; onOpen: (image: ImageRecord) => void; empty: React.ReactNode }) {
  if (!images.length) return <div className="card imagestudio-gallery">{empty}</div>;
  return <div className="card imagestudio-gallery">
    <SectionHeading title={`${images.length} image${images.length === 1 ? '' : 's'}`} subtitle="Open any image to edit typography, crop, resize, regenerate or change its background." />
    <div className="imagestudio-grid-images">{images.map(image => <button key={image.id} className="imagestudio-thumb" onClick={() => onOpen(image)}>
      <img src={image.url} alt="" loading="lazy" />
      <span className="imagestudio-thumb-meta"><strong>{image.name}</strong><small>{image.kind}{image.view ? ` · ${VIEW_LABELS[image.view] || image.view}` : ''} · {image.width}×{image.height}</small></span>
    </button>)}</div>
  </div>;
}
