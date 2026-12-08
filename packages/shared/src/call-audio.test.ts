import { describe, expect, it } from 'vitest'
import {
  base64ToBytes,
  bytesToBase64,
  classifySeq,
  decodePcm16,
  encodePcm16,
  frameSamples,
  samplesToMs,
  splitIntoFrames,
} from './call-audio'

describe('base64', () => {
  it('matches the platform encoder for every padding case', () => {
    for (let n = 0; n < 12; n++) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 255)
      const expected = Buffer.from(bytes).toString('base64')
      expect(bytesToBase64(bytes)).toBe(expected)
      expect(Array.from(base64ToBytes(expected) ?? [])).toEqual(Array.from(bytes))
    }
  })

  it.each(['abc', 'ab!d', '====', 'a===', 'ab=d', 'é234'])('rejects malformed %s', (text) => {
    expect(base64ToBytes(text)).toBeNull()
  })
})

describe('PCM16 round trip', () => {
  it('keeps every sample, including the extremes and negatives', () => {
    const samples = Int16Array.from([0, 1, -1, 32767, -32768, 12345, -12345])
    const decoded = decodePcm16(encodePcm16(samples), 16000)
    expect(decoded?.sampleRate).toBe(16000)
    expect(Array.from(decoded?.samples ?? [])).toEqual(Array.from(samples))
  })

  it('is little-endian on the wire', () => {
    expect(encodePcm16(Int16Array.from([0x0102]))).toBe(Buffer.from([0x02, 0x01]).toString('base64'))
  })

  it('defaults to the uplink rate', () => {
    expect(decodePcm16(encodePcm16(Int16Array.from([1, 2])))?.sampleRate).toBe(16000)
  })

  it('rejects malformed input', () => {
    expect(decodePcm16(undefined)).toBeNull()
    expect(decodePcm16('')).toBeNull()
    expect(decodePcm16(42)).toBeNull()
    expect(decodePcm16('AAAA!')).toBeNull()
    // Three bytes: not a whole number of samples.
    expect(decodePcm16(Buffer.from([1, 2, 3]).toString('base64'))).toBeNull()
    expect(decodePcm16(encodePcm16(Int16Array.from([1])), 1000)).toBeNull()
    expect(decodePcm16(encodePcm16(Int16Array.from([1])), 16000.5)).toBeNull()
    expect(decodePcm16(encodePcm16(Int16Array.from([1])), '16000')).toBeNull()
  })

  it('rejects a chunk longer than one second', () => {
    expect(decodePcm16(encodePcm16(new Int16Array(16000 + 10)), 16000)).toBeNull()
    expect(decodePcm16(encodePcm16(new Int16Array(16000)), 16000)).not.toBeNull()
  })
})

describe('framing', () => {
  it('computes sizes and durations', () => {
    expect(frameSamples(16000, 20)).toBe(320)
    expect(frameSamples(24000, 40)).toBe(960)
    expect(samplesToMs(320, 16000)).toBe(20)
    expect(samplesToMs(10, 0)).toBe(0)
  })

  it('splits without losing samples, the last frame may be short', () => {
    const frames = splitIntoFrames(new Int16Array(800), 16000, 20)
    expect(frames.map((f) => f.length)).toEqual([320, 320, 160])
    expect(splitIntoFrames(new Int16Array(0), 16000, 20)).toEqual([])
  })
})

describe('classifySeq', () => {
  it('tells in-order, gaps and stale frames apart', () => {
    expect(classifySeq(5, 5)).toEqual({ gap: 0, stale: false })
    expect(classifySeq(5, 8)).toEqual({ gap: 3, stale: false })
    expect(classifySeq(5, 4)).toEqual({ gap: 0, stale: true })
    expect(classifySeq(5, -1).stale).toBe(true)
    expect(classifySeq(5, 1.5).stale).toBe(true)
  })
})
