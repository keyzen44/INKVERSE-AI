import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Coins, Gauge, KeyRound, LogOut, ShieldCheck, UserRound } from 'lucide-react';
import { api } from './api';
import { Badge, Button, Field, PageHeading } from './ui';
import { autoProfile, detectCapabilities, getProfileSetting, setProfileSetting, type ProfileSetting } from './perf3d';
import { profileApi } from './modules/profile';
import { PreferencesPanel } from './modules/profile/PreferencesPanel';
import { SessionsPanel } from './modules/auth/SessionsPanel';

export interface User { id: string; name: string; penName?: string; email: string; role: string; bio?: string; pronouns?: string; website?: string; verified?: boolean; }
const roles = [['writer','Writer'],['reader','Reader'],['both','Both']];
export default function AccountPage({ user, refresh, notify }: { user: User | null; refresh: () => Promise<void>; notify: (message: string, type?: string) => void }) {
  const [status, setStatus] = useState({ enabled: false, recovery: false });
  const [statusError, setStatusError] = useState('');
  const [mode, setMode] = useState<'login'|'register'|'recover'|'reset'>(window.location.hash.startsWith('#reset') ? 'reset' : 'login');
  const [form, setForm] = useState({ name: '', penName: '', email: '', password: '', role: 'both', currentPassword: '', bio: '', pronouns: '', website: '' });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => { let active = true; api('/account/status').then(value => { if (active) { setStatus(value); setStatusError(''); } }).catch((error: any) => { if (active) setStatusError(error.message); }); return () => { active = false; }; }, []);
  useEffect(() => { if (!window.location.hash.startsWith('#verify')) return; const token = new URLSearchParams(window.location.hash.split('?')[1] || '').get('token'); if (!token) return; api('/account/verify', { method: 'POST', body: JSON.stringify({ token }) }).then(async () => { setMessage('Email verified. Welcome to Inkverse.'); window.location.hash = 'account'; await refresh(); }).catch((error: any) => setMessage(error.message)); }, []);
  useEffect(() => { if (user) setForm(f => ({ ...f, name: user.name, penName: user.penName || '', email: user.email, role: user.role, bio: user.bio || '', pronouns: user.pronouns || '', website: user.website || '' })); }, [user]);
  const submit = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setMessage(''); try { if (mode === 'recover') { await api('/account/recover', { method: 'POST', body: JSON.stringify({ email: form.email }) }); setMessage('If an account exists, a recovery link will be sent when email is configured.'); } else if (mode === 'reset') { const token = new URLSearchParams(window.location.hash.split('?')[1] || '').get('token'); await api('/account/reset', { method: 'POST', body: JSON.stringify({ token, password: form.password }) }); setMessage('Password reset. You can now sign in.'); setMode('login'); } else { await api(`/account/${mode}`, { method: 'POST', body: JSON.stringify(form) }); const session = await api('/account'); if (!session.user) throw new Error('Your sign-in was accepted, but the session could not be confirmed. Please check that cookies are enabled and try again.'); await refresh(); notify(mode === 'register' ? 'Account created. Welcome to Inkverse.' : 'Welcome back.'); window.location.hash = 'dashboard'; } } catch (error: any) { setMessage(error.message); } finally { setBusy(false); } };
  const save = async () => { setBusy(true); try { await api('/account', { method: 'PATCH', body: JSON.stringify({ name: form.name, role: form.role, ...(form.password ? { password: form.password, currentPassword: form.currentPassword } : {}) }) }); await profileApi.update({ penName: form.penName, bio: form.bio, pronouns: form.pronouns, website: form.website }); await refresh(); notify('Account settings saved.'); setForm(f => ({ ...f, password: '', currentPassword: '' })); } catch (error: any) { notify(error.message, 'error'); } finally { setBusy(false); } };
  const logout = async () => { try { await api('/account/logout', { method: 'POST', body: '{}' }); await refresh(); notify('Signed out.'); window.location.hash = 'account'; } catch (error: any) { notify(error.message, 'error'); } };
  const resendVerification = async () => { setBusy(true); try { await api('/account/resend-verification', { method: 'POST', body: '{}' }); notify('Verification email sent. Check your inbox.'); } catch (error: any) { notify(error.message, 'error'); } finally { setBusy(false); } };
  const logoutAll = async () => { if (!confirm('Sign out on all devices?')) return; try { await api('/account/logout-all', { method: 'POST', body: '{}' }); await refresh(); notify('Signed out everywhere.'); window.location.hash = 'account'; } catch (error: any) { notify(error.message, 'error'); } };
  const remove = async () => { if (!confirm('Permanently delete your account and all of your stories and journal entries? This cannot be undone.')) return; const password = prompt('Enter your password to confirm account deletion.'); if (!password) return; try { await api('/account', { method: 'DELETE', body: JSON.stringify({ password }) }); await refresh(); notify('Account deleted.'); window.location.hash = 'account'; } catch (error: any) { notify(error.message, 'error'); } };
  return <><PageHeading eyebrow="YOUR INKVERSE" title={user ? 'Account settings' : mode === 'register' ? 'Create your account' : mode === 'recover' ? 'Recover your account' : mode === 'reset' ? 'Reset your password' : 'Welcome back'} description="One account for the stories you write and the worlds you discover."/><section className="card account-card"><div className="account-intro"><UserRound size={28}/><div><h2>{user ? user.name : 'Your imagination belongs here.'}</h2><p>{user ? user.email : 'Choose Writer, Reader, or Both. You can change your roles at any time.'}</p></div></div>{statusError ? <p className="info-banner" role="alert"><ShieldCheck size={18}/> <strong>Account server unavailable.</strong> {statusError}</p> : !status.enabled && !user && <p className="info-banner"><ShieldCheck size={18}/> Accounts are disabled in this local workspace. Set INKVERSE_AUTH_MODE=accounts on the server to enable registration, login, and private multi-user access.</p>}{user ? <>{user.verified === false && <p className="info-banner" role="status">Your email is not verified yet. <Button type="button" onClick={resendVerification}>Resend verification email</Button></p>}<Field label="Pen name"><input value={form.penName} onChange={e => setForm({ ...form, penName: e.target.value })} placeholder="Shown on your public author profile"/></Field><div className="form-grid"><Field label="Display name"><input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}/></Field><Field label="Workspace preference"><select value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}>{roles.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></Field></div><Field label="Public bio"><textarea rows={3} value={form.bio} onChange={e => setForm({ ...form, bio: e.target.value })}/></Field><div className="form-grid"><Field label="Pronouns"><input value={form.pronouns} maxLength={40} onChange={e => setForm({ ...form, pronouns: e.target.value })} placeholder="she/her, they/them, …"/></Field><Field label="Website"><input type="url" value={form.website} onChange={e => setForm({ ...form, website: e.target.value })} placeholder="https://"/></Field></div><p className="muted small">Your workspace preference (Writer / Reader / Both) is a preference, not a permission — it never limits what your account can do. Access to each story is controlled by ownership.</p><div className="form-grid"><Field label="Current password"><input type="password" autoComplete="current-password" value={form.currentPassword} onChange={e => setForm({ ...form, currentPassword: e.target.value })}/></Field><Field label="New password"><input type="password" autoComplete="new-password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })}/></Field></div><div className="account-actions"><Button variant="primary" disabled={busy} onClick={save}>Save account</Button><Button icon={LogOut} onClick={logout}>Sign out</Button><Button onClick={logoutAll}>Sign out everywhere</Button><Button variant="danger" onClick={remove}>Delete account</Button></div></> : <form onSubmit={submit}>{mode === 'register' && <Field label="Display name"><input autoComplete="name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}/></Field>}{mode !== 'reset' && <Field label="Email"><input type="email" autoComplete="email" required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })}/></Field>}{mode !== 'recover' && <Field label="Password"><input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={mode === 'login' ? undefined : 10} value={form.password} onChange={e => setForm({ ...form, password: e.target.value })}/></Field>}{mode === 'register' && <Field label="Workspace preference"><select value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}>{roles.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></Field>}{message && <p className="account-message" role="status">{message}</p>}<div className="account-actions"><Button variant="primary" icon={ArrowRight} type="submit" disabled={busy || !status.enabled || Boolean(statusError)}>{busy ? 'Please wait…' : mode === 'register' ? 'Create account' : mode === 'recover' ? 'Send recovery link' : mode === 'reset' ? 'Reset password' : 'Sign in'}</Button>{mode === 'login' && <><Button type="button" onClick={() => setMode('register')}>Create account</Button><Button type="button" icon={KeyRound} onClick={() => setMode('recover')}>Forgot password?</Button></>}{mode !== 'login' && <Button type="button" onClick={() => setMode('login')}>Back to sign in</Button>}</div>{mode === 'recover' && !statusError && !status.recovery && <p className="muted small">Recovery email is not configured on this server. Contact the administrator.</p>}</form>}</section>{user && <SessionsPanel notify={notify} refresh={refresh} />}{user && <PreferencesPanel notify={notify} />}{user && <MonetizationCard notify={notify} />}<RenderingCard notify={notify} /></>;
}

function RenderingCard({ notify }: { notify: (message: string, type?: string) => void }) {
  const [setting, setSetting] = useState<ProfileSetting>(() => getProfileSetting());
  const caps = useMemo(() => { try { return detectCapabilities(); } catch { return null; } }, []);
  const effective = setting === 'auto' ? autoProfile(caps || undefined) : setting;
  const apply = (value: ProfileSetting) => {
    setSetting(value);
    setProfileSetting(value);
    notify(`3D quality set to ${value === 'auto' ? `auto (currently ${autoProfile(caps || undefined)})` : value} — applies to 3D views opened next.`);
  };
  return (
    <section className="card account-card" style={{ marginTop: 16 }}>
      <h3><Gauge size={16} /> 3D rendering quality</h3>
      <p className="muted small">Balance speed and fidelity on this device. Writing, reading and the 2D graph never depend on WebGL.</p>
      <Field label="Quality profile"><select value={setting} onChange={e => apply(e.target.value as ProfileSetting)} aria-label="3D quality profile">
        <option value="auto">Auto — recommended for this device (now: {effective})</option>
        <option value="low">Low — integrated graphics / older devices</option>
        <option value="medium">Medium — balanced</option>
        <option value="high">High — full resolution + shadows</option>
        <option value="ultra">Ultra — maximum fidelity (recent desktops)</option>
      </select></Field>
      {caps && (
        <div className="rendering-caps">
          <span className="chip">WebGL2 {caps.webgl2 ? 'supported' : caps.webgl1 ? 'fallback (WebGL1)' : 'unavailable'}</span>
          <span className="chip">WebGPU {caps.webgpu ? 'detected' : 'not detected'} — renderer stays WebGL2</span>
          <span className="chip">{caps.cores} CPU cores</span>
          {caps.memoryGb !== null && <span className="chip">~{caps.memoryGb} GB RAM</span>}
          {caps.maxTextureSize > 0 && <span className="chip">max texture {caps.maxTextureSize}px</span>}
          {caps.softwareRenderer && <span className="chip">software renderer — Low advised</span>}
        </div>
      )}
      <p className="muted small">Changes apply to 3D views opened next (story graph, world builder, character studio, scene composer, timeline). If WebGL is unavailable you still get the 2D graph and the full writing tools.</p>
    </section>
  );
}

function MonetizationCard({ notify }: { notify: (message: string, type?: string) => void }) {
  const [status, setStatus] = useState<any>(null);
  const [novels, setNovels] = useState<any[]>([]);
  const [novelId, setNovelId] = useState('');
  const [supportIntent, setSupportIntent] = useState(false);
  const [payMessage, setPayMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    api<any>('/monetization/status').then(r => setStatus(r.status)).catch(() => setStatus(null));
    api<any>('/novels').then(r => { const list = r.novels || r.items || []; setNovels(list); if (list[0]) setNovelId(list[0].id); }).catch(() => setNovels([]));
  }, []);
  useEffect(() => {
    if (!novelId) return;
    api<any>(`/novels/${novelId}/monetization`).then(r => { setSupportIntent(Boolean(r.settings?.supportIntent)); setPayMessage(r.settings?.message || ''); if (r.status) setStatus(r.status); }).catch(() => undefined);
  }, [novelId]);
  const save = async () => {
    if (!novelId) return;
    setBusy(true); setNote('');
    try {
      const r = await api<any>(`/novels/${novelId}/monetization/settings`, { method: 'PATCH', body: JSON.stringify({ supportIntent, message: payMessage }) });
      setStatus(r.status);
      notify('Reader-support settings saved.');
    } catch (e: any) { setNote(e.message); }
    setBusy(false);
  };
  return (
    <section className="card account-monetization" aria-label="Reader support and monetisation">
      <h3><Coins size={16} /> Reader support (monetisation)</h3>
      {status ? (
        <>
          <div className="chip-row">
            <Badge tone={status.enabled ? 'purple' : 'neutral'}>{status.enabled ? `Enabled (${status.mode})` : 'Disabled'}</Badge>
            <span className="muted small">Provider: {status.provider} · mode: {status.mode} · legal/tax acknowledged: {status.legalTaxConfirmed ? 'yes' : 'no'}</span>
          </div>
          {!status.enabled && (status.blockers || []).map((b: string, i: number) => <p key={i} className="muted small">• {b}</p>)}
          <p className="muted small">{status.note}</p>
        </>
      ) : <p className="muted small">Loading payment status…</p>}
      <Field label="Story"><select value={novelId} onChange={e => setNovelId(e.target.value)}>{novels.map((n: any) => <option key={n.id} value={n.id}>{n.title}</option>)}</select></Field>
      <Field label="Support message (shown to readers)"><input value={payMessage} onChange={e => setPayMessage(e.target.value)} placeholder="Enjoying this story? Support the next chapter…" /></Field>
      <label className="check-row"><input type="checkbox" checked={supportIntent} onChange={e => setSupportIntent(e.target.checked)} /> I intend to offer reader support for this story (requires the provider + legal checks above)</label>
      {note && <p className="account-message" role="alert">{note}</p>}
      <Button onClick={() => void save()} disabled={busy || !novelId}>{busy ? 'Saving…' : 'Save support settings'}</Button>
      <p className="muted small">No card details are ever accepted or stored by Inkverse — checkout happens through the payment provider in sandbox or live mode once the operator enables it.</p>
    </section>
  );
}
