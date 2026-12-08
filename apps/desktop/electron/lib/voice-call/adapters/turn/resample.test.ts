import { describe, expect, it } from 'vitest'
import { pcm16ToFloat, resample } from './resample'

function sine(rate: number, hz: number, seconds: number): Float32Array {
  return Float32Array.from({ length: Math.floor(rate * seconds) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate))
}

function rms(x: Float32Array, skip = 200): number {
  let s = 0
  for (let i = skip; i < x.length - skip; i++) s += x[i] * x[i]
  return Math.sqrt(s / (x.length - 2 * skip))
}

describe('resample', () => {
  it('returns the same samples at the same rate', () => {
    const x = sine(16000, 440, 0.1)
    expect(resample(x, 16000, 16000)).toBe(x)
  })

  it('keeps an in-band tone when going 48 kHz to 16 kHz', () => {
    const out = resample(sine(48000, 1000, 0.5), 48000, 16000)
    expect(out).toHaveLength(8000)
    expect(rms(out)).toBeGreaterThan(0.33)
    expect(rms(out)).toBeLessThan(0.37)
    // Matches the 16 kHz sine sample by sample (0.5 amplitude).
    const ref = sine(16000, 1000, 0.5)
    let worst = 0
    for (let i = 300; i < out.length - 300; i++) worst = Math.max(worst, Math.abs(out[i] - ref[i]))
    expect(worst).toBeLessThan(0.02)
  })

  it('removes a tone above the target Nyquist instead of aliasing it', () => {
    const out = resample(sine(48000, 12000, 0.5), 48000, 16000)
    expect(rms(out)).toBeLessThan(0.03)
  })

  it('upsamples 8 kHz', () => {
    const out = resample(sine(8000, 500, 0.5), 8000, 16000)
    expect(out).toHaveLength(8000)
    expect(rms(out)).toBeGreaterThan(0.33)
  })

  it('converts PCM16 to floats in [-1, 1)', () => {
    expect(Array.from(pcm16ToFloat(Int16Array.of(0, 16384, -32768)))).toEqual([0, 0.5, -1])
  })
})
