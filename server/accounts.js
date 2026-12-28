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


/**
 * Remove one account's data from a store document. Used for the live document
 * and again for its pre-deletion `.bak` copy, so deletion cannot be undone by
 * restoring the backup. Collaborative records that cannot be attributed to the
 * deleted user (anonymous share counters, other people's AI history on a shared
 * story) are intentionally retained; see docs/QA_ACCOUNT_DELETION.md.
 */
export function removeAccountData(data, account) {
  const userId = typeof account === 'string' ? account : account?.id;
  const accountEmail = typeof account === 'object' ? String(account?.email || '').toLowerCase() : '';
  if (!data || typeof data !== 'object' || !userId) return;
  const ownedNovelIds = new Set((data.novels || []).filter(novel => novel.ownerId === userId).map(novel => novel.id));
  data.novels = (data.novels || []).filter(novel => novel.ownerId !== userId);
  data.trash = (data.trash || []).filter(novel => novel.ownerId !== userId && novel.trashedBy !== userId);
  data.accounts = (data.accounts || []).filter(user => user.id !== userId);
  data.sessions = (data.sessions || []).filter(session => session.userId !== userId);
  data.passwordResets = (data.passwordResets || []).filter(reset => reset.userId !== userId);
  data.emailVerifications = (data.emailVerifications || []).filter(entry => entry.userId !== userId);
  for (const entry of (data.journals || []).filter(journal => journal.ownerId === userId)) { entry.payloadEnc = ''; entry.clientCipherEnc = ''; }
  data.journals = (data.journals || []).filter(journal => journal.ownerId !== userId);
  data.files = (data.files || []).filter(file => file.ownerId !== userId);
  data.modelUploads = (data.modelUploads || []).filter(upload => upload.ownerId !== userId);
  data.reading = (data.reading || []).filter(record => record.userId !== userId);
  data.readingHistory = (data.readingHistory || []).filter(record => record.userId !== userId);
  data.mangaReading = (data.mangaReading || []).filter(record => record.userId !== userId);
  data.collections = (data.collections || []).filter(collection => collection.userId !== userId);
  data.community = (data.community || []).filter(entry => entry.userId !== userId && entry.authorId !== userId && !ownedNovelIds.has(entry.novelId));
  data.notifications = (data.notifications || []).filter(note => note.userId !== userId);
  data.activity = (data.activity || []).filter(event => event.userId !== userId);
  // Share counters are anonymous by design (the public share route has no
  // account), so remove the counter belonging to a deleted story rather than
  // pretending it can be attributed to the deleted user.
  data.storyShares = (data.storyShares || []).filter(share => !ownedNovelIds.has(share.novelId));
  if (data.aiUsageByUser) delete data.aiUsageByUser[userId];
  if (data.aiSettings) delete data.aiSettings[userId];
  if (data.companion && typeof data.companion === 'object') for (const key of Object.keys(data.companion)) if (key.startsWith(`${userId}:`)) delete data.companion[key];
  for (const novel of data.novels || []) {
    if (!Array.isArray(novel.rooms)) continue;
    novel.rooms = novel.rooms.filter(room => room.createdBy !== userId);
    for (const room of novel.rooms) {
      room.members = (room.members || []).filter(member => member.userId !== userId);
      room.comments = (room.comments || []).filter(comment => comment.userId !== userId);
      room.suggestions = (room.suggestions || []).filter(suggestion => suggestion.userId !== userId);
      room.activity = (room.activity || []).filter(event => event.userId !== userId && (!accountEmail || !String(event.detail || '').toLowerCase().includes(accountEmail)));
      room.invites = (room.invites || []).filter(invite => invite.invitedBy !== userId && invite.acceptedBy !== userId && (!accountEmail || String(invite.email || '').toLowerCase() !== accountEmail));
    }
  }
}

export function attachAccounts(app, store) {
  /*
   * Account throttling has three separate budgets:
   *   - a loose ceiling for every account request from one IP (NAT/proxy safe),
   *   - failed logins per IP (an attacker spraying many accounts),
   *   - failed logins per email (an attacker targeting one account).
   * Successful logins never consume a failure budget, so a shared office or
   * reverse proxy cannot be locked out by ordinary sign-ins. Set
   * INKVERSE_TRUST_PROXY so req.ip is the real client behind a proxy; enabling
   * it without a trusted proxy lets clients spoof X-Forwarded-For.
   */
  const WINDOW_MS = 900000;
  const IP_REQUEST_CEILING = 120;
  const IP_FAILURE_LIMIT = 30;
  const EMAIL_FAILURE_LIMIT = 10;
  const requests = new Map();
  const failures = new Map();
  const fresh = (entry, now) => entry && entry.until > now;
  const prune = (map, now) => { for (const [key, entry] of map) if (entry.until <= now) map.delete(key); };
  const count = (map, key, limit, now) => {
    const entry = fresh(map.get(key), now) ? map.get(key) : { count: 0, until: now + WINDOW_MS };
    if (entry.count >= limit) { map.set(key, entry); throw fail(429, 'Too many account attempts. Please try again in 15 minutes.'); }
    entry.count += 1; map.set(key, entry); return entry;
  };
  const attempt = req => {
    const now = Date.now(); prune(requests, now);
    count(requests, req.ip || 'local', IP_REQUEST_CEILING, now);
  };
  const failureKeys = (req, address) => [
    { key: `ip:${req.ip || 'local'}`, limit: IP_FAILURE_LIMIT },
    { key: `email:${address}`, limit: EMAIL_FAILURE_LIMIT },
  ];
  const assertLoginAllowed = (req, address) => {
    const now = Date.now(); prune(failures, now);
    for (const { key, limit } of failureKeys(req, address)) {
      const entry = failures.get(key);
      if (fresh(entry, now) && entry.count >= limit) throw fail(429, 'Too many failed sign-in attempts. Please try again in 15 minutes.');
    }
  };
  const recordLoginFailure = (req, address) => {
    const now = Date.now();
    for (const { key, limit } of failureKeys(req, address)) count(failures, key, limit, now);
  };
  const clearEmailFailure = address => failures.delete(`email:${address}`);
  const legacyOwnerEmail = () => process.env.INKVERSE_LEGACY_OWNER_EMAIL?.trim().toLowerCase() || '';
  /**
   * Claim ownerless legacy stories only after the matching email has been
   * verified. Registering the address proves nothing about mailbox control.
   */
  const claimLegacyStories = user => {
    if (!user || user.verified !== true || !legacyOwnerEmail() || user.email !== legacyOwnerEmail()) return false;
    let claimed = 0;
    for (const novel of store.data.novels) if (!novel.ownerId) { novel.ownerId = user.id; claimed += 1; }
    if (claimed) store.save();
    return claimed > 0;
  };
  const createSession = (req, res, user) => { const raw = token(); store.data.sessions.push({ hash: hash(raw), userId: user.id, created: new Date().toISOString(), expires: Date.now() + 7 * 86400000 }); store.data.sessions = store.data.sessions.filter(s => s.expires > Date.now()); store.save(); setCookie(req, res, raw); };
  const logged = req => { if (!req.inkverseAuth?.user) throw fail(401, 'Sign in to continue.'); return req.inkverseAuth.user; };
  const accountsEnabled = () => process.env.INKVERSE_AUTH_MODE === 'accounts';
  const enabled = () => { if (!accountsEnabled()) throw fail(503, 'Account mode is disabled. Set INKVERSE_AUTH_MODE=accounts on the server to enable accounts.'); };
  const issueVerification = async user => { const raw = token(); store.data.emailVerifications = (store.data.emailVerifications || []).filter(v => v.userId !== user.id); store.data.emailVerifications.push({ hash: hash(raw), userId: user.id, expires: Date.now() + 86400000 }); store.save(); if (mailEnabled()) { try { await sendMail(user.email, 'Verify your Inkverse AI email', `Verify your email address within 24 hours: ${appUrl()}/#verify?token=${raw}\nIf you did not create this account, ignore this email.`); } catch (error) { console.warn(`Verification email failed: ${error.message}`); } } return raw; };
  const handle = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next);
  app.get('/api/account/status', (_req, res) => res.json({ enabled: accountsEnabled(), recovery: recoveryAvailable(), verification: mailEnabled() || devTokenExposed() }));
  app.get('/api/account', handle((req, res) => res.json({ user: req.inkverseAuth?.user ? publicUser(req.inkverseAuth.user) : null })));
  app.post('/api/account/register', handle(async (req, res) => {
    enabled(); attempt(req);
    const address = email(req.body?.email); const display = name(req.body?.name); const pass = password(req.body?.password); const selectedRole = role(req.body?.role || 'both');
    if (store.data.accounts.some(user => user.email === address)) throw fail(409, 'An account with this email already exists.');
    const credentials = await makePassword(pass); if (store.data.accounts.some(user => user.email === address)) throw fail(409, 'An account with this email already exists.');
    const penRaw = req.body?.penName; if (penRaw !== undefined && (typeof penRaw !== 'string' || penRaw.length > 80)) throw fail(400, 'Pen name must be 80 characters or fewer.');
    const user = { id: `user-${crypto.randomUUID()}`, email: address, name: display, penName: String(penRaw || '').trim(), role: selectedRole, bio: '', verified: false, created: new Date().toISOString(), ...credentials };
    store.data.accounts.push(user);
    const verificationToken = await issueVerification(user);
    const verificationRequired = process.env.INKVERSE_REQUIRE_VERIFIED === 'true' && user.verified === false;
    // Do not authenticate an unverified account when verified email is a
    // configured sign-in requirement. The verification endpoint remains public.
    if (!verificationRequired) createSession(req, res, user);
    res.status(201).json({
      user: publicUser(user),
      ...(verificationRequired ? { verificationRequired: true } : {}),
      ...(devTokenExposed() ? { developmentVerificationToken: verificationToken } : {}),
    });
  }));
  app.post('/api/account/login', handle(async (req, res) => {
    enabled(); attempt(req); const address = email(req.body?.email); const supplied = req.body?.password;
    if (typeof supplied !== 'string' || supplied.length > 128) throw fail(400, 'Enter your password.');
    assertLoginAllowed(req, address);
    const user = store.data.accounts.find(u => u.email === address);
    if (!user) { await scrypt('invalid-account-password', 'inkverse-dummy-salt', 64); recordLoginFailure(req, address); throw fail(401, 'Email or password is incorrect.'); }
    if (!await matches(user, supplied)) { recordLoginFailure(req, address); throw fail(401, 'Email or password is incorrect.'); }
    if (process.env.INKVERSE_REQUIRE_VERIFIED === 'true' && user.verified === false) { recordLoginFailure(req, address); throw fail(403, 'Verify your email address before signing in. Check your inbox or resend the verification email.'); }
    clearEmailFailure(address);
    claimLegacyStories(user);
    createSession(req, res, user); res.json({ user: publicUser(user) });
  }));
  app.post('/api/account/logout', handle((req, res) => { const raw = cookie(req, cookieName); if (raw) store.data.sessions = store.data.sessions.filter(s => s.hash !== hash(raw)); store.save(); setCookie(req, res, ''); res.json({ ok: true }); }));
  app.post('/api/account/verify', handle(async (req, res) => { enabled(); attempt(req); const raw = req.body?.token; if (typeof raw !== 'string' || !/^[a-f0-9]{64}$/.test(raw)) throw fail(400, 'Invalid or expired verification link.'); store.data.emailVerifications = store.data.emailVerifications || []; const entry = store.data.emailVerifications.find(v => v.hash === hash(raw) && v.expires > Date.now()); if (!entry) throw fail(400, 'Invalid or expired verification link.'); const user = store.data.accounts.find(u => u.id === entry.userId); if (!user) throw fail(400, 'Invalid or expired verification link.'); user.verified = true; store.data.emailVerifications = store.data.emailVerifications.filter(v => v.userId !== user.id); store.save(); claimLegacyStories(user); res.json({ ok: true, verified: true }); }));
  app.post('/api/account/resend-verification', handle(async (req, res) => { enabled(); attempt(req); const user = logged(req); if (user.verified !== false) return res.json({ ok: true, verified: true }); const raw = await issueVerification(user); res.json({ ok: true, ...(devTokenExposed() ? { developmentToken: raw } : {}) }); }));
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
  app.delete('/api/account', handle(async (req, res) => { const user = logged(req); if (!await matches(user, req.body?.password)) throw fail(403, 'Password is incorrect.'); store.backup();
    const ownedFiles = (store.data.files || []).filter(f => f.ownerId === user.id);
    removeAccountData(store.data, user);
    store.save();
    // Rewrite the pre-deletion backup too: otherwise anyone with filesystem
    // access can restore the account's novels, trashed stories, journals and
    // messages from `.bak` after the live deletion.
    store.purgeBackup(data => removeAccountData(data, user));
    setCookie(req, res, '');
    if (ownedFiles.length) { const storage = createStorage(); await Promise.allSettled(ownedFiles.map(f => storage.delete(f.storageKey))); }
    // The relational mirror is derived from the store document; flush now so
    // deleted users/novels do not linger in PostgreSQL until a debounce tick.
    if (store.flushPostgres) await store.flushPostgres().catch(error => console.error(`Account deletion: PostgreSQL flush failed: ${error.message}`));
    res.json({ ok: true }); }));
  app.post('/api/account/recover', handle(async (req, res) => {
    enabled(); attempt(req); if (!recoveryAvailable()) throw fail(503, 'Password recovery email is not configured. Contact the administrator.');
    const address = email(req.body?.email); const user = store.data.accounts.find(u => u.email === address);
    if (user) { const raw = token(); store.data.passwordResets = store.data.passwordResets.filter(r => r.userId !== user.id && r.expires > Date.now()); store.data.passwordResets.push({ hash: hash(raw), userId: user.id, expires: Date.now() + 1800000 }); store.save(); if (mailEnabled()) { const transport = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true', ...(process.env.SMTP_USER ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } } : {}) }); const url = `${(process.env.INKVERSE_APP_URL || 'http://localhost:5173').replace(/\/$/, '')}/#reset?token=${raw}`; await transport.sendMail({ from: process.env.SMTP_FROM, to: user.email, subject: 'Reset your Inkverse AI password', text: `Reset your password within 30 minutes: ${url}\nIf you did not request this, ignore this email.` }); } else if (process.env.INKVERSE_DEV_RECOVERY === 'true' && process.env.NODE_ENV !== 'production') return res.json({ ok: true, developmentToken: raw }); }
    res.json({ ok: true });
  }));
  app.post('/api/account/reset', handle(async (req, res) => {
    enabled(); attempt(req); const raw = req.body?.token; if (typeof raw !== 'string' || !/^[a-f0-9]{64}$/.test(raw)) throw fail(400, 'Invalid or expired recovery link.'); const reset = store.data.passwordResets.find(r => r.hash === hash(raw) && r.expires > Date.now()); if (!reset) throw fail(400, 'Invalid or expired recovery link.'); const user = store.data.accounts.find(u => u.id === reset.userId); if (!user) throw fail(400, 'Invalid or expired recovery link.'); Object.assign(user, await makePassword(password(req.body?.password))); store.data.passwordResets = store.data.passwordResets.filter(r => r.userId !== user.id); store.data.sessions = store.data.sessions.filter(s => s.userId !== user.id); store.save(); setCookie(req, res, ''); res.json({ ok: true });
  }));
}
