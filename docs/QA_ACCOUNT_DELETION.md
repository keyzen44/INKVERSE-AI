# Account deletion audit

`DELETE /api/account` removes the account and its attributable records from the
live store document, rewrites the pre-deletion `.bak`, and flushes the
PostgreSQL mirror before returning success.

## Removed

| Data | Reason |
| --- | --- |
| Account, sessions, password resets, email verifications | The identity itself must not remain usable or recoverable. |
| Owned novels and chapters, including their branches, AI history, images, rooms and generated assets | Owned content is deleted with its owner. |
| `trash` entries with `ownerId` or `trashedBy` equal to the account | Recoverable deletion must not bypass account deletion. |
| Journals | Payload fields are cleared first, then the entry is removed from the live store and `.bak`. |
| Files, model uploads and their stored blobs | Metadata and the backing object are both deleted. |
| Reading history, manga reading, collections, notifications, activity, companion data | Private reader state with a direct `userId`. |
| Community comments/reviews/ratings/follows by the account, and community entries attached to the account's deleted stories | Attributed content and orphaned discussion. |
| `storyShares` counters for the account's deleted stories | No story remains to share. |
| `aiUsageByUser` and `aiSettings` entries | Account-attributed usage/configuration. |
| Rooms created by the account; in surviving rooms: membership, comments, suggestions, activity, invitations and invitee email references | Collaborative content attributable to the account. |
| The same fields in the `.bak` document | A backup must not resurrect a deleted account. |

## Retained, with reason

| Data | Reason |
| --- | --- |
| Other accounts' novels, rooms, comments, messages and reader state | Collaboration and other users' data survive. |
| AI generation history on a **surviving shared story** | Entries are attached to the story/tool, not to a user id; deleting them could erase another collaborator's work. The account's own stories (and their history) are deleted. |
| Anonymous share counters on **surviving stories** | The public share route intentionally has no account attribution, so a counter cannot be tied to the person who shared it. |
| PostgreSQL store document | Flushed from the same redacted document; relational rows are reconciled by `syncRelationalMirror` (orphan users/novels are deleted). |

## Verification

`tests/account-deletion.test.js` covers the redaction helper and an HTTP
deletion flow (trash, public share, comments on the account's story, a journal,
and a room shared with another writer), then asserts the live document and
`.bak` contain none of the deleted account's identifiers. PostgreSQL deletion is covered by the PGlite mirror-reconciliation test in
`tests/account-deletion.test.js` (users, novels, comments and reading progress are removed);
a live PostgreSQL server was not available in this sandbox.
