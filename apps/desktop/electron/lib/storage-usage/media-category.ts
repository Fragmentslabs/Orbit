import type { StorageItem, StorageRemoveResult } from '@shared/storage-usage'
import type { StorageCategory } from './category'

export interface MediaRecord {
  id: string
  name?: string
  kind?: string
  source?: string
  size: number
  path: string
  createdAt: number
  updatedAt?: number
}

export interface MediaAdapters {
  /** The gallery's records (images, audio, video, artifacts, documents). */
  list(): Promise<MediaRecord[]>
  /** Deletes through the gallery's own path, which also runs each kind's cleanup hook. */
  remove(ids: string[]): Promise<number>
}

/**
 * The gallery, grouped by kind. Removal goes through the gallery's own delete so its
 * index and the kinds' hooks stay consistent; a chat that showed the file will show it
 * as missing, which is why nothing here is `regenerable`.
 */
export function createMediaCategory(adapters: MediaAdapters): StorageCategory {
  async function list(): Promise<StorageItem[]> {
    return (await adapters.list()).map((entry) => ({
      id: entry.id,
      name: entry.name || entry.id,
      group: entry.kind ?? 'image',
      detail: entry.source,
      size: entry.size,
      safety: 'confirm' as const,
      path: entry.path,
      modifiedAt: entry.updatedAt ?? entry.createdAt,
    }))
  }

  async function remove(ids: string[]): Promise<StorageRemoveResult> {
    const known = new Map((await list()).map((item) => [item.id, item]))
    const wanted = ids.filter((id) => known.has(id))
    const failed = ids.filter((id) => !known.has(id)).map((id) => ({ id, message: 'Unknown media' }))
    if (wanted.length === 0) return { removed: [], failed, freed: 0 }
    try {
      await adapters.remove(wanted)
    } catch (error) {
      return { removed: [], failed: [...failed, ...wanted.map((id) => ({ id, message: (error as Error).message }))], freed: 0 }
    }
    // The gallery reports how many it deleted, not which: what is gone from a fresh list was removed.
    const left = new Set((await list()).map((item) => item.id))
    const removed = wanted.filter((id) => !left.has(id))
    const stuck = wanted.filter((id) => left.has(id)).map((id) => ({ id, message: 'Not deleted' }))
    return {
      removed,
      failed: [...failed, ...stuck],
      freed: removed.reduce((sum, id) => sum + (known.get(id)?.size ?? 0), 0),
    }
  }

  return { id: 'media', list, remove }
}
