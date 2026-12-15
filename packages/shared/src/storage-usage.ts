/**
 * Settings → Storage: what Orbit keeps on disk, grouped by category, and what the
 * user may clear. The main process measures and removes; the renderer only shows.
 */

export type StorageCategoryId = 'worktrees' | 'models' | 'media' | 'snapshots' | 'chats' | 'fragments' | 'cache'

/** Order the categories appear in the Storage tab. */
export const STORAGE_CATEGORIES: readonly StorageCategoryId[] = ['worktrees', 'models', 'media', 'snapshots', 'chats', 'fragments', 'cache']

/**
 * How risky removing an item is:
 * - `regenerable`: Orbit rebuilds it on demand; removing it only costs time.
 * - `confirm`: removing it loses nothing the user cannot get back, but they must know.
 * - `destructive`: removing it can lose work (uncommitted changes, unmerged commits).
 */
export type StorageSafety = 'regenerable' | 'confirm' | 'destructive'

export interface StorageItem {
  /** Stable within the category; what `remove` receives back. */
  id: string
  name: string
  /** Sub-section inside the category's detail page (media kind, model family...). */
  group?: string
  /** Secondary line: branch, repository, folder... */
  detail?: string
  /** Bytes on disk. */
  size: number
  safety: StorageSafety
  /** Work that would be lost with the item (worktrees): uncommitted files and unmerged commits. */
  unsaved?: { changes: number; ahead: number }
  /** A folder left behind that git no longer lists. */
  orphan?: boolean
  /** Absolute path, for "show in folder". */
  path?: string
  /** Last time something touched it (ms since epoch), for sorting by age. */
  modifiedAt?: number
}

export interface StorageListing {
  category: StorageCategoryId
  items: StorageItem[]
  /** Sum of the items' sizes. */
  total: number
}

export interface StorageRemoveFailure {
  id: string
  message: string
}

export interface StorageRemoveResult {
  removed: string[]
  failed: StorageRemoveFailure[]
  /** Bytes released, measured from the removed items' sizes. */
  freed: number
}
