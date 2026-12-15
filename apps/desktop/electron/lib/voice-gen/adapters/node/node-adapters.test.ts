import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SpeechModelSpec, SpeechRecord } from '@shared/voice-gen'
import { BUILTIN_SPEECH_MODELS } from '../../catalog/builtin-models'
import { describeVoiceLibraryContract } from '../../contract/voice-library.contract'
import { encodeWav, tone } from '../../domain/wav'
import { AfconvertConverter, ChainConverter, FfmpegConverter } from './converters'
import { NodeSpeechModelStore } from './model-store'
import { NodeSpeechLibrary } from './speech-library'
import { NodeVoiceLibrary } from './voice-library'

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-node-'))
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

describeVoiceLibraryContract('on disk', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-lib-'))
  return { library: new NodeVoiceLibrary(root), dispose: async () => fs.rmSync(root, { recursive: true, force: true }) }
})

describe('NodeVoiceLibrary', () => {
  const voice = { wav: encodeWav(tone(1000, 24000), 24000), transcript: 't', referenceSeconds: 1, consent: { basis: 'self' as const, statement: 's', at: 1 }, createdAt: 1 }

  it('refuses a name that is not already clean (no path tricks)', async () => {
    const library = new NodeVoiceLibrary(dir)
    await expect(library.add({ ...voice, name: '../evil' })).rejects.toThrow(/invalid voice name/)
    expect(await library.get('../evil')).toBeUndefined()
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('ignores a record whose recording is gone', async () => {
    const library = new NodeVoiceLibrary(dir)
    await library.add({ ...voice, name: 'Ana' })
    fs.rmSync(path.join(dir, 'Ana.wav'))
    expect(await library.list()).toEqual([])
    expect(await library.get('Ana')).toBeUndefined()
  })
})

describe('NodeSpeechLibrary', () => {
  const record = (id: string, createdAt: number): SpeechRecord => ({
    id,
    modelId: 'm',
    text: 't',
    voice: 'default',
    seed: 1,
    durationMs: 1000,
    synthMs: 10,
    sampleRate: 24000,
    createdAt,
    origin: 'lab',
  })

  it('keeps recordings newest first and reads their audio back', async () => {
    const library = new NodeSpeechLibrary(dir)
    const wav = encodeWav(tone(500, 24000), 24000)
    await library.add(record('a', 1), wav)
    await library.add(record('b', 2), wav)
    expect((await library.list()).map((r) => r.id)).toEqual(['b', 'a'])
    expect(Buffer.from(await library.read('a')).equals(Buffer.from(wav))).toBe(true)
  })

  it('updates, removes, and refuses ids that are paths', async () => {
    const library = new NodeSpeechLibrary(dir)
    await library.add(record('a', 1), encodeWav(tone(100, 24000), 24000))
    expect((await library.update('a', { favorite: true }))?.favorite).toBe(true)
    expect(await library.update('zzz', { favorite: true })).toBeUndefined()
    await library.remove('a')
    expect(await library.list()).toEqual([])
    await expect(library.read('a')).rejects.toMatchObject({ code: 'not-found' })
    await expect(library.read('../x')).rejects.toMatchObject({ code: 'invalid-request' })
  })
})

describe('NodeSpeechModelStore', () => {
  const body = Buffer.from('pretend these are model weights')
  const spec: SpeechModelSpec = {
    ...BUILTIN_SPEECH_MODELS[0],
    files: [{ role: 'model', name: 'm.gguf', url: 'https://example.test/m.gguf', bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') }],
  }
  const okFetch = (async () => new Response(body, { status: 200 })) as unknown as typeof fetch

  it('downloads, verifies and reports the path of the model', async () => {
    const store = new NodeSpeechModelStore({ root: dir, fetchImpl: okFetch })
    expect((await store.state(spec)).state).toBe('not-installed')
    await expect(store.paths(spec)).rejects.toMatchObject({ code: 'model-not-installed' })
    await store.download(spec, () => undefined, new AbortController().signal)
    expect((await store.state(spec)).state).toBe('installed')
    expect((await store.paths(spec)).model).toBe(path.join(dir, spec.id, 'm.gguf'))
    await store.remove(spec)
    expect((await store.state(spec)).state).toBe('not-installed')
  })

  it('rejects a corrupted download with the voice engine error', async () => {
    const store = new NodeSpeechModelStore({ root: dir, fetchImpl: (async () => new Response(Buffer.alloc(body.length, 1), { status: 200 })) as unknown as typeof fetch })
    await expect(store.download(spec, () => undefined, new AbortController().signal)).rejects.toMatchObject({ code: 'download-failed', message: expect.stringMatching(/sha256/) })
  })
})

describe('converters', () => {
  const wav = encodeWav(tone(500, 24000), 24000)
  // A "tool" that writes a WAV where the output argument points.
  const fakeTool = (calls: string[][]) => async (command: string, args: string[]) => {
    calls.push([command, ...args])
    fs.writeFileSync(args[args.length - 1], wav)
  }

  it('afconvert asks for mono 24 kHz 16-bit WAV', async () => {
    const calls: string[][] = []
    const out = await new AfconvertConverter(fakeTool(calls)).toReferenceWav({ bytes: new Uint8Array([1, 2, 3]), extension: 'm4a' })
    expect(Buffer.from(out).equals(Buffer.from(wav))).toBe(true)
    expect(calls[0].slice(0, 7)).toEqual(['afconvert', '-f', 'WAVE', '-d', 'LEI16@24000', '-c', '1'])
    expect(calls[0][7]).toMatch(/in\.m4a$/)
  })

  it('ffmpeg asks for mono 24 kHz 16-bit WAV and fails without a binary', async () => {
    const calls: string[][] = []
    await new FfmpegConverter(() => '/usr/bin/ffmpeg', fakeTool(calls)).toReferenceWav({ bytes: new Uint8Array([1]), extension: 'webm' })
    expect(calls[0]).toEqual(expect.arrayContaining(['-ac', '1', '-ar', '24000', '-sample_fmt', 's16']))
    await expect(new FfmpegConverter(() => null).toReferenceWav({ bytes: new Uint8Array([1]), extension: 'webm' })).rejects.toThrow(/not available/)
  })

  it('the chain falls back to the next converter and reports the last error when all fail', async () => {
    const broken = { toReferenceWav: async () => Promise.reject(new Error('first failed')) }
    const works = { toReferenceWav: async () => wav }
    expect(await new ChainConverter([broken, works]).toReferenceWav({ bytes: new Uint8Array([1]), extension: 'x' })).toBe(wav)
    await expect(new ChainConverter([broken, { toReferenceWav: async () => Promise.reject(new Error('second failed')) }]).toReferenceWav({ bytes: new Uint8Array([1]), extension: 'x' })).rejects.toThrow('second failed')
  })
})
