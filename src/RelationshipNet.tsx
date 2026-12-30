import { useCallback, useEffect, useRef, useState } from 'react';
import { Network, Plus, Save, Trash2 } from 'lucide-react';
import { api } from './api';
import { useApp } from './context';
import { Badge, Button, Field, PageHeading } from './ui';
import { makeLabel } from './figure3d';
import { profileBudget, watchContextLoss, watchVisibility } from './perf3d';
import { createLabelManager, fitCameraToPoints } from './sceneMetrics';

interface NetCharacter { id: string; name: string; color?: string; role?: string; avatar?: string; }
interface NetRelationship {
  id: string; from: string; to: string; label: string; status?: string;
  strength?: number | null; fromChapter?: number | null; toChapter?: number | null;
}
interface NetworkData { characters: NetCharacter[]; relationships: NetRelationship[]; maxChapter: number; chapter?: number | null; }

function strengthColor(THREE: any, strength: number | null | undefined) {
  const t = Math.max(0, Math.min(100, strength ?? 50)) / 100;
  const low = new THREE.Color('#e0655f');
  const mid = new THREE.Color('#c9a45c');
  const high = new THREE.Color('#60dfbd');
  return t < 0.5 ? low.lerp(mid, t * 2) : mid.lerp(high, (t - 0.5) * 2);
}

export default function RelationshipNetPage() {
  const { story, toast } = useApp();
  const [data, setData] = useState<NetworkData>({ characters: [], relationships: [], maxChapter: 0 });
  const [chapter, setChapter] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { strength: number; fromChapter: string; toChapter: string }>>({});
  const [busy, setBusy] = useState('');
  const [newRel, setNewRel] = useState({ from: '', to: '', label: '', strength: 60, fromChapter: '', toChapter: '' });
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showLabels, setShowLabels] = useState(true);
  const filterRef = useRef({ search: '', status: 'all', labels: true });
  filterRef.current = { search, status: statusFilter, labels: showLabels };

  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<any>(null);
  const dataRef = useRef<NetworkData>(data);
  dataRef.current = data;
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedId;

  const load = useCallback(async (chapterNumber: number) => {
    const query = chapterNumber > 0 ? `?chapter=${chapterNumber}&branchId=${story.branchId}` : `?branchId=${story.branchId}`;
    const result: any = await api(`/novels/${story.id}/relationship-network${query}`);
    const next: NetworkData = {
      characters: result.characters || [],
      relationships: result.relationships || [],
      maxChapter: result.maxChapter || 0,
      chapter: result.chapter ?? null,
    };
    setData(next);
    setDrafts(Object.fromEntries(next.relationships.map(r => [r.id, {
      strength: r.strength ?? 50,
      fromChapter: r.fromChapter === null || r.fromChapter === undefined ? '' : String(r.fromChapter),
      toChapter: r.toChapter === null || r.toChapter === undefined ? '' : String(r.toChapter),
    }])));
    if (!next.characters.some(c => c.id === selectedRef.current)) setSelectedId(next.characters[0]?.id || null);
  }, [story.id, story.branchId]);

  useEffect(() => { void load(chapter).catch(() => undefined); }, [chapter, load]);

  const syncScene = useCallback(() => {
    const refs = sceneRef.current;
    if (!refs) return;
    const { THREE, group } = refs;
    group.clear();
    refs.labels?.clear();
    const current = dataRef.current;
    const chars = current.characters;
    const radius = Math.max(3.2, chars.length * 0.85);
    const nodeRadius = Math.max(0.34, radius * 0.075);
    const positions = new Map<string, any>();
    const fitPoints: any[] = [];
    chars.forEach((c, i) => {
      const angle = (i / Math.max(1, chars.length)) * Math.PI * 2;
      const pos = new THREE.Vector3(Math.cos(angle) * radius, Math.sin((i % 3) - 1) * 0.7, Math.sin(angle) * radius);
      positions.set(c.id, pos);
      const isSel = c.id === selectedRef.current;
      const nodeQ = filterRef.current.search.trim().toLowerCase();
      const isMatch = !nodeQ || c.name.toLowerCase().includes(nodeQ);
      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(isSel ? nodeRadius * 1.3 : nodeRadius, 24, 18),
        new THREE.MeshStandardMaterial({ color: c.color || '#60dfbd', roughness: 0.35, metalness: 0.15, emissive: isSel ? 0x2a6b57 : 0x000000, transparent: !isMatch, opacity: isMatch ? 1 : 0.18 }),
      );
      sphere.position.copy(pos);
      sphere.userData.characterId = c.id;
      group.add(sphere);
      fitPoints.push(pos);
      if (filterRef.current.labels) {
        const label = makeLabel(THREE, c.name, '#ffffff', 0.9, { maxChars: 20 });
        label.position.copy(pos).add(new THREE.Vector3(0, nodeRadius + 0.55, 0));
        label.userData.characterId = c.id;
        group.add(label);
        refs.labels?.register(label, { priority: isSel ? 5 : isMatch ? 3 : 1, pixels: 15 });
        fitPoints.push(label.position);
      }
    });
    refs.fitPoints = fitPoints;
    const layoutKey = `${chars.map(c => c.id).join(',')}|${filterRef.current.labels}`;
    if (refs.layoutKey !== layoutKey) {
      refs.layoutKey = layoutKey;
      refs.needsFit = true;
    }
    for (const rel of current.relationships) {
      if (filterRef.current.status !== 'all' && (rel.status || 'active') !== filterRef.current.status) continue;
      const a = positions.get(rel.from);
      const b = positions.get(rel.to);
      if (!a || !b) continue;
      const edgeQ = filterRef.current.search.trim().toLowerCase();
      const edgeDim = edgeQ ? !(current.characters.find(c => c.id === rel.from)?.name.toLowerCase().includes(edgeQ) || current.characters.find(c => c.id === rel.to)?.name.toLowerCase().includes(edgeQ)) : false;
      const strength = rel.strength ?? 50;
      const mid = a.clone().add(b).multiplyScalar(0.5);
      mid.y += 0.8 + (strength / 100) * 1.1;
      const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 28, 0.025 + (strength / 100) * 0.055, 8),
        new THREE.MeshStandardMaterial({ color: strengthColor(THREE, strength), roughness: 0.5, transparent: true, opacity: edgeDim ? 0.12 : 0.92 }),
      );
      group.add(tube);
    }
  }, []);

  useEffect(() => { syncScene(); }, [data, selectedId, syncScene]);
  useEffect(() => { syncScene(); }, [search, statusFilter, showLabels, syncScene]);

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    (async () => {
      const THREE = await import('three');
      const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
      if (disposed || !mountRef.current) return;
      const mount = mountRef.current;
      const renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, profileBudget().pixelRatioCap));
      renderer.setSize(mount.clientWidth, mount.clientHeight);
      mount.appendChild(renderer.domElement);
      const unwatchContext = watchContextLoss(renderer.domElement, mount);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color('#141926');
      scene.fog = new THREE.Fog('#141926', 18, 34);
      const camera = new THREE.PerspectiveCamera(40, mount.clientWidth / mount.clientHeight, 0.1, 120);
      camera.position.set(7.5, 5.5, 9);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x232733, 1.0));
      const key = new THREE.DirectionalLight(0xffffff, 1.4);
      key.position.set(6, 10, 6);
      scene.add(key);
      const group = new THREE.Group();
      scene.add(group);
      const labels = createLabelManager(camera);
      const sceneRefs: any = { THREE, scene, camera, renderer, controls, group, labels, fitPoints: [], layoutKey: '', needsFit: true };
      sceneRef.current = sceneRefs;

      const raycaster = new THREE.Raycaster();
      const pointer = new THREE.Vector2();
      const onClick = (event: MouseEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster.intersectObjects(group.children, true);
        for (const hit of hits) {
          if (hit.object.userData.characterId) { setSelectedId(hit.object.userData.characterId); return; }
        }
      };
      renderer.domElement.addEventListener('click', onClick);
      syncScene();
      let raf = 0;
      let viewportVisible = true;
      const unwatchVisibility = watchVisibility(mount, v => { viewportVisible = v; });
      // Frame the ring once the viewport is measurable, and again when the cast
      // changes: a fixed camera left small casts as a speck in the middle of the
      // panel and large casts spilling past its edges.
      const fit = () => {
        if (!sceneRefs.needsFit || !sceneRefs.fitPoints.length) return false;
        const settled = fitCameraToPoints(THREE, camera, controls, sceneRefs.fitPoints, { direction: [0.42, 0.52, 1], fill: 0.78 });
        if (!settled) return false;
        sceneRefs.needsFit = false;
        const fog = scene.fog as any;
        if (fog) { fog.near = settled.distance * 1.15; fog.far = settled.distance * 3.2; }
        camera.far = Math.max(120, settled.distance * 8);
        camera.updateProjectionMatrix();
        return true;
      };
      const paint = () => {
        fit();
        controls.update();
        labels.update(renderer.domElement.clientWidth || mount.clientWidth, renderer.domElement.clientHeight || mount.clientHeight);
        renderer.render(scene, camera);
      };
      const renderOnce = () => { paint(); };
      sceneRefs.renderOnce = renderOnce;
      const loop = () => { raf = requestAnimationFrame(loop); if (!viewportVisible) return; paint(); };
      loop();
      const resize = () => {
        renderer.setSize(mount.clientWidth, mount.clientHeight);
        camera.aspect = mount.clientWidth / mount.clientHeight;
        camera.updateProjectionMatrix();
        if (fit()) renderOnce();
      };
      const observer = new ResizeObserver(resize);
      observer.observe(mount);
      cleanup = () => {
        unwatchVisibility();
        unwatchContext();
        cancelAnimationFrame(raf);
        observer.disconnect();
        renderer.domElement.removeEventListener('click', onClick);
        controls.dispose();
        renderer.dispose();
        mount.removeChild(renderer.domElement);
        sceneRef.current = null;
      };
    })();
    return () => { disposed = true; cleanup?.(); };
  }, [syncScene]);

  const act = async (fn: () => Promise<void>) => {
    setBusy('…');
    try { await fn(); } catch (error: any) { toast(error?.message || 'Something went wrong.', 'error'); }
    setBusy('');
  };

  const saveRelationship = (rel: NetRelationship) => act(async () => {
    const draft = drafts[rel.id];
    if (!draft) return;
    await api(`/novels/${story.id}/relationships/${rel.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        branchId: story.branchId,
        strength: Number(draft.strength),
        fromChapter: draft.fromChapter === '' ? null : Number(draft.fromChapter),
        toChapter: draft.toChapter === '' ? null : Number(draft.toChapter),
      }),
    });
    await load(chapter);
    toast('Relationship updated.');
  });

  const deleteRelationship = (rel: NetRelationship) => act(async () => {
    if (!confirm(`Delete relationship “${rel.label}”?`)) return;
    await api(`/novels/${story.id}/relationships/${rel.id}`, { method: 'DELETE', body: JSON.stringify({ branchId: story.branchId }) });
    await load(chapter);
    toast('Relationship deleted.');
  });

  const createRelationship = () => act(async () => {
    if (!newRel.from || !newRel.to || !newRel.label.trim()) return;
    await api(`/novels/${story.id}/relationships`, {
      method: 'POST',
      body: JSON.stringify({
        branchId: story.branchId, from: newRel.from, to: newRel.to, label: newRel.label.trim(),
        strength: Number(newRel.strength),
        fromChapter: newRel.fromChapter === '' ? null : Number(newRel.fromChapter),
        toChapter: newRel.toChapter === '' ? null : Number(newRel.toChapter),
      }),
    });
    setNewRel({ from: '', to: '', label: '', strength: 60, fromChapter: '', toChapter: '' });
    await load(chapter);
    toast('Relationship created.');
  });

  const selected = data.characters.find(c => c.id === selectedId) || null;
  const nameOf = (id: string) => data.characters.find(c => c.id === id)?.name || story.data.entities.find(e => e.id === id)?.name || '…';
  const statuses = [...new Set(data.relationships.map(r => r.status || 'active'))];
  const searchQ = search.trim().toLowerCase();
  const statusOk = (r: NetRelationship) => statusFilter === 'all' || (r.status || 'active') === statusFilter;
  const shownCharacters = data.characters.filter(c => !searchQ || c.name.toLowerCase().includes(searchQ));
  const visibleRels = selected ? data.relationships.filter(r => (r.from === selected.id || r.to === selected.id) && statusOk(r)) : [];

  return (
    <>
      <PageHeading eyebrow="PHASE 2 · 3D RELATIONSHIP NETWORK" title="Relationship network" description="Every bond in your story as a 3D network: line thickness and colour encode strength, and the chapter scrubber shows how the web looked at any point in the manuscript." />
      <div className="studio3d-layout">
        <section className="card studio3d-main">
          <div className="studio3d-toolbar">
            <Field label={chapter === 0 ? 'Chapter · All chapters' : `Chapter · ${chapter} of ${data.maxChapter}`}>
              <input type="range" min={0} max={Math.max(1, data.maxChapter)} step={1} value={chapter} onChange={e => setChapter(Number(e.target.value))} aria-label="Show relationships at chapter" />
            </Field>
            <Field label="Search characters"><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Filter by name…" aria-label="Search characters in network" /></Field>
            {statuses.length > 0 && (
              <div className="chip-row" role="group" aria-label="Relationship status filter">
                <button type="button" className={`chip ${statusFilter === 'all' ? 'chip-active' : ''}`} onClick={() => setStatusFilter('all')} aria-pressed={statusFilter === 'all'}>All statuses</button>
                {statuses.map(s => <button key={s} type="button" className={`chip ${statusFilter === s ? 'chip-active' : ''}`} onClick={() => setStatusFilter(s)} aria-pressed={statusFilter === s}>{s}</button>)}
              </div>
            )}
            <button type="button" className={`chip ${showLabels ? 'chip-active' : ''}`} onClick={() => setShowLabels(v => !v)} aria-pressed={showLabels}>Name labels</button>
            <Badge tone="neutral"><Network size={13} /> {data.characters.length} characters · {data.relationships.length} bonds</Badge>
          </div>
          <div ref={mountRef} className="scene-viewport" role="img" aria-label="3D relationship network. Drag to orbit; click a character to inspect their bonds." />
          <p className="muted small">Thicker, greener lines are stronger bonds; thin red lines are strained ones. Relationships with a chapter range only appear while that range is active — exactly as a reader experiences them.</p>
          {data.characters.length === 0 && <p className="muted">No characters yet — add characters and relationships to your story graph first.</p>}
          <div className="chip-row">
            {shownCharacters.map(c => (
              <button key={c.id} type="button" className={`chip ${c.id === selectedId ? 'chip-active' : ''}`} onClick={() => setSelectedId(c.id)} aria-pressed={c.id === selectedId}>
                <span className="chip-dot" style={{ background: c.color || '#60dfbd' }} />{c.name}
              </button>
            ))}
            {shownCharacters.length === 0 && <span className="muted small">No characters match “{search}”.</span>}
          </div>
        </section>

        <aside className="studio3d-side">
          <section className="card">
            <h3>{selected ? selected.name : 'Select a character'}</h3>
            {selected ? (
              <>
                {selected.role && <p className="muted small">{selected.role}</p>}
                <div className="stack-list">
                  {visibleRels.map(rel => {
                    const draft = drafts[rel.id] || { strength: rel.strength ?? 50, fromChapter: '', toChapter: '' };
                    const other = rel.from === selected.id ? rel.to : rel.from;
                    return (
                      <div key={rel.id} className="rel-edit-row">
                        <div className="rel-edit-head">
                          <strong>{rel.label}</strong><span className="muted small"> with {nameOf(other)}</span>
                          <StrengthDot strength={draft.strength} />
                        </div>
                        <Field label={`Strength · ${draft.strength}`}>
                          <input type="range" min={0} max={100} value={draft.strength} onChange={e => setDrafts({ ...drafts, [rel.id]: { ...draft, strength: Number(e.target.value) } })} />
                        </Field>
                        <div className="field-grid-2">
                          <Field label="Active from chapter"><input type="number" min={1} placeholder="Any" value={draft.fromChapter} onChange={e => setDrafts({ ...drafts, [rel.id]: { ...draft, fromChapter: e.target.value } })} /></Field>
                          <Field label="Until chapter"><input type="number" min={1} placeholder="Ongoing" value={draft.toChapter} onChange={e => setDrafts({ ...drafts, [rel.id]: { ...draft, toChapter: e.target.value } })} /></Field>
                        </div>
                        <div className="button-row tight">
                          <Button icon={Save} onClick={() => void saveRelationship(rel)} disabled={Boolean(busy)}>Save</Button>
                          <Button icon={Trash2} variant="danger" onClick={() => void deleteRelationship(rel)}>Delete</Button>
                        </div>
                      </div>
                    );
                  })}
                  {visibleRels.length === 0 && <p className="muted small">No bonds recorded for {selected.name} in this view.</p>}
                </div>
              </>
            ) : <p className="muted small">Click a node in the network, or a name chip, to edit that character's bonds.</p>}
          </section>

          <section className="card">
            <h3>New bond</h3>
            <div className="field-grid-2">
              <Field label="From"><select value={newRel.from} onChange={e => setNewRel({ ...newRel, from: e.target.value })}><option value="">Choose…</option>{data.characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
              <Field label="To"><select value={newRel.to} onChange={e => setNewRel({ ...newRel, to: e.target.value })}><option value="">Choose…</option>{data.characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
            </div>
            <Field label="Label"><input value={newRel.label} onChange={e => setNewRel({ ...newRel, label: e.target.value })} placeholder="Rivals, mentors, lovers…" /></Field>
            <Field label={`Strength · ${newRel.strength}`}><input type="range" min={0} max={100} value={newRel.strength} onChange={e => setNewRel({ ...newRel, strength: Number(e.target.value) })} /></Field>
            <div className="field-grid-2">
              <Field label="From chapter"><input type="number" min={1} placeholder="Optional" value={newRel.fromChapter} onChange={e => setNewRel({ ...newRel, fromChapter: e.target.value })} /></Field>
              <Field label="Until chapter"><input type="number" min={1} placeholder="Optional" value={newRel.toChapter} onChange={e => setNewRel({ ...newRel, toChapter: e.target.value })} /></Field>
            </div>
            <Button icon={Plus} variant="primary" onClick={createRelationship} disabled={Boolean(busy) || !newRel.from || !newRel.to || !newRel.label.trim()}>Create bond</Button>
            <p className="muted small" style={{ marginTop: 8 }}>Bonds are story data — the same relationships power the story graph and consistency checks.</p>
          </section>
        </aside>
      </div>
    </>
  );
}


function StrengthDot({ strength }: { strength: number }) {
  const color = strength >= 70 ? '#60dfbd' : strength >= 40 ? '#c9a45c' : '#e0655f';
  return <span className="strength-dot" style={{ background: color }} aria-hidden="true" />;
}
