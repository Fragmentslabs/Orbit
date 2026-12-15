import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppIndex } from '../domain/open-app'
import { describeSystemActionsConformance } from '../testing/system-actions-conformance'
import type { Exec } from './exec'
import { WindowsAppCatalog, WindowsSystemActions, parseStartApps, playerLabel, windowsMediaScript, windowsStartMenuRoots, windowsVolumeScript } from './windows'
import { isDeniedApp } from '../../../computer/safety'

type Call = { file: string; args: readonly string[] }

const decode = (encoded: string) => Buffer.from(encoded, 'base64').toString('utf16le')

/** A fake Windows: PowerShell is emulated just far enough to answer the fixed scripts. */
function fakeWindows(options: { player?: string | null; startApps?: string; explorerCode?: number } = {}) {
  const calls: Call[] = []
  let transport = 0
  let level = 50
  let muted = false
  const exec: Exec = async (file, args) => {
    calls.push({ file, args })
    if (file === 'powershell.exe') {
      expect(args.slice(0, 4)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand'])
      const script = decode(String(args[4]))
      if (script.includes('Get-StartApps')) return { stdout: options.startApps ?? '[]' }
      if (script.includes('GlobalSystemMediaTransportControls')) {
        if (!options.player) return { stdout: 'none\r\n' }
        transport++
        return { stdout: `${options.player}.exe\r\n` }
      }
      const run = /\[OrbitAudio\]::Run\('(set|change|mute)', (-?\d+)\)/.exec(script)
      if (run) {
        const value = Number(run[2])
        if (run[1] === 'set') level = value
        if (run[1] === 'change') level = Math.min(100, Math.max(0, level + value))
        if (run[1] === 'mute') muted = true
        else {
          level = Math.min(100, Math.max(0, level))
          if (level > 0) muted = false
        }
        return { stdout: `${level},${muted}\r\n` }
      }
      throw new Error(`unexpected script: ${script.slice(0, 60)}`)
    }
    if (file === 'explorer.exe' && options.explorerCode) throw Object.assign(new Error('exit'), { code: options.explorerCode })
    return { stdout: '' }
  }
  return { calls, exec, actions: new WindowsSystemActions(exec), transport: () => transport }
}

describeSystemActionsConformance('Windows (fake system)', ({ player }) => {
  const fake = fakeWindows({ player })
  return { actions: fake.actions, started: () => fake.calls, transportSent: fake.transport, allowedExecutables: ['powershell.exe', 'explorer.exe', 'rundll32.exe'] }
})

describe('WindowsAppCatalog', () => {
  it('lists Start menu shortcuts and packaged apps, without uninstallers or duplicates', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'orbit-startmenu-'))
    try {
      await fsp.mkdir(path.join(root, 'Figma'), { recursive: true })
      await fsp.writeFile(path.join(root, 'Figma', 'Figma.lnk'), '')
      await fsp.writeFile(path.join(root, 'Figma', 'Uninstall Figma.lnk'), '')
      await fsp.writeFile(path.join(root, 'Notepad++.lnk'), '')
      await fsp.writeFile(path.join(root, 'notes.txt'), '')
      const startApps = JSON.stringify([
        { Name: 'Calculator', AppID: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' },
        { Name: 'Figma', AppID: 'Figma.Figma_abc!App' }, // duplicate of the shortcut
        { Name: 'Legacy tool', AppID: '{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}\\tool\\tool.exe' }, // classic: the .lnk scan covers it
        { Name: 'Evil', AppID: 'x" ; calc ; "' },
      ])
      const apps = await new WindowsAppCatalog([root, path.join(root, 'missing')], fakeWindows({ startApps }).exec).list()
      expect(apps.map((a) => a.name).sort()).toEqual(['Calculator', 'Figma', 'Notepad++'])
      const calc = apps.find((a) => a.name === 'Calculator')
      expect(calc).toMatchObject({ bundleId: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App', path: 'shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' })
      expect(apps.find((a) => a.name === 'Figma')?.path.endsWith('Figma.lnk')).toBe(true)
    } finally {
      await fsp.rm(root, { recursive: true, force: true })
    }
  })

  it('still lists the shortcuts when PowerShell fails', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'orbit-startmenu-'))
    try {
      await fsp.writeFile(path.join(root, 'Paint.lnk'), '')
      const broken: Exec = async () => {
        throw new Error('no powershell')
      }
      expect((await new WindowsAppCatalog([root], broken).list()).map((a) => a.name)).toEqual(['Paint'])
    } finally {
      await fsp.rm(root, { recursive: true, force: true })
    }
  })

  it('feeds the hard denylist: password managers and Windows Security are recognised by the ids it reports', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'orbit-startmenu-'))
    try {
      await fsp.writeFile(path.join(root, 'Enpass.lnk'), '')
      await fsp.writeFile(path.join(root, 'Paint.lnk'), '')
      const startApps = JSON.stringify([{ Name: 'Windows Security', AppID: 'Microsoft.SecHealthUI_8wekyb3d8bbwe!SecHealthUI' }])
      const apps = await new WindowsAppCatalog([root], fakeWindows({ startApps }).exec).list()
      const denied = apps.filter((a) => isDeniedApp(a)).map((a) => a.name).sort()
      expect(denied).toEqual(['Enpass', 'Windows Security'])
    } finally {
      await fsp.rm(root, { recursive: true, force: true })
    }
  })

  it('reads the Start menu folders from the environment', () => {
    expect(windowsStartMenuRoots({ ProgramData: 'C:\\ProgramData', APPDATA: 'C:\\Users\\a\\AppData\\Roaming' })).toHaveLength(2)
    expect(windowsStartMenuRoots({})).toEqual([])
  })
})

describe('parseStartApps', () => {
  it('accepts a bare object (one app) and rejects garbage', () => {
    expect(parseStartApps('{"Name":"Calculator","AppID":"Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"}')).toHaveLength(1)
    expect(parseStartApps('not json')).toEqual([])
    expect(parseStartApps('')).toEqual([])
  })
})

describe('WindowsSystemActions', () => {
  it('opens a shortcut or a packaged app through explorer.exe with one argument', async () => {
    const { calls, actions } = fakeWindows()
    await actions.openApp({ name: 'Paint', bundleId: 'Paint', path: 'C:\\ProgramData\\Start Menu\\Programs\\Paint.lnk' })
    await actions.openApp({ name: 'Calc', bundleId: null, path: 'shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' })
    expect(calls).toEqual([
      { file: 'explorer.exe', args: ['C:\\ProgramData\\Start Menu\\Programs\\Paint.lnk'] },
      { file: 'explorer.exe', args: ['shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App'] },
    ])
  })

  it.each(['calc.exe', 'C:\\Windows\\System32\\cmd.exe', 'shell:AppsFolder\\x" & calc', 'https://example.com', '\\\\server\\share\\a.lnk'])('refuses the target %s', async (target) => {
    const { calls, actions } = fakeWindows()
    await expect(actions.openApp({ name: 'x', bundleId: null, path: target })).rejects.toThrow()
    expect(calls).toEqual([])
  })

  it('treats the exit code 1 of explorer.exe as launched, any other as a failure', async () => {
    const target = { name: 'Paint', bundleId: null, path: 'C:\\a\\Paint.lnk' }
    await expect(fakeWindows({ explorerCode: 1 }).actions.openApp(target)).resolves.toBeUndefined()
    await expect(fakeWindows({ explorerCode: 2 }).actions.openApp(target)).rejects.toThrow()
  })

  it('opens an address with rundll32 and the address as its own argument', async () => {
    const { calls, actions } = fakeWindows()
    await actions.openUrl('https://example.com/')
    expect(calls).toEqual([{ file: 'rundll32.exe', args: ['url.dll,FileProtocolHandler', 'https://example.com/'] }])
  })
})

describe('the PowerShell scripts', () => {
  it('only ever carry a closed action and an integer', () => {
    expect(windowsVolumeScript('set', 40)).toContain("[OrbitAudio]::Run('set', 40)")
    expect(windowsVolumeScript('change', -10)).toContain("Run('change', -10)")
    expect(() => windowsVolumeScript('set', 140)).toThrow()
    expect(() => windowsVolumeScript('set', Number.NaN)).toThrow()
    expect(() => windowsVolumeScript("set'); calc; ('" as never, 1)).toThrow()
    for (const action of ['play', 'pause', 'next', 'previous'] as const) expect(windowsMediaScript(action)).toMatch(/Try(Play|Pause|SkipNext|SkipPrevious)Async/)
  })

  it('names the player from its app user model id', () => {
    expect(playerLabel('Spotify.exe')).toBe('Spotify')
    expect(playerLabel('SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify')).toBe('SpotifyAB.SpotifyMusic')
    expect(playerLabel('chrome.exe')).toBe('chrome')
  })
})

describe('Windows app names reach the open-application matcher', () => {
  it('matches a packaged app by name', async () => {
    const startApps = JSON.stringify([{ Name: 'Calculator', AppID: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' }])
    const apps = await new WindowsAppCatalog([], fakeWindows({ startApps }).exec).list()
    expect(new AppIndex(apps).match('calculator').kind).toBe('match')
  })
})
