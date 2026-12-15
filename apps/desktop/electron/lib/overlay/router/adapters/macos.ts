import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { clampVolume } from '../domain/volume'
import type { MediaAction } from '../domain/media'
import type { InstalledApp } from '../domain/open-app'
import type { AppCatalog, MediaResult, SystemActions, VolumeState } from '../ports/system-actions'
import { assertHttpUrl, defaultExec, type Exec } from './exec'


/** Where macOS keeps applications; one level of subfolders is read too (Utilities, vendor folders). */
export function macAppRoots(home: string = os.homedir()): string[] {
  return ['/Applications', path.join(home, 'Applications'), '/System/Applications']
}

/** Lists `.app` bundles in the standard folders and reads their bundle ids with one `mdls` call. */
export class MacAppCatalog implements AppCatalog {
  constructor(
    private readonly roots: readonly string[] = macAppRoots(),
    private readonly exec: Exec = defaultExec,
  ) {}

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
    const ids = await bundleIds(paths, this.exec)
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
async function bundleIds(paths: string[], exec: Exec): Promise<(string | null)[]> {
  if (paths.length === 0) return []
  try {
    const { stdout } = await exec('mdls', ['-name', 'kMDItemCFBundleIdentifier', '-raw', ...paths])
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
  constructor(private readonly exec: Exec = defaultExec) {}

  async openApp(app: InstalledApp): Promise<void> {
    await this.exec('open', ['-a', app.path])
  }

  async openUrl(url: string): Promise<void> {
    // Argument vector, no shell. The caller validated the address; this is the second lock.
    assertHttpUrl(url)
    await this.exec('open', [url])
  }

  /**
   * Spotify and Music are the players whose transport commands are part of their AppleScript
   * dictionary, so a fixed one-line script reaches them without keyboard permissions. Their names come
   * from `MAC_PLAYERS`, never from the sentence. Media keys (what a browser tab or any other player
   * listens to) can only be posted as system-defined CGEvents, which needs the Accessibility grant and
   * is not verified here, so those players are not controlled and the sentence goes to the chat.
   */
  async controlMedia(action: MediaAction): Promise<MediaResult | null> {
    const running: MacPlayer[] = []
    for (const player of MAC_PLAYERS) if (await this.isRunning(player)) running.push(player)
    let target: MacPlayer | undefined
    if (running.length === 1) target = running[0]
    else if (running.length > 1) {
      const playing: MacPlayer[] = []
      for (const player of running) if (await this.isPlaying(player)) playing.push(player)
      // Two players and no clear one: a pause is satisfied by the playing one, anything else is ambiguous.
      if (playing.length === 1) target = playing[0]
    }
    if (!target) return null
    await this.exec('osascript', ['-e', `tell application "${target.app}" to ${MAC_TRANSPORT[action]}`])
    return { player: target.app }
  }

  private async osascript(script: string): Promise<string> {
    return (await this.exec('osascript', ['-e', script])).stdout
  }

  private async isRunning(player: MacPlayer): Promise<boolean> {
    try {
      await this.exec('pgrep', ['-x', player.process])
      return true
    } catch {
      return false // pgrep exits 1 when nothing matches
    }
  }

  private async isPlaying(player: MacPlayer): Promise<boolean> {
    try {
      const { stdout } = await this.exec('osascript', ['-e', `tell application "${player.app}" to return (player state as text)`])
      return stdout.trim() === 'playing'
    } catch {
      return false
    }
  }

  async setVolume(level: number): Promise<VolumeState> {
    const value = clampVolume(level)
    // An audible level on a muted Mac would look like nothing happened, so it also unmutes.
    return parseVolumeReading(
      await this.osascript(`set volume output volume ${value}\n${value > 0 ? 'set volume without output muted\n' : ''}${READ_BACK}`),
    )
  }

  async changeVolume(delta: number): Promise<VolumeState> {
    const step = clampVolume(Math.abs(Math.trunc(delta))) * Math.sign(delta)
    return parseVolumeReading(
      await this.osascript(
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
    return parseVolumeReading(await this.osascript(`set volume with output muted\n${READ_BACK}`))
  }
}

/** The players with a transport vocabulary in AppleScript. `process` is the executable name `pgrep -x` matches. */
export const MAC_PLAYERS = [
  { app: 'Spotify', process: 'Spotify' },
  { app: 'Music', process: 'Music' },
] as const
type MacPlayer = (typeof MAC_PLAYERS)[number]

/** Fixed command per action; the only thing interpolated into a script is one of these words. */
export const MAC_TRANSPORT: Record<MediaAction, string> = {
  play: 'play',
  pause: 'pause',
  next: 'next track',
  previous: 'previous track',
}
