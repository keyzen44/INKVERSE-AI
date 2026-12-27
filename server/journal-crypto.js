/*
 * Journal encryption at rest.
 *
 * Journal plaintext is never written to the JSON document or the PostgreSQL
 * document mirror. Every payload is sealed with AES-256-GCM before it reaches
 * store.data.journals. The key comes from INKVERSE_JOURNAL_KEY when set;
 * otherwise a random 32-byte key is generated once next to the data file with
 * mode 0600. Losing the key makes existing entries unrecoverable — that is the
 * point of encryption at rest.
 *
 * Optional client-side encryption is layered on top: the browser encrypts its
 * plaintext with a passphrase-derived key, and the server only sees an opaque
 * cipher object, which is itself sealed with the server key for storage.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ENVELOPE = 'jenc:1:';
const AAD = Buffer.from('inkverse-journal-v1');
const keys = new Map();

const decodeBase64 = value => {
  if (typeof value !== 'string' || !value || !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) throw new Error('Invalid journal encryption envelope.');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) throw new Error('Invalid journal encryption envelope.');
  return bytes;
};

export function journalKeyPath(dataFile) {
  return path.join(path.dirname(path.resolve(dataFile || 'data/store.json')), '.journal-key');
}

function deriveConfiguredKey(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (/^[a-f0-9]{64}$/i.test(raw)) return Buffer.from(raw, 'hex');
  if (/^[A-Za-z0-9+/]{43}=?$/.test(raw)) {
    try { const bytes = decodeBase64(raw.endsWith('=') ? raw : `${raw}=`); if (bytes.length === 32) return bytes; } catch { /* fall through to passphrase hashing */ }
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function journalKey(dataFile = process.env.INKVERSE_DATA_FILE, env = process.env) {
  const configured = deriveConfiguredKey(env.INKVERSE_JOURNAL_KEY);
  if (configured) return configured;
  const file = journalKeyPath(dataFile);
  if (keys.has(file)) return keys.get(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let key;
  if (fs.existsSync(file)) {
    key = fs.readFileSync(file);
    if (key.length !== 32) throw new Error(`Journal key at ${file} must contain exactly 32 bytes.`);
  } else {
    key = crypto.randomBytes(32);
    try { fs.writeFileSync(file, key, { mode: 0o600, flag: 'wx' }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      key = fs.readFileSync(file);
      if (key.length !== 32) throw new Error(`Journal key at ${file} must contain exactly 32 bytes.`);
    }
    try { fs.chmodSync(file, 0o600); } catch { /* best effort on platforms without POSIX modes */ }
  }
  keys.set(file, key);
  return key;
}

export function sealJournal(value, dataFile = process.env.INKVERSE_DATA_FILE) {
  const key = journalKey(dataFile);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(AAD);
  const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENVELOPE}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function openJournal(value, dataFile = process.env.INKVERSE_DATA_FILE) {
  if (typeof value !== 'string' || !value.startsWith(ENVELOPE)) throw new Error('Unreadable journal encryption envelope.');
  const parts = value.slice(ENVELOPE.length).split(':');
  if (parts.length !== 3) throw new Error('Unreadable journal encryption envelope.');
  const [iv, tag, data] = parts.map(decodeBase64);
  if (iv.length !== 12 || tag.length !== 16) throw new Error('Unreadable journal encryption envelope.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', journalKey(dataFile), iv);
  decipher.setAAD(AAD);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export function encodeJournalPayload(payload, dataFile) {
  return sealJournal(JSON.stringify(payload), dataFile);
}

export function decodeJournalPayload(entry, dataFile) {
  if (!entry || typeof entry !== 'object' || !entry.payloadEnc) return null;
  try { const value = JSON.parse(openJournal(entry.payloadEnc, dataFile)); return value && typeof value === 'object' && !Array.isArray(value) ? value : null; }
  catch { return null; }
}

/**
 * Migrate an old plaintext journal record in place. Returns true when the
 * record changed so Store.migrateData can persist it. Runs at boot and on
 * PostgreSQL load, so no plaintext journal content survives a migration.
 */
export function migrateLegacyJournal(entry, dataFile) {
  if (!entry || typeof entry !== 'object') return false;
  let changed = false;
  if (entry.clientEncrypted === true && entry.clientCipher && !entry.clientCipherEnc) {
    entry.clientCipherEnc = sealJournal(JSON.stringify(entry.clientCipher), dataFile);
    delete entry.clientCipher;
    changed = true;
  }
  if (!entry.payloadEnc && !entry.clientCipherEnc && entry.clientEncrypted !== true) {
    entry.payloadEnc = encodeJournalPayload({
      title: typeof entry.title === 'string' ? entry.title : '',
      content: typeof entry.content === 'string' ? entry.content : '',
      notes: typeof entry.notes === 'string' ? entry.notes : '',
      tags: Array.isArray(entry.tags) ? entry.tags : [],
      mood: typeof entry.mood === 'string' ? entry.mood : '',
      attachments: Array.isArray(entry.attachments) ? entry.attachments : [],
    }, dataFile);
    changed = true;
  }
  for (const key of ['title', 'content', 'notes', 'tags', 'mood', 'attachments', 'shares', 'clientCipher']) {
    if (Object.prototype.hasOwnProperty.call(entry, key)) { delete entry[key]; changed = true; }
  }
  if (entry.privacy !== 'private') { entry.privacy = 'private'; changed = true; }
  return changed;
}
