import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppIndex } from '../domain/open-app'
import { describeSystemActionsConformance } from '../testing/system-actions-conformance'
import type { Exec } from './exec'
import { LinuxAppCatalog, LinuxSystemActions, linuxAppRoots, localeKeys, parseDesktopEntry, parsePactlMute, parsePactlVolume } from './linux'

type Call = { file: string; args: readonly string[]; env?: Record<string, string> }

/** A fake Linux desktop: a PulseAudio sink and a set of MPRIS players with their state. */
function fakeLinux(options: { players?: Record<string, 'Playing' | 'Paused'>; playerctlMissing?: boolean; gtkLaunchMissing?: boolean } = {}) {
  const calls: Call[] = []
  let transport = 0
  let level = 50
  let muted = false
  const players = options.players ?? {}
  const exec: Exec = async (file, args, opts) => {
    calls.push({ file, args, env: opts?.env })
    if (file === 'playerctl') {
      if (options.playerctlMissing) throw Object.assign(new Error('not found'), { code: 'ENOENT' })
      if (args[0] === '--list-all') return { stdout: Object.keys(players).join('\n') + '\n' }
      if (args[0] === '--player' && args[2] === 'status') return { stdout: `${players[args[1]]}\n` }
      if (args[0] === '--player' && ['play', 'pause', 'next', 'previous'].includes(args[2])) {
        transport++
        return { stdout: '' }
      }
      throw new Error('bad playerctl call')
    }
    if (file === 'pactl') {
      if (args[0] === 'set-sink-volume') level = Number(/^(\d+)%$/.exec(args[2])?.[1])
      if (args[0] === 'set-sink-mute') muted = args[2] === '1'
      if (args[0] === 'get-sink-volume') return { stdout: `Volume: front-left: ${level * 655} /  ${level}% / -10.00 dB,   front-right: ${level * 655} /  ${level}% / -10.00 dB\n` }
      if (args[0] === 'get-sink-mute') return { stdout: `Mute: ${muted ? 'yes' : 'no'}\n` }
      return { stdout: '' }
    }
    if (file === 'gtk-launch' && options.gtkLaunchMissing) throw Object.assign(new Error('not found'), { code: 'ENOENT' })
    return { stdout: '' }
  }
  return { calls, actions: new LinuxSystemActions(exec), transport: () => transport }
}

describeSystemActionsConformance('Linux (fake system)', ({ player }) => {
  const fake = fakeLinux({ players: player ? { spotify: 'Playing' } : {} })
  return { actions: fake.actions, started: () => fake.calls, transportSent: fake.transport, allowedExecutables: ['gtk-launch', 'gio', 'xdg-open', 'playerctl', 'pactl'] }
})

const ENTRY = `[Desktop Entry]
Type=Application
Name=Web Browser Pro
Name[pt_BR]=Navegador Pro
GenericName=Web Browser
Exec=browser %U
Name[fr]=Navigateur

[Desktop Action new-window]
Name=New Window
`

describe('parseDesktopEntry', () => {
  it('reads the localized name, the generic name and keeps the unlocalized one as an alias', () => {
    expect(parseDesktopEntry(ENTRY, ['pt_BR', 'pt'])).toEqual({ name: 'Navegador Pro', genericName: 'Web Browser', defaultName: 'Web Browser Pro' })
    expect(parseDesktopEntry(ENTRY, [])).toEqual({ name: 'Web Browser Pro', genericName: 'Web Browser', defaultName: null })
  })

  it.each([
    ['a link', '[Desktop Entry]\nType=Link\nName=X\n'],
    ['a hidden entry', '[Desktop Entry]\nType=Application\nName=X\nNoDisplay=true\n'],
    ['a deleted entry', '[Desktop Entry]\nType=Application\nName=X\nHidden=true\n'],
    ['no name', '[Desktop Entry]\nType=Application\n'],
    ['only an action group', '[Desktop Action a]\nType=Application\nName=X\n'],
  ])('skips %s', (_label, text) => {
    expect(parseDesktopEntry(text)).toBeNull()
  })

  it('derives locale keys from LANG', () => {
    expect(localeKeys('pt_BR.UTF-8')).toEqual(['pt_BR', 'pt'])
    expect(localeKeys('en')).toEqual(['en'])
    expect(localeKeys('C')).toEqual([])
    expect(localeKeys(undefined)).toEqual([])
  })
})

describe('LinuxAppCatalog', () => {
  it('lists applications from every root once, user entries first, with generic names as aliases', async () => {
    const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'orbit-desktop-'))
    try {
      const user = path.join(base, 'user')
      const system = path.join(base, 'system')
      await fsp.mkdir(user)
      await fsp.mkdir(system)
      await fsp.writeFile(path.join(user, 'firefox.desktop'), '[Desktop Entry]\nType=Application\nName=Firefox (mine)\nGenericName=Web Browser\n')
      await fsp.writeFile(path.join(system, 'firefox.desktop'), '[Desktop Entry]\nType=Application\nName=Firefox\n')
      await fsp.writeFile(path.join(system, 'org.gnome.Calculator.desktop'), '[Desktop Entry]\nType=Application\nName=Calculator\nName[pt_BR]=Calculadora\nGenericName=Calculator\n')
      await fsp.writeFile(path.join(system, 'hidden.desktop'), '[Desktop Entry]\nType=Application\nName=Hidden\nNoDisplay=true\n')
      await fsp.writeFile(path.join(system, 'bad id.desktop'), '[Desktop Entry]\nType=Application\nName=Bad\n')
      await fsp.writeFile(path.join(system, 'readme.txt'), 'x')
      const apps = await new LinuxAppCatalog([user, system, path.join(base, 'missing')], 'pt_BR.UTF-8').list()
      expect(apps.map((a) => a.name).sort()).toEqual(['Calculadora', 'Firefox (mine)'])
      const calc = apps.find((a) => a.bundleId === 'org.gnome.Calculator')
      expect(calc?.aliases).toEqual(['Calculator', 'Calculator'])
      const index = new AppIndex(apps)
      expect(index.match('web browser').kind).toBe('match')
      expect(index.match('calculator')).toMatchObject({ kind: 'match', app: { bundleId: 'org.gnome.Calculator' } })
    } finally {
      await fsp.rm(base, { recursive: true, force: true })
    }
  })

  it('knows the usual places for desktop entries', () => {
    const roots = linuxAppRoots('/home/a', {})
    expect(roots[0]).toBe('/home/a/.local/share/applications')
    expect(roots).toContain('/usr/share/applications')
    expect(roots).toContain('/var/lib/flatpak/exports/share/applications')
  })
})

describe('LinuxSystemActions', () => {
  it('launches by desktop id, and falls back to gio when gtk-launch is missing', async () => {
    const app = { name: 'Calc', bundleId: 'org.gnome.Calculator', path: '/usr/share/applications/org.gnome.Calculator.desktop' }
    const a = fakeLinux()
    await a.actions.openApp(app)
    expect(a.calls).toEqual([{ file: 'gtk-launch', args: ['org.gnome.Calculator'], env: undefined }])
    const b = fakeLinux({ gtkLaunchMissing: true })
    await b.actions.openApp(app)
    expect(b.calls.map((c) => c.file)).toEqual(['gtk-launch', 'gio'])
    expect(b.calls[1].args).toEqual(['launch', app.path])
  })

  it('refuses a target that is not a desktop entry', async () => {
    const { calls, actions } = fakeLinux({ gtkLaunchMissing: true })
    await expect(actions.openApp({ name: 'x', bundleId: 'a b', path: '/bin/sh' })).rejects.toThrow()
    expect(calls.every((c) => c.file !== 'gio')).toBe(true)
  })

  it('picks the one player, or the playing one of several, and refuses when it cannot tell', async () => {
    const one = fakeLinux({ players: { 'spotify.instance123': 'Paused' } })
    expect(await one.actions.controlMedia('play')).toEqual({ player: 'spotify' })
    const two = fakeLinux({ players: { vlc: 'Paused', mpv: 'Playing' } })
    expect(await two.actions.controlMedia('pause')).toEqual({ player: 'mpv' })
    expect(two.calls.at(-1)?.args).toEqual(['--player', 'mpv', 'pause'])
    const idle = fakeLinux({ players: { vlc: 'Paused', mpv: 'Paused' } })
    expect(await idle.actions.controlMedia('play')).toBeNull()
    expect(idle.transport()).toBe(0)
    const missing = fakeLinux({ playerctlMissing: true })
    expect(await missing.actions.controlMedia('play')).toBeNull()
  })

  it('reads pactl in the C locale and moves the volume relative to what it read', async () => {
    const fake = fakeLinux()
    expect(await fake.actions.setVolume(40)).toEqual({ level: 40, muted: false })
    expect(await fake.actions.changeVolume(-10)).toEqual({ level: 30, muted: false })
    expect(await fake.actions.changeVolume(90)).toEqual({ level: 100, muted: false })
    expect(await fake.actions.mute()).toMatchObject({ muted: true })
    expect(fake.calls.filter((c) => c.file === 'pactl').every((c) => c.env?.LC_ALL === 'C')).toBe(true)
  })

  it('parses pactl output', () => {
    expect(parsePactlVolume('Volume: front-left: 27525 /  42% / -22.27 dB,   front-right: 27525 /  42% / -22.27 dB')).toBe(42)
    expect(parsePactlVolume('nothing')).toBeNull()
    expect(parsePactlMute('Mute: yes')).toBe(true)
    expect(parsePactlMute('Mute: no')).toBe(false)
  })
})
