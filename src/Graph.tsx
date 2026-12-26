import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Network, Search, Maximize2, Minimize, Plus, Minus, RotateCcw, SlidersHorizontal, Sparkles, Check, X, ChevronRight, ArrowUpRight, Link2, Pencil, Filter, Box, Layers } from 'lucide-react';
import { useApp } from './context';
import { api } from './api';
import { Avatar, Badge, Button, EmptyState, EntityIcon, IconButton, Modal, PageHeading, SectionHeading, typeColors, useMediaQuery } from './ui';
import type { Entity } from './types';
import type { Graph3DHandle } from './Graph3D';

const GraphScene3D = lazy(() => import('./Graph3D'));

let webglSupport: boolean | null = null;
const webglAvailable = () => {
  if (webglSupport === null) {
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      webglSupport = !!gl;
      (gl as WebGLRenderingContext | null)?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch { webglSupport = false; }
  }
  return webglSupport;
};

const filters = ['All entities', 'Characters', 'Locations', 'Events', 'Secrets'];
const filterType = (value: string) => value === 'Characters' ? 'Character' : value === 'Locations' ? 'Location' : value === 'Events' ? 'Event' : value === 'Secrets' ? 'Secret' : '';

export function GraphPanel({ compact = false, selected, onSelect }: { compact?: boolean; selected?: string; onSelect?: (entity: Entity) => void }) {
  const { story, navigate, mutate, toast, openEntity, openModal } = useApp();
  const [filter, setFilter] = useState('All entities');
  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [relationshipFilter, setRelationshipFilter] = useState('Approved');
  const [zoom, setZoom] = useState(1);
  const [mobile, setMobile] = useState(window.innerWidth <= 680);
  useEffect(() => { const resize = () => setMobile(window.innerWidth <= 680); window.addEventListener('resize', resize); return () => window.removeEventListener('resize', resize); }, []);
  const [positions, setPositions] = useState<Record<string,{x:number;y:number}>>({});
  const [resetting, setResetting] = useState(false);
  const drag = useRef<{ id: string; pointerId: number; element: SVGGElement; startX: number; startY: number; offsetX: number; offsetY: number; position: {x:number;y:number}; moved: boolean } | null>(null);
  const suppressClick = useRef<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const groupRef = useRef<SVGGElement>(null);
  useEffect(() => { setPositions({}); drag.current = null; suppressClick.current = null; }, [story.id, story.branchId]);
  const entities = story.data.entities;
  const matching = useMemo(() => entities.filter(e => { if (search) return e.name.toLowerCase().includes(search.toLowerCase()) || e.type.toLowerCase().includes(search.toLowerCase()); if (filter !== 'All entities') return e.type === filterType(filter) || (filter === 'Events' && e.type === 'Historical event'); return compact ? e.featured : true; }), [entities, filter, search, compact]);
  const visible = useMemo(() => !compact && !showAll && !search && filter === 'All entities' && matching.length > 100 ? matching.slice(0, 100) : matching, [matching, compact, showAll, search, filter]);
  const visibleIds = useMemo(() => new Set(visible.map(e => e.id)), [visible]);
  const relationships = useMemo(() => story.data.relationships.filter(r => visibleIds.has(r.from) && visibleIds.has(r.to) && (relationshipFilter === 'Suggested' ? r.status === 'suggested' : relationshipFilter === 'Approved' ? r.status === 'approved' : r.status !== 'rejected')), [story.data.relationships, visibleIds, relationshipFilter]);
  const mobileLabels = useMemo(() => new Set(relationships.filter(r => r.from === selected || r.to === selected).slice(0, 3).map(r => r.id)), [relationships, selected]);
  const [mode, setMode] = useState<'3d' | '2d'>(() => { try { const saved = localStorage.getItem('inkverse.graph.mode'); if (saved === '3d' || saved === '2d') return saved; } catch { /* storage unavailable */ } return webglAvailable() ? '3d' : '2d'; });
  const [failed3d, setFailed3d] = useState(false);
  const [zoom3d, setZoom3d] = useState(100);
  const handle3d = useRef<Graph3DHandle | null>(null);
  const drag3d = useRef<{ id: string; position: { x: number; y: number } } | null>(null);
  const activeMode = failed3d || !webglAvailable() ? '2d' : mode;
  const cardRef = useRef<HTMLElement | null>(null);
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => {
    const sync = () => setIsFullscreen(document.fullscreenElement === cardRef.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await cardRef.current?.requestFullscreen();
    } catch { toast('Full screen is not available in this browser right now.', 'error'); }
  };
  const minimapFocus = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = minimapRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const gx = (event.clientX - rect.left) / rect.width * 780;
    const gy = (event.clientY - rect.top) / rect.height * 350;
    let best: Entity | null = null;
    let bestDist = Infinity;
    for (const entity of visible) {
      const p = positions[entity.id] || { x: entity.x ?? 390, y: entity.y ?? 175 };
      const dist = (p.x - gx) ** 2 + (p.y - gy) ** 2;
      if (dist < bestDist) { bestDist = dist; best = entity; }
    }
    if (!best) return;
    select(best);
    if (activeMode === '3d') handle3d.current?.focusNode(best.id);
  };
  useEffect(() => {
    const canvas = minimapRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = canvas.width; const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(9,13,21,0.88)';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
    for (const entity of visible) {
      const p = positions[entity.id] || { x: entity.x ?? 390, y: entity.y ?? 175 };
      const mx = Math.max(3, Math.min(W - 3, p.x / 780 * W));
      const my = Math.max(3, Math.min(H - 3, p.y / 350 * H));
      ctx.beginPath();
      ctx.arc(mx, my, entity.id === selected ? 4 : 2.6, 0, Math.PI * 2);
      ctx.fillStyle = entity.color || typeColors[entity.type] || '#60dfbd';
      ctx.fill();
      if (entity.id === selected) { ctx.strokeStyle = '#ffffff'; ctx.stroke(); }
    }
  }, [visible, positions, selected]);
  const toggleMode = () => { const next = mode === '3d' ? '2d' : '3d'; setMode(next); setFailed3d(false); try { localStorage.setItem('inkverse.graph.mode', next); } catch { /* storage unavailable */ } };
  const nodes3d = useMemo(() => visible.map(entity => { const p = positions[entity.id] || { x: entity.x ?? 390, y: entity.y ?? 175 }; return { id: entity.id, name: entity.name, type: entity.type, color: entity.color || typeColors[entity.type] || '#60dfbd', avatar: entity.avatar, role: entity.role, featured: entity.featured, x: p.x, y: p.y }; }), [visible, positions]);
  const edges3d = useMemo(() => relationships.map(r => ({ id: r.id, from: r.from, to: r.to, label: r.label, status: r.status })), [relationships]);
  const labelEdges = useMemo(() => { const cap = compact ? (mobile ? 3 : 6) : 8; const linked = selected ? relationships.filter(r => r.from === selected || r.to === selected) : []; const list = linked.length ? linked : relationships; return new Set(list.slice(0, cap).map(r => r.id)); }, [relationships, selected, compact, mobile]);
  const move3d = (id: string, x: number, y: number) => { const position = { x, y }; drag3d.current = { id, position }; setPositions(prev => ({ ...prev, [id]: position })); };
  const drop3d = (id: string, x: number, y: number, moved: boolean) => {
    drag3d.current = null;
    if (!moved) return;
    const record = { id, position: { x, y } };
    void (async () => {
      try {
        await mutate(`/entities/${encodeURIComponent(id)}`, 'PATCH', record.position);
        if (drag3d.current?.id !== record.id) setPositions(prev => { if (prev[record.id]?.x !== record.position.x || prev[record.id]?.y !== record.position.y) return prev; const next = { ...prev }; delete next[record.id]; return next; });
      } catch (error: any) { setPositions(prev => { const next = { ...prev }; delete next[record.id]; return next; }); toast(error.message, 'error'); }
    })();
  };
  const cancel3d = (id: string) => { if (drag3d.current?.id === id) drag3d.current = null; setPositions(prev => { if (!(id in prev)) return prev; const next = { ...prev }; delete next[id]; return next; }); };
  const nudge3d = (id: string, x: number, y: number) => { const position = { x, y }; setPositions(prev => ({ ...prev, [id]: position })); mutate(`/entities/${encodeURIComponent(id)}`, 'PATCH', position).catch((error: any) => toast(error.message, 'error')); };
  const point = (e: Entity) => { const p = positions[e.id] || { x: e.x ?? 390, y: e.y ?? 175 }; const defaultFall = e.id === 'fall' && !positions[e.id] && (e.y === e.defaultY || (e.defaultY === undefined && e.y === 55)); return compact ? mobile ? { x: 40 + (p.x - 100) * 380 / 480, y: defaultFall ? 28 : p.y * .85 } : { x: 70 + (p.x - 100) * 620 / 480, y: defaultFall ? 22 : p.y * .65 } : mobile ? { x: 28 + (p.x - 45) * 424 / 690, y: 28 + (p.y - 45) * 285 / 255 } : p; };
  const select = (entity: Entity) => { if (onSelect) onSelect(entity); else openEntity(entity); };
  const move = (event: React.PointerEvent<SVGSVGElement>) => { const d = drag.current; if (!d || d.pointerId !== event.pointerId || !groupRef.current) return; const matrix = groupRef.current.getScreenCTM(); if (!matrix) return; const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()); if (Math.abs(p.x - d.startX) + Math.abs(p.y - d.startY) > 4) d.moved = true; if (d.moved) { event.preventDefault(); const x = compact ? mobile ? 100 + (p.x - d.offsetX - 40) * 480 / 380 : 100 + (p.x - d.offsetX - 70) * 480 / 620 : mobile ? 45 + (p.x - d.offsetX - 28) * 690 / 424 : p.x - d.offsetX; const y = compact ? (p.y - d.offsetY) / (mobile ? .85 : .65) : mobile ? 45 + (p.y - d.offsetY - 28) * 255 / 285 : p.y - d.offsetY; d.position = { x: Math.max(45, Math.min(735, x)), y: Math.max(45, Math.min(300, y)) }; setPositions(prev => ({ ...prev, [d.id]: d.position })); } };
  const end = (event: React.PointerEvent<SVGSVGElement | SVGGElement>) => { const d = drag.current; if (!d || d.pointerId !== event.pointerId) return; drag.current = null; if (d.element.hasPointerCapture?.(d.pointerId)) d.element.releasePointerCapture(d.pointerId); if (event.type === 'pointercancel' || event.type === 'lostpointercapture') { setPositions(prev => { const next = { ...prev }; delete next[d.id]; return next; }); return; } if (d.moved) { suppressClick.current = d.id; mutate(`/entities/${encodeURIComponent(d.id)}`, 'PATCH', d.position).then(() => { if (drag.current?.id !== d.id) setPositions(prev => { if (prev[d.id]?.x !== d.position.x || prev[d.id]?.y !== d.position.y) return prev; const next = { ...prev }; delete next[d.id]; return next; }); }).catch(e => { setPositions(prev => { const next = { ...prev }; delete next[d.id]; return next; }); toast(e.message, 'error'); }); } };
  const reset = async () => { setResetting(true); setZoom(1); setZoom3d(100); setPositions({}); drag.current = null; suppressClick.current = null; drag3d.current = null; handle3d.current?.resetView(); try { await mutate('/graph/reset', 'POST'); } catch (e: any) { toast(e.message, 'error'); } finally { setResetting(false); } };
  return <section ref={cardRef} className={`card graph-card ${compact ? 'compact' : 'full'}`}><div className="card-heading"><div className="heading-title"><span className="heading-icon"><Network size={18} /></span><h2>Story knowledge graph</h2><Badge tone="teal" dot>Live</Badge></div><div className="heading-actions">{compact ? <IconButton icon={Maximize2} label="Open full story graph" onClick={() => navigate('graph')} /> : <><Button icon={Sparkles} variant="subtle" onClick={() => openModal('suggestions')}>Suggestions <span className="count">{story.stats.suggestions}</span></Button><IconButton icon={SlidersHorizontal} label="Toggle suggested connections" onClick={() => { setShowSuggestions(!showSuggestions); setRelationshipFilter(showSuggestions ? 'Approved' : 'All connections'); }} /><IconButton icon={isFullscreen ? Minimize : Maximize2} label={isFullscreen ? 'Exit full screen' : 'Full screen graph'} onClick={() => void toggleFullscreen()} /></>}</div></div><div className="graph-toolbar"><div className="filter-tabs">{filters.map(f => <button key={f} className={filter === f ? 'active' : ''} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>)}</div><div className="graph-search">{!compact && <select aria-label="Filter relationships" value={relationshipFilter} onChange={e => setRelationshipFilter(e.target.value)}><option>All connections</option><option>Approved</option><option>Suggested</option></select>}{showSearch && <input autoFocus aria-label="Search graph entities" placeholder="Search entities…" value={search} onChange={e => setSearch(e.target.value)} />}<IconButton icon={search ? X : Search} label={search ? 'Clear graph search' : 'Search graph'} onClick={() => { if (search) setSearch(''); else setShowSearch(!showSearch); }} /></div></div><div className="graph-canvas"><span className="graph-hint">{activeMode === '3d' ? 'Drag to orbit · Drag a node to arrange · Double-click to focus · Scroll to zoom · Arrow keys move a focused node' : 'Drag to arrange · Select to inspect · Arrow keys move a focused node'}</span>{activeMode === '3d' ? <Suspense fallback={<div className="graph-3d-loading" role="status">Preparing 3D view…</div>}><GraphScene3D nodes={nodes3d} edges={edges3d} labelEdges={labelEdges} selected={selected} compact={compact} mobile={mobile} handleRef={handle3d} onSelect={id => { const entity = visible.find(item => item.id === id); if (entity) select(entity); }} onEdgeSelect={id => { const relationship = relationships.find(item => item.id === id); if (relationship) openModal('relationship', relationship); }} onMove={move3d} onDrop={drop3d} onCancel={cancel3d} onNudge={nudge3d} onZoom={setZoom3d} onFail={() => setFailed3d(true)} /></Suspense> : <svg ref={svgRef} viewBox={compact ? mobile ? '0 0 480 320' : '0 0 780 240' : mobile ? '0 0 480 360' : '0 0 780 350'} role="group" aria-label="Interactive story knowledge graph" onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}><defs><filter id="node-glow"><feGaussianBlur stdDeviation="4" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><g ref={groupRef} transform={`translate(${(mobile ? 240 : 390) * (1 - zoom)} ${(compact ? mobile ? 160 : 120 : mobile ? 180 : 175) * (1 - zoom)}) scale(${zoom})`}>{relationships.map((r, i) => { const from = entities.find(e => e.id === r.from)!; const to = entities.find(e => e.id === r.to)!; const a = point(from), b = point(to); const dx = b.x - a.x, dy = b.y - a.y; const bend = i % 2 === 0 ? 16 : -16; const mid = { x: (a.x + b.x) / 2 + (dy ? -dy / Math.max(Math.abs(dx), Math.abs(dy), 1) * bend : 0), y: (a.y + b.y) / 2 + (dx ? dx / Math.max(Math.abs(dx), Math.abs(dy), 1) * bend : 0) }; const color = from.color || typeColors[from.type]; const path = `M ${a.x} ${a.y} Q ${mid.x} ${mid.y} ${b.x} ${b.y}`; const showLabel = compact ? !mobile && ['r1', 'r2', 'r3', 'r5', 'r6', 'r7', 'r8'].includes(r.id) : !mobile || mobileLabels.has(r.id); return <g key={r.id} className="graph-edge" role={!compact ? 'button' : undefined} tabIndex={!compact ? 0 : undefined} aria-label={!compact ? `Edit connection: ${from.name} ${r.label} ${to.name}` : undefined} onKeyDown={event => { if (!compact && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); openModal('relationship', r); } }} onClick={() => !compact && openModal('relationship', r)} style={{ cursor: !compact ? 'pointer' : 'default' }}><path d={path} fill="none" stroke={color} strokeWidth={r.status === 'suggested' ? 1.2 : !compact && (r.from === selected || r.to === selected) ? 1.8 : 1.3} strokeOpacity={r.status === 'suggested' ? .55 : !compact && selected && r.from !== selected && r.to !== selected ? .22 : .5} strokeDasharray={r.status === 'suggested' ? '5 5' : undefined} />{showLabel && <g transform={`translate(${mid.x} ${mid.y})`}><rect x={-Math.max(24, r.label.length * 3.1)} y="-8" width={Math.max(48, r.label.length * 6.2)} height="16" rx="5" fill="#111925" fillOpacity=".92"/><text textAnchor="middle" dominantBaseline="central" fill="#a5b4ca" fontSize={mobile ? '11' : '10'}>{r.label}</text></g>}</g>; })}{visible.map(entity => { const p = point(entity); const main = entity.id === 'kael'; const radius = main ? 30 : entity.type === 'Character' ? 23 : 21; const color = entity.color || typeColors[entity.type]; const isSelected = selected === entity.id; return <g key={entity.id}><g className={`graph-node ${isSelected ? 'selected' : ''}`} transform={`translate(${p.x} ${p.y})`} role="button" tabIndex={0} aria-label={`Open ${entity.name}`} aria-pressed={isSelected || undefined} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(entity); } if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) { e.preventDefault(); const current = positions[entity.id] || { x: entity.x ?? 390, y: entity.y ?? 175 }; const next = { x: Math.max(45, Math.min(735, current.x + (e.key === 'ArrowLeft' ? -12 : e.key === 'ArrowRight' ? 12 : 0))), y: Math.max(45, Math.min(300, current.y + (e.key === 'ArrowUp' ? -12 : e.key === 'ArrowDown' ? 12 : 0))) }; setPositions(previous => ({ ...previous, [entity.id]: next })); mutate(`/entities/${encodeURIComponent(entity.id)}`, 'PATCH', next).catch(error => toast(error.message, 'error')); } }} onPointerDown={e => { if (e.button !== 0 || e.isPrimary === false) return; e.stopPropagation(); suppressClick.current = null; const matrix = groupRef.current?.getScreenCTM(); if (!matrix) return; const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse()); drag.current = { id: entity.id, pointerId: e.pointerId, element: e.currentTarget, startX: pt.x, startY: pt.y, offsetX: pt.x - p.x, offsetY: pt.y - p.y, position: { x: entity.x ?? 390, y: entity.y ?? 175 }, moved: false }; e.currentTarget.setPointerCapture?.(e.pointerId); }} onClick={() => { if (suppressClick.current === entity.id) { suppressClick.current = null; return; } if (!drag.current?.moved) select(entity); }}><circle r={radius + 8} fill={color} fillOpacity={isSelected ? .13 : main ? .075 : .025} stroke={color} strokeOpacity={isSelected ? .7 : main ? .22 : .08} strokeWidth="1"/><circle r={radius} fill={entity.avatar ? '#172333' : '#17202f'} stroke={color} strokeOpacity={main ? .95 : .65} strokeWidth={main ? 2 : 1.5} />{entity.avatar ? <><clipPath id={`clip-${entity.id}-${compact ? 'small' : 'large'}`}><circle r={radius - 3} /></clipPath><image href={entity.avatar} x={-radius + 3} y={-radius + 3} width={(radius - 3) * 2} height={(radius - 3) * 2} preserveAspectRatio="xMidYMid slice" clipPath={`url(#clip-${entity.id}-${compact ? 'small' : 'large'})`} /></> : <g transform="translate(-11 -11)" color={color}><EntityIcon entity={entity} size={22} strokeWidth={1.6} /></g>}<text x={mobile && p.x < 75 ? -radius : mobile && p.x > 405 ? radius : 0} y={mobile && entity.id === 'oath' ? -radius - 10 : radius + 22} textAnchor={mobile && p.x < 75 ? 'start' : mobile && p.x > 405 ? 'end' : 'middle'} fill={main ? '#e8f3ef' : '#d6deea'} fontSize={mobile ? main ? '14' : '13' : main ? '12' : '11'} fontWeight={main ? '650' : '500'}>{entity.name}</text></g>{main && <text className="graph-role" transform={`translate(${p.x} ${p.y})`} y={radius + 36} textAnchor="middle" fill="#8da4b7" fontSize="9" aria-hidden="true" pointerEvents="none">Protagonist</text>}</g>; })}</g></svg>}{visible.length === 0 && <div className="graph-empty"><EmptyState icon={Network} title="No entities found" description="Try another search or add a new entity to your story." /></div>}{!compact && <canvas ref={minimapRef} className="graph-minimap" width={180} height={110} aria-label="Graph minimap of saved node positions — click to focus the nearest node" onPointerDown={minimapFocus} />}<div className="graph-zoom" aria-label="Graph view controls"><IconButton icon={Minus} label="Zoom out" onClick={() => activeMode === '3d' ? handle3d.current?.zoomBy(-.15) : setZoom(Math.max(.6, zoom - .15))} /><span>{activeMode === '3d' ? `${zoom3d}%` : `${Math.round(zoom * 100)}%`}</span><IconButton icon={Plus} label="Zoom in" onClick={() => activeMode === '3d' ? handle3d.current?.zoomBy(.15) : setZoom(Math.min(1.6, zoom + .15))} /><span className="zoom-divider"/><IconButton icon={activeMode === '3d' ? Layers : Box} label={activeMode === '3d' ? 'Switch to 2D graph' : 'Switch to 3D graph'} onClick={toggleMode} /><IconButton icon={RotateCcw} label="Reset graph view" disabled={resetting} onClick={reset} /></div></div><div className="graph-footer"><div className="graph-legend"><span><i style={{background:'#60dfbd'}}/>Characters</span><span><i style={{background:'#a18cf5'}}/>Locations</span><span><i style={{background:'#e9ad68'}}/>Objects & events</span><span><i style={{background:'#ef839b'}}/>Secrets</span></div><button onClick={() => compact ? navigate('graph') : matching.length > visible.length && !showAll ? setShowAll(true) : openModal('suggestions')}>{compact ? `${visible.length} of ${entities.length} entities` : matching.length > visible.length && !showAll ? `Show all ${matching.length} entities` : `${relationships.length} connections`}<ChevronRight size={14}/></button></div></section>;
}

export default function GraphPage() {
  const { story, openModal, openEntity, mutate, refresh, toast } = useApp();
  const [selected, setSelected] = useState<string | undefined>(story.data.entities[0]?.id);
  const [sheetOpen, setSheetOpen] = useState(false);
  const drawer = useMediaQuery('(max-width: 850px)');
  const entity = story.data.entities.find(item => item.id === selected);
  const relationships = story.data.relationships.filter(item => item.status === 'approved' && (item.from === selected || item.to === selected));
  const select = (id: string) => { setSelected(id); if (drawer) setSheetOpen(true); };
  const inspector = entity ? <>
    <div className="inspector-cover" style={{ background: `radial-gradient(ellipse at top, ${entity.color || '#60dfbd'}22, transparent 75%)` }}><Avatar entity={entity} size={76}/><Badge tone={entity.type === 'Character' ? 'teal' : 'purple'}>{entity.type}</Badge></div>
    <div className="inspector-body"><h2>{entity.name}</h2>{entity.role && <p className="muted">{entity.role}</p>}<p className="entity-description">{entity.description || 'Add a description to bring this entity to life.'}</p>
      <Button icon={Pencil} onClick={() => { setSheetOpen(false); openEntity(entity); }}>Edit entity</Button>
      <div className="inspector-section"><h3>Connections <span>{relationships.length}</span></h3>{relationships.length ? relationships.map(item => {
        const other = story.data.entities.find(candidate => candidate.id === (item.from === entity.id ? item.to : item.from));
        return other && <button key={item.id} className="connection-row" onClick={() => select(other.id)}><Avatar entity={other} size={30}/><span><strong>{other.name}</strong><small>{item.label}</small></span><ChevronRight size={15}/></button>;
      }) : <p className="muted">No approved connections yet.</p>}</div>
    </div>
  </> : <EmptyState icon={Network} title="Explore a connection" description="Select an entity in the graph to see its details."/>;
  return <>
    <PageHeading eyebrow="STORY INTELLIGENCE" title="Story knowledge graph" description="Everything in your world is connected. See the bigger picture." action={<><Button icon={Link2} onClick={() => openModal('connection')}>Add connection</Button><Button icon={Plus} variant="primary" onClick={() => openModal('entity')}>Add entity</Button></>} />
    <div className="graph-page-grid"><GraphPanel selected={selected} onSelect={item => select(item.id)} /><aside className="card entity-inspector">{inspector}</aside></div>
    {drawer && entity && <button className="graph-inspect-mobile" aria-label={`Inspect ${entity.name}`} onClick={() => setSheetOpen(true)}><Avatar entity={entity} size={30}/><span>Inspect {entity.name}</span><ChevronRight size={17}/></button>}
    {drawer && sheetOpen && <Modal title="Entity details" className="graph-drawer" onClose={() => setSheetOpen(false)}><div className="modal-content">{inspector}</div></Modal>}
    <section className="card suggestions-panel"><SectionHeading title="Suggested connections" subtitle="AI finds possibilities. You decide what becomes canon." action={<Button icon={Sparkles} onClick={async () => { try { const result = await api(`/novels/${encodeURIComponent(story.id)}/suggestions`, { method: 'POST', body: JSON.stringify({ branchId: story.branchId }) }); toast(result.suggestions.length ? `${result.suggestions.length} new suggestions found.` : 'No new suggestions. Your graph is up to date.'); await refresh(); } catch (error: any) { toast(error.message, 'error'); } }}>Find connections</Button>} />
      <div className="suggestion-list">{story.data.relationships.filter(item => item.status === 'suggested').map(item => <div className="suggestion-row" key={item.id}><span className="suggestion-icon"><Sparkles size={18}/></span><div><strong>{story.data.entities.find(candidate => candidate.id === item.from)?.name} <span>{item.label.toLowerCase()}</span> {story.data.entities.find(candidate => candidate.id === item.to)?.name}</strong><p>{item.reason || item.description}</p></div><div className="suggestion-actions"><IconButton icon={X} label="Dismiss suggestion" onClick={async () => { try { await mutate(`/relationships/${item.id}`, 'PATCH', {status:'rejected'}); toast('Suggestion dismissed.'); } catch (error: any) { toast(error.message, 'error'); } }}/><Button icon={Check} variant="subtle" onClick={async () => { try { await mutate(`/relationships/${item.id}`, 'PATCH', {status:'approved'}); toast('Connection approved and added to canon.'); } catch (error: any) { toast(error.message, 'error'); } }}>Approve</Button></div></div>)}{!story.stats.suggestions && <p className="muted">You’re all caught up. New suggestions will appear here.</p>}</div>
    </section>
  </>;
}
