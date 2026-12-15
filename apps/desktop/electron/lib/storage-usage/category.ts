import type { StorageCategoryId, StorageItem, StorageRemoveResult } from '@shared/storage-usage'

/**
 * A kind of data the Storage tab can list and clear. Each category lives in its own
 * file and talks to the outside world (disk, git, Chromium) through small adapters
 * passed in by the caller, so the rules can be tested without Electron.
 */
export interface StorageCategory {
  readonly id: StorageCategoryId
  list(): Promise<StorageItem[]>
  /**
   * Removes the items with these ids. The ids are looked up in a fresh `list()`
   * first: an id the renderer made up, or one that is gone, is reported as failed
   * and nothing outside the category's own folders is ever touched.
   */
  remove(ids: string[]): Promise<StorageRemoveResult>
}

export function sumSizes(items: readonly StorageItem[]): number {
  return items.reduce((total, item) => total + item.size, 0)
}
