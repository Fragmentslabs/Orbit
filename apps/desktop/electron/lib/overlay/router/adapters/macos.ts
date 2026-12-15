import { execFile } from 'node:child_process'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { clampVolume } from '../domain/volume'
import type { InstalledApp } from '../domain/open-app'
import type { AppCatalog, SystemActions, VolumeState } from '../ports/system-actions'

const run = promisify(execFile)
const EXEC_TIMEOUT_MS = 8000

/** Where macOS keeps applications; one level of subfolders is read too (Utilities, vendor folders). */
export function macAppRoots(home: string = os.homedir()): string[] {
  return ['/Applications', path.join(home, 'Applications'), '/System/Applications']
}

/** Lists `.app` bundles in the standard folders and reads their bundle ids with one `mdls` call. */
export class MacAppCatalog implements AppCatalog {
  constructor(private readonly roots: readonly string[] = macAppRoots()) {}

  async list(): Promise<InstalledApp[]> {
    const bundles = new Set<string>()
    for (const root of this.roots) {
      for (const entry of await readDir(root)) {
        const full = path.join(root, entry)
        if (entry.endsWith('.app')) bundles.add(full)
        else if (!entry.startsWith('.')) {
          for (const inner of await readDir(full)) if (inner.endsWith('.app')) bundles.add(path.join(full, inner))
        }
      }
    }
    const paths = [...bundles]
    const ids = await bundleIds(paths)
    return paths.map((p, i) => ({ name: path.basename(p, '.app'), bundleId: ids[i] ?? null, path: p }))
  }
}

async function readDir(dir: string): Promise<string[]> {
  try {
    return await fsp.readdir(dir)
  } catch {
    return []
  }
}

/** `mdls -raw` prints the values NUL-separated, in the order of the arguments; `(null)` = unknown. */
async function bundleIds(paths: string[]): Promise<(string | null)[]> {
  if (paths.length === 0) return []
  try {
    const { stdout } = await run('mdls', ['-name', 'kMDItemCFBundleIdentifier', '-raw', ...paths], {
      timeout: EXEC_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
    })
    const values = stdout.split('\0')
    return paths.map((_, i) => (values[i] && values[i] !== '(null)' ? values[i] : null))
  } catch {
    return paths.map(() => null)
  }
}

/** Fixed OS calls. The only variable parts are an app path from the catalog and integers 0..100. */
export class MacSystemActions implements SystemActions {
  async openApp(app: InstalledApp): Promise<void> {
    await run('open', ['-a', app.path], { timeout: EXEC_TIMEOUT_MS })
  }

  async setVolume(level: number): Promise<VolumeState> {
    const value = clampVolume(level)
    await osascript(`set volume output volume ${value}`)
    // Setting an audible level on a muted Mac would look like nothing happened.
    if (value > 0) await osascript('set volume without output muted')
    return this.read()
  }

  async changeVolume(delta: number): Promise<VolumeState> {
    const current = await this.read()
    return this.setVolume(current.level + Math.trunc(delta))
  }

  async mute(): Promise<VolumeState> {
    await osascript('set volume with output muted')
    return this.read()
  }

  private async read(): Promise<VolumeState> {
    const out = await osascript('(output volume of (get volume settings)) & "," & (output muted of (get volume settings))')
    const [level, muted] = out.trim().split(',')
    const n = Number(level)
    return { level: Number.isFinite(n) ? clampVolume(n) : 0, muted: muted === 'true' }
  }
}

async function osascript(script: string): Promise<string> {
  const { stdout } = await run('osascript', ['-e', script], { timeout: EXEC_TIMEOUT_MS })
  return stdout
}
