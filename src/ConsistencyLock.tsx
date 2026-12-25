import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Camera, Check, Copy, History, Lock, Unlock } from 'lucide-react';
import { api } from './api';
import { useApp } from './context';
import { Badge, Button, Field, PageHeading } from './ui';

interface References { assetId: string; role: string; name: string; }
interface Snapshot { appearanceText: string; design: any; references: References[]; colorWords: { hair: string | null; eyes: string | null }; }
interface Finding { kind: string; severity: 'warning' | 'suggestion' | 'info'; message: string; evidence: string[]; }
interface Verification { id: string; at: string; scope: any; findings: Finding[]; summary: { warnings: number; suggestions: number; infos: number }; note?: string; }
interface Lock {
  id: string; entityId: string; name: string; status: string; outfitLocked?: boolean; notes?: string;
  snapshot: Snapshot; history?: { at: string; snapshot: Snapshot }[]; verifications?: Verification[]; updatedAt?: string;
}
interface MangaProject { id: string; title: string; panels: number; }
interface ReferencePackage {
  source: string; lockedAt: string | null; appearanceText: string;
  colorWords: { hair: string | null; eyes: string | null };
  distinguishingFeatures: { key: string; value: string }[];
  views: { front: string; sideBack: string; expressions: string; other: string };
  promptBlock: string; note: string;
}
interface SceneSummary { id: string; name: string; }

const SEV_TONE: Record<string, string> = { warning: 'amber', suggestion: 'purple', info: 'neutral' };

export default function ConsistencyLockPage() {
  const { story, toast } = useApp();
  const characters = useMemo(() => story.data.entities.filter(e => e.type === 'Character'), [story.data.entities]);
  const [characterId, setCharacterId] = useState(characters[0]?.id || '');
  const [lock, setLock] = useState<Lock | null>(null);
  const [defaults, setDefaults] = useState<Snapshot | null>(null);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [projects, setProjects] = useState<MangaProject[]>([]);
  const [scenes, setScenes] = useState<SceneSummary[]>([]);
  const [notes, setNotes] = useState('');
  const [outfitLocked, setOutfitLocked] = useState(false);
  const [busy, setBusy] = useState('');
  const [scope, setScope] = useState({ chapterId: '', mangaProjectId: '', sceneId: '' });
  const [result, setResult] = useState<Verification | null>(null);
  const [referencePackage, setReferencePackage] = useState<ReferencePackage | null>(null);

  const character = characters.find(c => c.id === characterId) || characters[0];

  const load = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const detail: any = await api(`/novels/${story.id}/character-locks/${id}?branchId=${story.branchId}`);
      setLock(detail.lock || null);
      setDefaults(detail.defaults || null);
      setNotes(detail.lock?.notes || '');
      setOutfitLocked(Boolean(detail.lock?.outfitLocked));
      setResult(detail.lock?.verifications?.[0] || null);
      const pkg: any = await api(`/novels/${story.id}/character-locks/${id}/reference-package?branchId=${story.branchId}`).catch(() => null);
      setReferencePackage(pkg && typeof pkg.promptBlock === 'string' ? pkg : null);
    } catch { setLock(null); setDefaults(null); setReferencePackage(null); }
  }, [story.id, story.branchId]);

  const loadAlerts = useCallback(async () => {
    try {
      const resultData: any = await api(`/novels/${story.id}/character-locks/alerts?branchId=${story.branchId}`);
      setAlerts(resultData.alerts || []);
    } catch { setAlerts([]); }
  }, [story.id, story.branchId]);

  useEffect(() => { void load(character?.id || ''); }, [character?.id, load]);
  useEffect(() => {
    void loadAlerts();
    api<any>(`/novels/${story.id}/manga?branchId=${story.branchId}`).then(r => setProjects(r.projects || [])).catch(() => setProjects([]));
    api<any>(`/novels/${story.id}/scenes3d?branchId=${story.branchId}`).then(r => setScenes(r.scenes || [])).catch(() => setScenes([]));
  }, [loadAlerts, story.id, story.branchId]);

  const act = async (fn: () => Promise<void>) => {
    setBusy('…');
    try { await fn(); } catch (error: any) { toast(error?.message || 'Something went wrong.', 'error'); }
    setBusy('');
  };

  const saveLock = () => act(async () => {
    if (!character) return;
    const resultData: any = await api(`/novels/${story.id}/character-locks/${character.id}`, {
      method: 'PUT',
      body: JSON.stringify({ branchId: story.branchId, notes, outfitLocked }),
    });
    setLock(resultData.lock);
    await loadAlerts();
    toast(lock ? 'Lock updated — previous snapshot kept in history.' : 'Character locked.');
  });

  const removeLock = () => act(async () => {
    if (!character) return;
    if (!confirm(`Remove the consistency lock for ${character.name}? Verification history goes with it.`)) return;
    await api(`/novels/${story.id}/character-locks/${character.id}`, { method: 'DELETE', body: JSON.stringify({ branchId: story.branchId }) });
    setLock(null);
    setResult(null);
    await loadAlerts();
    toast('Lock removed.');
  });

  const runVerify = () => act(async () => {
    if (!character) return;
    const resultData: any = await api(`/novels/${story.id}/character-locks/${character.id}/verify`, {
      method: 'POST',
      body: JSON.stringify({ branchId: story.branchId, chapterId: scope.chapterId || null, mangaProjectId: scope.mangaProjectId || null, sceneId: scope.sceneId || null }),
    });
    setResult(resultData.verification);
    setLock(resultData.lock);
    await loadAlerts();
    toast('Verification complete.');
  });

  const snapshot = lock?.snapshot || defaults;

  if (!character) {
    return <><PageHeading eyebrow="PHASE 3 · CHARACTER CONSISTENCY LOCK" title="Character consistency lock" description="Freeze a character's canonical appearance and detect drift across prose, 3D designs, manga panels and staged scenes." /><p className="muted">Add a character first — locks attach to characters.</p></>;
  }

  return (
    <>
      <PageHeading eyebrow="PHASE 3 · CHARACTER CONSISTENCY LOCK" title="Character consistency lock" description="Lock a character's canonical appearance — profile text, 3D design and reference images — then verify chapters, manga panels and staged scenes against it. Drift is flagged with evidence for your judgement; nothing is ever auto-edited, and no lock can promise perfect consistency." />
      {alerts.length > 0 && (
        <section className="card lock-alerts" aria-label="Active consistency alerts">
          <h3><AlertTriangle size={15} /> Active alerts from latest verifications</h3>
          {alerts.map((alert, ai) => (
            <div key={ai} className="lock-alert-group">
              <strong>{alert.name}</strong>
              {alert.findings.map((f: Finding, fi: number) => (
                <div key={fi} className="lock-finding-line"><Badge tone={SEV_TONE[f.severity] || 'neutral'}>{f.severity}</Badge><span>{f.message}</span></div>
              ))}
            </div>
          ))}
        </section>
      )}
      <div className="studio3d-layout">
        <section className="card studio3d-main">
          <div className="studio3d-toolbar">
            <Field label="Character"><select value={character.id} onChange={e => setCharacterId(e.target.value)}>{characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
            <Badge tone={lock ? 'purple' : 'neutral'}>{lock ? <><Lock size={12} /> Locked</> : <><Unlock size={12} /> Not locked</>}</Badge>
          </div>

          <h3 className="studio3d-subtitle">Locked identity{lock ? '' : ' (would be captured)'}</h3>
          {snapshot ? (
            <>
              <p className="lock-appearance">“{snapshot.appearanceText || 'No appearance text recorded — add hair/eyes/clothing details in the character editor.'}”</p>
              <div className="chip-row">
                {snapshot.colorWords?.hair && <span className="chip">hair · {snapshot.colorWords.hair}</span>}
                {snapshot.colorWords?.eyes && <span className="chip">eyes · {snapshot.colorWords.eyes}</span>}
                {snapshot.design?.hairStyle && <span className="chip">style · {snapshot.design.hairStyle}</span>}
                {snapshot.design?.outfitTop && <span className="chip">{snapshot.design.outfitTop} · {snapshot.design.outfitColor}</span>}
                {snapshot.design?.height && <span className="chip">{Number(snapshot.design.height).toFixed(2)} m</span>}
              </div>
              <h4>Reference images</h4>
              {(snapshot.references || []).length === 0 && <p className="muted small">None captured. Add portraits/references in the character editor or Visual Studio, then update the lock.</p>}
              <div className="stack-list">
                {(snapshot.references || []).map(r => (
                  <div key={r.assetId} className="list-row"><span><strong>{r.name || r.role}</strong><span className="muted small"> · {r.role}</span></span><Badge tone="neutral">reference</Badge></div>
                ))}
              </div>
              {referencePackage && (
                <div className="reference-package">
                  <h4>Reference package <Badge tone={referencePackage.source === 'lock' ? 'purple' : 'neutral'}>{referencePackage.source === 'lock' ? 'from lock snapshot' : 'from live profile'}</Badge></h4>
                  <div className="chip-row">
                    <span className="chip">front · {referencePackage.views.front}</span>
                    <span className="chip">side/back · {referencePackage.views.sideBack}</span>
                    <span className="chip">expressions · {referencePackage.views.expressions}</span>
                    <span className="chip">other · {referencePackage.views.other}</span>
                  </div>
                  {referencePackage.distinguishingFeatures.length > 0 && (
                    <ul className="lock-evidence">
                      {referencePackage.distinguishingFeatures.map(f => <li key={f.key}><strong>{f.key}:</strong> {f.value}</li>)}
                    </ul>
                  )}
                  <Field label="Prompt block (paste into image generation)"><textarea rows={3} readOnly value={referencePackage.promptBlock} /></Field>
                  <div className="button-row tight">
                    <Button icon={Copy} onClick={() => { navigator.clipboard?.writeText(referencePackage.promptBlock).then(() => toast('Prompt block copied.')).catch(() => toast('Copy failed — select the text and copy manually.', 'error')); }}>Copy prompt block</Button>
                    {referencePackage.lockedAt && <span className="muted small">Locked {new Date(referencePackage.lockedAt).toLocaleString()}</span>}
                  </div>
                  <p className="muted small">{referencePackage.note}</p>
                </div>
              )}
            </>
          ) : <p className="muted small">Loading snapshot…</p>}

          <Field label="Lock notes (optional)"><textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} placeholder="e.g. Canonical look for arc one; scars after chapter 12 are intentional…" /></Field>
          <label className="check-row"><input type="checkbox" checked={outfitLocked} onChange={e => setOutfitLocked(e.target.checked)} /> Lock outfit — flag scenes/designs that change the outfit colour</label>
          <div className="button-row">
            <Button icon={lock ? Check : Lock} variant="primary" onClick={saveLock} disabled={Boolean(busy)}>{lock ? 'Update lock snapshot' : 'Lock this character'}</Button>
            {lock && <Button icon={Unlock} variant="danger" onClick={removeLock}>Remove lock</Button>}
          </div>
          {lock?.updatedAt && <p className="muted small">Last locked {new Date(lock.updatedAt).toLocaleString()}</p>}

          {lock && (lock.history || []).length > 0 && (
            <>
              <h3 className="studio3d-subtitle"><History size={15} /> Lock history</h3>
              <div className="stack-list">
                {(lock.history || []).map((entry, i) => (
                  <div key={i} className="list-row"><span><strong>{entry.snapshot.colorWords?.hair || '—'} hair</strong><span className="muted small"> · {entry.at ? new Date(entry.at).toLocaleString() : ''} · “{String(entry.snapshot.appearanceText || '').slice(0, 70)}…”</span></span></div>
                ))}
              </div>
            </>
          )}
        </section>

        <aside className="studio3d-side">
          <section className="card">
            <h3>Verify against material</h3>
            <p className="muted small">Leave a scope empty to skip it. Chapter scope covers the chosen chapter, or every chapter when none is picked. Checks are heuristic and evidence-first.</p>
            <Field label="Chapter"><select value={scope.chapterId} onChange={e => setScope({ ...scope, chapterId: e.target.value })}><option value="">All chapters</option>{story.data.chapters.map(ch => <option key={ch.id} value={ch.id}>Ch {ch.number} · {ch.title}</option>)}</select></Field>
            <Field label="Manga project"><select value={scope.mangaProjectId} onChange={e => setScope({ ...scope, mangaProjectId: e.target.value })}><option value="">None</option>{projects.map(p => <option key={p.id} value={p.id}>{p.title} ({p.panels} panels)</option>)}</select></Field>
            <Field label="3D scene"><select value={scope.sceneId} onChange={e => setScope({ ...scope, sceneId: e.target.value })}><option value="">None</option>{scenes.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            <Button icon={Camera} variant="primary" onClick={runVerify} disabled={Boolean(busy) || !lock}>{lock ? 'Run verification' : 'Lock the character first'}</Button>
            {result && (
              <div className="lock-result">
                <div className="chip-row">
                  <Badge tone="amber">{result.summary.warnings} warnings</Badge>
                  <Badge tone="purple">{result.summary.suggestions} suggestions</Badge>
                  <Badge tone="neutral">{result.summary.infos} info</Badge>
                </div>
                <p className="muted small">{result.note}</p>
                {result.findings.length === 0 && <p className="muted small"><Check size={13} /> No drift detected in this scope. That is a clean bill for these checks — not a guarantee of perfect consistency everywhere.</p>}
                {result.findings.map((finding, i) => (
                  <div key={i} className="lock-finding">
                    <div className="lock-finding-line"><Badge tone={SEV_TONE[finding.severity] || 'neutral'}>{finding.severity} · {finding.kind}</Badge></div>
                    <p>{finding.message}</p>
                    {finding.evidence.length > 0 && <ul className="lock-evidence">{finding.evidence.map((line, ei) => <li key={ei}>“{line}”</li>)}</ul>}
                  </div>
                ))}
                <p className="muted small">Ran {new Date(result.at).toLocaleString()}</p>
              </div>
            )}
          </section>

          <section className="card">
            <h3>How locking works</h3>
            <p className="muted small">A lock snapshots three identity sources: the character's appearance text (profile hair/eyes/clothing, or freeform), the Phase 2 3D design parameters, and reference images (portraits, turnarounds, expression sheets). Updating a lock keeps the previous snapshot in history. Verification compares live material against the snapshot and reports design changes, profile edits, reference changes, prose colour drift, manga appearance variants, and locked-outfit scene drift.</p>
            <Badge tone="neutral">Findings are advisory — resolve drift in the editors, never here.</Badge>
          </section>
        </aside>
      </div>
    </>
  );
}
