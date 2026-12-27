# Phase 8 — Private journal

Status: **implemented and verified.** The journal is an independent collection
with its own encryption boundary. It is not a story note, not a character
profile, and not reader content.

## What the journal does

| Capability | Where |
|---|---|
| Daily entry, date, title, body and personal notes | `src/Journal.tsx` |
| Month calendar with per-day counts and a daily filter | `/api/journal/calendar`, `src/Journal.tsx` |
| Owner-only search over title, body, notes, mood and tags | `GET /api/journal?q=` |
| Mood tags (quick chips + free text) | `src/Journal.tsx` |
| Up to three encrypted image attachments (PNG/JPEG/WebP, 1.8 MB each, 2 MB total) | journal payload |
| Browser voice-to-text | Web Speech API; transcript is appended to the draft and never uploaded as audio |
| Streak, week and mood/tag statistics | `computeJournalStats`, dashboard panel |
| Optional passphrase encryption on the device | `src/journalCrypto.ts` |
| JSON / Markdown / TXT export | `/api/journal/:id/export`, `/api/journal/export` |
| Secure delete | `DELETE /api/journal/:id` |
| Consent-gated AI assistant | `/api/journal/:id/reflect`, `/api/journal/:id/assist`, `/api/journal/assistant` |

Journal AI actions are grammar & clarity, summarization, reflection,
reflection prompts, writing assistance, themes, a monthly summary and monthly
themes. Every action requires **both** the entry's saved `aiConsent: true` and
an explicit `consent: true` on the request. Results are returned only to that
request; they are not persisted, added to story memory, added to characters or
exposed to the reader platform. Client-encrypted entries return `409` because
the server cannot read them.

## Privacy and separation guarantees

- **No public or shared route.** `privacy` is always `private`; `shares` and
  any other privacy value are rejected with `400`. The former
  `/api/reader/journals/:id` route is gone, and `/api/reader/*` never imports
  journal data.
- **Owner check on every route.** Account mode requires a session (`401`
  otherwise). A different account gets `404` for an id, so it cannot learn
  whether an entry exists. Local mode uses the single workspace identity
  `local` for the existing single-user deployment.
- **No story coupling.** Journal entries live in `store.data.journals`, never
  in `branch.data`. The dashboard reads only `journalSummary` metadata
  (title/date/mood), not content or ciphertext.
- **No public search or recommendations.** Reader discovery, recommendations,
  trending and public author profiles never read the journal collection.
- **No external AI without informed consent.** The UI uses an unchecked
  per-entry consent box, a confirmation dialog naming the provider boundary,
  and server-side dual consent. A provider is optional; without one the
  assistant returns `503` and the journal still works.

## Encryption at rest

`server/journal-crypto.js` seals every journal payload before the store is
written:

```
payloadEnc = jenc:1:<iv base64>:<GCM tag base64>:<ciphertext base64>
```

- AES-256-GCM with a 12-byte random IV per write and AAD
  `inkverse-journal-v1`.
- Key source, in order: `INKVERSE_JOURNAL_KEY` (64-char hex, 32-byte base64,
  or a passphrase hashed with SHA-256), then `data/.journal-key` generated on
  first use with mode `0600`.
- `clientCipherEnc` is a second server-key seal around the browser's opaque
  cipher object, so even the client's salt/IV/ciphertext is not left in the
  clear in the JSON document.
- The encrypted fields cover title, body, notes, tags, mood and image data
  URLs. `ownerId`, `date`, `aiConsent`, timestamps and the `payloadEnc`
  envelope remain queryable metadata; they contain no journal text.
- **Backups:** the normal `.bak` copy can contain encrypted records. Journal
  deletion scrubs the same id from `.bak`; account deletion scrubs all of the
  account's journal records. The key must be backed up separately from the
  data. Losing it is intentionally unrecoverable.

### Optional client-side encryption

`src/journalCrypto.ts` derives a key from a passphrase with
PBKDF2-SHA256 (200,000 iterations, 16-byte salt) and encrypts a JSON payload
with AES-GCM (12-byte IV). The server receives only
`{v, kdf, iterations, salt, iv, data}` and stores a sealed version of that
object. The passphrase never leaves the tab and is not saved in local storage.
Locked entries are listed with an "Encrypted journal entry" placeholder and
must be unlocked in the browser before they can be read, searched, exported as
plaintext or sent to AI.

## Export and deletion

- `GET /api/journal/:id/export?format=txt|md|json` returns an authorized file.
  Client-encrypted entries return `409` until unlocked; the UI then creates a
  JSON/TXT download from the unlocked browser payload.
- `GET /api/journal/export` exports all entries. Locked entries are exported as
  locked envelopes with an explicit notice, never as guessed plaintext.
- `DELETE /api/journal/:id` removes the record, clears its envelopes in
  memory, saves the document, and calls `store.purgeJournalBackup()` so the
  pre-change `.bak` no longer contains that id. Account deletion does the same
  for every journal entry owned by the account.

## Migration

Legacy plaintext entries are handled by `store.migrateData()` at boot and after
a PostgreSQL load:

1. `migrateLegacyJournal()` moves `title`, `content`, `notes`, `tags`, `mood`
   and `attachments` into a sealed `payloadEnc`.
2. A previously generated `clientCipher` (if any) is sealed into
   `clientCipherEnc`.
3. `privacy` is forced to `private`, and `shares`/plaintext fields are removed.
4. The pre-migration `.bak` is scrubbed with the same routine.

No SQL migration is required: `journal_entries.data jsonb` stores the same
envelope object as the JSON document. JSON schema remains **v11**.

## Configuration

```bash
# Strongly recommended in production. Any 32-byte hex/base64 value, or a
# long random passphrase (hashed to 32 bytes).
INKVERSE_JOURNAL_KEY=

# Optional: where the JSON store/key lives. Keep both on durable, access-
# controlled storage and back up the key separately.
INKVERSE_DATA_FILE=./data/store.json
```

If `INKVERSE_JOURNAL_KEY` is unset, the generated `data/.journal-key` is
created with `0600`. Do not commit either key. See `.env.example`.

## Verification

- `npm test` — includes `tests/journal.test.js` (search, calendar,
  attachments, client ciphertext, export, deletion, backup scrub, legacy
  migration), `tests/platform.test.js` (cross-account isolation, private-only
  fields, no plaintext at rest, AI consent) and `tests/foundation.test.js`
  (dashboard metadata isolation).
- `npm run typecheck`, `npm run build`.
- `npm run test:journal` — real browser flow: create with mood/tags/image,
  search, edit, export, client-encrypted entry, reload to prove it is locked,
  unlock with the passphrase, delete.
- `npm run test:ui` — full suite, including journal and axe scans.

## Known limits

- The key file is only as protected as the data directory; use OS permissions,
  a secret manager or `INKVERSE_JOURNAL_KEY` in production.
- Encrypted attachments are inline in the document, not separately stored
  files. This keeps them inside the encryption boundary but limits total size.
- There is no server-side passphrase recovery: that is the trade-off of
  client-side encryption. A forgotten passphrase means the entry stays locked.
- AI consent is honored per entry. Monthly summaries include only entries with
  saved consent; entries without consent never leave the server.
