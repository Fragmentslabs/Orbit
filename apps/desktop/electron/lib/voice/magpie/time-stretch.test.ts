import { describe, expect, it } from "vitest"
import { MAX_RATE, MIN_RATE, stretchPcm16, timeStretch } from "./time-stretch"

const RATE = 22050

function tone(hz: number, seconds: number, amplitude = 8000): Int16Array {
  return Int16Array.from({ length: Math.floor(RATE * seconds) }, (_, i) => Math.round(amplitude * Math.sin((2 * Math.PI * hz * i) / RATE)))
}

/** Estimated frequency from the zero crossings (a rising crossing per period). */
function frequency(samples: Int16Array): number {
  let crossings = 0
  for (let i = 1; i < samples.length; i++) if (samples[i - 1] < 0 && samples[i] >= 0) crossings++
  return crossings / (samples.length / RATE)
}

describe("timeStretch", () => {
  it("returns the same samples when the rate is neutral", () => {
    const input = tone(220, 1)
    expect(timeStretch(input, 1)).toBe(input)
    expect(timeStretch(input, 1.004)).toBe(input)
  })

  it("makes the audio shorter when faster and longer when slower", () => {
    const input = tone(220, 2)
    expect(timeStretch(input, 1.25).length).toBeCloseTo(input.length / 1.25, -2)
    expect(timeStretch(input, 0.8).length).toBeCloseTo(input.length / 0.8, -2)
  })

  it("keeps the pitch (a 220 Hz tone stays at ~220 Hz) at any rate", () => {
    const input = tone(220, 2)
    for (const rate of [0.8, 1.15, 1.5]) {
      expect(frequency(timeStretch(input, rate))).toBeGreaterThan(205)
      expect(frequency(timeStretch(input, rate))).toBeLessThan(235)
    }
  })

  it("keeps the level (no clipping, no fading out)", () => {
    const out = timeStretch(tone(220, 2, 8000), 1.3)
    const middle = out.slice(Math.floor(out.length * 0.4), Math.floor(out.length * 0.6))
    const peak = Math.max(...middle.map(Math.abs))
    expect(peak).toBeGreaterThan(7000)
    expect(peak).toBeLessThan(9000)
  })

  it("keeps silence as silence", () => {
    expect(timeStretch(new Int16Array(RATE), 1.3).every((sample) => sample === 0)).toBe(true)
  })

  it("clamps absurd rates and ignores invalid ones", () => {
    const input = tone(220, 1)
    expect(timeStretch(input, 10).length).toBeCloseTo(input.length / MAX_RATE, -2)
    expect(timeStretch(input, 0.01).length).toBeCloseTo(input.length / MIN_RATE, -2)
    expect(timeStretch(input, Number.NaN)).toBe(input)
  })

  it("leaves very short audio untouched", () => {
    const input = tone(220, 0.05)
    expect(timeStretch(input, 1.5)).toBe(input)
  })
})

describe("stretchPcm16", () => {
  it("round-trips a little-endian buffer and returns the same buffer at rate 1", () => {
    const samples = tone(300, 1)
    const pcm = Buffer.alloc(samples.length * 2)
    samples.forEach((value, i) => pcm.writeInt16LE(value, i * 2))
    expect(stretchPcm16(pcm, 1)).toBe(pcm)
    expect(stretchPcm16(pcm, 1.25).length / 2).toBeCloseTo(samples.length / 1.25, -2)
  })
})
