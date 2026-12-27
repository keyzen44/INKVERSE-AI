import crypto from 'node:crypto';
import { promisify } from 'node:util';
import nodemailer from 'nodemailer';
import { fail } from './security.js';
import { createStorage } from './storage.js';

const scrypt = promisify(crypto.scrypt);
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const token = () => crypto.randomBytes(32).toString('hex');
const roles = ['writer', 'reader', 'both'];
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const cookieName = 'inkverse_session';
const email = value => { if (typeof value !== 'string' || value.length > 254 || !emailPattern.test(value.trim())) throw fail(400, 'Enter a valid email address.'); return value.trim().toLowerCase(); };
const password = value => { if (typeof value !== 'string' || value.length < 10 || value.length > 128 || !value.trim()) throw fail(400, 'Use a password between 10 and 128 characters.'); return value; };
const name = value => { if (typeof value !== 'string' || !value.trim() || value.trim().length > 80) throw fail(400, 'Enter a name between 1 and 80 characters.'); return value.trim(); };
const role = value => { if (!roles.includes(value)) throw fail(400, 'Choose Writer, Reader, or Both.'); return value; };
const publicUser = user => ({ id: user.id, name: user.name, penName: user.penName || '', email: user.email, role: user.role, bio: user.bio || '', pronouns: user.pronouns || '', website: user.website || '', avatarUrl: user.avatarUrl || '', verified: user.verified !== false, created: user.created });
const cookie = (req, key) => (req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith(`${key}=`))?.slice(key.length + 1);
const secure = req => process.env.INKVERSE_COOKIE_SECURE === 'true' || req.secure || req.get('x-forwarded-proto') === 'https';
const setCookie = (req, res, value) => res.cookie(cookieName, value, { httpOnly: true, sameSite: 'lax', secure: secure(req), path: '/', maxAge: value ? 7 * 86400000 : 0 });
const mailEnabled = () => Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM);
const sendMail = async (to, subject, text) => { const transport = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true', ...(process.env.SMTP_USER ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } } : {}) }); await transport.sendMail({ from: process.env.SMTP_FROM, to, subject, text }); };
const appUrl = () => (process.env.INKVERSE_APP_URL || 'http://localhost:5173').replace(/\/$/, '');
const devTokenExposed = () => process.env.NODE_ENV !== 'production' && (process.env.INKVERSE_DEV_RECOVERY === 'true' || process.env.INKVERSE_DEV_VERIFY === 'true');
const recoveryAvailable = () => mailEnabled() || (process.env.INKVERSE_DEV_RECOVERY === 'true' && process.env.NODE_ENV !== 'production');
const makePassword = async value => { const salt = crypto.randomBytes(16).toString('hex'); return { salt, hash: (await scrypt(value, salt, 64)).toString('hex') }; };
const matches = async (user, value) => { if (!user?.salt || !user?.hash || typeof value !== 'string' || value.length > 128) return false; const actual = await scrypt(value, user.salt, 64); const expected = Buffer.from(user.hash, 'hex'); return expected.length === actual.length && crypto.timingSafeEqual(actual, expected); };

export function accountSession(store, req) {
  const raw = cookie(req, cookieName);
  if (!raw || !/^[a-f0-9]{64}$/.test(raw)) return null;
  const session = store.data.sessions.find(s => s.hash === hash(raw) && s.expires > Date.now());
  return session ? store.data.accounts.find(user => user.id === session.userId) || null : null;
}

export function accountAccess(store, req) {
  const user = accountSession(store, req);
  if (!user) return null;
  return { user, admin: false, projects: store.data.novels.filter(n => n.ownerId === user.id).map(n => n.id), identity: user.id };
}

export function canAccessNovel(store, req, id) {
  const auth = req.inkverseAuth;
  if (auth?.admin) return true;
  if (auth?.projects?.includes(id)) return true;
  if (auth?.user) return store.data.novels.some(n => n.id === id && n.ownerId === auth.user.id);
  return false;
}

export function attachAccounts(app, store) {
  const rate = new Map();
  const limit = req => { const key = req.ip || 'local'; const now = Date.now(); const entry = rate.get(key); if (!entry || entry.until <= now) { rate.set(key, { count: 1, until: now + 900000 }); } else if (entry.count >= 30) throw fail(429, 'Too many account attempts. Please try again in 15 minutes.'); else entry.count++; for (const [id, item] of rate) if (item.until <= now) rate.delete(id); };
  const createSession = (req, res, user) => { const raw = token(); store.data.sessions.push({ hash: hash(raw), userId: user.id, created: new Date().toISOString(), expires: Date.now() + 7 * 86400000 }); store.data.sessions = store.data.sessions.filter(s => s.expires > Date.now()); store.save(); setCookie(req, res, raw); };
  const logged = req => { if (!req.inkverseAuth?.user) throw fail(401, 'Sign in to continue.'); return req.inkverseAuth.user; };
  const accountsEnabled = () => process.env.INKVERSE_AUTH_MODE === 'accounts';
  const enabled = () => { if (!accountsEnabled()) throw fail(503, 'Account mode is disabled. Set INKVERSE_AUTH_MODE=accounts on the server to enable accounts.'); };
  const issueVerification = async user => { const raw = token(); store.data.emailVerifications = (store.data.emailVerifications || []).filter(v => v.userId !== user.id); store.data.emailVerifications.push({ hash: hash(raw), userId: user.id, expires: Date.now() + 86400000 }); store.save(); if (mailEnabled()) { try { await sendMail(user.email, 'Verify your Inkverse AI email', `Verify your email address within 24 hours: ${appUrl()}/#verify?token=${raw}\nIf you did not create this account, ignore this email.`); } catch (error) { console.warn(`Verification email failed: ${error.message}`); } } return raw; };
  const handle = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next);
  app.get('/api/account/status', (_req, res) => res.json({ enabled: accountsEnabled(), recovery: recoveryAvailable(), verification: mailEnabled() || devTokenExposed() }));
  app.get('/api/account', handle((req, res) => res.json({ user: req.inkverseAuth?.user ? publicUser(req.inkverseAuth.user) : null })));
  app.post('/api/account/register', handle(async (req, res) => {
    enabled(); limit(req);
    const address = email(req.body?.email); const display = name(req.body?.name); const pass = password(req.body?.password); const selectedRole = role(req.body?.role || 'both');
    if (store.data.accounts.some(user => user.email === address)) throw fail(409, 'An account with this email already exists.');
    const credentials = await makePassword(pass); if (store.data.accounts.some(user => user.email === address)) throw fail(409, 'An account with this email already exists.');
    const penRaw = req.body?.penName; if (penRaw !== undefined && (typeof penRaw !== 'string' || penRaw.length > 80)) throw fail(400, 'Pen name must be 80 characters or fewer.');
    const user = { id: `user-${crypto.randomUUID()}`, email: address, name: display, penName: String(penRaw || '').trim(), role: selectedRole, bio: '', verified: false, created: new Date().toISOString(), ...credentials };
    store.data.accounts.push(user); const legacy = process.env.INKVERSE_LEGACY_OWNER_EMAIL?.trim().toLowerCase(); if (legacy === address) for (const novel of store.data.novels) if (!novel.ownerId) novel.ownerId = user.id;
    const verificationToken = await issueVerification(user); createSession(req, res, user); res.status(201).json({ user: publicUser(user), ...(devTokenExposed() ? { developmentVerificationToken: verificationToken } : {}) });
  }));
  app.post('/api/account/login', handle(async (req, res) => {
    enabled(); limit(req); const address = email(req.body?.email); const supplied = req.body?.password;
    if (typeof supplied !== 'string' || supplied.length > 128) throw fail(400, 'Enter your password.');
    const user = store.data.accounts.find(u => u.email === address);
    if (!user) { await scrypt('invalid-account-password', 'inkverse-dummy-salt', 64); throw fail(401, 'Email or password is incorrect.'); }
    if (!await matches(user, supplied)) throw fail(401, 'Email or password is incorrect.');
    if (process.env.INKVERSE_REQUIRE_VERIFIED === 'true' && user.verified === false) throw fail(403, 'Verify your email address before signing in. Check your inbox or resend the verification email.');
    createSession(req, res, user); res.json({ user: publicUser(user) });
  }));
  app.post('/api/account/logout', handle((req, res) => { const raw = cookie(req, cookieName); if (raw) store.data.sessions = store.data.sessions.filter(s => s.hash !== hash(raw)); store.save(); setCookie(req, res, ''); res.json({ ok: true }); }));
  app.post('/api/account/verify', handle(async (req, res) => { enabled(); limit(req); const raw = req.body?.token; if (typeof raw !== 'string' || !/^[a-f0-9]{64}$/.test(raw)) throw fail(400, 'Invalid or expired verification link.'); store.data.emailVerifications = store.data.emailVerifications || []; const entry = store.data.emailVerifications.find(v => v.hash === hash(raw) && v.expires > Date.now()); if (!entry) throw fail(400, 'Invalid or expired verification link.'); const user = store.data.accounts.find(u => u.id === entry.userId); if (!user) throw fail(400, 'Invalid or expired verification link.'); user.verified = true; store.data.emailVerifications = store.data.emailVerifications.filter(v => v.userId !== user.id); store.save(); res.json({ ok: true, verified: true }); }));
  app.post('/api/account/resend-verification', handle(async (req, res) => { enabled(); limit(req); const user = logged(req); if (user.verified !== false) return res.json({ ok: true, verified: true }); const raw = await issueVerification(user); res.json({ ok: true, ...(devTokenExposed() ? { developmentToken: raw } : {}) }); }));
  app.post('/api/account/logout-all', handle((req, res) => { const user = logged(req); store.data.sessions = store.data.sessions.filter(s => s.userId !== user.id); store.save(); setCookie(req, res, ''); res.json({ ok: true }); }));
  app.get('/api/account/sessions', handle((req, res) => { const user = logged(req); const current = hash(cookie(req, cookieName) || ''); res.json({ sessions: store.data.sessions.filter(s => s.userId === user.id).sort((a, b) => (b.created || '').localeCompare(a.created || '')).map(s => ({ hashPrefix: s.hash.slice(0, 8), current: s.hash === current, created: s.created || null, expires: s.expires })) }); }));
  app.post('/api/account/sessions/revoke', handle((req, res) => { const user = logged(req); const prefix = String(req.body?.hashPrefix || ''); if (!/^[a-f0-9]{8,64}$/.test(prefix)) throw fail(400, 'Choose a session to revoke.'); const before = store.data.sessions.length; store.data.sessions = store.data.sessions.filter(s => !(s.userId === user.id && s.hash.startsWith(prefix))); if (store.data.sessions.length === before) throw fail(404, 'Session not found.'); store.save(); res.json({ ok: true }); }));
  app.patch('/api/account', handle(async (req, res) => {
    const user = logged(req); const body = req.body || {};
    if (Object.keys(body).some(key => !['name', 'role', 'bio', 'penName', 'password', 'currentPassword'].includes(key))) throw fail(400, 'Unknown account field.');
    const next = {}; if (body.name !== undefined) next.name = name(body.name); if (body.role !== undefined) next.role = role(body.role);
    if (body.bio !== undefined) { if (typeof body.bio !== 'string' || body.bio.length > 500) throw fail(400, 'Bio must be 500 characters or fewer.'); next.bio = body.bio.trim(); }
    if (body.penName !== undefined) { if (typeof body.penName !== 'string' || body.penName.length > 80) throw fail(400, 'Pen name must be 80 characters or fewer.'); next.penName = body.penName.trim(); }
    if (body.password !== undefined) { password(body.password); if (!await matches(user, body.currentPassword)) throw fail(403, 'Current password is incorrect.'); Object.assign(next, await makePassword(body.password)); store.data.sessions = store.data.sessions.filter(s => s.userId !== user.id || s.hash === hash(cookie(req, cookieName) || '')); }
    Object.assign(user, next); store.save(); res.json({ user: publicUser(user) });
  }));
  app.delete('/api/account', handle(async (req, res) => { const user = logged(req); if (!await matches(user, req.body?.password)) throw fail(403, 'Password is incorrect.'); store.backup(); store.data.novels = store.data.novels.filter(n => n.ownerId !== user.id); store.data.accounts = store.data.accounts.filter(u => u.id !== user.id); store.data.sessions = store.data.sessions.filter(s => s.userId !== user.id); store.data.passwordResets = store.data.passwordResets.filter(r => r.userId !== user.id); store.data.emailVerifications = (store.data.emailVerifications || []).filter(v => v.userId !== user.id); for (const entry of store.data.journals.filter(j => j.ownerId === user.id)) { entry.payloadEnc = ''; entry.clientCipherEnc = ''; } store.data.journals = store.data.journals.filter(j => j.ownerId !== user.id);
    const ownedFiles = (store.data.files || []).filter(f => f.ownerId === user.id);
    store.data.files = (store.data.files || []).filter(f => f.ownerId !== user.id);
    store.save(); store.purgeJournalBackup(entry => entry.ownerId === user.id); setCookie(req, res, '');
    if (ownedFiles.length) { const storage = createStorage(); await Promise.allSettled(ownedFiles.map(f => storage.delete(f.storageKey))); }
    res.json({ ok: true }); }));
  app.post('/api/account/recover', handle(async (req, res) => {
    enabled(); limit(req); if (!recoveryAvailable()) throw fail(503, 'Password recovery email is not configured. Contact the administrator.');
    const address = email(req.body?.email); const user = store.data.accounts.find(u => u.email === address);
    if (user) { const raw = token(); store.data.passwordResets = store.data.passwordResets.filter(r => r.userId !== user.id && r.expires > Date.now()); store.data.passwordResets.push({ hash: hash(raw), userId: user.id, expires: Date.now() + 1800000 }); store.save(); if (mailEnabled()) { const transport = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true', ...(process.env.SMTP_USER ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } } : {}) }); const url = `${(process.env.INKVERSE_APP_URL || 'http://localhost:5173').replace(/\/$/, '')}/#reset?token=${raw}`; await transport.sendMail({ from: process.env.SMTP_FROM, to: user.email, subject: 'Reset your Inkverse AI password', text: `Reset your password within 30 minutes: ${url}\nIf you did not request this, ignore this email.` }); } else if (process.env.INKVERSE_DEV_RECOVERY === 'true' && process.env.NODE_ENV !== 'production') return res.json({ ok: true, developmentToken: raw }); }
    res.json({ ok: true });
  }));
  app.post('/api/account/reset', handle(async (req, res) => {
    enabled(); limit(req); const raw = req.body?.token; if (typeof raw !== 'string' || !/^[a-f0-9]{64}$/.test(raw)) throw fail(400, 'Invalid or expired recovery link.'); const reset = store.data.passwordResets.find(r => r.hash === hash(raw) && r.expires > Date.now()); if (!reset) throw fail(400, 'Invalid or expired recovery link.'); const user = store.data.accounts.find(u => u.id === reset.userId); if (!user) throw fail(400, 'Invalid or expired recovery link.'); Object.assign(user, await makePassword(password(req.body?.password))); store.data.passwordResets = store.data.passwordResets.filter(r => r.userId !== user.id); store.data.sessions = store.data.sessions.filter(s => s.userId !== user.id); store.save(); setCookie(req, res, ''); res.json({ ok: true });
  }));
}
