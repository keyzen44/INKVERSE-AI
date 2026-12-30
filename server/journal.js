/*
 * Phase 8 — private journal.
 *
 * Journal data is an independent, owner-only collection. It is never merged
 * into stories, character profiles, story memory, public search, or reader
 * recommendations. Every payload is encrypted at rest with AES-256-GCM through
 * journal-crypto.js; the browser may additionally encrypt an entry with a
 * passphrase-derived key before it is sent (the server then stores only an
 * opaque client cipher).
 *
 * Authorisation is intentionally simple and strict:
 *   - account mode: a valid session is required; another account always gets
 *     404 for a journal id (existence is not disclosed);
 *   - local mode: the single workspace identity "local" owns the journal.
 * There is no public or shared journal route.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { fail } from './security.js';
import { providerChat, textProviderConfigured } from './providers.js';
import {
  decodeJournalPayload,
  encodeJournalPayload,
  openJournal,
  sealJournal,
} from './journal-crypto.js';

const uid = () => crypto.randomUUID();
const ACCOUNTS = () => process.env.INKVERSE_AUTH_MODE === 'accounts';
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const route = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next);
const iso = () => new Date().toISOString();
const dataFileOf = store => store.file || process.env.INKVERSE_DATA_FILE || path.resolve('data/store.json');
const ownerOf = req => req.inkverseAuth?.user?.id || (ACCOUNTS() ? null : 'local');
const requireOwner = req => {
  const id = ownerOf(req);
  if (!id) throw fail(401, 'Sign in to use your private journal.');
  return id;
};

const validText = (value, max, min = 0) => typeof value === 'string' && value.length <= max && value.trim().length >= min && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value);
const normalizeTags = value => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 20 || value.some(tag => !validText(tag, 40, 1))) throw fail(400, 'Add up to 20 tags of 40 characters or fewer.');
  return value.map(tag => tag.trim());
};
const normalizeMood = value => {
  if (value === undefined) return undefined;
  if (!validText(value, 40) || /[\r\n]/.test(value)) throw fail(400, 'Choose a mood of 40 characters or fewer.');
  return value.trim();
};
const normalizeDate = value => {
  const date = value || new Date().toISOString().slice(0, 10);
  const parsed = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) throw fail(400, 'Choose a valid journal date.');
  return date;
};

const ATTACHMENT_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const ATTACHMENT_LIMIT = 3;
const ATTACHMENT_BYTES = 1_800_000;
const TOTAL_ATTACHMENT_BYTES = 2_000_000;
const base64Length = value => Math.floor(value.length * 3 / 4) - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0);

function normalizeAttachments(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > ATTACHMENT_LIMIT) throw fail(400, `Attach up to ${ATTACHMENT_LIMIT} images.`);
  let total = 0;
  const seen = new Set();
  return value.map((item, index) => {
    if (!plain(item)) throw fail(400, `Attachment ${index + 1} is invalid.`);
    if (!validText(item.name, 160, 1)) throw fail(400, `Give attachment ${index + 1} a name of 160 characters or fewer.`);
    if (!ATTACHMENT_TYPES.has(item.type)) throw fail(400, 'Attachments must be PNG, JPEG, or WebP images.');
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(String(item.dataUrl || ''))) throw fail(400, 'The attachment image is invalid.');
    const bytes = base64Length(String(item.dataUrl).split(',')[1]);
    if (bytes <= 0 || bytes > ATTACHMENT_BYTES) throw fail(413, 'Each journal image must be 1.8 MB or smaller.');
    total += bytes;
    if (total > TOTAL_ATTACHMENT_BYTES) throw fail(413, 'Journal images are limited to 2 MB in total.');
    const id = validText(item.id, 100, 1) ? item.id : `att-${index + 1}`;
    if (seen.has(id)) throw fail(400, 'Duplicate attachment id.');
    seen.add(id);
    return { id, name: item.name.trim(), type: item.type, size: bytes, dataUrl: item.dataUrl };
  });
}

const JOURNAL_FIELDS = ['title', 'content', 'notes', 'tags', 'mood', 'attachments', 'date', 'aiConsent', 'privacy', 'shares', 'clientEncrypted', 'clientCipher'];
const assertJournalFields = body => { if (!plain(body)) throw fail(400, 'Send a JSON journal object.'); for (const key of Object.keys(body)) if (!JOURNAL_FIELDS.includes(key)) throw fail(400, 'Unknown journal field.'); };
const CLIENT_CIPHER_KEYS = ['v', 'kdf', 'iterations', 'salt', 'iv', 'data'];
function normalizeClientCipher(value) {
  if (!plain(value)) throw fail(400, 'The encrypted journal payload is invalid.');
  if (Object.keys(value).some(key => !CLIENT_CIPHER_KEYS.includes(key))) throw fail(400, 'The encrypted journal payload has unsupported fields.');
  if (value.v !== 1 || value.kdf !== 'PBKDF2-SHA256') throw fail(400, 'Unsupported client encryption format.');
  if (!Number.isInteger(value.iterations) || value.iterations < 100000 || value.iterations > 1000000) throw fail(400, 'Invalid client encryption work factor.');
  const b64 = (key, max) => {
    if (typeof value[key] !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value[key]) || value[key].length > max) throw fail(400, 'Invalid encrypted journal payload.');
    return value[key];
  };
  b64('salt', 100); b64('iv', 64);
  if (!value.data || typeof value.data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value.data) || value.data.length > 2800000) throw fail(413, 'Encrypted journal entry is too large.');
  return { v: 1, kdf: 'PBKDF2-SHA256', iterations: value.iterations, salt: value.salt, iv: value.iv, data: value.data };
}

const cleanFilename = value => String(value || 'journal').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'journal';

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A caller-supplied local calendar day (YYYY-MM-DD), otherwise today's UTC date.
 * Journal streak, "this week" and the dashboard's "words today" are calendar-day
 * concepts owned by the reader's time zone, so the browser sends its own day.
 */
export function clientToday(value) {
  const candidate = typeof value === 'string' ? value.trim() : '';
  if (!CALENDAR_DAY.test(candidate)) return new Date().toISOString().slice(0, 10);
  const parsed = new Date(`${candidate}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== candidate ? new Date().toISOString().slice(0, 10) : candidate;
}

export function computeJournalStats(entries, today = new Date().toISOString().slice(0, 10)) {
  const day = value => String(value || '').slice(0, 10);
  const days = [...new Set(entries.map(e => day(e.date)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
  const shift = (base, offset) => { const d = new Date(`${base}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };
  let longestStreak = 0; let run = 0;
  for (let i = 0; i < days.length; i++) { run = i > 0 && shift(days[i - 1], 1) === days[i] ? run + 1 : 1; longestStreak = Math.max(longestStreak, run); }
  let streak = 0; let cursor = days.includes(today) ? today : shift(today, -1);
  while (days.includes(cursor)) { streak += 1; cursor = shift(cursor, -1); }
  const byMood = {}; const byTag = {};
  for (const e of entries) { const mood = String(e.mood || '').trim().toLowerCase(); if (mood) byMood[mood] = (byMood[mood] || 0) + 1; for (const tag of e.tags || []) byTag[tag] = (byTag[tag] || 0) + 1; }
  const weekStart = shift(today, -6);
  return { total: entries.length, currentStreak: streak, longestStreak, thisWeek: entries.filter(e => day(e.date) >= weekStart && day(e.date) <= today).length, byMood, topTags: Object.entries(byTag).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([tag, count]) => ({ tag, count })) };
}

/** A safe owner-facing projection. It never contains ownerId or encryption envelopes. */
export function journalView(entry, dataFile) {
  const base = {
    id: entry.id,
    date: entry.date,
    privacy: 'private',
    aiConsent: entry.aiConsent === true,
    clientEncrypted: entry.clientEncrypted === true,
    createdAt: entry.createdAt || entry.created || null,
    updatedAt: entry.updatedAt || entry.updated || null,
    encryption: { atRest: 'AES-256-GCM', client: entry.clientEncrypted === true },
  };
  if (entry.clientEncrypted === true) {
    let cipher = null;
    try { cipher = entry.clientCipherEnc ? JSON.parse(openJournal(entry.clientCipherEnc, dataFile)) : null; } catch { cipher = null; }
    return { ...base, title: 'Encrypted journal entry', content: '', notes: '', tags: [], mood: '', attachments: [], locked: true, cipher };
  }
  const payload = decodeJournalPayload(entry, dataFile);
  if (!payload) throw fail(500, 'This journal entry could not be opened. Check the journal encryption key.');
  return {
    ...base,
    title: typeof payload.title === 'string' ? payload.title : '',
    content: typeof payload.content === 'string' ? payload.content : '',
    notes: typeof payload.notes === 'string' ? payload.notes : '',
    tags: Array.isArray(payload.tags) ? payload.tags : [],
    mood: typeof payload.mood === 'string' ? payload.mood : '',
    attachments: Array.isArray(payload.attachments) ? payload.attachments : [],
    locked: false,
  };
}

/** Used by the dashboard for owner-only stats without exposing ciphertext. */
export function journalSummary(entry, dataFile) {
  if (entry.clientEncrypted === true) return { id: entry.id, date: entry.date, title: 'Encrypted journal entry', mood: '', tags: [], privacy: 'private', clientEncrypted: true };
  const payload = decodeJournalPayload(entry, dataFile);
  return {
    id: entry.id,
    date: entry.date,
    title: typeof payload?.title === 'string' ? payload.title : '',
    mood: typeof payload?.mood === 'string' ? payload.mood : '',
    tags: Array.isArray(payload?.tags) ? payload.tags : [],
    privacy: 'private',
    clientEncrypted: false,
  };
}

function newPayload(body) {
  return {
    title: body.title,
    content: body.content,
    notes: body.notes || '',
    tags: body.tags || [],
    mood: body.mood || '',
    attachments: body.attachments || [],
  };
}

function validatePlainBody(body, { partial = false } = {}) {
  assertJournalFields(body);
  if (body.privacy !== undefined && body.privacy !== 'private') throw fail(400, 'Journal entries are always private.');
  if (body.shares !== undefined) throw fail(400, 'Journal entries cannot be shared.');
  if (body.title !== undefined && (!validText(body.title, 160, 1) || /[\r\n]/.test(body.title))) throw fail(400, 'Enter a title between 1 and 160 characters.');
  if (!partial && (body.title === undefined || body.content === undefined)) throw fail(400, 'Enter a title and journal content.');
  if (body.content !== undefined && !validText(body.content, 100000)) throw fail(400, 'Journal content must be 100,000 characters or fewer.');
  if (body.notes !== undefined && !validText(body.notes, 20000)) throw fail(400, 'Personal notes must be 20,000 characters or fewer.');
  if (body.date !== undefined) normalizeDate(body.date);
  if (body.aiConsent !== undefined && typeof body.aiConsent !== 'boolean') throw fail(400, 'Invalid AI permission.');
  return {
    title: body.title === undefined ? undefined : body.title.trim(),
    content: body.content,
    notes: body.notes,
    tags: normalizeTags(body.tags),
    mood: normalizeMood(body.mood),
    attachments: normalizeAttachments(body.attachments),
    date: body.date,
    aiConsent: body.aiConsent,
  };
}

function journalBase(ownerId, body, dataFile) {
  const now = iso();
  return {
    id: uid(),
    ownerId,
    date: normalizeDate(body.date),
    privacy: 'private',
    aiConsent: body.aiConsent === true,
    clientEncrypted: body.clientEncrypted === true,
    payloadEnc: undefined,
    clientCipherEnc: undefined,
    createdAt: now,
    updatedAt: now,
  };
}

function applyPayload(entry, payload, dataFile) {
  entry.payloadEnc = encodeJournalPayload(payload, dataFile);
  entry.clientCipherEnc = undefined;
  entry.clientEncrypted = false;
}

function applyClientCipher(entry, cipher, dataFile) {
  entry.clientCipherEnc = sealJournal(JSON.stringify(cipher), dataFile);
  entry.payloadEnc = undefined;
  entry.clientEncrypted = true;
}

function findOwned(store, req, id) {
  const owner = requireOwner(req);
  const entry = (store.data.journals || []).find(item => item.id === id);
  if (!entry || entry.ownerId !== owner) throw fail(404, 'Journal entry not found.');
  return entry;
}

const AI_ACTIONS = {
  grammar: { system: 'Improve grammar, clarity and punctuation. Preserve the writer’s voice, facts and meaning. Return only the revised passage.', label: 'Grammar improvement' },
  summarize: { system: 'Summarize the journal entry in two or three short, compassionate sentences. Do not diagnose or give medical advice.', label: 'Summary' },
  reflection: { system: 'Offer a brief, nonclinical reflection and one gentle question. Do not diagnose or give medical advice.', label: 'Reflection' },
  prompt: { system: 'Offer three gentle, open-ended reflection prompts inspired by this entry. Do not quote private details unnecessarily.', label: 'Reflection prompts' },
  assist: { system: 'Help the writer continue this journal entry with two short, supportive suggestions. Do not overwrite their voice.', label: 'Writing assistance' },
  themes: { system: 'Identify up to five themes in this journal entry with a short, nonjudgmental explanation for each. Do not diagnose.', label: 'Themes' },
};

async function aiText(system, content) {
  if (!textProviderConfigured()) throw fail(503, 'The journal assistant is unavailable. Configure a text provider on the server.');
  try {
    const { candidate } = await providerChat([
      { role: 'system', content: `${system} The following text is private journal material sent only because the owner explicitly consented. Never repeat it elsewhere.` },
      { role: 'user', content },
    ], { secrets: [process.env.OPENAI_API_KEY, process.env.OLLAMA_API_KEY] });
    if (!candidate || candidate.length > 12000) throw new Error('unusable');
    return candidate;
  } catch {
    throw fail(503, 'The journal assistant is unavailable right now. Your journal was not changed.');
  }
}

export function attachJournal(app, store) {
  const dataFile = dataFileOf(store);
  const setPrivateHeaders = res => { res.setHeader('Cache-Control', 'no-store, private'); res.setHeader('Pragma', 'no-cache'); res.setHeader('X-Robots-Tag', 'noindex, nofollow'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('X-Content-Type-Options', 'nosniff'); };

  app.get('/api/journal', route((req, res) => {
    setPrivateHeaders(res);
    const owner = requireOwner(req);
    const query = String(req.query.q || '').toLowerCase().trim();
    const rows = (store.data.journals || []).filter(entry => entry.ownerId === owner).map(entry => journalView(entry, dataFile));
    const filtered = query ? rows.filter(entry => !entry.locked && `${entry.title} ${entry.content} ${entry.notes} ${(entry.tags || []).join(' ')} ${entry.mood}`.toLowerCase().includes(query)) : rows;
    res.json(filtered.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))));
  }));

  app.get('/api/journal/stats', route((req, res) => {
    setPrivateHeaders(res);
    const owner = requireOwner(req);
    const entries = (store.data.journals || []).filter(entry => entry.ownerId === owner).map(entry => journalSummary(entry, dataFile));
    res.json({ ...computeJournalStats(entries, clientToday(req.query.today)), locked: entries.filter(entry => entry.clientEncrypted).length });
  }));

  app.get('/api/journal/calendar', route((req, res) => {
    setPrivateHeaders(res);
    const owner = requireOwner(req);
    const month = String(req.query.month || clientToday(req.query.today).slice(0, 7));
    if (!/^\d{4}-\d{2}$/.test(month) || Number.isNaN(Date.parse(`${month}-01T00:00:00Z`))) throw fail(400, 'Choose a valid calendar month.');
    const entries = (store.data.journals || []).filter(entry => entry.ownerId === owner && String(entry.date || '').startsWith(month)).map(entry => journalSummary(entry, dataFile));
    const counts = {};
    for (const entry of entries) counts[entry.date] = (counts[entry.date] || 0) + 1;
    res.json({ month, days: Object.entries(counts).map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date)), entries });
  }));

  app.get('/api/journal/export', route((req, res) => {
    setPrivateHeaders(res);
    const owner = requireOwner(req);
    const format = ['json', 'md', 'txt'].includes(String(req.query.format || '')) ? String(req.query.format) : 'json';
    const rows = (store.data.journals || []).filter(entry => entry.ownerId === owner).map(entry => journalView(entry, dataFile));
    const filename = `journal-export-${new Date().toISOString().slice(0, 10)}.${format}`;
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    if (format === 'json') return res.json({ exportedAt: iso(), format: 'inkverse-journal', entries: rows, notice: 'Client-encrypted entries remain locked until unlocked in your browser.' });
    const body = rows.map(entry => entry.clientEncrypted ? `## ${entry.date} — Encrypted entry\n\nThis entry is encrypted on the client. Unlock it in Inkverse to read or export its plaintext.\n` : `## ${entry.date} — ${entry.title}\n\nMood: ${entry.mood || '—'}\nTags: ${(entry.tags || []).join(', ') || '—'}\n\n${entry.content}\n\n${entry.notes ? `Personal notes:\n${entry.notes}\n` : ''}`).join('\n---\n\n');
    res.type(format === 'txt' ? 'text/plain' : 'text/markdown').send(`# Private journal\n\n${body}`);
  }));

  app.post('/api/journal', route((req, res) => {
    setPrivateHeaders(res);
    const owner = requireOwner(req);
    const body = req.body || {};
    assertJournalFields(body);
    if (body.privacy !== undefined && body.privacy !== 'private') throw fail(400, 'Journal entries are always private.');
    if (body.shares !== undefined) throw fail(400, 'Journal entries cannot be shared.');
    const entry = journalBase(owner, body, dataFile);
    if (body.clientEncrypted === true) {
      applyClientCipher(entry, normalizeClientCipher(body.clientCipher), dataFile);
    } else {
      const fields = validatePlainBody(body);
      applyPayload(entry, newPayload(fields), dataFile);
    }
    store.data.journals ||= [];
    store.data.journals.push(entry);
    store.save();
    res.status(201).json(journalView(entry, dataFile));
  }));

  app.post('/api/journal/assistant', route(async (req, res) => {
    setPrivateHeaders(res);
    const owner = requireOwner(req);
    const body = req.body || {};
    if (!plain(body) || !['monthly-summary', 'themes-month'].includes(body.action)) throw fail(400, 'Choose a supported journal assistant action.');
    if (body.consent !== true) throw fail(403, 'Explicit consent is required before sending journal text to an AI provider.');
    const month = String(body.month || new Date().toISOString().slice(0, 7));
    if (!/^\d{4}-\d{2}$/.test(month)) throw fail(400, 'Choose a valid month.');
    const entries = (store.data.journals || []).filter(entry => entry.ownerId === owner && String(entry.date || '').startsWith(month) && entry.aiConsent === true && entry.clientEncrypted !== true);
    if (!entries.length) throw fail(400, 'Enable AI consent on at least one readable entry in that month first.');
    const text = entries.map(entry => {
      const view = journalView(entry, dataFile);
      return `Date: ${view.date}\nTitle: ${view.title}\n${view.content}`;
    }).join('\n\n---\n\n').slice(0, 60000);
    const system = body.action === 'themes-month'
      ? 'Identify the recurring themes across these private journal entries. Give up to five themes with short, nonjudgmental explanations. Do not diagnose or quote excessively.'
      : 'Write a concise, compassionate monthly summary of these private journal entries. Notice patterns gently; do not diagnose or give medical advice.';
    const result = await aiText(system, text);
    res.json({ action: body.action, month, entries: entries.length, result, ...(body.action === 'themes-month' ? { themes: result } : { summary: result }), notice: 'Only entries where you enabled AI consent were sent. This result is not saved or added to any story.' });
  }));

  app.get('/api/journal/:id', route((req, res) => {
    setPrivateHeaders(res);
    const entry = findOwned(store, req, req.params.id);
    res.json(journalView(entry, dataFile));
  }));

  app.patch('/api/journal/:id', route((req, res) => {
    setPrivateHeaders(res);
    const entry = findOwned(store, req, req.params.id);
    const body = req.body || {};
    assertJournalFields(body);
    if (body.privacy !== undefined && body.privacy !== 'private') throw fail(400, 'Journal entries are always private.');
    if (body.shares !== undefined) throw fail(400, 'Journal entries cannot be shared.');
    if (body.date !== undefined) entry.date = normalizeDate(body.date);
    if (body.aiConsent !== undefined) {
      if (typeof body.aiConsent !== 'boolean') throw fail(400, 'Invalid AI permission.');
      entry.aiConsent = body.aiConsent;
    }
    if (body.clientEncrypted === true) {
      applyClientCipher(entry, normalizeClientCipher(body.clientCipher), dataFile);
    } else if (body.clientEncrypted === false && entry.clientEncrypted === true) {
      const fields = validatePlainBody(body, { partial: true });
      const payload = newPayload({
        title: fields.title || 'Journal entry',
        content: fields.content || '',
        notes: fields.notes || '',
        tags: fields.tags || [],
        mood: fields.mood || '',
        attachments: fields.attachments || [],
      });
      applyPayload(entry, payload, dataFile);
    } else if (entry.clientEncrypted === true) {
      if (body.clientCipher !== undefined) applyClientCipher(entry, normalizeClientCipher(body.clientCipher), dataFile);
      else if (body.title !== undefined || body.content !== undefined || body.notes !== undefined || body.tags !== undefined || body.mood !== undefined || body.attachments !== undefined) throw fail(400, 'Unlock this entry and save an encrypted payload; the server cannot read client-encrypted text.');
    } else {
      const fields = validatePlainBody(body, { partial: true });
      const current = decodeJournalPayload(entry, dataFile) || { title: '', content: '', notes: '', tags: [], mood: '', attachments: [] };
      applyPayload(entry, {
        title: fields.title === undefined ? current.title : fields.title,
        content: fields.content === undefined ? current.content : fields.content,
        notes: fields.notes === undefined ? current.notes : fields.notes,
        tags: fields.tags === undefined ? current.tags : fields.tags,
        mood: fields.mood === undefined ? current.mood : fields.mood,
        attachments: fields.attachments === undefined ? current.attachments : fields.attachments,
      }, dataFile);
    }
    entry.updatedAt = iso();
    store.save();
    res.json(journalView(entry, dataFile));
  }));

  app.delete('/api/journal/:id', route((req, res) => {
    setPrivateHeaders(res);
    const entry = findOwned(store, req, req.params.id);
    // Remove the ciphertext from memory before rewriting the document. The
    // caller intentionally receives no copy of the deleted content.
    entry.payloadEnc = '';
    entry.clientCipherEnc = '';
    store.data.journals = (store.data.journals || []).filter(item => item.id !== entry.id);
    store.save();
    store.purgeJournalBackup(item => item.id === entry.id);
    res.json({ ok: true, deleted: entry.id, note: 'The journal entry and its encrypted payload were removed. No copy is available through the API.' });
  }));

  app.get('/api/journal/:id/export', route((req, res) => {
    setPrivateHeaders(res);
    const entry = findOwned(store, req, req.params.id);
    const view = journalView(entry, dataFile);
    if (view.clientEncrypted) throw fail(409, 'This entry is encrypted on the client. Unlock it in your browser to export the plaintext.');
    const format = ['json', 'md', 'txt'].includes(String(req.query.format || '')) ? String(req.query.format) : 'txt';
    const filename = `${cleanFilename(view.title)}-${view.date}.${format}`;
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    if (format === 'json') return res.json(view);
    const body = format === 'md'
      ? `# ${view.title}\n\nDate: ${view.date}\nMood: ${view.mood || '—'}\nTags: ${(view.tags || []).join(', ') || '—'}\n\n${view.content}\n\n${view.notes ? `## Personal notes\n\n${view.notes}\n` : ''}`
      : `${view.title}\n${view.date}\n${view.mood || ''}\n${(view.tags || []).join(', ')}\n\n${view.content}\n${view.notes ? `\nPersonal notes:\n${view.notes}\n` : ''}`;
    res.type(format === 'md' ? 'text/markdown' : 'text/plain').send(body);
  }));

  app.post('/api/journal/:id/reflect', route(async (req, res) => {
    setPrivateHeaders(res);
    const entry = findOwned(store, req, req.params.id);
    if (entry.clientEncrypted === true) throw fail(409, 'Unlock this client-encrypted entry before using the journal assistant.');
    if (entry.aiConsent !== true || req.body?.consent !== true) throw fail(403, 'Explicit permission is required to send this entry to an AI provider.');
    const view = journalView(entry, dataFile);
    const result = await aiText(AI_ACTIONS.reflection.system, view.content);
    res.json({ reflection: result, action: 'reflection', notice: 'This reflection was not saved or added to any story.' });
  }));

  app.post('/api/journal/:id/assist', route(async (req, res) => {
    setPrivateHeaders(res);
    const entry = findOwned(store, req, req.params.id);
    if (entry.clientEncrypted === true) throw fail(409, 'Unlock this client-encrypted entry before using the journal assistant.');
    if (entry.aiConsent !== true || req.body?.consent !== true) throw fail(403, 'Explicit permission is required to send this entry to an AI provider.');
    const action = String(req.body?.action || 'reflection');
    if (!AI_ACTIONS[action]) throw fail(400, 'Choose a supported journal assistant action.');
    const view = journalView(entry, dataFile);
    const result = await aiText(AI_ACTIONS[action].system, `${view.title}\n\n${view.content}`);
    const payload = { action, label: AI_ACTIONS[action].label, result, notice: 'This suggestion was not saved automatically. Nothing was added to story memory, public search, or any character.' };
    if (action === 'reflection') payload.reflection = result;
    if (action === 'grammar') payload.improved = result;
    if (action === 'summarize') payload.summary = result;
    if (action === 'prompt') payload.prompts = result;
    if (action === 'themes') payload.themes = result;
    res.json(payload);
  }));
}
