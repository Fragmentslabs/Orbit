import { describe, expect, it } from 'vitest'
import { parseCliArgs } from './cli-options'
import { parseManifest } from './manifest'
import { findSpeechSegments } from './speech-segments'
import { synthesizeSpeech } from './synth'
import { editDistance, normalizeText, percentile, wordErrorRate } from './text-metrics'
import { decodeWav, encodeWav } from './wav'
import { buildWordTimeline } from './word-timeline'

describe('text metrics', () => {
  it('normalises case and punctuation but keeps digits', () => {
    expect(normalizeText('Olá, Orbit! São 15 horas.')).toBe('olá orbit são 15 horas')
  })
  it('computes a word-level Levenshtein distance', () => {
    expect(editDistance(['a', 'b', 'c'], ['a', 'x', 'c'])).toBe(1)
    expect(editDistance(['a', 'b'], [])).toBe(2)
    expect(editDistance([], ['a'])).toBe(1)
    expect(editDistance(['kitten'], ['sitting'])).toBe(1)
  })
  it('computes the word error rate', () => {
    expect(wordErrorRate('um dois três quatro', 'um dois três quatro').wer).toBe(0)
    expect(wordErrorRate('um dois três quatro', 'um três quatro').wer).toBe(0.25)
    expect(wordErrorRate('', '').wer).toBe(0)
  })
  it('takes nearest-rank percentiles', () => {
    expect(percentile([10, 20, 30, 40], 50)).toBe(20)
    expect(percentile([10, 20, 30, 40], 95)).toBe(40)
    expect(percentile([], 50)).toBeUndefined()
  })
})

describe('wav', () => {
  it('round-trips PCM16', () => {
    const samples = Int16Array.from([0, 1000, -1000, 32767, -32768])
    const decoded = decodeWav(encodeWav(samples, 22050))
    expect(decoded.sampleRate).toBe(22050)
    expect(Array.from(decoded.samples)).toEqual(Array.from(samples))
  })
  it('decodes float32 stereo to mono', () => {
    const bytes = new Uint8Array(44 + 16)
    const view = new DataView(bytes.buffer)
    const text = (o: number, s: string) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)))
    text(0, 'RIFF')
    view.setUint32(4, 52, true)
    text(8, 'WAVE')
    text(12, 'fmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 3, true)
    view.setUint16(22, 2, true)
    view.setUint32(24, 16000, true)
    view.setUint32(28, 16000 * 8, true)
    view.setUint16(32, 8, true)
    view.setUint16(34, 32, true)
    text(36, 'data')
    view.setUint32(40, 16, true)
    ;[0.5, -0.5, 0.5, 0.25].forEach((v, i) => view.setFloat32(44 + i * 4, v, true))
    const decoded = decodeWav(bytes)
    expect(decoded.channels).toBe(2)
    expect(Array.from(decoded.samples)).toEqual([0, 12288])
  })
  it('rejects non-WAV data', () => {
    expect(() => decodeWav(new Uint8Array(20))).toThrow(/RIFF/)
  })
})

describe('manifest', () => {
  const clip = { id: 'a', file: 'a.wav', text: 'oi', language: 'pt', expectedTurns: 1, tags: ['short'] }
  it('accepts a valid manifest', () => {
    expect(parseManifest(JSON.stringify({ version: 1, clips: [clip] })).ok).toBe(true)
  })
  it('reports every problem', () => {
    const result = parseManifest(JSON.stringify({ version: 1, clips: [{ ...clip, file: '../x.wav', tags: ['nope'] }, clip, clip] }))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.length).toBeGreaterThanOrEqual(3)
  })
  it('requires scenario-consistent turn counts', () => {
    const bad = { version: 1, clips: [{ ...clip, tags: ['backchannel'], expectedTurns: 1 }] }
    expect(parseManifest(JSON.stringify(bad)).ok).toBe(false)
  })
  it('rejects broken JSON', () => {
    expect(parseManifest('{').ok).toBe(false)
  })
})

describe('segments and timeline', () => {
  it('finds speech around a pause and keeps shorter gaps inside', () => {
    const { samples, sampleRate } = synthesizeSpeech([
      { speechMs: 800, text: 'a b' },
      { pauseMs: 450 },
      { speechMs: 800, text: 'c d' },
    ])
    const segments = findSpeechSegments(samples, sampleRate)
    expect(segments).toHaveLength(2)
    expect(segments[1].startMs - segments[0].endMs).toBeGreaterThan(400)
    expect(segments[1].startMs - segments[0].endMs).toBeLessThan(500)
  })
  it('puts each word in one segment, in order', () => {
    const words = buildWordTimeline('aaaa bbbb cccc dddd', [{ startMs: 0, endMs: 1000 }, { startMs: 2000, endMs: 3000 }], 100)
    expect(words.map((w) => w.word)).toEqual(['aaaa', 'bbbb', 'cccc', 'dddd'])
    expect(words[1].endMs).toBeLessThanOrEqual(1100 + 1)
    expect(words[2].startMs).toBeGreaterThanOrEqual(2100)
  })
})

describe('cli options', () => {
  it('has sensible defaults and parses flags', () => {
    const result = parseCliArgs(['--stt', 'orbit', '--compare', 'p.json', '--synthetic'])
    expect(result.ok && result.options).toMatchObject({ stt: 'orbit', vad: 'energy', compare: 'p.json', synthetic: true })
  })
  it('rejects bad values', () => {
    expect(parseCliArgs(['--vad', 'x']).ok).toBe(false)
    expect(parseCliArgs(['--nope', '1']).ok).toBe(false)
    expect(parseCliArgs(['--clips']).ok).toBe(false)
  })
})
