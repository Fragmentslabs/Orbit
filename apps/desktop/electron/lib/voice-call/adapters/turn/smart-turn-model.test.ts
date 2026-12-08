import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { hfResolveUrl, pinningProblems } from '../../../model-pinning'
import manifest from './smart-turn-model.json'
import { downloadSmartTurnModel, smartTurnModelInstalled, smartTurnModelPath } from './smart-turn-model'

const dirs: string[] = []
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-turn-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

describe('smart turn manifest', () => {
  it('follows the model-pinning rule', () => {
    expect(manifest.files.length).toBeGreaterThan(0)
    for (const file of manifest.files) {
      const url = hfResolveUrl(manifest.repo, manifest.revision, file.path)
      expect(pinningProblems({ url, bytes: file.bytes, sha256: file.sha256 })).toEqual([])
    }
  })
})

/** A response stub whose body is `bytes`, split in two chunks. */
function respondWith(bytes: Buffer, status = 200): typeof fetch {
  return (async () => {
    const half = Math.floor(bytes.length / 2)
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes.subarray(0, half))
        c.enqueue(bytes.subarray(half))
        c.close()
      },
    })
    return new Response(body, { status, headers: { 'content-length': String(bytes.length) } })
  }) as typeof fetch
}

describe('downloadSmartTurnModel', () => {
  it('rejects bytes that do not match the pinned file and leaves nothing behind', async () => {
    const dir = tmp()
    await expect(downloadSmartTurnModel(dir, { fetchImpl: respondWith(Buffer.alloc(1000, 1)) })).rejects.toThrow(/pinned/)
    expect(fs.existsSync(smartTurnModelPath(dir))).toBe(false)
    expect(fs.existsSync(`${smartTurnModelPath(dir)}.part`)).toBe(false)
  })

  it('fails on an HTTP error', async () => {
    await expect(downloadSmartTurnModel(tmp(), { fetchImpl: respondWith(Buffer.alloc(1), 404) })).rejects.toThrow(/404/)
  })

  it('is a no-op when the file already has the pinned size', async () => {
    const dir = tmp()
    const target = smartTurnModelPath(dir)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, Buffer.alloc(manifest.files[0].bytes))
    expect(smartTurnModelInstalled(dir)).toBe(true)
    const fetchImpl = (() => {
      throw new Error('must not fetch')
    }) as unknown as typeof fetch
    await expect(downloadSmartTurnModel(dir, { fetchImpl })).resolves.toBe(target)
  })

  it('verifies the sha256 of a correctly sized but different file', async () => {
    const dir = tmp()
    const wrong = Buffer.alloc(manifest.files[0].bytes, 7)
    expect(createHash('sha256').update(wrong).digest('hex')).not.toBe(manifest.files[0].sha256)
    await expect(downloadSmartTurnModel(dir, { fetchImpl: respondWith(wrong) })).rejects.toThrow(/sha256/)
    expect(smartTurnModelInstalled(dir)).toBe(false)
  })
})
