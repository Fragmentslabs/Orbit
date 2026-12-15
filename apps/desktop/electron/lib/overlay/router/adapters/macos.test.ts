import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAC_TRANSPORT, MacAppCatalog, MacSystemActions, parseVolumeReading } from './macos'
import type { Exec } from './exec'
import { describeSystemActionsConformance } from '../testing/system-actions-conformance'

describe('parseVolumeReading', () => {
  it('reads level and mute, tolerating the space AppleScript puts after the comma', () => {
    expect(parseVolumeReading('40,true\n')).toEqual({ level: 40, muted: true })
    expect(parseVolumeReading('40, false')).toEqual({ level: 40, muted: false })
    expect(parseVolumeReading('nonsense')).toEqual({ level: 0, muted: false })
  })
})

describe('MacAppCatalog', () => {
  it('lists .app bundles one folder deep and ignores everything else', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'orbit-apps-'))
    try {
      await fsp.mkdir(path.join(root, 'Figma.app'))
      await fsp.mkdir(path.join(root, 'Utilities', 'Terminal.app'), { recursive: true })
      await fsp.mkdir(path.join(root, '.hidden', 'Secret.app'), { recursive: true })
      await fsp.writeFile(path.join(root, 'readme.txt'), 'x')
      const apps = await new MacAppCatalog([root, path.join(root, 'missing')]).list()
      expect(apps.map((a) => a.name).sort()).toEqual(['Figma', 'Terminal'])
      expect(apps.every((a) => a.path.startsWith(root))).toBe(true)
    } finally {
      await fsp.rm(root, { recursive: true, force: true })
    }
  })
})

type Call = { file: string; args: readonly string[] }

/** A fake macOS: which player processes run, which is playing, and every process started. */
function fakeMac(options: { running?: string[]; playing?: string[] } = {}) {
  const calls: Call[] = []
  const exec: Exec = async (file, args) => {
    calls.push({ file, args })
    if (file === 'pgrep') {
      if (options.running?.includes(args[1])) return { stdout: '123\n' }
      throw Object.assign(new Error('no match'), { code: 1 })
    }
    if (file === 'osascript') {
      const script = String(args[1])
      const match = /^tell application "(\w+)" to return \(player state as text\)$/.exec(script)
      if (match) return { stdout: options.playing?.includes(match[1]) ? 'playing\n' : 'paused\n' }
      return { stdout: '40,false\n' }
    }
    return { stdout: '' }
  }
  return { calls, actions: new MacSystemActions(exec) }
}

describe('MacSystemActions.openUrl', () => {
  it('hands the address to `open` as one argument, never inside a script or a shell string', async () => {
    const { calls, actions } = fakeMac()
    await actions.openUrl('https://example.com/a?b=1&c=2;rm')
    expect(calls).toEqual([{ file: 'open', args: ['https://example.com/a?b=1&c=2;rm'] }])
  })

  it.each(['file:///etc/passwd', 'javascript:alert(1)', 'x-apple.systempreferences:', '-a Calculator'])('refuses %s', async (url) => {
    const { calls, actions } = fakeMac()
    await expect(actions.openUrl(url)).rejects.toThrow()
    expect(calls).toEqual([])
  })
})

describe('MacSystemActions.controlMedia', () => {
  it.each([
    ['play', 'play'],
    ['pause', 'pause'],
    ['next', 'next track'],
    ['previous', 'previous track'],
  ] as const)('sends %s to the only running player with one fixed script', async (action, verb) => {
    const { calls, actions } = fakeMac({ running: ['Music'] })
    expect(await actions.controlMedia(action)).toEqual({ player: 'Music' })
    expect(calls.at(-1)).toEqual({ file: 'osascript', args: ['-e', `tell application "Music" to ${verb}`] })
    expect(MAC_TRANSPORT[action]).toBe(verb)
  })

  it('does nothing when no known player runs (and never launches one)', async () => {
    const { calls, actions } = fakeMac()
    expect(await actions.controlMedia('pause')).toBeNull()
    expect(calls.every((c) => c.file === 'pgrep')).toBe(true)
  })

  it('picks the playing one of two running players, and refuses when it cannot tell', async () => {
    const both = fakeMac({ running: ['Spotify', 'Music'], playing: ['Spotify'] })
    expect(await both.actions.controlMedia('next')).toEqual({ player: 'Spotify' })
    const idle = fakeMac({ running: ['Spotify', 'Music'] })
    expect(await idle.actions.controlMedia('play')).toBeNull()
    expect(idle.calls.some((c) => c.args.join(' ').includes('to play'))).toBe(false)
    const contested = fakeMac({ running: ['Spotify', 'Music'], playing: ['Spotify', 'Music'] })
    expect(await contested.actions.controlMedia('pause')).toBeNull()
  })
})

describeSystemActionsConformance('macOS (fake system)', ({ player }) => {
  const calls: Call[] = []
  let transport = 0
  let level = 50
  let muted = false
  const exec: Exec = async (file, args) => {
    calls.push({ file, args })
    if (file === 'pgrep') {
      if (player && args[1] === player) return { stdout: '1\n' }
      throw Object.assign(new Error('no match'), { code: 1 })
    }
    if (file === 'osascript') {
      const script = String(args[1])
      if (/^tell application "\w+" to (play|pause|next track|previous track)$/.test(script)) {
        transport++
        return { stdout: '' }
      }
      const set = /set volume output volume (\d+)/.exec(script)
      if (set) {
        level = Number(set[1])
        if (/without output muted/.test(script)) muted = false
      }
      if (/set volume with output muted/.test(script)) muted = true
      const change = /\+ \((-?\d+)\)/.exec(script)
      if (change) {
        level = Math.min(100, Math.max(0, level + Number(change[1])))
        if (level > 0) muted = false
      }
      return { stdout: `${level},${muted}\n` }
    }
    return { stdout: '' }
  }
  return { actions: new MacSystemActions(exec), started: () => calls, transportSent: () => transport, allowedExecutables: ['open', 'osascript', 'pgrep', 'mdls'] }
})
