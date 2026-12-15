import path from 'node:path'
import type { StorageItem, StorageRemoveResult } from '@shared/storage-usage'
import type { StorageCategory } from './category'
import { diskSize, emptyFolder } from './disk'

/** Folders of the Chromium profile that hold only regenerable data. */
export const CHROMIUM_CACHE_FOLDERS = ['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache']

export interface CacheAdapters {
  /** Electron's `userData` folder. */
  userData: string
  /** Asks Chromium to drop its HTTP and compiled-code caches (they are in use, so no `rm`). */
  clearChromium(): Promise<void>
}

/**
 * Everything here is rebuilt by Orbit on demand: clearing it costs a slower next
 * start or a re-extracted document, never data. That is why nothing asks for
 * confirmation.
 */
export function createCacheCategory(adapters: CacheAdapters): StorageCategory {
  const chromiumPaths = CHROMIUM_CACHE_FOLDERS.map((name) => path.join(adapters.userData, name))
  const data = path.join(adapters.userData, 'orbit-data')
  /** Folders of copies Orbit rebuilds: extracted documents, web images, phone-ready videos. */
  const folders: Record<string, string> = {
    documents: path.join(data, 'doc-cache'),
    webImages: path.join(data, 'web-cache'),
    phoneVideo: path.join(data, 'phone-video'),
  }

  const measureChromium = async () => (await Promise.all(chromiumPaths.map((p) => diskSize(p)))).reduce((a, b) => a + b, 0)

  async function list(): Promise<StorageItem[]> {
    const [chromium, ...sizes] = await Promise.all([measureChromium(), ...Object.values(folders).map((f) => diskSize(f))])
    return [
      { id: 'chromium', name: 'chromium', size: chromium, safety: 'regenerable' },
      ...Object.keys(folders).map((id, i): StorageItem => ({ id, name: id, size: sizes[i], safety: 'regenerable', path: folders[id] })),
    ]
  }

  async function remove(ids: string[]): Promise<StorageRemoveResult> {
    const known = new Map((await list()).map((item) => [item.id, item]))
    const result: StorageRemoveResult = { removed: [], failed: [], freed: 0 }
    for (const id of ids) {
      const item = known.get(id)
      if (!item) {
        result.failed.push({ id, message: 'Unknown cache' })
        continue
      }
      try {
        if (id === 'chromium') await adapters.clearChromium()
        else await emptyFolder(folders[id])
        // Chromium may keep some of it open: the freed amount is what really left.
        const after = id === 'chromium' ? await measureChromium() : await diskSize(folders[id])
        result.removed.push(id)
        result.freed += Math.max(0, item.size - after)
      } catch (error) {
        result.failed.push({ id, message: (error as Error).message })
      }
    }
    return result
  }

  return { id: 'cache', list, remove }
}
