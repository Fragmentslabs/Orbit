import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { MacAppCatalog, parseVolumeReading } from './macos'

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
