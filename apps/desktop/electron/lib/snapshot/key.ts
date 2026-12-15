import crypto from 'node:crypto'
import path from 'node:path'

/**
 * Name of the snapshot repository of a folder: `userData/snapshots/<key>`. Kept apart from
 * the engine (which needs Electron) so the Storage tab can map a repository back to the
 * project it belongs to by hashing the folders it knows.
 */
export function snapshotKey(directory: string): string {
  return crypto.createHash('sha1').update(path.resolve(directory)).digest('hex').slice(0, 16)
}
