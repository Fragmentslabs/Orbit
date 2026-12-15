import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { clampVolume } from '../domain/volume'
import type { MediaAction } from '../domain/media'
import type { InstalledApp } from '../domain/open-app'
import type { AppCatalog, MediaResult, SystemActions, VolumeState } from '../ports/system-actions'
import { assertHttpUrl, defaultExec, type Exec } from './exec'

/*
 * Linux adapters. NOT TESTED ON A REAL LINUX DESKTOP: written against the freedesktop Desktop Entry
 * spec, `pactl` and `playerctl`, and exercised only through a fake system (linux.test.ts).
 */

/** Where desktop entries live: the user's first, so a local override wins. */
export function linuxAppRoots(home: string = os.homedir(), env: Record<string, string | undefined> = process.env): string[] {
  const dataHome = env.XDG_DATA_HOME || path.join(home, '.local', 'share')
  const dataDirs = (env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean)
  return [
    path.join(dataHome, 'applications'),
    path.join(dataHome, 'flatpak', 'exports', 'share', 'applications'),
    ...dataDirs.map((dir) => path.join(dir, 'applications')),
    '/var/lib/flatpak/exports/share/applications',
    '/var/lib/snapd/desktop/applications',
  ]
}

export interface DesktopEntry {
  readonly name: string
  readonly genericName: string | null
  /** The unlocalized Name when a localized one was used. */
  readonly defaultName: string | null
}

/** Language tags to try for `Name[xx]`, most specific first: `pt_BR.UTF-8` -> `pt_BR`, `pt`. */
export function localeKeys(lang: string | undefined): string[] {
  const base = (lang ?? '').split('.')[0].split('@')[0]
  if (!base || base === 'C' || base === 'POSIX') return []
  const short = base.split('_')[0]
  return base === short ? [base] : [base, short]
}

/**
 * Reads one `.desktop` file. Only applications that a launcher would show: `Type=Application`, not
 * `NoDisplay` or `Hidden`. Returns null otherwise.
 */
export function parseDesktopEntry(text: string, locales: readonly string[] = []): DesktopEntry | null {
  const fields = new Map<string, string>()
  let inEntry = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('[')) {
      if (inEntry) break
      inEntry = line === '[Desktop Entry]'
      continue
    }
    if (!inEntry) continue
    const eq = line.indexOf('=')
    if (eq > 0) fields.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim())
  }
  if (fields.get('Type') !== 'Application') return null
  if (fields.get('NoDisplay') === 'true' || fields.get('Hidden') === 'true') return null
  const pick = (key: string): string | null => {
    for (const locale of locales) {
      const value = fields.get(`${key}[${locale}]`)
      if (value) return value
    }
    return fields.get(key) || null
  }
  const name = pick('Name')
  if (!name) return null
  const defaultName = fields.get('Name') || null
  return { name, genericName: pick('GenericName'), defaultName: defaultName && defaultName !== name ? defaultName : null }
}

const DESKTOP_ID = /^[A-Za-z0-9._-]+$/

export class LinuxAppCatalog implements AppCatalog {
  constructor(
    private readonly roots: readonly string[] = linuxAppRoots(),
    private readonly lang: string | undefined = process.env.LC_MESSAGES || process.env.LANG,
  ) {}

  async list(): Promise<InstalledApp[]> {
    const locales = localeKeys(this.lang)
    const byId = new Map<string, InstalledApp>()
    for (const root of this.roots) {
      let files: string[]
      try {
        files = await fsp.readdir(root)
      } catch {
        continue
      }
      for (const file of files) {
        if (!file.endsWith('.desktop')) continue
        const id = file.slice(0, -'.desktop'.length)
        if (!DESKTOP_ID.test(id) || byId.has(id)) continue
        const full = path.join(root, file)
        let entry: DesktopEntry | null
        try {
          entry = parseDesktopEntry(await fsp.readFile(full, 'utf8'), locales)
        } catch {
          continue
        }
        if (!entry) continue
        const aliases = [entry.genericName, entry.defaultName].filter((x): x is string => Boolean(x))
        byId.set(id, { name: entry.name, bundleId: id, path: full, ...(aliases.length ? { aliases } : {}) })
      }
    }
    return [...byId.values()]
  }
}

const SINK = '@DEFAULT_SINK@'
/** pactl and playerctl print translated words (`Mute: yes`); the C locale makes them stable. */
const C_LOCALE = { env: { LC_ALL: 'C', LANG: 'C' } }
const PLAYER_NAME = /^[A-Za-z0-9_.-]+$/

export function parsePactlVolume(output: string): number | null {
  const match = /(\d{1,3})%/.exec(output)
  return match ? clampVolume(Number(match[1])) : null
}

export function parsePactlMute(output: string): boolean {
  return /:\s*(yes|true|1)\b/i.test(output)
}

export class LinuxSystemActions implements SystemActions {
  constructor(private readonly exec: Exec = defaultExec) {}

  async openApp(app: InstalledApp): Promise<void> {
    if (app.bundleId && DESKTOP_ID.test(app.bundleId)) {
      try {
        await this.exec('gtk-launch', [app.bundleId])
        return
      } catch {
        // gtk-launch is not always installed: gio reads the same file.
      }
    }
    if (!path.isAbsolute(app.path) || !app.path.endsWith('.desktop')) throw new Error('not an application target')
    await this.exec('gio', ['launch', app.path])
  }

  async openUrl(url: string): Promise<void> {
    assertHttpUrl(url)
    await this.exec('xdg-open', [url])
  }

  async controlMedia(action: MediaAction): Promise<MediaResult | null> {
    let players: string[]
    try {
      players = (await this.exec('playerctl', ['--list-all'], C_LOCALE)).stdout.split('\n').map((p) => p.trim()).filter((p) => PLAYER_NAME.test(p))
    } catch {
      return null // playerctl missing, or no MPRIS player on the bus
    }
    let target: string | undefined
    if (players.length === 1) target = players[0]
    else if (players.length > 1) {
      const playing: string[] = []
      for (const player of players) {
        try {
          if ((await this.exec('playerctl', ['--player', player, 'status'], C_LOCALE)).stdout.trim() === 'Playing') playing.push(player)
        } catch {
          // a player that cannot report is not the one that is playing
        }
      }
      if (playing.length === 1) target = playing[0]
    }
    if (!target) return null
    await this.exec('playerctl', ['--player', target, action === 'previous' ? 'previous' : action], C_LOCALE)
    return { player: target.split('.')[0] }
  }

  private async read(): Promise<VolumeState> {
    const volume = await this.exec('pactl', ['get-sink-volume', SINK], C_LOCALE)
    const mute = await this.exec('pactl', ['get-sink-mute', SINK], C_LOCALE)
    return { level: parsePactlVolume(volume.stdout) ?? 0, muted: parsePactlMute(mute.stdout) }
  }

  async setVolume(level: number): Promise<VolumeState> {
    const value = clampVolume(level)
    await this.exec('pactl', ['set-sink-volume', SINK, `${value}%`], C_LOCALE)
    if (value > 0) await this.exec('pactl', ['set-sink-mute', SINK, '0'], C_LOCALE)
    return this.read()
  }

  async changeVolume(delta: number): Promise<VolumeState> {
    const current = (await this.read()).level
    return this.setVolume(current + clampVolume(Math.abs(Math.trunc(delta))) * Math.sign(delta))
  }

  async mute(): Promise<VolumeState> {
    await this.exec('pactl', ['set-sink-mute', SINK, '1'], C_LOCALE)
    return this.read()
  }
}
