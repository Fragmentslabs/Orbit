import fsp from 'node:fs/promises'
import path from 'node:path'
import { clampVolume } from '../domain/volume'
import type { MediaAction } from '../domain/media'
import type { InstalledApp } from '../domain/open-app'
import type { AppCatalog, MediaResult, SystemActions, VolumeState } from '../ports/system-actions'
import { assertHttpUrl, defaultExec, type Exec } from './exec'
import { parseVolumeReading } from './volume-reading'

/*
 * Windows adapters. NOT TESTED ON A REAL WINDOWS MACHINE: they are written against Microsoft's
 * documented APIs and exercised only through a fake system (windows.test.ts). Every process is started
 * with an argument vector; PowerShell scripts are fixed text sent with -EncodedCommand (no quoting
 * problems), and the only variable parts are an action from a closed set and an integer.
 */

const POWERSHELL = 'powershell.exe'
const PS_FLAGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand'] as const

/** PowerShell wants the script as base64 of UTF-16LE. */
export function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64')
}

function powershell(exec: Exec, script: string): Promise<{ stdout: string }> {
  return exec(POWERSHELL, [...PS_FLAGS, encodePowerShell(script)])
}

/** Start Menu folders, machine-wide first. */
export function windowsStartMenuRoots(env: Record<string, string | undefined> = process.env): string[] {
  const roots: string[] = []
  if (env.ProgramData) roots.push(path.join(env.ProgramData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'))
  if (env.APPDATA) roots.push(path.join(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs'))
  return roots
}

/** Shortcut names that are not the program itself. */
const NOT_A_PROGRAM = /\b(uninstall|desinstalar|desinstala|remover|readme|leia-me|leia me|documentation|documentacao|documenta[cç][aã]o|release notes|license|licen[cç]a|website|web site|support|suporte|help|ajuda)\b/i
/** `Package.Family_publisher!AppId`, what Get-StartApps reports for a packaged app. */
const AUMID = /^[A-Za-z0-9.\-_]+![A-Za-z0-9.\-_]+$/
const APPS_FOLDER = 'shell:AppsFolder\\'

/**
 * Installed programs of the Start menu: classic ones from the `.lnk` files, packaged (AppX/MSIX) ones
 * from `Get-StartApps`. The `bundleId` of a shortcut is its display name and the one of a packaged app is
 * its AUMID, because that is what `computer/safety.ts` matches against its Windows denylist
 * (executable names and package families).
 */
export class WindowsAppCatalog implements AppCatalog {
  constructor(
    private readonly roots: readonly string[] = windowsStartMenuRoots(),
    private readonly exec: Exec = defaultExec,
  ) {}

  async list(): Promise<InstalledApp[]> {
    const byName = new Map<string, InstalledApp>()
    for (const root of this.roots) {
      for (const file of await walk(root, 3)) {
        if (!file.toLowerCase().endsWith('.lnk')) continue
        const name = path.basename(file, path.extname(file))
        if (!name || NOT_A_PROGRAM.test(name)) continue
        const key = name.toLowerCase()
        if (!byName.has(key)) byName.set(key, { name, bundleId: name, path: file })
      }
    }
    for (const app of await this.packagedApps()) {
      const key = app.name.toLowerCase()
      if (!byName.has(key)) byName.set(key, app)
    }
    return [...byName.values()]
  }

  private async packagedApps(): Promise<InstalledApp[]> {
    try {
      const { stdout } = await powershell(this.exec, 'Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress')
      return parseStartApps(stdout)
    } catch {
      return []
    }
  }
}

/** `Get-StartApps | ConvertTo-Json` gives an array, or a bare object when there is exactly one app. */
export function parseStartApps(json: string): InstalledApp[] {
  let data: unknown
  try {
    data = JSON.parse(json.trim() || '[]')
  } catch {
    return []
  }
  const rows = Array.isArray(data) ? data : [data]
  const apps: InstalledApp[] = []
  for (const row of rows) {
    const name = typeof row?.Name === 'string' ? row.Name.trim() : ''
    const id = typeof row?.AppID === 'string' ? row.AppID.trim() : ''
    // Classic entries have a path or a GUID as AppID: the .lnk scan already covers them.
    if (!name || !AUMID.test(id) || NOT_A_PROGRAM.test(name)) continue
    apps.push({ name, bundleId: id, path: `${APPS_FOLDER}${id}` })
  }
  return apps
}

async function walk(dir: string, depth: number): Promise<string[]> {
  let entries
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const files: string[] = []
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (depth > 0) files.push(...(await walk(full, depth - 1)))
    } else files.push(full)
  }
  return files
}

/** C# behind the volume script: the default render endpoint through Core Audio (IAudioEndpointVolume). */
const AUDIO_SOURCE = `
using System;
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int RegisterControlChangeNotify(IntPtr n);
  int UnregisterControlChangeNotify(IntPtr n);
  int GetChannelCount(out uint c);
  int SetMasterVolumeLevel(float l, ref Guid ctx);
  int SetMasterVolumeLevelScalar(float l, ref Guid ctx);
  int GetMasterVolumeLevel(out float l);
  int GetMasterVolumeLevelScalar(out float l);
  int SetChannelVolumeLevel(uint c, float l, ref Guid ctx);
  int SetChannelVolumeLevelScalar(uint c, float l, ref Guid ctx);
  int GetChannelVolumeLevel(uint c, out float l);
  int GetChannelVolumeLevelScalar(uint c, out float l);
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool m, ref Guid ctx);
  int GetMute([MarshalAs(UnmanagedType.Bool)] out bool m);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid id, uint ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int EnumAudioEndpoints(int f, int s, out IntPtr d); int GetDefaultAudioEndpoint(int f, int r, out IMMDevice d); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorComObject {}
public static class OrbitAudio {
  public static string Run(string action, int value) {
    var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorComObject();
    IMMDevice device; enumerator.GetDefaultAudioEndpoint(0, 1, out device);
    var iid = typeof(IAudioEndpointVolume).GUID; object o; device.Activate(ref iid, 23, IntPtr.Zero, out o);
    var volume = (IAudioEndpointVolume)o; var none = Guid.Empty; float scalar;
    volume.GetMasterVolumeLevelScalar(out scalar);
    int level = (int)Math.Round(scalar * 100);
    if (action == "set") level = value; else if (action == "change") level += value;
    if (level < 0) level = 0; if (level > 100) level = 100;
    if (action == "mute") volume.SetMute(true, ref none);
    else { volume.SetMasterVolumeLevelScalar(level / 100f, ref none); if (level > 0) volume.SetMute(false, ref none); }
    bool muted; volume.GetMute(out muted); volume.GetMasterVolumeLevelScalar(out scalar);
    return ((int)Math.Round(scalar * 100)) + "," + muted.ToString().ToLower();
  }
}
`

export type WindowsVolumeAction = 'set' | 'change' | 'mute'

/** The whole volume script: the C# source plus one call whose arguments are a fixed word and an integer. */
export function windowsVolumeScript(action: WindowsVolumeAction, value: number): string {
  const n = Math.trunc(value)
  if (!Number.isFinite(n) || n < -100 || n > 100) throw new Error('volume value out of range')
  if (!['set', 'change', 'mute'].includes(action)) throw new Error('unknown volume action')
  return `Add-Type -TypeDefinition @'${AUDIO_SOURCE}\n'@\n[OrbitAudio]::Run('${action}', ${n})`
}

const MEDIA_CALL: Record<MediaAction, string> = {
  play: 'TryPlayAsync',
  pause: 'TryPauseAsync',
  next: 'TrySkipNextAsync',
  previous: 'TrySkipPreviousAsync',
}

/**
 * Transport commands through the system media session (GlobalSystemMediaTransportControls), the same
 * thing the volume flyout controls: explicit play and pause (no toggle key guessing), and it reaches
 * browsers and desktop players alike. Prints the player's AppUserModelId, or `none`.
 */
export function windowsMediaScript(action: MediaAction): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
    "$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]",
    'function Await($op, $type) { $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }',
    '[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]',
    '$manager = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])',
    '$session = $manager.GetCurrentSession()',
    "if ($null -eq $session) { 'none'; exit }",
    `$done = Await ($session.${MEDIA_CALL[action]}()) ([bool])`,
    "if ($done) { $session.SourceAppUserModelId } else { 'none' }",
  ].join('\n')
}

/** "Spotify.exe", "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify" -> "Spotify" / "SpotifyAB.SpotifyMusic". */
export function playerLabel(appUserModelId: string): string {
  return appUserModelId.split('!')[0].split('_')[0].replace(/\.exe$/i, '') || appUserModelId
}

export class WindowsSystemActions implements SystemActions {
  constructor(private readonly exec: Exec = defaultExec) {}

  async openApp(app: InstalledApp): Promise<void> {
    const target = app.path
    const packaged = target.startsWith(APPS_FOLDER) && AUMID.test(target.slice(APPS_FOLDER.length))
    const shortcut = /^[A-Za-z]:\\[^"<>|*?\r\n]+\.lnk$/i.test(target)
    if (!packaged && !shortcut) throw new Error('not an application target')
    try {
      await this.exec('explorer.exe', [target])
    } catch (err) {
      // explorer.exe reports 1 even when it launched the target.
      if ((err as { code?: unknown }).code !== 1) throw err
    }
  }

  async openUrl(url: string): Promise<void> {
    assertHttpUrl(url)
    await this.exec('rundll32.exe', ['url.dll,FileProtocolHandler', url])
  }

  async controlMedia(action: MediaAction): Promise<MediaResult | null> {
    const { stdout } = await powershell(this.exec, windowsMediaScript(action))
    const id = stdout.trim().split(/\r?\n/).pop()?.trim() ?? ''
    return !id || id === 'none' ? null : { player: playerLabel(id) }
  }

  async setVolume(level: number): Promise<VolumeState> {
    return parseVolumeReading((await powershell(this.exec, windowsVolumeScript('set', clampVolume(level)))).stdout)
  }

  async changeVolume(delta: number): Promise<VolumeState> {
    const step = clampVolume(Math.abs(Math.trunc(delta))) * Math.sign(delta)
    return parseVolumeReading((await powershell(this.exec, windowsVolumeScript('change', step))).stdout)
  }

  async mute(): Promise<VolumeState> {
    return parseVolumeReading((await powershell(this.exec, windowsVolumeScript('mute', 0))).stdout)
  }
}
