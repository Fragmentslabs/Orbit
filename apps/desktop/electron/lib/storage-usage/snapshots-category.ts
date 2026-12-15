import fs from 'node:fs/promises'
import path from 'node:path'
import type { StorageItem, StorageRemoveResult } from '@shared/storage-usage'
import { snapshotKey } from '../snapshot/key'
import type { StorageCategory } from './category'
import { diskSize, modifiedAt } from './disk'

export interface SnapshotAdapters {
  /** `<userData>/snapshots`: one auxiliary repository per project folder, named by a hash. */
  root: string
  /** Every project folder the app knows (chats' folders, workspaces). */
  projectFolders(): Promise<string[]>
}

/**
 * The per-turn history that lets Orbit revert a message and tell what it changed.
 * A repository only has a hash for a name, so it is matched back to its project by
 * hashing the folders the app knows. A repository whose project is gone, or that
 * matches nothing, is shown as `orphan`: nothing can use it anymore.
 *
 * Removing one never touches the project: the history is separate from its `.git`.
 * What is lost is the ability to revert those past turns.
 */
export function createSnapshotsCategory(adapters: SnapshotAdapters): StorageCategory {
  async function list(): Promise<StorageItem[]> {
    const byKey = new Map<string, string>()
    for (const folder of await adapters.projectFolders()) byKey.set(snapshotKey(folder), path.resolve(folder))

    const names = await fs.readdir(adapters.root).catch(() => [] as string[])
    return Promise.all(
      names
        .filter((name) => /^[0-9a-f]{16}$/.test(name))
        .map(async (key): Promise<StorageItem> => {
          const folder = byKey.get(key)
          const alive = folder ? !!(await fs.stat(folder).catch(() => null)) : false
          const location = path.join(adapters.root, key)
          return {
            id: key,
            name: folder ? path.basename(folder) : key,
            group: alive ? 'active' : 'orphan',
            detail: folder,
            size: await diskSize(location),
            safety: 'confirm',
            orphan: !alive,
            path: location,
            modifiedAt: await modifiedAt(location),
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
        result.failed.push({ id, message: 'Unknown snapshot history' })
        continue
      }
      try {
        await fs.rm(path.join(adapters.root, id), { recursive: true, force: true })
        result.removed.push(id)
        result.freed += item.size
      } catch (error) {
        result.failed.push({ id, message: (error as Error).message })
      }
    }
    return result
  }

  return { id: 'snapshots', list, remove }
}
