import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SdEngineInstaller } from './engine-installer'
import type { EngineManifest } from './engine-manifest'

const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })))

const sha = (text: string) => crypto.createHash('sha256').update(text).digest('hex')
const BODY: Record<string, string> = { 'https://x/sd-server': 'SERVER', 'https://x/sd-cli': 'CLI' }
const fetchImpl = (async (url: string) => new Response(BODY[url] ?? 'x', { status: BODY[url] ? 200 : 404 })) as unknown as typeof fetch

function manifest(tamper = false): EngineManifest {
  return {
    version: 't',
    platforms: {
      'darwin-arm64': [
        { name: 'sd-server', url: 'https://x/sd-server', bytes: 6, sha256: sha('SERVER') },
        { name: 'sd-cli', url: 'https://x/sd-cli', bytes: 3, sha256: tamper ? sha('other') : sha('CLI') },
      ],
    },
  }
}

function make(m: EngineManifest, platform: NodeJS.Platform = 'darwin', arch = 'arm64') {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-installer-'))
  dirs.push(dataDir)
  return { dataDir, installer: new SdEngineInstaller({ manifest: m, dataDir, platform, arch, isAvailable: () => false, fetchImpl }) }
}

describe('SdEngineInstaller', () => {
  it('downloads and verifies the pinned files into <dataDir>/bin and makes them executable', async () => {
    const { installer, dataDir } = make(manifest())
    expect(installer.totalBytes).toBe(9)
    expect((await installer.state()).installed).toBe(false)
    const seen: number[] = []
    await installer.install((b) => seen.push(b), new AbortController().signal)
    expect(seen.at(-1)).toBe(9)
    expect(fs.readFileSync(path.join(dataDir, 'bin', 'sd-server'), 'utf8')).toBe('SERVER')
    expect(fs.statSync(path.join(dataDir, 'bin', 'sd-cli')).mode & 0o111).not.toBe(0)
    expect((await installer.state()).installed).toBe(true)
  })

  it('refuses a file whose sha256 does not match', async () => {
    const { installer } = make(manifest(true))
    await expect(installer.install(() => undefined, new AbortController().signal)).rejects.toMatchObject({ code: 'download-failed' })
  })

  it('reports engine-unavailable when nothing is published for the platform', async () => {
    const { installer } = make(manifest(), 'linux', 'arm64')
    await expect(installer.install(() => undefined, new AbortController().signal)).rejects.toMatchObject({ code: 'engine-unavailable' })
  })

  it('does nothing when the binaries are available from elsewhere', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-installer-'))
    dirs.push(dataDir)
    const installer = new SdEngineInstaller({ manifest: manifest(), dataDir, platform: 'darwin', arch: 'arm64', isAvailable: () => true, fetchImpl })
    expect(installer.totalBytes).toBe(0)
    await installer.install(() => undefined, new AbortController().signal)
    expect(fs.existsSync(path.join(dataDir, 'bin'))).toBe(false)
  })
})
