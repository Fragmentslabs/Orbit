import { describe, expect, it } from 'vitest'
import { concatPcm, describeVadConformance, roomNoise, silence, toChunks, voicedTone } from '../testing/conformance'
import { EnergyVad } from './energy-vad'

describeVadConformance('EnergyVad', () => new EnergyVad())

const feed = (vad: EnergyVad, samples: Int16Array, size = 320) =>
  toChunks(samples, vad.sampleRate, size).map((chunk) => vad.analyze(chunk))

describe('EnergyVad', () => {
  it('raises its bar in a noisy room instead of staying open', () => {
    const vad = new EnergyVad()
    // Fan-like noise well above digital silence but below the speech threshold.
    feed(vad, roomNoise(1500, 16000, 700))
    feed(vad, voicedTone(800, 16000))
    const tail = feed(vad, roomNoise(1500, 16000, 700))
    expect(tail[tail.length - 1].isSpeech).toBe(false)
  })

  it('keeps speech through a short pause and ends it after the hangover', () => {
    const vad = new EnergyVad({ hangoverMs: 300 })
    feed(vad, voicedTone(600, 16000))
    expect(feed(vad, silence(120, 16000)).pop()?.isSpeech).toBe(true)
    expect(feed(vad, silence(400, 16000)).pop()?.isSpeech).toBe(false)
  })

  it('carries the verdict over chunks too short for a frame', () => {
    const vad = new EnergyVad()
    feed(vad, voicedTone(600, 16000))
    const tiny = vad.analyze({ samples: new Int16Array(5), sampleRate: 16000, timestampMs: 0 })
    expect(tiny.isSpeech).toBe(true)
  })

  it('rejects audio at a different rate', () => {
    expect(() => new EnergyVad().analyze({ samples: new Int16Array(320), sampleRate: 8000, timestampMs: 0 })).toThrow(RangeError)
  })

  it('gives the same verdicts for a signal in one piece and in odd pieces', () => {
    const signal = concatPcm(roomNoise(400, 16000), voicedTone(700, 16000), silence(900, 16000))
    const whole = feed(new EnergyVad(), signal, signal.length)
    const pieces = feed(new EnergyVad(), signal, 333)
    expect(pieces[pieces.length - 1].isSpeech).toBe(whole[0].isSpeech)
  })
})
