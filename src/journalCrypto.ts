/*
 * Optional client-side journal encryption.
 *
 * The passphrase never leaves the browser. The derived AES-GCM key is kept in
 * memory for the current tab only. The server receives an opaque cipher object
 * and cannot read the entry; losing the passphrase makes the entry
 * unrecoverable. Server-side AES-256-GCM at-rest encryption still applies to
 * the stored cipher envelope.
 */

export interface ClientCipher {
  v: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  data: string;
}

export interface ClientJournalPayload {
  title: string;
  content: string;
  notes: string;
  tags: string[];
  mood: string;
  attachments: { id: string; name: string; type: string; size: number; dataUrl: string }[];
}

const ITERATIONS = 200_000;
const encoder = new TextEncoder();
const source = (value: Uint8Array): BufferSource => value as unknown as BufferSource;
const decoder = new TextDecoder();

function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

function fromBase64(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number) {
  if (!passphrase || passphrase.length < 8) throw new Error('Use a journal passphrase of at least 8 characters.');
  if (!globalThis.crypto?.subtle) throw new Error('Client-side encryption needs a secure browser context (HTTPS or localhost).');
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: source(salt), iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptJournalPayload(payload: ClientJournalPayload, passphrase: string): Promise<ClientCipher> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, ITERATIONS);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: source(iv) }, key, encoder.encode(JSON.stringify(payload)));
  return { v: 1, kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(new Uint8Array(ciphertext)) };
}

export async function decryptJournalPayload(cipher: ClientCipher, passphrase: string): Promise<ClientJournalPayload> {
  if (!cipher || cipher.v !== 1 || cipher.kdf !== 'PBKDF2-SHA256') throw new Error('This entry uses an unsupported encryption format.');
  const salt = fromBase64(cipher.salt);
  const iv = fromBase64(cipher.iv);
  const key = await deriveKey(passphrase, salt, cipher.iterations);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: source(iv) }, key, fromBase64(cipher.data));
  const parsed = JSON.parse(decoder.decode(plaintext));
  return {
    title: typeof parsed.title === 'string' ? parsed.title : '',
    content: typeof parsed.content === 'string' ? parsed.content : '',
    notes: typeof parsed.notes === 'string' ? parsed.notes : '',
    tags: Array.isArray(parsed.tags) ? parsed.tags : [],
    mood: typeof parsed.mood === 'string' ? parsed.mood : '',
    attachments: Array.isArray(parsed.attachments) ? parsed.attachments : [],
  };
}
