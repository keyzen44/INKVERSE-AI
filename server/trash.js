/*
 * Recoverable-deletion helpers.
 *
 * The trash document is shared by every account on a single deployment, so
 * the retention cap must be applied per owner. A global slice would let one
 * prolific deleter evict another writer's recoverable stories and turn a
 * legitimate restore into a 404.
 */
export const TRASH_LIMIT = 50;

/** The account that owns a trashed story. Legacy/local entries have no ownerId. */
export const trashOwnerId = novel => novel?.ownerId || novel?.trashedBy || 'local';

/**
 * Keep at most TRASH_LIMIT entries for one owner, preserving the newest-first
 * order produced by unshift. Entries belonging to other owners are untouched.
 */
export function trimTrashForOwner(data, ownerId) {
  const trash = Array.isArray(data?.trash) ? data.trash : [];
  let kept = 0;
  data.trash = trash.filter(novel => {
    if (trashOwnerId(novel) !== ownerId) return true;
    kept += 1;
    return kept <= TRASH_LIMIT;
  });
  return data.trash;
}
