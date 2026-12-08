import { describe, expect, it } from 'vitest'
import type { PcmChunk } from '../../domain/audio'
import type { VadResult, VoiceActivityDetector } from '../../ports/vad'
import { concatPcm, roomNoise, silence, toChunks, voicedTone } from './signals'

export interface VadConformanceOptions {
  /** Audio that must read as speech for this detector. Defaults to a loud voiced tone. */
  readonly speech?: (durationMs: number, sampleRate: number) => Int16Array
  /** Audio that must read as non-speech. Defaults to faint room noise. */
  readonly background?: (durationMs: number, sampleRate: number) => Int16Array
}

/** Behavioural contract of `VoiceActivityDetector`, from the port's documentation. */
export function describeVadConformance(
  name: string,
  factory: () => VoiceActivityDetector | Promise<VoiceActivityDetector>,
  options: VadConformanceOptions = {},
): void {
  const speechSignal = options.speech ?? voicedTone
  const backgroundSignal = options.background ?? roomNoise

  /** Feeds samples in `chunkSize` pieces and returns every result. */
  function run(vad: VoiceActivityDetector, samples: Int16Array, chunkSize: number, startMs = 0): VadResult[] {
    return toChunks(samples, vad.sampleRate, chunkSize).map((chunk: PcmChunk) =>
      vad.analyze({ ...chunk, timestampMs: chunk.timestampMs + startMs }),
    )
  }
  const last = <T>(items: T[]): T => items[items.length - 1]

  describe(`VoiceActivityDetector conformance: ${name}`, () => {
    it('declares an id and a sample rate', async () => {
      const vad = await factory()
      expect(vad.id.length).toBeGreaterThan(0)
      expect(vad.sampleRate).toBeGreaterThanOrEqual(8000)
    })

    it('reports silence and room noise as non-speech', async () => {
      const vad = await factory()
      const results = [
        ...run(vad, silence(1000, vad.sampleRate), 320),
        ...run(vad, backgroundSignal(1000, vad.sampleRate), 320, 1000),
      ]
      expect(results.some((r) => r.isSpeech)).toBe(false)
    })

    it('reports probabilities within 0..1', async () => {
      const vad = await factory()
      const signal = concatPcm(silence(300, vad.sampleRate), speechSignal(600, vad.sampleRate))
      for (const r of run(vad, signal, 512)) {
        expect(r.probability).toBeGreaterThanOrEqual(0)
        expect(r.probability).toBeLessThanOrEqual(1)
      }
    })

    it('detects speech and then the return to silence', async () => {
      const vad = await factory()
      const noise = run(vad, backgroundSignal(600, vad.sampleRate), 320)
      expect(last(noise).isSpeech).toBe(false)
      const talking = run(vad, speechSignal(1200, vad.sampleRate), 320, 600)
      expect(last(talking).isSpeech).toBe(true)
      expect(Math.max(...talking.map((r) => r.probability))).toBeGreaterThan(0.5)
      const after = run(vad, silence(2000, vad.sampleRate), 320, 1800)
      expect(last(after).isSpeech).toBe(false)
    })

    it('does not flip on a very short click (a few milliseconds)', async () => {
      const vad = await factory()
      run(vad, backgroundSignal(600, vad.sampleRate), 320)
      const click = run(vad, speechSignal(3, vad.sampleRate), 160, 600)
      const after = run(vad, silence(200, vad.sampleRate), 160, 603)
      expect([...click, ...after].some((r) => r.isSpeech)).toBe(false)
    })

    it('reaches the same verdict whatever the chunk size', async () => {
      const verdicts: boolean[] = []
      for (const size of [1, 97, 320, 512, 4000]) {
        const vad = await factory()
        const signal = concatPcm(backgroundSignal(500, vad.sampleRate), speechSignal(1200, vad.sampleRate))
        verdicts.push(last(run(vad, signal, size)).isSpeech)
      }
      expect(new Set(verdicts).size).toBe(1)
      expect(verdicts[0]).toBe(true)
    })

    it('tolerates empty chunks', async () => {
      const vad = await factory()
      const result = vad.analyze({ samples: new Int16Array(0), sampleRate: vad.sampleRate, timestampMs: 0 })
      expect(result.probability).toBeGreaterThanOrEqual(0)
      expect(result.probability).toBeLessThanOrEqual(1)
    })

    it('forgets everything on reset', async () => {
      const vad = await factory()
      expect(last(run(vad, speechSignal(1200, vad.sampleRate), 320)).isSpeech).toBe(true)
      vad.reset()
      const first = vad.analyze({
        samples: silence(20, vad.sampleRate),
        sampleRate: vad.sampleRate,
        timestampMs: 0,
      })
      expect(first.isSpeech).toBe(false)
    })
  })
}
