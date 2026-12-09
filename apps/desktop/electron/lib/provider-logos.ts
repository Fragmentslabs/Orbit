import { app, type IpcMain } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * Provider logos, kept on disk. The catalog (models.dev) serves each logo as an SVG; reading it from
 * there every time made a missing logo of a flaky connection show as a broken image. The first read
 * downloads it into `provider-logos/`, and every later one — including offline — comes from the disk.
 */

const LOGO_URL = (id: string) => `https://models.dev/logos/${id}.svg`
/** A logo older than this is downloaded again in the background; the cached copy is served meanwhile. */
const REFRESH_MS = 7 * 24 * 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 8_000
/** Same shape as a catalog provider id; nothing else becomes a file name or part of a URL. */
const SAFE_LOGO_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/i

const SVG_SHAPE = /<svg[\s>][\s\S]*<\/svg>/i

const memory = new Map<string, string>()
const inflight = new Map<string, Promise<string | null>>()

function logosDir(): string {
  return path.join(app.getPath('userData'), 'provider-logos')
}

function logoPath(id: string): string {
  return path.join(logosDir(), `${id}.svg`)
}

async function download(id: string): Promise<string | null> {
  try {
    const res = await fetch(LOGO_URL(id), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    if (!res.ok) return null
    const svg = await res.text()
    // A captive portal or an error page answers 200 with HTML: only an SVG is kept.
    if (!SVG_SHAPE.test(svg)) return null
    await fs.mkdir(logosDir(), { recursive: true })
    await fs.writeFile(logoPath(id), svg, 'utf8')
    return svg
  } catch {
    return null
  }
}

/** The SVG of a provider's logo, from memory, then the disk, then the network; `null` when none has it. */
export async function providerLogoSvg(id: string): Promise<string | null> {
  if (!SAFE_LOGO_ID.test(id)) return null
  const cached = memory.get(id)
  if (cached) return cached
  const pending = inflight.get(id)
  if (pending) return pending

  const task = (async () => {
    let disk: string | null = null
    let stale = false
    try {
      disk = await fs.readFile(logoPath(id), 'utf8')
      stale = Date.now() - (await fs.stat(logoPath(id))).mtimeMs > REFRESH_MS
    } catch {
      /* not downloaded yet */
    }
    // A damaged copy on disk (an interrupted write, an error page) is not served: it is downloaded again.
    if (disk && !SVG_SHAPE.test(disk)) disk = null
    if (disk) {
      memory.set(id, disk)
      if (stale) void download(id).then((fresh) => fresh && memory.set(id, fresh))
      return disk
    }
    const fresh = await download(id)
    if (fresh) memory.set(id, fresh)
    return fresh
  })().finally(() => inflight.delete(id))
  inflight.set(id, task)
  return task
}

export function registerProviderLogosIpc(ipcMain: IpcMain): void {
  ipcMain.handle('provider-logos:get', (_event, id: unknown): Promise<string | null> =>
    typeof id === 'string' ? providerLogoSvg(id) : Promise.resolve(null),
  )
}
