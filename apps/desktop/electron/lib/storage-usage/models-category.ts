import fs from 'node:fs/promises'
import path from 'node:path'
import type { StorageItem, StorageRemoveResult } from '@shared/storage-usage'
import type { StorageCategory } from './category'
import { diskSize, modifiedAt } from './disk'

export interface ModelRoots {
  /** `<userData>/image-gen/models`: one folder per installed image model. */
  image: string
  /** `<userData>/image-gen/bin`: the image engine, downloaded with the first model. */
  imageEngine: string
  /** `<userData>/voice/models`: speech-to-text, text-to-speech and turn detection. */
  voice: string
  /** `<userData>/memory/models`: embedding models for memory and tool search. */
  embeddings: string
}

const GROUPS: Array<[keyof ModelRoots, string]> = [
  ['image', 'image'],
  ['imageEngine', 'engine'],
  ['voice', 'voice'],
  ['embeddings', 'embeddings'],
]

/**
 * Downloaded models. Each is an entry directly under one of the roots, so a model
 * is removed as a whole and nothing outside the roots can be named. They download
 * again on the next use, so nothing is lost, only bandwidth.
 */
export function createModelsCategory(roots: ModelRoots): StorageCategory {
  async function entries(): Promise<Array<{ group: string; name: string; path: string }>> {
    const found: Array<{ group: string; name: string; path: string }> = []
    for (const [key, group] of GROUPS) {
      const root = roots[key]
      if (key === 'imageEngine') {
        // The engine is a single thing: the folder itself, when it exists.
        if (await fs.stat(root).catch(() => null)) found.push({ group, name: path.basename(root), path: root })
        continue
      }
      for (const name of await fs.readdir(root).catch(() => [] as string[])) {
        if (name.startsWith('.')) continue
        found.push({ group, name, path: path.join(root, name) })
      }
    }
    return found
  }

  async function list(): Promise<StorageItem[]> {
    return Promise.all(
      (await entries()).map(async (entry): Promise<StorageItem> => ({
        id: entry.path,
        name: entry.name,
        group: entry.group,
        size: await diskSize(entry.path),
        safety: 'confirm',
        path: entry.path,
        modifiedAt: await modifiedAt(entry.path),
      })),
    )
  }

  async function remove(ids: string[]): Promise<StorageRemoveResult> {
    const known = new Map((await list()).map((item) => [item.id, item]))
    const result: StorageRemoveResult = { removed: [], failed: [], freed: 0 }
    for (const id of ids) {
      const item = known.get(id)
      if (!item) {
        result.failed.push({ id, message: 'Not a downloaded model' })
        continue
      }
      try {
        await fs.rm(id, { recursive: true, force: true })
        result.removed.push(id)
        result.freed += item.size
      } catch (error) {
        result.failed.push({ id, message: (error as Error).message })
      }
    }
    return result
  }

  return { id: 'models', list, remove }
}
