import { randomBytes } from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'

/**
 * Files this machine produced for a paired desktop to download: a rendered video, a project zip.
 *
 * Each one is kept under a random one-time-ish token (it may be read again, for a retry or a Range, until it
 * expires) and served by the asset route of the peer server (`/peer/file/transfer/<token>`),
 * which already demands the certificate and the device token. The token — never a path — is all
 * the other machine ever learns, and only a file this module was handed can be reached.
 */

const TTL_MS = 30 * 60 * 1000
const MAX_TRANSFERS = 32

interface Transfer {
  file: string
  /** Delete the file when the transfer expires (a zip written only for this). */
  temporary: boolean
  expiresAt: number
}

const transfers = new Map<string, Transfer>()

async function drop(token: string): Promise<void> {
  const item = transfers.get(token)
  transfers.delete(token)
  if (item?.temporary) await fsp.rm(item.file, { force: true }).catch(() => {})
}

async function sweep(): Promise<void> {
  const now = Date.now()
  for (const [token, item] of [...transfers]) {
    if (item.expiresAt <= now) await drop(token)
  }
  while (transfers.size > MAX_TRANSFERS) {
    const oldest = transfers.keys().next().value
    if (!oldest) break
    await drop(oldest)
  }
}

export async function registerTransfer(file: string, options: { temporary?: boolean } = {}): Promise<{ token: string; name: string; size: number }> {
  await sweep()
  const absolute = path.resolve(file)
  const stat = await fsp.stat(absolute)
  if (!stat.isFile()) throw new Error('not a file')
  const token = `xfr_${randomBytes(18).toString('hex')}`
  transfers.set(token, { file: absolute, temporary: options.temporary === true, expiresAt: Date.now() + TTL_MS })
  return { token, name: path.basename(absolute), size: stat.size }
}

/** The file behind a token, or null when it never existed or expired. */
export function transferFile(token: string): string | null {
  const item = transfers.get(token)
  if (!item) return null
  if (item.expiresAt <= Date.now()) {
    void drop(token)
    return null
  }
  return item.file
}

/** For tests. */
export function clearTransfers(): void {
  transfers.clear()
}
