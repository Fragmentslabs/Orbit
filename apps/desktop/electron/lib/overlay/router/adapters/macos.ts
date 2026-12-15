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

/** What the script prints after acting: "<level>,<muted>". AppleScript may put a space after the comma. */
export function parseVolumeReading(output: string): VolumeState {
  const [level, muted] = output.trim().split(',').map((part) => part.trim())
  const n = Number(level)
  return { level: Number.isFinite(n) ? clampVolume(n) : 0, muted: muted === 'true' }
}

const READ_BACK = 'set s to get volume settings\nreturn ((output volume of s) as string) & "," & ((output muted of s) as string)'

/**
 * Fixed OS calls, one `osascript` process per action (each spawn costs hundreds of milliseconds). The
 * only variable parts are an app path from the catalog and integers that were clamped to 0..100 first,
 * so nothing a person or a model wrote is ever interpolated into a script.
 */
export class MacSystemActions implements SystemActions {
  async openApp(app: InstalledApp): Promise<void> {
    await run('open', ['-a', app.path], { timeout: EXEC_TIMEOUT_MS })
  }

  async setVolume(level: number): Promise<VolumeState> {
    const value = clampVolume(level)
    // An audible level on a muted Mac would look like nothing happened, so it also unmutes.
    return parseVolumeReading(
      await osascript(`set volume output volume ${value}\n${value > 0 ? 'set volume without output muted\n' : ''}${READ_BACK}`),
    )
  }

  async changeVolume(delta: number): Promise<VolumeState> {
    const step = clampVolume(Math.abs(Math.trunc(delta))) * Math.sign(delta)
    return parseVolumeReading(
      await osascript(
        [
          'set target to (output volume of (get volume settings)) + (' + step + ')',
          'if target > 100 then set target to 100',
          'if target < 0 then set target to 0',
          'set volume output volume target',
          'if target > 0 then set volume without output muted',
          READ_BACK,
        ].join('\n'),
      ),
    )
  }

  async mute(): Promise<VolumeState> {
    return parseVolumeReading(await osascript(`set volume with output muted\n${READ_BACK}`))
  }
}

async function osascript(script: string): Promise<string> {
  const { stdout } = await run('osascript', ['-e', script], { timeout: EXEC_TIMEOUT_MS })
  return stdout
}
