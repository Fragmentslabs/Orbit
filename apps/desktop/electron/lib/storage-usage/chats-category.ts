import fs from 'node:fs/promises'
import path from 'node:path'
import type { StorageItem, StorageRemoveResult } from '@shared/storage-usage'
import type { StorageCategory } from './category'

export interface ChatRecord {
  id: string
  title?: string
  mode?: string
  archived?: boolean
  updatedAt?: number
}

export interface ChatAdapters {
  /** `<userData>/orbit-data/storage`: where each chat keeps `session/<id>.json` and `messages/<id>.json`. */
  storageDir: string
  /** The chat records (title, mode, last activity). */
  list(): Promise<ChatRecord[]>
}

/**
 * Chats are listed here and deleted by the app's own session store, in the renderer:
 * deleting a chat also unlinks its media, folder and worktree, and removing its files
 * from underneath that store would leave the UI with a chat that no longer exists.
 * So `remove` refuses on purpose, and the Storage tab hands the ids to the store.
 */
export function createChatsCategory(adapters: ChatAdapters): StorageCategory {
  async function sizeOf(id: string): Promise<number> {
    let total = 0
    for (const folder of ['session', 'messages']) {
      total += await fs
        .stat(path.join(adapters.storageDir, folder, `${id}.json`))
        .then((s) => s.size)
        .catch(() => 0)
    }
    return total
  }

  async function list(): Promise<StorageItem[]> {
    return Promise.all(
      (await adapters.list()).map(async (chat): Promise<StorageItem> => ({
        id: chat.id,
        name: chat.title || chat.id,
        group: chat.archived ? 'archived' : (chat.mode ?? 'chat'),
        size: await sizeOf(chat.id),
        safety: 'confirm',
        modifiedAt: chat.updatedAt,
      })),
    )
  }

  async function remove(ids: string[]): Promise<StorageRemoveResult> {
    return { removed: [], failed: ids.map((id) => ({ id, message: 'Chats are deleted by the app' })), freed: 0 }
  }

  return { id: 'chats', list, remove }
}
