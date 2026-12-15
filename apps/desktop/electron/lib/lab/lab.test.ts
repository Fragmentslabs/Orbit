import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { licenseNeedsAcceptance } from '@shared/lab'
import { LicenseLedger } from './license-ledger'
import { LabSettingsStore } from './settings'
import { binaryCandidates } from './binary-locations'

let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lab-'))
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('LabSettingsStore', () => {
  it('starts with images on, voice and sounds off ', async () => {
    const settings = await new LabSettingsStore(path.join(dir, 's.json')).get()
    expect(settings).toEqual({ activated: { image: true, voice: false, sounds: false } })
  })

  it('persists activation across instances', async () => {
    const file = path.join(dir, 's.json')
    const first = new LabSettingsStore(file)
    await first.setActivated('voice', true)
    const second = await new LabSettingsStore(file).get()
    expect(second).toEqual({ activated: { image: true, voice: true, sounds: false } })
  })

  it('ignores a corrupted file', async () => {
    const file = path.join(dir, 's.json')
    await fs.writeFile(file, '{not json')
    expect(await new LabSettingsStore(file).get()).toEqual({ activated: { image: true, voice: false, sounds: false } })
  })

  it('loads an old file that still has the removed hidden field, ignoring it', async () => {
    const file = path.join(dir, 's.json')
    await fs.writeFile(file, JSON.stringify({ hidden: true, activated: { image: true, voice: true } }))
    expect(await new LabSettingsStore(file).get()).toEqual({ activated: { image: true, voice: true, sounds: false } })
  })
})

describe('LicenseLedger', () => {
  it('remembers an acceptance for that exact licence only', async () => {
    const ledger = new LicenseLedger(path.join(dir, 'l.json'))
    expect(await ledger.isAccepted('m', 'cc-by-nc')).toBe(false)
    await ledger.accept('m', 'cc-by-nc', 5)
    expect(await ledger.isAccepted('m', 'cc-by-nc')).toBe(true)
    expect(await ledger.isAccepted('m', 'apache-2.0')).toBe(false)
    expect(await ledger.list()).toEqual([{ modelId: 'm', license: 'cc-by-nc', acceptedAt: 5 }])
  })
})

describe('licenseNeedsAcceptance', () => {
  it('asks for everything that is not plainly commercial-safe', () => {
    expect(licenseNeedsAcceptance({ name: 'apache-2.0', commercialUse: true })).toBe(false)
    expect(licenseNeedsAcceptance({ name: 'cc-by-nc', commercialUse: false })).toBe(true)
    expect(licenseNeedsAcceptance({ name: '?', commercialUse: 'unknown' })).toBe(true)
  })
})

describe('binaryCandidates', () => {
  it('follows env, resources, dev build, then userData', () => {
    expect(
      binaryCandidates('audio-engine', 'audiocpp_server', {
        envDir: '/env',
        resourcesPath: '/res',
        appPath: '/app',
        dataDir: '/data',
        platform: 'darwin',
        arch: 'arm64',
      }),
    ).toEqual([
      '/env/audiocpp_server',
      '/res/audio-engine/audiocpp_server',
      '/app/resources/audio-engine/darwin-arm64/audiocpp_server',
      '/data/bin/audiocpp_server',
    ])
  })
})
