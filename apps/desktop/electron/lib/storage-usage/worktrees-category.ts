import fs from 'node:fs/promises'
import path from 'node:path'
import type { StorageItem, StorageRemoveResult } from '@shared/storage-usage'
import type { WorktreeInfo, WorktreeList } from '@shared/worktrees'
import type { StorageCategory } from './category'
import { diskSize, modifiedAt } from './disk'

export interface WorktreeAdapters {
  /** Roots where Orbit puts worktrees (default folder and the custom one, deduplicated). */
  roots(): string[]
  /** The worktrees git knows for the repository (null when it is not a repository). */
  listRepository(repo: string): Promise<WorktreeList | null>
  /** Removes a worktree git knows, from the repository's own tooling. */
  removeWorktree(repo: string, worktreePath: string): Promise<void>
}

interface Found {
  /** Folder under `<root>/chats/<repository>/`. */
  path: string
  /** Main repository, read from the `.git` link file; absent for a leftover folder. */
  repo?: string
}

/** `<root>/chats/<repository>/<worktree>`: the layout `createChatWorktree` writes. */
async function scan(roots: string[]): Promise<Found[]> {
  const found: Found[] = []
  for (const root of roots) {
    const chats = path.join(root, 'chats')
    const repositories = await fs.readdir(chats).catch(() => [] as string[])
    for (const repository of repositories) {
      const names = await fs.readdir(path.join(chats, repository)).catch(() => [] as string[])
      for (const name of names) {
        const folder = path.join(chats, repository, name)
        if (!(await fs.stat(folder).catch(() => null))?.isDirectory()) continue
        found.push({ path: folder, repo: await repositoryOf(folder) })
      }
    }
  }
  return found
}

/**
 * A linked worktree has a `.git` FILE: `gitdir: <repo>/.git/worktrees/<name>`.
 * Three levels up from there is the main repository's `.git`, and its parent the repository.
 */
export async function repositoryOf(worktree: string): Promise<string | undefined> {
  try {
    const link = (await fs.readFile(path.join(worktree, '.git'), 'utf8')).trim()
    const gitdir = link.replace(/^gitdir:\s*/, '')
    const common = path.dirname(path.dirname(gitdir))
    if (path.basename(common) !== '.git') return undefined
    const repo = path.dirname(common)
    return (await fs.stat(repo).catch(() => null)) ? repo : undefined
  } catch {
    return undefined
  }
}

function describe(info: WorktreeInfo, repo: string): Pick<StorageItem, 'detail' | 'safety' | 'unsaved'> {
  const detail = [info.branch, path.basename(repo)].filter(Boolean).join(' · ')
  if (info.changes > 0 || info.ahead > 0) {
    return {
      detail,
      safety: 'destructive',
      unsaved: { changes: info.changes, ahead: info.ahead },
    }
  }
  return { detail, safety: 'confirm' }
}

export function createWorktreesCategory(adapters: WorktreeAdapters): StorageCategory {
  async function list(): Promise<StorageItem[]> {
    const found = await scan(adapters.roots())
    const byRepo = new Map<string, WorktreeList | null>()
    for (const repo of new Set(found.map((f) => f.repo).filter((r): r is string => !!r))) {
      byRepo.set(repo, await adapters.listRepository(repo).catch(() => null))
    }

    const items = await Promise.all(
      found.map(async (entry): Promise<StorageItem | null> => {
        const base = { id: entry.path, name: path.basename(entry.path), path: entry.path }
        const [size, touched] = await Promise.all([diskSize(entry.path), modifiedAt(entry.path)])
        const info = entry.repo
          ? byRepo.get(entry.repo)?.worktrees.find((w) => path.resolve(w.path) === path.resolve(entry.path))
          : undefined
        // Pipeline worktrees belong to the pipeline, which removes its own.
        if (info?.origin === 'pipeline') return null
        if (info && entry.repo) return { ...base, size, modifiedAt: touched, ...describe(info, entry.repo) }
        // A folder git does not list: what is left when the record was pruned or the repository moved.
        return { ...base, size, modifiedAt: touched, orphan: true, safety: 'confirm' }
      }),
    )
    return items.filter((item): item is StorageItem => item !== null)
  }

  async function remove(ids: string[]): Promise<StorageRemoveResult> {
    const known = new Map((await scan(adapters.roots())).map((f) => [f.path, f]))
    const sizes = new Map((await list()).map((item) => [item.id, item.size]))
    const result: StorageRemoveResult = { removed: [], failed: [], freed: 0 }
    for (const id of ids) {
      const entry = known.get(id)
      if (!entry) {
        result.failed.push({ id, message: 'Not an Orbit worktree' })
        continue
      }
      try {
        if (entry.repo) await adapters.removeWorktree(entry.repo, entry.path)
        // Whatever git left (or a folder it never knew) goes with the folder itself.
        await fs.rm(entry.path, { recursive: true, force: true })
        result.removed.push(id)
        result.freed += sizes.get(id) ?? 0
      } catch (error) {
        result.failed.push({ id, message: (error as Error).message })
      }
    }
    return result
  }

  return { id: 'worktrees', list, remove }
}
