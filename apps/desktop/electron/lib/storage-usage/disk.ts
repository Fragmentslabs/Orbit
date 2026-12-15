import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * Bytes a folder really takes on disk. `lstat`, never `stat`: a worktree's
 * `node_modules` may be a link to the main repository's, and following it would
 * count (and, worse, one day delete) something that is not the worktree's.
 * Allocated blocks are preferred over the logical size, so a sparse or
 * copy-on-write file does not inflate the number; the logical size is the fallback.
 */
const PARALLEL = 24

export async function diskSize(target: string): Promise<number> {
  let total = 0
  const pending: string[] = [target]
  let active = 0

  await new Promise<void>((resolve) => {
    const pump = () => {
      while (active < PARALLEL && pending.length > 0) {
        const current = pending.pop() as string
        active++
        visit(current)
          .catch(() => {})
          .finally(() => {
            active--
            pump()
          })
      }
      if (active === 0 && pending.length === 0) resolve()
    }
    const visit = async (entry: string) => {
      const stat = await fs.lstat(entry)
      total += stat.blocks ? stat.blocks * 512 : stat.size
      if (!stat.isDirectory()) return
      for (const name of await fs.readdir(entry)) pending.push(path.join(entry, name))
      pump()
    }
    pump()
  })
  return total
}

/** Most recent modification of the folder itself (cheap proxy for "last used"). */
export async function modifiedAt(target: string): Promise<number | undefined> {
  try {
    return (await fs.stat(target)).mtimeMs
  } catch {
    return undefined
  }
}

/** Empties a folder but keeps the folder, so the code that writes into it keeps working. */
export async function emptyFolder(folder: string): Promise<void> {
  let names: string[]
  try {
    names = await fs.readdir(folder)
  } catch {
    return
  }
  await Promise.all(names.map((name) => fs.rm(path.join(folder, name), { recursive: true, force: true })))
}
