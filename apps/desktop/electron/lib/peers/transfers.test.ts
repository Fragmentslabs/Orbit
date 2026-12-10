import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearTransfers, registerTransfer, transferFile } from './transfers'

let dir = ''

beforeEach(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'orbit-transfer-test-'))
})

afterEach(async () => {
  clearTransfers()
  vi.useRealTimers()
  await fsp.rm(dir, { recursive: true, force: true })
})

describe('files kept for a paired desktop to download', () => {
  it('hands out a token for a real file and resolves it back, never exposing a path', async () => {
    const file = path.join(dir, 'video.mp4')
    await fsp.writeFile(file, 'frames')
    const out = await registerTransfer(file)
    expect(out.name).toBe('video.mp4')
    expect(out.size).toBe(6)
    expect(out.token).toMatch(/^xfr_[0-9a-f]{36}$/)
    expect(out.token).not.toContain('video')
    expect(transferFile(out.token)).toBe(path.resolve(file))
  })

  it('knows no token it did not issue', () => {
    expect(transferFile('xfr_nope')).toBeNull()
    expect(transferFile('../../etc/passwd')).toBeNull()
  })

  it('refuses a folder', async () => {
    await expect(registerTransfer(dir)).rejects.toThrow('not a file')
  })

  it('forgets a token after its time, and deletes a temporary file with it', async () => {
    const file = path.join(dir, 'project.zip')
    await fsp.writeFile(file, 'zip')
    vi.useFakeTimers({ toFake: ['Date'] })
    const out = await registerTransfer(file, { temporary: true })
    expect(transferFile(out.token)).not.toBeNull()
    vi.setSystemTime(Date.now() + 31 * 60 * 1000)
    expect(transferFile(out.token)).toBeNull()
    vi.useRealTimers()
    await new Promise((r) => setTimeout(r, 50))
    await expect(fsp.stat(file)).rejects.toThrow()
  })

  it('keeps a file that was not temporary when its token expires', async () => {
    const file = path.join(dir, 'render.mp4')
    await fsp.writeFile(file, 'x')
    vi.useFakeTimers({ toFake: ['Date'] })
    const out = await registerTransfer(file)
    vi.setSystemTime(Date.now() + 31 * 60 * 1000)
    expect(transferFile(out.token)).toBeNull()
    vi.useRealTimers()
    await new Promise((r) => setTimeout(r, 50))
    await expect(fsp.stat(file)).resolves.toBeTruthy()
  })
})
