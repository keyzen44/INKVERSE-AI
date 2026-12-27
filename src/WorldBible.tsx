import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpenText, Compass, Globe2, MapPin, Plus, RefreshCw, Save, Search, Sparkles, Trash2, TriangleAlert, Waypoints } from 'lucide-react';
import { api } from './api';
import { useApp } from './context';
import { Badge, Button, EmptyState, Field, PageHeading } from './ui';
import './worldbible.css';

/*
 * Phase 4 — World Builder UI.
 *
 * Five connected views over the same universe: the world document, the
 * location hierarchy, the world bible, the timeline board (with periods,
 * dependencies, flashbacks and alternate timelines) and the retrieval
 * preview that shows exactly what the AI will be told before it writes.
 * Everything shown here is editable field by field.
 */

const WORLD_FIELDS: { key: string; label: string; rows?: number; list?: boolean; hint?: string }[] = [
  { key: 'name', label: 'World name' },
  { key: 'genre', label: 'Genre' },
  { key: 'description', label: 'Description', rows: 3 },
  { key: 'history', label: 'Historical background', rows: 3 },
  { key: 'geography', label: 'Geography', rows: 3 },
  { key: 'civilizations', label: 'Civilizations', list: true, hint: 'Comma separated' },
  { key: 'cultures', label: 'Cultures', list: true, hint: 'Comma separated' },
  { key: 'languages', label: 'Languages', list: true, hint: 'Comma separated' },
  { key: 'politics', label: 'Political systems', rows: 3 },
  { key: 'technology', label: 'Technology', rows: 3 },
  { key: 'magic', label: 'Magic systems', rows: 3 },
  { key: 'species', label: 'Species', list: true, hint: 'Comma separated' },
];

const LOCATION_KINDS = ['continent', 'country', 'city', 'village', 'building', 'forest', 'mountain', 'ocean', 'secret'];
const EVENT_TYPES = ['Story event', 'Historical', 'Planned', 'Flashback', 'Future'];
const BIBLE_KINDS = [
  { id: 'rule', label: 'World rule' },
  { id: 'magic', label: 'Magic rule' },
  { id: 'lore', label: 'Lore' },
  { id: 'object', label: 'Important object' },
  { id: 'history', label: 'Historical event' },
];
const TABS = [
  { id: 'world', label: 'World', icon: Globe2 },
  { id: 'locations', label: 'Locations', icon: MapPin },
  { id: 'bible', label: 'World bible', icon: BookOpenText },
  { id: 'timeline', label: 'Timeline', icon: Waypoints },
  { id: 'context', label: 'AI context', icon: Sparkles },
] as const;

type Tab = typeof TABS[number]['id'];
type LocationNode = { id: string; name: string; kind: string; parentId: string | null; secret: boolean; revealChapter: number | null; children: LocationNode[]; description?: string };
type TimelineEvent = {
  id: string; title: string; chapter: number | null; order: number; type: string; date: string; description: string;
  flashback: boolean; periodId: string | null; periodName: string | null; timelineId: string; timelineName: string;
  dependsOn: string[]; dependsOnTitles: string[]; characters: string[]; characterIds: string[];
  locationId: string | null; locationName: string | null; importance: number;
};
type Board = {
  events: TimelineEvent[]; periods: { id: string; name: string; description?: string; start?: string; end?: string; eventCount?: number }[];
  timelines: { id: string; name: string; basedOn?: string | null; eventCount?: number }[];
  warnings: { kind: string; message: string }[]; maxChapter: number; eventTypes: string[];
};
type Bible = { items: { id: string; kind: string; title: string; summary: string; forbidden?: string[]; chapter?: number | null }[]; sections: { kind: string; label: string; items: Bible['items'] }[]; total: number };
type Preview = { items: { id: string; kind: string; title: string; excerpt: string; score: number; reason: string; secret: boolean; hidden: boolean }[]; lines: string[]; chapter: number; total: number; embedding: string };
type VectorStatus = { available: boolean; storage: string; reason?: string; model: string; dimensions: number };

const listToText = (value: unknown) => (Array.isArray(value) ? value.join(', ') : '');
const textToList = (value: string) => value.split(',').map(item => item.trim()).filter(Boolean);

export default function WorldBiblePage() {
  const { story, toast, mutate } = useApp();
  const novelId = story.id;
  const branchId = story.branchId;
  const suffix = useMemo(() => `?branchId=${encodeURIComponent(branchId)}`, [branchId]);
  const [tab, setTab] = useState<Tab>('world');

  const [world, setWorld] = useState<Record<string, any>>({});
  const [form, setForm] = useState<Record<string, string>>({});
  const [completeness, setCompleteness] = useState({ filled: 0, total: 12, percent: 0 });
  const [savingWorld, setSavingWorld] = useState(false);

  const [locations, setLocations] = useState<LocationNode[]>([]);
  const [places, setPlaces] = useState<{ id: string; name: string }[]>([]);
  const [locationWarnings, setLocationWarnings] = useState<{ message: string }[]>([]);
  const [newLocation, setNewLocation] = useState({ name: '', kind: 'city', parentId: '', secret: false, revealChapter: '' });

  const [bible, setBible] = useState<Bible>({ items: [], sections: [], total: 0 });
  const [bibleQuery, setBibleQuery] = useState('');
  const [entry, setEntry] = useState({ kind: 'rule', title: '', summary: '', forbidden: '' });

  const [board, setBoard] = useState<Board>({ events: [], periods: [], timelines: [], warnings: [], maxChapter: 0, eventTypes: EVENT_TYPES });
  const [timelineId, setTimelineId] = useState('main');
  const [eventForm, setEventForm] = useState({ title: '', chapter: '1', order: '', date: '', type: 'Story event', periodId: '', locationId: '', characterIds: [] as string[], dependsOn: [] as string[], flashback: false, description: '' });
  const [periodForm, setPeriodForm] = useState({ name: '', start: '', end: '' });
  const [alternateForm, setAlternateForm] = useState({ name: '', branchChapter: '' });

  const [previewQuery, setPreviewQuery] = useState('');
  const [previewChapter, setPreviewChapter] = useState('');
  const [includeHidden, setIncludeHidden] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [vector, setVector] = useState<VectorStatus | null>(null);

  const loadWorld = useCallback(async () => {
    const result = await api<{ world: Record<string, any>; completeness: typeof completeness }>(`/novels/${novelId}/world${suffix}`);
    setWorld(result.world);
    setForm(Object.fromEntries(WORLD_FIELDS.map(field => [field.key, field.list ? listToText(result.world[field.key]) : String(result.world[field.key] ?? '')])));
    setCompleteness(result.completeness);
  }, [novelId, suffix]);

  const loadLocations = useCallback(async () => {
    const result = await api<{ tree: LocationNode[]; locations: LocationNode[]; warnings: { message: string }[] }>(`/novels/${novelId}/locations${suffix}`);
    setLocations(result.tree);
    setLocationWarnings(result.warnings || []);
  }, [novelId, suffix]);

  const loadBible = useCallback(async (query = '') => {
    setBible(await api<Bible>(`/novels/${novelId}/world-bible${suffix}${query ? `&q=${encodeURIComponent(query)}` : ''}`));
  }, [novelId, suffix]);

  const loadBoard = useCallback(async (scope = timelineId) => {
    const [result, placesResult] = await Promise.all([
      api<Board>(`/novels/${novelId}/timeline-board${suffix}&timeline=${encodeURIComponent(scope)}`),
      api<{ locations: { id: string; name: string }[] }>(`/novels/${novelId}/locations${suffix}`),
    ]);
    setBoard(result);
    setPlaces(placesResult.locations);
  }, [novelId, suffix, timelineId]);

  useEffect(() => {
    (async () => {
      try {
        if (tab === 'world') await loadWorld();
        if (tab === 'locations') await loadLocations();
        if (tab === 'bible') await loadBible(bibleQuery);
        if (tab === 'timeline') await loadBoard(timelineId);
        if (tab === 'context') {
          const chapters = story.data.chapters;
          if (!previewChapter && chapters.length) setPreviewChapter(chapters[0].id);
          setVector(await api<VectorStatus>('/context/vector/status'));
        }
      } catch (error: any) { toast(error.message, 'error'); }
    })();
  }, [tab, loadWorld, loadLocations, loadBible, loadBoard, timelineId, toast, story.data.chapters, previewChapter, bibleQuery]);

  const saveWorld = async () => {
    setSavingWorld(true);
    try {
      const body: Record<string, any> = {};
      for (const field of WORLD_FIELDS) body[field.key] = field.list ? textToList(form[field.key] || '') : (form[field.key] || '');
      const result = await api<{ world: Record<string, any>; completeness: typeof completeness }>(`/novels/${novelId}/world`, { method: 'PUT', body: JSON.stringify({ ...body, branchId }) });
      setWorld(result.world);
      setCompleteness(result.completeness);
      toast('World saved.');
    } catch (error: any) { toast(error.message, 'error'); } finally { setSavingWorld(false); }
  };

  const addLocation = async () => {
    if (!newLocation.name.trim()) { toast('Give the location a name.', 'error'); return; }
    try {
      const body: Record<string, any> = { name: newLocation.name, kind: newLocation.kind, secret: newLocation.secret, branchId };
      if (newLocation.parentId) body.parentId = newLocation.parentId;
      if (newLocation.revealChapter) body.revealChapter = Number(newLocation.revealChapter);
      const result = await api<{ tree: LocationNode[]; warnings: { message: string }[] }>(`/novels/${novelId}/locations`, { method: 'POST', body: JSON.stringify(body) });
      setLocations(result.tree);
      setLocationWarnings(result.warnings || []);
      setNewLocation({ name: '', kind: 'city', parentId: '', secret: false, revealChapter: '' });
      toast('Location added.');
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const patchLocation = async (id: string, body: Record<string, any>) => {
    try {
      const result = await api<{ tree: LocationNode[]; warnings: { message: string }[] }>(`/novels/${novelId}/locations/${id}`, { method: 'PATCH', body: JSON.stringify({ ...body, branchId }) });
      setLocations(result.tree);
      setLocationWarnings(result.warnings || []);
      toast('Location updated.');
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const deleteLocation = async (id: string) => {
    if (!confirm('Delete this location? Child locations stay, but lose their parent.')) return;
    try {
      const result = await api<{ tree: LocationNode[]; warnings: { message: string }[] }>(`/novels/${novelId}/locations/${id}`, { method: 'DELETE', body: JSON.stringify({ branchId }) });
      setLocations(result.tree);
      setLocationWarnings(result.warnings || []);
      toast('Location deleted.');
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const addEntry = async () => {
    if (!entry.title.trim()) { toast('Give this entry a title.', 'error'); return; }
    try {
      const result = await api<{ bible: Bible }>(`/novels/${novelId}/world-bible/entries`, { method: 'POST', body: JSON.stringify({ ...entry, forbidden: textToList(entry.forbidden), branchId }) });
      setBible(result.bible);
      setEntry({ kind: entry.kind, title: '', summary: '', forbidden: '' });
      toast('Added to the world bible.');
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const deleteEntry = async (id: string) => {
    if (!confirm('Delete this world bible entry?')) return;
    try {
      const result = await api<{ bible: Bible }>(`/novels/${novelId}/world-bible/entries/${id}`, { method: 'DELETE', body: JSON.stringify({ branchId }) });
      setBible(result.bible);
      toast('Entry deleted.');
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const addEvent = async () => {
    if (!eventForm.title.trim()) { toast('An event needs a title.', 'error'); return; }
    const body: Record<string, any> = {
      title: eventForm.title, chapter: Number(eventForm.chapter) || 1, date: eventForm.date, type: eventForm.type,
      description: eventForm.description, flashback: eventForm.flashback, timelineId, branchId,
    };
    if (eventForm.order !== '') body.order = Number(eventForm.order);
    if (eventForm.periodId) body.periodId = eventForm.periodId;
    if (eventForm.locationId) body.locationId = eventForm.locationId;
    if (eventForm.characterIds.length) body.characterIds = eventForm.characterIds;
    if (eventForm.dependsOn.length) body.dependsOn = eventForm.dependsOn;
    try {
      const result = await api<{ board: Board }>(`/novels/${novelId}/timeline/events`, { method: 'POST', body: JSON.stringify(body) });
      setBoard(result.board);
      setEventForm({ ...eventForm, title: '', order: '', date: '', description: '', dependsOn: [], characterIds: [] });
      toast('Event added to the timeline.');
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const deleteEvent = async (id: string) => {
    if (!confirm('Delete this timeline event?')) return;
    try {
      const result = await api<{ board: Board }>(`/novels/${novelId}/timeline/events/${id}`, { method: 'DELETE', body: JSON.stringify({ branchId }) });
      setBoard(result.board);
      toast('Event removed.');
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const addPeriod = async () => {
    if (!periodForm.name.trim()) { toast('A historical period needs a name.', 'error'); return; }
    try {
      await api(`/novels/${novelId}/timeline/periods`, { method: 'POST', body: JSON.stringify({ ...periodForm, branchId }) });
      setPeriodForm({ name: '', start: '', end: '' });
      await loadBoard(timelineId);
      toast('Historical period added.');
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const addAlternate = async () => {
    if (!alternateForm.name.trim()) { toast('Give this timeline a name.', 'error'); return; }
    try {
      const body: Record<string, any> = { name: alternateForm.name, basedOn: 'main', branchId };
      if (alternateForm.branchChapter) body.branchChapter = Number(alternateForm.branchChapter);
      const result = await api<{ timeline: { id: string } }>(`/novels/${novelId}/timeline/timelines`, { method: 'POST', body: JSON.stringify(body) });
      setAlternateForm({ name: '', branchChapter: '' });
      setTimelineId(result.timeline.id);
      toast('Alternate timeline created.');
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const runPreview = async () => {
    try {
      const body: Record<string, any> = { query: previewQuery, includeHidden, branchId };
      if (previewChapter) body.chapterId = previewChapter;
      setPreview(await api<Preview>(`/novels/${novelId}/context/preview`, { method: 'POST', body: JSON.stringify(body) }));
    } catch (error: any) { toast(error.message, 'error'); }
  };

  const renderTree = (nodes: LocationNode[], depth = 0) => nodes.map(node => (
    <li key={node.id} className="worldb-location" style={{ paddingLeft: depth * 16 }}>
      <div className="worldb-location-row">
        <span className={`worldb-location-kind kind-${node.kind}`}>{node.kind}</span>
        <strong>{node.name}</strong>
        {node.secret && <Badge tone="amber">Secret{node.revealChapter ? ` · ch ${node.revealChapter}` : ''}</Badge>}
        <div className="worldb-location-actions">
          <select aria-label={`Kind for ${node.name}`} value={node.kind} onChange={event => patchLocation(node.id, { kind: event.target.value })}>
            {LOCATION_KINDS.map(kind => <option key={kind} value={kind}>{kind}</option>)}
          </select>
          <select aria-label={`Parent for ${node.name}`} value={node.parentId || ''} onChange={event => patchLocation(node.id, { parentId: event.target.value || null })}>
            <option value="">No parent</option>
            {flatten(locations).filter(option => option.id !== node.id).map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
          <button className="icon-button" aria-label={`Delete ${node.name}`} onClick={() => deleteLocation(node.id)}><Trash2 size={15} /></button>
        </div>
      </div>
      {node.children.length > 0 && <ul>{renderTree(node.children, depth + 1)}</ul>}
    </li>
  ));

  return <>
    <PageHeading eyebrow="STORY INTELLIGENCE" title="World builder" description="One connected universe: world rules, places, history, and the memory the AI is allowed to use." action={<Button icon={RefreshCw} onClick={() => { loadWorld().catch(() => {}); loadLocations().catch(() => {}); loadBible(bibleQuery).catch(() => {}); loadBoard(timelineId).catch(() => {}); }}>Refresh</Button>} />
    <div className="filter-tabs worldb-tabs" role="tablist" aria-label="World builder sections">
      {TABS.map(item => <button key={item.id} role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'active' : ''} onClick={() => setTab(item.id)}><item.icon size={15} />{item.label}</button>)}
    </div>

    {tab === 'world' && <div className="worldb-grid">
      <section className="card">
        <div className="card-heading"><div className="heading-title"><Globe2 size={18} /><h2>The world document</h2></div><Badge tone={completeness.percent >= 80 ? 'green' : 'neutral'}>{completeness.percent}% complete</Badge></div>
        <p className="muted small">Every field is editable and saved as canon. Retrieval uses these facts whenever a scene needs them.</p>
        <div className="form-grid worldb-form">
          {WORLD_FIELDS.map(field => <Field key={field.key} label={field.label} hint={field.hint}>
            {field.list
              ? <input aria-label={field.label} value={form[field.key] || ''} onChange={event => setForm({ ...form, [field.key]: event.target.value })} placeholder="Comma separated" />
              : field.rows
                ? <textarea aria-label={field.label} rows={field.rows} value={form[field.key] || ''} onChange={event => setForm({ ...form, [field.key]: event.target.value })} />
                : <input aria-label={field.label} value={form[field.key] || ''} onChange={event => setForm({ ...form, [field.key]: event.target.value })} />}
          </Field>)}
        </div>
        <div className="worldb-actions"><Button icon={Save} variant="primary" loading={savingWorld} disabled={savingWorld} onClick={saveWorld}>{savingWorld ? 'Saving…' : 'Save world'}</Button></div>
      </section>
      <aside className="card worldb-side">
        <div className="card-heading"><div className="heading-title"><Compass size={18} /><h2>What this becomes</h2></div></div>
        <ul className="worldb-checklist">
          <li className={world.name ? 'done' : ''}>Named world with a genre</li>
          <li className={world.history ? 'done' : ''}>History the story can reference</li>
          <li className={world.geography ? 'done' : ''}>Geography for locations and travel</li>
          <li className={world.magic ? 'done' : ''}>Magic or technology rules the guardian can check</li>
          <li className={world.politics ? 'done' : ''}>Politics and cultures for conflict</li>
        </ul>
        <p className="muted small">World rules saved in the bible are checked against every chapter by the continuity guardian.</p>
      </aside>
    </div>}

    {tab === 'locations' && <div className="worldb-grid">
      <section className="card">
        <div className="card-heading"><div className="heading-title"><MapPin size={18} /><h2>Location hierarchy</h2></div><Badge tone="neutral">{flatten(locations).length} places</Badge></div>
        {locations.length === 0 ? <EmptyState icon={MapPin} title="No locations yet" description="Start with a continent or a city; everything else can nest inside it." /> : <ul className="worldb-tree">{renderTree(locations)}</ul>}
        {locationWarnings.length > 0 && <div className="worldb-warnings">{locationWarnings.map((warning, index) => <p key={index}><TriangleAlert size={15} />{warning.message}</p>)}</div>}
      </section>
      <aside className="card worldb-side">
        <div className="card-heading"><div className="heading-title"><Plus size={18} /><h2>Add a location</h2></div></div>
        <Field label="Name"><input aria-label="New location name" value={newLocation.name} onChange={event => setNewLocation({ ...newLocation, name: event.target.value })} /></Field>
        <Field label="Kind"><select aria-label="New location kind" value={newLocation.kind} onChange={event => setNewLocation({ ...newLocation, kind: event.target.value, secret: event.target.value === 'secret' })}>{LOCATION_KINDS.map(kind => <option key={kind} value={kind}>{kind}</option>)}</select></Field>
        <Field label="Inside"><select aria-label="New location parent" value={newLocation.parentId} onChange={event => setNewLocation({ ...newLocation, parentId: event.target.value })}><option value="">Nothing — a root place</option>{flatten(locations).map(node => <option key={node.id} value={node.id}>{node.name}</option>)}</select></Field>
        <Field label="Secret reveal chapter" hint="Optional gate for AI context"><input aria-label="Secret reveal chapter" type="number" min="1" value={newLocation.revealChapter} onChange={event => setNewLocation({ ...newLocation, revealChapter: event.target.value })} /></Field>
        <div className="worldb-actions"><Button icon={Plus} variant="primary" onClick={addLocation}>Add location</Button></div>
      </aside>
    </div>}

    {tab === 'bible' && <div className="worldb-grid">
      <section className="card">
        <div className="card-heading"><div className="heading-title"><BookOpenText size={18} /><h2>World bible</h2></div><Badge tone="neutral">{bible.total} entries</Badge></div>
        <div className="search-field worldb-search"><Search size={16} /><input aria-label="Search world bible" placeholder="Search rules, lore, objects, history…" value={bibleQuery} onChange={event => setBibleQuery(event.target.value)} /></div>
        {bible.total === 0 ? <EmptyState icon={BookOpenText} title="The bible is empty" description="Add a world rule, a magic law, lore, an object, or a piece of history." /> : bible.sections.filter(section => section.items.length > 0).map(section => <section key={section.kind} className="worldb-bible-section">
          <h3>{section.label}<span>{section.items.length}</span></h3>
          {section.items.map(item => <article key={item.id} className="worldb-entry">
            <div><strong>{item.title}</strong><Badge tone={item.kind === 'magic' ? 'purple' : item.kind === 'character' ? 'green' : 'neutral'}>{item.kind}</Badge></div>
            {item.summary && <p>{item.summary}</p>}
            {item.forbidden && item.forbidden.length > 0 && <p className="worldb-forbidden">Forbidden: {item.forbidden.join(' · ')}</p>}
            <div className="worldb-entry-foot">{item.chapter ? <span className="muted small">Chapter {item.chapter}</span> : <span />}<button className="icon-button" aria-label={`Delete ${item.title}`} onClick={() => deleteEntry(item.id)}><Trash2 size={15} /></button></div>
          </article>)}
        </section>)}
      </section>
      <aside className="card worldb-side">
        <div className="card-heading"><div className="heading-title"><Plus size={18} /><h2>Add an entry</h2></div></div>
        <Field label="Kind"><select aria-label="New entry kind" value={entry.kind} onChange={event => setEntry({ ...entry, kind: event.target.value })}>{BIBLE_KINDS.map(kind => <option key={kind.id} value={kind.id}>{kind.label}</option>)}</select></Field>
        <Field label="Title"><input aria-label="New entry title" value={entry.title} onChange={event => setEntry({ ...entry, title: event.target.value })} /></Field>
        <Field label="Summary"><textarea aria-label="New entry summary" rows={3} value={entry.summary} onChange={event => setEntry({ ...entry, summary: event.target.value })} /></Field>
        {(entry.kind === 'rule' || entry.kind === 'magic') && <Field label="Forbidden in the story" hint="Comma separated; the guardian checks every chapter"><input aria-label="Forbidden phrases" value={entry.forbidden} onChange={event => setEntry({ ...entry, forbidden: event.target.value })} /></Field>}
        <div className="worldb-actions"><Button icon={Plus} variant="primary" onClick={addEntry}>Add to bible</Button></div>
      </aside>
    </div>}

    {tab === 'timeline' && <div className="worldb-grid">
      <section className="card">
        <div className="card-heading"><div className="heading-title"><Waypoints size={18} /><h2>Timeline board</h2></div>
          <select aria-label="Timeline" value={timelineId} onChange={event => { setTimelineId(event.target.value); loadBoard(event.target.value).catch((error: any) => toast(error.message, 'error')); }}>
            {board.timelines.map(item => <option key={item.id} value={item.id}>{item.name}{item.id === 'main' ? ' (main)' : ''}</option>)}
          </select>
        </div>
        {board.warnings.length > 0 && <div className="worldb-warnings">{board.warnings.map((warning, index) => <p key={index}><TriangleAlert size={15} /><span><strong>{warning.kind.replace(/-/g, ' ')}</strong> — {warning.message}</span></p>)}</div>}
        {board.events.length === 0 ? <EmptyState icon={Waypoints} title="Nothing has happened yet" description="Add the first event: it can be a story beat, a flashback, or a piece of history." /> : <ol className="worldb-timeline">
          {board.events.map(item => <li key={item.id}>
            <div className="worldb-event-head">
              <Badge tone={item.flashback ? 'purple' : item.type === 'Historical' ? 'amber' : 'neutral'}>{item.flashback ? 'Flashback' : item.type}</Badge>
              <strong>{item.title}</strong>
              <span className="muted small">position {item.order}{item.chapter ? ` · chapter ${item.chapter}` : ''}</span>
              <button className="icon-button" aria-label={`Delete ${item.title}`} onClick={() => deleteEvent(item.id)}><Trash2 size={15} /></button>
            </div>
            {item.description && <p>{item.description}</p>}
            <div className="worldb-event-meta">
              {item.periodName && <span><Compass size={13} />{item.periodName}</span>}
              {item.locationName && <span><MapPin size={13} />{item.locationName}</span>}
              {item.characters.length > 0 && <span>{item.characters.join(', ')}</span>}
              {item.dependsOnTitles.length > 0 && <span>after: {item.dependsOnTitles.join(', ')}</span>}
            </div>
          </li>)}
        </ol>}
      </section>
      <aside className="card worldb-side">
        <div className="card-heading"><div className="heading-title"><Plus size={18} /><h2>Add an event</h2></div></div>
        <Field label="Title"><input aria-label="New event title" value={eventForm.title} onChange={event => setEventForm({ ...eventForm, title: event.target.value })} /></Field>
        <div className="form-grid">
          <Field label="Chapter"><input aria-label="New event chapter" type="number" min="1" value={eventForm.chapter} onChange={event => setEventForm({ ...eventForm, chapter: event.target.value })} /></Field>
          <Field label="Position" hint="Chronological order"><input aria-label="New event position" type="number" min="0" value={eventForm.order} onChange={event => setEventForm({ ...eventForm, order: event.target.value })} placeholder="Auto" /></Field>
        </div>
        <Field label="Type"><select aria-label="New event type" value={eventForm.type} onChange={event => setEventForm({ ...eventForm, type: event.target.value, flashback: event.target.value === 'Flashback' })}>{EVENT_TYPES.map(type => <option key={type} value={type}>{type}</option>)}</select></Field>
        <Field label="Historical period"><select aria-label="New event period" value={eventForm.periodId} onChange={event => setEventForm({ ...eventForm, periodId: event.target.value })}><option value="">No period</option>{board.periods.map(period => <option key={period.id} value={period.id}>{period.name}</option>)}</select></Field>
        <Field label="Location"><select aria-label="New event location" value={eventForm.locationId} onChange={event => setEventForm({ ...eventForm, locationId: event.target.value })}><option value="">No location</option>{places.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
        <Field label="Characters"><select aria-label="New event characters" multiple value={eventForm.characterIds} onChange={event => setEventForm({ ...eventForm, characterIds: Array.from(event.target.selectedOptions, option => option.value) })}>{story.data.entities.filter(item => item.type === 'Character').map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
        <Field label="Happens after"><select aria-label="New event dependencies" multiple value={eventForm.dependsOn} onChange={event => setEventForm({ ...eventForm, dependsOn: Array.from(event.target.selectedOptions, option => option.value) })}>{board.events.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></Field>
        <Field label="Description"><textarea aria-label="New event description" rows={2} value={eventForm.description} onChange={event => setEventForm({ ...eventForm, description: event.target.value })} /></Field>
        <div className="worldb-actions"><Button icon={Plus} variant="primary" onClick={addEvent}>Add event</Button></div>
        <hr className="worldb-rule" />
        <div className="card-heading"><div className="heading-title"><Compass size={16} /><h2>Periods</h2></div><Badge tone="neutral">{board.periods.length}</Badge></div>
        <ul className="worldb-periods">{board.periods.map(period => <li key={period.id}><strong>{period.name}</strong><span>{period.eventCount || 0} events</span></li>)}</ul>
        <Field label="New period"><input aria-label="New period name" value={periodForm.name} onChange={event => setPeriodForm({ ...periodForm, name: event.target.value })} placeholder="The Salt Age" /></Field>
        <Button icon={Plus} onClick={addPeriod}>Add period</Button>
        <hr className="worldb-rule" />
        <div className="card-heading"><div className="heading-title"><Waypoints size={16} /><h2>Alternate timelines</h2></div></div>
        <ul className="worldb-periods">{board.timelines.map(item => <li key={item.id}><strong>{item.name}</strong><span>{item.eventCount || 0} events</span></li>)}</ul>
        <Field label="New timeline"><input aria-label="New timeline name" value={alternateForm.name} onChange={event => setAlternateForm({ ...alternateForm, name: event.target.value })} placeholder="What if…" /></Field>
        <div className="worldb-actions"><Button icon={Plus} onClick={addAlternate}>Create timeline</Button></div>
      </aside>
    </div>}

    {tab === 'context' && <div className="worldb-grid">
      <section className="card">
        <div className="card-heading"><div className="heading-title"><Sparkles size={18} /><h2>What the AI will be told</h2></div><Badge tone="purple">{preview?.embedding || 'local-hash-256'}</Badge></div>
        <p className="muted small">Ranked story memory for the chapter you are writing. Secrets stay out until their reveal chapter; the author preview can show them.</p>
        <div className="form-grid">
          <Field label="Chapter"><select aria-label="Preview chapter" value={previewChapter} onChange={event => setPreviewChapter(event.target.value)}><option value="">Latest chapter</option>{story.data.chapters.map(item => <option key={item.id} value={item.id}>#{item.number} {item.title}</option>)}</select></Field>
          <Field label="Scene query"><input aria-label="Preview query" value={previewQuery} onChange={event => setPreviewQuery(event.target.value)} placeholder="What is this scene about?" /></Field>
        </div>
        <label className="worldb-toggle"><input type="checkbox" checked={includeHidden} onChange={event => setIncludeHidden(event.target.checked)} />Show secrets hidden beyond this chapter (author preview only)</label>
        <div className="worldb-actions"><Button icon={Sparkles} variant="primary" onClick={runPreview}>Preview context</Button></div>
        {preview && <div className="worldb-context">
          <p className="muted small">Chapter {preview.chapter} · {preview.items.length} of {preview.total} candidates</p>
          <ol className="worldb-context-list">{preview.items.map(item => <li key={item.id}>
            <div><Badge tone={item.kind === 'secret' ? 'amber' : item.kind === 'character' ? 'green' : 'neutral'}>{item.kind}</Badge><strong>{item.title}</strong><span className="worldb-score">{item.score}</span></div>
            <p>{item.excerpt}</p>
            <small>{item.hidden ? 'Hidden — not used in generation · ' : ''}{item.reason}</small>
          </li>)}</ol>
          {preview.lines.length > 0 && <details><summary>Prompt lines</summary><pre>{preview.lines.join('\n')}</pre></details>}
        </div>}
      </section>
      <aside className="card worldb-side">
        <div className="card-heading"><div className="heading-title"><Save size={16} /><h2>Vector storage</h2></div><Badge tone={vector?.storage === 'pgvector' ? 'green' : 'neutral'}>{vector?.storage || 'in-process'}</Badge></div>
        <p className="muted small">Retrieval always works in process. When PostgreSQL has the vector extension, embeddings can also be stored in the database.</p>
        <ul className="worldb-checklist">
          <li className="done">Model: {vector?.model || 'local-hash-256'}</li>
          <li className="done">Dimensions: {vector?.dimensions || 256}</li>
          <li className={vector?.available ? 'done' : ''}>pgvector {vector?.available ? 'available' : `unavailable (${vector?.reason || 'checking'})`}</li>
        </ul>
        <Button icon={RefreshCw} onClick={async () => { try { setVector(await api<VectorStatus>('/context/vector/status')); } catch (error: any) { toast(error.message, 'error'); } }}>Recheck storage</Button>
        <hr className="worldb-rule" />
        <p className="muted small">Continuity issues from this world appear on the Story consistency page, each with the chapter and evidence.</p>
        <Button onClick={() => mutate('/consistency/analyze', 'POST', {}).then(() => toast('Continuity re-analysed. Open Story consistency to review.'))}>Re-run continuity guardian</Button>
      </aside>
    </div>}
  </>;
}

function flatten(nodes: LocationNode[]): LocationNode[] {
  return nodes.flatMap(node => [node, ...flatten(node.children)]);
}
