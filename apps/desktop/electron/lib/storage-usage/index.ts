import path from 'node:path'
import { app, session } from 'electron'
import type { StorageCategoryId, StorageListing, StorageRemoveResult } from '@shared/storage-usage'
import { deleteFragment } from '../fragments/fragment-delete'
import { fragmentDir, listFragments } from '../fragments/fragment-store'
import { deleteManyMedia, listMedia } from '../media'
import { listKeys, readJson } from '../storage'
import { listWorktrees, removeChatWorktree } from '../worktrees/service'
import { configuredRoot, worktreesFolder } from '../worktrees/core'
import { sumSizes, type StorageCategory } from './category'
import { createCacheCategory } from './cache-category'
import { createFragmentsCategory } from './fragments-category'
import { createChatsCategory } from './chats-category'
import { createSnapshotsCategory } from './snapshots-category'
import { createMediaCategory, type MediaRecord } from './media-category'
import { createModelsCategory } from './models-category'
import { createWorktreesCategory } from './worktrees-category'

interface SessionFile {
  id: string
  title?: string
  mode?: string
  archived?: boolean
  updatedAt?: number
  directory?: string
  extraDirectories?: string[]
}

async function sessionFiles(): Promise<SessionFile[]> {
  const keys = await listKeys('session/')
  const files = await Promise.all(keys.map((key) => readJson<SessionFile>(key).catch(() => null)))
  return files.filter((f): f is SessionFile => !!f && typeof f.id === 'string')
}

const chatRecords = sessionFiles

/** Every folder a chat or workspace points at: what a snapshot repository can belong to. */
async function projectFolders(): Promise<string[]> {
  const folders = (await readJson<Array<{ workspace?: string[] }>>('folders').catch(() => null)) ?? []
  const found = new Set<string>()
  for (const folder of folders) for (const dir of folder.workspace ?? []) found.add(dir)
  for (const session of await sessionFiles()) {
    if (session.directory) found.add(session.directory)
    for (const dir of session.extraDirectories ?? []) found.add(dir)
  }
  return [...found]
}

let categories: Map<StorageCategoryId, StorageCategory> | undefined

function registry(): Map<StorageCategoryId, StorageCategory> {
  if (!categories) {
    const userData = app.getPath('userData')
    const all: StorageCategory[] = [
      createCacheCategory({
        userData,
        clearChromium: async () => {
          await session.defaultSession.clearCache()
          await session.defaultSession.clearCodeCaches({})
        },
      }),
      createFragmentsCategory({
        list: async () => (await listFragments()).map(({ id, name, updatedAt }) => ({ id, name, updatedAt })),
        folderOf: fragmentDir,
        remove: deleteFragment,
      }),
      createMediaCategory({
        list: (): Promise<MediaRecord[]> => listMedia(),
        remove: deleteManyMedia,
      }),
      createModelsCategory({
        image: path.join(userData, 'image-gen', 'models'),
        imageEngine: path.join(userData, 'image-gen', 'bin'),
        voice: path.join(userData, 'voice', 'models'),
        embeddings: path.join(userData, 'memory', 'models'),
      }),
      createSnapshotsCategory({
        root: path.join(userData, 'snapshots'),
        projectFolders,
      }),
      createChatsCategory({
        storageDir: path.join(userData, 'orbit-data', 'storage'),
        list: chatRecords,
      }),
      createWorktreesCategory({
        roots: () => [...new Set([worktreesFolder(), configuredRoot()])],
        listRepository: (repo) => listWorktrees(repo),
        removeWorktree: (repo, worktreePath) => removeChatWorktree({ folder: repo, path: worktreePath }),
      }),
    ]
    categories = new Map(all.map((category) => [category.id, category]))
  }
  return categories
}

function categoryFor(id: StorageCategoryId): StorageCategory {
  const category = registry().get(id)
  if (!category) throw new Error(`Unknown storage category: ${id}`)
  return category
}

export async function listStorage(id: StorageCategoryId): Promise<StorageListing> {
  const items = await categoryFor(id).list()
  return { category: id, items, total: sumSizes(items) }
}

export function removeFromStorage(id: StorageCategoryId, ids: string[]): Promise<StorageRemoveResult> {
  return categoryFor(id).remove(ids)
}
