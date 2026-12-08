import { describe, expect, it } from 'vitest'
import { sineChunk } from '../testing'
import { resample, StreamResampler } from './resampler'

function rms(a: Int16Array, b: Int16Array, skip = 4): number {
  const n = Math.min(a.length, b.length) - skip
  let sum = 0
  for (let i = skip; i < n; i++) sum += (a[i] - b[i]) ** 2
  return Math.sqrt(sum / (n - skip))
}

describe('resampler', () => {
  it('returns the input untouched at the same rate', () => {
    const samples = Int16Array.from([1, 2, 3])
    expect(resample(samples, 16000, 16000)).toBe(samples)
  })

  it('keeps a 300 Hz sine accurate when downsampling 48 kHz to 16 kHz', () => {
    const input = sineChunk(200, 300, 48000)
    const output = resample(input.samples, 48000, 16000)
    const expected = sineChunk(200, 300, 16000).samples
    expect(Math.abs(output.length - expected.length)).toBeLessThanOrEqual(2)
    expect(rms(output, expected)).toBeLessThan(400)
  })

  it('keeps a 300 Hz sine accurate when upsampling 8 kHz to 16 kHz', () => {
    const output = resample(sineChunk(200, 300, 8000).samples, 8000, 16000)
    expect(rms(output, sineChunk(200, 300, 16000).samples)).toBeLessThan(400)
  })

  it('scales the length by the rate ratio', () => {
    expect(resample(new Int16Array(4800), 48000, 16000).length).toBeCloseTo(1600, -1)
    expect(resample(new Int16Array(800), 8000, 24000).length).toBeCloseTo(2400, -1)
  })

  it('gives the same result for any chunk size as for the whole signal', () => {
    const input = sineChunk(300, 440, 44100).samples
    const whole = new StreamResampler(44100, 16000).process(input)
    for (const size of [1, 7, 160, 441, 1000]) {
      const resampler = new StreamResampler(44100, 16000)
      const parts: number[] = []
      for (let i = 0; i < input.length; i += size) parts.push(...resampler.process(input.subarray(i, i + size)))
      expect(parts.length).toBe(whole.length)
      expect(Array.from(whole)).toEqual(parts)
    }
  })

  it('handles empty chunks and rejects bad rates', () => {
    expect(new StreamResampler(48000, 16000).process(new Int16Array(0))).toHaveLength(0)
    expect(() => new StreamResampler(0, 16000)).toThrow()
  })

  it('never leaves the 16-bit range', () => {
    const loud = Int16Array.from({ length: 480 }, (_, i) => (i % 2 === 0 ? 32767 : -32768))
    for (const sample of resample(loud, 48000, 16000)) {
      expect(sample).toBeGreaterThanOrEqual(-32768)
      expect(sample).toBeLessThanOrEqual(32767)
    }
  })
})
