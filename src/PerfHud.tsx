import { useEffect, useRef, useState } from 'react';

/*
 * Live performance diagnostics strip for the 3D studios (Advanced 3D
 * Evolution S6): FPS + frame time derived from each studio's own frame
 * counter, plus draw calls / triangles read from `renderer.info` after the
 * last rendered frame. GPU memory is never fabricated — browsers do not
 * expose it, so it is simply not shown.
 */

export interface PerfStats {
  frames: number;
  calls: number;
  triangles: number;
}

export default function PerfHud({ getStats, label }: { getStats: () => PerfStats; label: string }) {
  const [text, setText] = useState('measuring…');
  const getStatsRef = useRef(getStats);
  getStatsRef.current = getStats;
  const lastRef = useRef<{ frames: number; at: number } | null>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      const stats = getStatsRef.current();
      const now = performance.now();
      const last = lastRef.current;
      lastRef.current = { frames: stats.frames, at: now };
      if (last && now > last.at) {
        const fps = Math.round(((stats.frames - last.frames) / (now - last.at)) * 1000);
        setText(`${fps} fps · ${(1000 / Math.max(1, fps)).toFixed(1)} ms · ${stats.calls} draw calls · ${stats.triangles.toLocaleString()} tris`);
      }
    }, 500);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="perf-hud" role="status" aria-label={`${label} performance diagnostics`}>
      <span>{label}:</span>
      <span>{text}</span>
    </div>
  );
}

/** Persisted on/off setting shared by the three studios. */
export function usePerfHudSetting() {
  const [enabled, setEnabled] = useState<boolean>(() => {
    try { return localStorage.getItem('inkverse.perfHud') === '1'; } catch { return false; }
  });
  const toggle = () => setEnabled(v => {
    const next = !v;
    try { localStorage.setItem('inkverse.perfHud', next ? '1' : '0'); } catch { /* storage unavailable */ }
    return next;
  });
  return [enabled, toggle] as const;
}
