import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * Reads of the file panel that more than one caller needs: the renderer's own IPC (`fs:readdir`,
 * `fs:readFile`) and a paired desktop's workspace requests (peers/workspace-rpc.ts).
 */

export interface DirEntryInfo {
  name: string
  path: string
  isDirectory: boolean
}

export async function listDirEntries(dirPath: string): Promise<DirEntryInfo[]> {
  const entries = await fs.readdir(dirPath, { withFileTypes: true })
  // Everything shows up, including what starts with a dot. Hiding "hidden" ones removed
  // the .env, the .gitignore and the .github folder from the tree — files that are edited
  // every week. Protecting a secret is the job of the agent permission (the .env asks
  // for approval for it), not of hiding the file from its owner.
  const result: DirEntryInfo[] = entries.map((e) => ({
    name: e.name,
    path: path.join(dirPath, e.name),
    isDirectory: e.isDirectory(),
  }))
  result.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
    return a.name.localeCompare(b.name)
  })
  return result
}

export const MAX_FILE_SIZE = 2 * 1024 * 1024 // 2MB

/** `mtimeMs` comes back too: it is the reference the panel returns on save to
 *  detect that the file changed on disk since it was opened. */
export async function readTextFile(filePath: string): Promise<{ content: string; mtimeMs: number } | { error: string }> {
  try {
    const stat = await fs.stat(filePath)
    if (stat.size > MAX_FILE_SIZE) {
      return { error: `File too large (${(stat.size / 1024 / 1024).toFixed(1)}MB)` }
    }
    const buffer = await fs.readFile(filePath)
    if (buffer.subarray(0, 8000).includes(0)) {
      return { error: 'Binary file' }
    }
    return { content: buffer.toString('utf8'), mtimeMs: stat.mtimeMs }
  } catch (err) {
    return { error: (err as Error).message }
  }
}
