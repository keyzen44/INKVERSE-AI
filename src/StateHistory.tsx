import { History } from 'lucide-react';
import { Badge } from './ui';

export default function StateHistory({ history }: { history: Array<Record<string, unknown> & { chapter?: number }> }) {
  const entries = history.map((entry, index): { chapter: number; [key: string]: unknown } => ({ ...entry, chapter: Number(entry.chapter ?? index + 1) })).sort((a, b) => a.chapter - b.chapter);
  if (!entries.length) return <div className="state-history-empty"><History size={21} aria-hidden="true" /><p>No state history yet. Save a chapter snapshot to start tracking how this character changes.</p></div>;
  const width = 480, height = 112, left = 24, right = 456, top = 13, bottom = 85;
  const x = (index: number) => entries.length === 1 ? (left + right) / 2 : left + index * (right - left) / (entries.length - 1);
  const y = (value = 50) => bottom - Math.max(0, Math.min(100, value)) * (bottom - top) / 100;
  const series = [
    { key: 'trust', label: 'Trust', color: 'var(--teal)' },
    { key: 'confidence', label: 'Confidence', color: 'var(--purple)' },
    { key: 'motivation', label: 'Motivation', color: 'var(--amber)' },
  ] as const;
  return (
    <div className="state-history-panel">
      <div className="state-history-chart">
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Character state history across ${entries.length} chapter${entries.length === 1 ? '' : 's'}`}>
          {[0, 50, 100].map(value => <g key={value}><line x1={left} y1={y(value)} x2={right} y2={y(value)} stroke="var(--border)" strokeDasharray={value ? '3 5' : undefined} /><text x={left - 7} y={y(value) + 3} textAnchor="end">{value}</text></g>)}
          {series.map(item => <g key={item.key}><polyline fill="none" stroke={item.color} strokeWidth="2.5" points={entries.map((entry, index) => `${x(index)},${y(Number(entry[item.key] ?? 50))}`).join(' ')} />{entries.map((entry, index) => <circle key={entry.chapter} cx={x(index)} cy={y(Number(entry[item.key] ?? 50))} r="3" fill={item.color} />)}</g>)}
          {entries.map((entry, index) => <text key={entry.chapter} x={x(index)} y={height - 5} textAnchor="middle">Ch. {entry.chapter}</text>)}
        </svg>
        <div className="state-history-legend">{series.map(item => <span key={item.key}><i style={{ background: item.color }} />{item.label}</span>)}</div>
      </div>
      <div className="state-history">{entries.map(entry => <div key={entry.chapter}><Badge tone="neutral">Chapter {entry.chapter}</Badge><span>Trust <strong>{String(entry.trust ?? 50)}%</strong></span><span>Confidence <strong>{String(entry.confidence ?? 50)}%</strong></span><span>Motivation <strong>{String(entry.motivation ?? 50)}%</strong></span></div>)}</div>
    </div>
  );
}
