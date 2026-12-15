import type { StorageItem, StorageRemoveResult } from '@shared/storage-usage'
import type { StorageCategory } from './category'
import { diskSize } from './disk'

export interface FragmentAdapters {
  /** Every fragment with its display name and last change. */
  list(): Promise<Array<{ id: string; name: string; updatedAt: number }>>
  /** Folder holding the fragment's code, history and data. */
  folderOf(id: string): string
  /** Deletes the fragment with everything that hangs from it (notifications, open views). */
  remove(id: string): Promise<boolean>
}

/**
 * Fragments are shown as ONE thing, a fragment, not as the files it is made of:
 * its code, history and data are measured together and removed together.
 */
export function createFragmentsCategory(adapters: FragmentAdapters): StorageCategory {
  async function list(): Promise<StorageItem[]> {
    const fragments = await adapters.list()
    return Promise.all(
      fragments.map(async (fragment): Promise<StorageItem> => {
        const folder = adapters.folderOf(fragment.id)
        return {
          id: fragment.id,
          name: fragment.name,
          size: await diskSize(folder),
          safety: 'confirm',
          path: folder,
          modifiedAt: fragment.updatedAt,
        }
      }),
    )
  }

  async function remove(ids: string[]): Promise<StorageRemoveResult> {
    const known = new Map((await list()).map((item) => [item.id, item]))
    const result: StorageRemoveResult = { removed: [], failed: [], freed: 0 }
    for (const id of ids) {
      const item = known.get(id)
      if (!item) {
        result.failed.push({ id, message: 'Unknown fragment' })
        continue
      }
      try {
        await adapters.remove(id)
        result.removed.push(id)
        result.freed += item.size
      } catch (error) {
        result.failed.push({ id, message: (error as Error).message })
      }
    }
    return result
  }

  return { id: 'fragments', list, remove }
}
