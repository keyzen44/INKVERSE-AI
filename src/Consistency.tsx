import { useEffect, useMemo, useState } from 'react';
import { Ban, Check, EyeOff, History, Pencil, RefreshCw, ShieldAlert, Undo2, Wrench } from 'lucide-react';
import { api } from './api';
import { useApp } from './context';
import { Badge, Button, EmptyState, Field, PageHeading } from './ui';

interface Issue {
  id: string; kind: string; severity: 'critical' | 'warning' | 'suggestion'; title: string; description: string;
  chapterId: string | null; chapter: number | null; entityIds: string[]; evidence: string[];
  suggestion: string; fix: { op: string; [key: string]: any } | null; status: 'open' | 'ignored' | 'resolved';
  history: { at: string; action: string; note: string }[]; updatedAt?: string;
}
interface Summary { total: number; open: number; critical: number; warning: number; suggestion: number; resolved: number; ignored: number; }

const SEVERITY_TONE: Record<string, string> = { critical: 'critical', warning: 'amber', suggestion: 'purple' };
const KIND_LABELS: Record<string, string> = {
  'duplicate-chapter-number': 'Chapter numbering', 'chapter-number-gap': 'Chapter numbering',
  'event-unknown-chapter': 'Timeline', 'event-unknown-entity': 'Timeline',
  'relationship-unknown-entity': 'Relationships', 'relationship-conflict': 'Relationships',
  'secret-known-early': 'Secrets & knowledge', 'secret-reveal-overdue': 'Secrets & knowledge', 'knowledge-unknown-character': 'Secrets & knowledge',
  'apparent-death-mention': 'Character continuity', 'age-inconsistency': 'Character continuity', 'ability-change': 'Character continuity',
  'appearance-drift': 'Character appearance', 'duplicate-memory': 'Project memory', 'stale-memory-reference': 'Project memory',
  'continuity-check': 'Story rules',
  // Phase 4 — world builder detectors
  'location-conflict': 'World & locations', 'world-rule-violation': 'World & locations', 'world-rule-conflict': 'World & locations',
  'forgotten-ability': 'Character continuity',
  'timeline-cycle': 'Timeline', 'timeline-order': 'Timeline', 'timeline-missing-dependency': 'Timeline',
  'timeline-unknown-period': 'Timeline', 'timeline-unknown-branch': 'Timeline', 'flashback-without-period': 'Timeline',
  'duplicate-event': 'Timeline',
};

export default function ConsistencyPage() {
  const { story, toast } = useApp();
  const [issues, setIssues] = useState<Issue[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [statusTab, setStatusTab] = useState<'open' | 'all' | 'resolved' | 'ignored'>('open');
  const [severity, setSeverity] = useState('');
  const [busy, setBusy] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [analyzedAt, setAnalyzedAt] = useState('');

  const load = async () => {
    try {
      const result = await api<{ issues: Issue[]; summary: Summary }>(`/novels/${story.id}/consistency?branchId=${story.branchId}`);
      setIssues(result.issues);
      setSummary(result.summary);
    } catch (e: any) { toast(e.message, 'error'); }
  };
  useEffect(() => { void load(); }, [story.id, story.branchId]);

  const analyze = async () => {
    setBusy('analyze');
    try {
      const result = await api<{ issues: Issue[]; summary: Summary; analyzedAt: string }>(`/novels/${story.id}/consistency/analyze`, { method: 'POST', body: JSON.stringify({ branchId: story.branchId }) });
      setIssues(result.issues); setSummary(result.summary); setAnalyzedAt(result.analyzedAt);
      toast(`Analysis complete: ${result.summary.open} open issue${result.summary.open === 1 ? '' : 's'}.`);
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(''); }
  };

  const patch = async (issue: Issue, body: Record<string, any>, success: string) => {
    setBusy(issue.id);
    try {
      const result = await api<{ issue: Issue }>(`/novels/${story.id}/consistency/${issue.id}`, { method: 'PATCH', body: JSON.stringify({ branchId: story.branchId, ...body }) });
      setIssues(list => list.map(item => item.id === issue.id ? result.issue : item));
      setEditing(null);
      toast(success);
      await load();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(''); }
  };

  const acceptFix = async (issue: Issue) => {
    if (!confirm(`Apply the suggested fix for “${issue.title}”? This changes your story data and is recorded in the issue history.`)) return;
    setBusy(issue.id);
    try {
      await api(`/novels/${story.id}/consistency/${issue.id}/accept-fix`, { method: 'POST', body: JSON.stringify({ branchId: story.branchId }) });
      toast('Fix applied.');
      await load();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(''); }
  };

  const chapterTitle = (issue: Issue) => {
    const byId = issue.chapterId ? story.data.chapters.find(c => c.id === issue.chapterId) : null;
    if (byId) return `Chapter ${byId.number} · ${byId.title}`;
    if (issue.chapter) { const byNumber = story.data.chapters.find(c => c.number === issue.chapter); return byNumber ? `Chapter ${byNumber.number} · ${byNumber.title}` : `Chapter ${issue.chapter}`; }
    return 'Whole story';
  };
  const entityNames = (issue: Issue) => issue.entityIds.map(id => story.data.entities.find(e => e.id === id)?.name).filter(Boolean).join(', ');

  const visible = useMemo(() => issues.filter(issue =>
    (statusTab === 'all' || issue.status === statusTab) && (!severity || issue.severity === severity),
  ), [issues, statusTab, severity]);

  return (
    <>
      <PageHeading eyebrow="CREATIVE INTELLIGENCE" title="Story consistency" description="Continuity analysis across chapters, characters, secrets, timeline and memory. Nothing is changed without your approval."
        action={<Button icon={RefreshCw} variant="primary" loading={busy === 'analyze'} onClick={analyze}>Run analysis</Button>} />
      {summary && (
        <div className="consistency-metrics" role="group" aria-label="Consistency summary">
          {[
            ['Open issues', summary.open], ['Critical', summary.critical], ['Warnings', summary.warning],
            ['Suggestions', summary.suggestion], ['Resolved', summary.resolved], ['Ignored', summary.ignored],
          ].map(([label, value]) => (
            <div className="card consistency-metric" key={label as string}><span>{label}</span><strong>{value}</strong></div>
          ))}
        </div>
      )}
      {analyzedAt && <p className="muted small">Last analysis {new Date(analyzedAt).toLocaleString()}. Decisions you make here are kept when the analysis runs again.</p>}
      <div className="filter-tabs" role="tablist" aria-label="Filter issues by status">
        {(['open', 'all', 'resolved', 'ignored'] as const).map(tab => (
          <button key={tab} role="tab" aria-selected={statusTab === tab} className={statusTab === tab ? 'active' : ''} aria-pressed={statusTab === tab} onClick={() => setStatusTab(tab)}>
            {tab === 'open' ? 'Open' : tab[0].toUpperCase() + tab.slice(1)}
          </button>
        ))}
        <select aria-label="Filter by severity" value={severity} onChange={e => setSeverity(e.target.value)}>
          <option value="">All severities</option><option value="critical">Critical</option><option value="warning">Warning</option><option value="suggestion">Suggestion</option>
        </select>
      </div>
      {visible.length === 0 ? (
        <EmptyState icon={ShieldAlert} title={summary?.open ? 'No issues in this view' : 'No contradictions detected'} description={summary?.open ? 'Try another filter, or reopen an issue from the resolved list.' : 'Run the analysis to check chapter numbering, timeline links, relationships, secret knowledge, character continuity and memory.'} action={<Button icon={RefreshCw} onClick={analyze}>Run analysis</Button>} />
      ) : (
        <div className="consistency-list">
          {visible.map(issue => (
            <article className={`card consistency-issue severity-${issue.severity}`} key={issue.id}>
              <div className="consistency-issue-head">
                <div>
                  <Badge tone={SEVERITY_TONE[issue.severity] as any}>{issue.severity}</Badge>{' '}
                  <Badge tone="neutral">{KIND_LABELS[issue.kind] || issue.kind}</Badge>{' '}
                  {issue.status !== 'open' && <Badge tone="blue">{issue.status}</Badge>}
                  <h2>{issue.title}</h2>
                </div>
              </div>
              <p>{issue.description}</p>
              <dl className="consistency-meta">
                <div><dt>Source</dt><dd>{chapterTitle(issue)}</dd></div>
                {entityNames(issue) && <div><dt>Affected</dt><dd>{entityNames(issue)}</dd></div>}
              </dl>
              {issue.evidence.length > 0 && (
                <div className="consistency-evidence"><strong>Evidence</strong><ul>{issue.evidence.map((line, i) => <li key={i}>{line}</li>)}</ul></div>
              )}
              {editing === issue.id ? (
                <Field label="Suggested resolution (your words)"><textarea rows={3} value={draft} onChange={e => setDraft(e.target.value)} /></Field>
              ) : issue.suggestion ? (
                <p className="consistency-suggestion"><strong>Suggested resolution:</strong> {issue.suggestion}</p>
              ) : null}
              <div className="consistency-actions">
                {issue.fix && issue.status === 'open' && <Button icon={Wrench} variant="primary" loading={busy === issue.id} onClick={() => acceptFix(issue)}>Accept fix</Button>}
                {issue.status === 'open' && <Button icon={Check} onClick={() => patch(issue, { status: 'resolved' }, 'Marked resolved.')}>Resolve</Button>}
                {issue.status === 'open' && <Button icon={EyeOff} onClick={() => patch(issue, { status: 'ignored', note: 'Ignored by the author.' }, 'Ignored. It will not reopen on re-analysis.')}>Ignore</Button>}
                {issue.status !== 'open' && <Button icon={Undo2} onClick={() => patch(issue, { status: 'open' }, 'Reopened.')}>Reopen</Button>}
                {editing === issue.id ? (
                  <><Button icon={Check} variant="primary" onClick={() => patch(issue, { suggestion: draft }, 'Suggestion updated.')}>Save suggestion</Button><Button onClick={() => setEditing(null)}>Cancel</Button></>
                ) : (
                  <Button icon={Pencil} onClick={() => { setEditing(issue.id); setDraft(issue.suggestion || ''); }}>Edit suggestion</Button>
                )}
                <Button icon={Ban} onClick={() => patch(issue, { status: 'ignored', note: 'Rejected by the author.' }, 'Suggestion rejected; issue ignored.')}>Reject suggestion</Button>
              </div>
              {issue.history?.length > 0 && (
                <details className="consistency-history">
                  <summary><History size={14} /> Issue history ({issue.history.length})</summary>
                  <ul>{issue.history.map((entry, i) => <li key={i}><time>{new Date(entry.at).toLocaleString()}</time> · <strong>{entry.action}</strong> — {entry.note}</li>)}</ul>
                </details>
              )}
            </article>
          ))}
        </div>
      )}
    </>
  );
}
