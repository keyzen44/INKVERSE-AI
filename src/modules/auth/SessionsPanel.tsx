import { useCallback, useEffect, useState } from 'react';
import { KeyRound, MonitorSmartphone } from 'lucide-react';
import { dateLabel } from '../../api';
import { Button } from '../../ui';
import { authApi, type SessionRow } from './index';

/**
 * Session management: every signed-in device is listed with its creation and
 * expiry time, and can be revoked individually. The server stores only hashes
 * of the session tokens, so this panel shows a short prefix and a "this
 * device" marker rather than the token itself.
 */
export function SessionsPanel({ notify, refresh }: { notify: (message: string, type?: string) => void; refresh: () => Promise<void> }) {
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const result = await authApi.sessions();
      setSessions(result.sessions);
    } catch (problem: any) {
      setError(problem?.message || 'Could not load sessions.');
      setSessions([]);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const revoke = async (session: SessionRow) => {
    setBusy(session.hashPrefix);
    try {
      await authApi.revokeSession(session.hashPrefix);
      notify('Session signed out.');
      await load();
      await refresh();
    } catch (problem: any) {
      notify(problem?.message || 'Could not revoke that session.', 'error');
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="card account-card" aria-labelledby="sessions-heading">
      <h3 id="sessions-heading"><MonitorSmartphone size={16} /> Active sessions</h3>
      <p className="muted small">Each browser you signed in from appears here. Session tokens are stored hashed — the list only shows a short fingerprint.</p>
      {error && <p className="account-message" role="alert">{error}</p>}
      {!sessions ? <p className="muted small">Loading sessions…</p> : sessions.length === 0 ? <p className="muted small">No active sessions were found. Sign in again to continue.</p> : (
        <ul className="session-list">
          {sessions.map(session => (
            <li key={session.hashPrefix} className={session.current ? 'current' : ''}>
              <span className="session-icon" aria-hidden="true"><KeyRound size={15} /></span>
              <span className="session-copy">
                <strong>{session.current ? 'This device' : `Device ${session.hashPrefix}`}</strong>
                <small>
                  Signed in {session.created ? dateLabel(session.created) : 'recently'} · expires {dateLabel(new Date(session.expires).toISOString())}
                </small>
              </span>
              {session.current
                ? <span className="badge neutral">Current</span>
                : <Button onClick={() => revoke(session)} loading={busy === session.hashPrefix}>Sign out</Button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
