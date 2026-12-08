import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { hfResolveUrl, isImmutableUrl, matchesPinnedFile, pinningProblems, SHA256_REQUIRED_FROM_BYTES } from './model-pinning'

const COMMIT = '5359861c739e955e79d9a303bcbc70fb988958b1'
const HASH = 'a'.repeat(64)

describe('immutable URLs', () => {
  it('accepts a HuggingFace file pinned to a commit', () => {
    expect(isImmutableUrl(`https://huggingface.co/owner/repo/resolve/${COMMIT}/onnx/model.onnx`)).toBe(true)
    expect(hfResolveUrl('owner/repo', COMMIT, 'a/b.bin')).toBe(`https://huggingface.co/owner/repo/resolve/${COMMIT}/a/b.bin`)
  })

  it('refuses everything that can move under the catalog', () => {
    // The two incidents behind this rule: a branch URL and a re-uploaded release asset.
    expect(isImmutableUrl('https://huggingface.co/owner/repo/resolve/main/model.bin')).toBe(false)
    expect(isImmutableUrl('https://huggingface.co/owner/repo/resolve/v1.0/model.bin')).toBe(false)
    expect(isImmutableUrl('https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/model.tar.bz2')).toBe(false)
    expect(isImmutableUrl('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe')).toBe(false)
  })

  it('builds a URL only from a full commit, never from a branch or a short hash', () => {
    expect(() => hfResolveUrl('owner/repo', 'main', 'x.bin')).toThrow(/40-hex commit/)
    expect(() => hfResolveUrl('owner/repo', '5359861', 'x.bin')).toThrow(/40-hex commit/)
  })
})

describe('pinningProblems', () => {
  const url = `https://huggingface.co/owner/repo/resolve/${COMMIT}/x.bin`

  it('a pinned, sized and hashed file has no problem', () => {
    expect(pinningProblems({ url, bytes: 5_000_000, sha256: HASH })).toEqual([])
  })

  it('a large file without sha256 is a problem; a small one may go without it', () => {
    expect(pinningProblems({ url, bytes: SHA256_REQUIRED_FROM_BYTES, sha256: undefined })).toHaveLength(1)
    expect(pinningProblems({ url, bytes: SHA256_REQUIRED_FROM_BYTES - 1 })).toEqual([])
  })

  it('reports a branch URL, a bad size and a malformed hash', () => {
    const problems = pinningProblems({ url: 'https://huggingface.co/o/r/resolve/main/x.bin', bytes: 0, sha256: 'zz' })
    expect(problems.join('\n')).toMatch(/commit-pinned/)
    expect(problems.join('\n')).toMatch(/positive integer/)
    expect(problems.join('\n')).toMatch(/64 lowercase hex/)
  })

  it('a mutable URL is only tolerated with the hash (the Silero exception)', () => {
    const github = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx'
    expect(pinningProblems({ url: github, bytes: 643854, sha256: HASH }, { allowMutableUrl: true })).toEqual([])
    expect(pinningProblems({ url: github, bytes: 643854 }, { allowMutableUrl: true })).toHaveLength(1)
  })
})

describe('matchesPinnedFile', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-pinning-'))
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

  const body = Buffer.from('some model bytes')
  const sha256 = createHash('sha256').update(body).digest('hex')
  const file = path.join(dir, 'model.bin')
  fs.writeFileSync(file, body)

  it('is true only when size and hash both match', async () => {
    expect(await matchesPinnedFile(file, { bytes: body.length, sha256 })).toBe(true)
    expect(await matchesPinnedFile(file, { bytes: body.length })).toBe(true)
    expect(await matchesPinnedFile(file, { bytes: body.length + 1, sha256 })).toBe(false)
    expect(await matchesPinnedFile(file, { bytes: body.length, sha256: HASH })).toBe(false)
  })

  it('a missing file does not match', async () => {
    expect(await matchesPinnedFile(path.join(dir, 'nope.bin'), { bytes: 1 })).toBe(false)
  })
})
