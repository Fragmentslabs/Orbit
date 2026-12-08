import { describe, expect, it } from 'vitest'
import type { PcmChunk } from '../../domain/audio'
import type { TextToSpeech } from '../../ports/tts'

/** `quick` finishes by itself; `endless` keeps producing audio until aborted. */
export type TextToSpeechScenario = 'quick' | 'endless'

const TEXT = 'Hello there. This is a test of the voice.'
const PROMPT_MS = 1000

async function collect(source: AsyncIterable<PcmChunk>): Promise<PcmChunk[]> {
  const out: PcmChunk[] = []
  for await (const chunk of source) out.push(chunk)
  return out
}

function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} did not finish in ${ms} ms`)), ms)),
  ])
}

/** Behavioural contract of `TextToSpeech`, from the port's documentation. */
export function describeTextToSpeechConformance(
  name: string,
  factory: (scenario: TextToSpeechScenario) => TextToSpeech | Promise<TextToSpeech>,
): void {
  describe(`TextToSpeech conformance: ${name}`, () => {
    it('declares an id', async () => {
      expect((await factory('quick')).id.length).toBeGreaterThan(0)
    })

    it('streams well-formed PCM chunks and then ends', async () => {
      const tts = await factory('quick')
      const chunks = await collect(tts.synthesize({ text: TEXT }, new AbortController().signal))
      expect(chunks.length).toBeGreaterThan(0)
      for (const chunk of chunks) {
        expect(chunk.samples).toBeInstanceOf(Int16Array)
        expect(chunk.samples.length).toBeGreaterThan(0)
        expect(chunk.sampleRate).toBeGreaterThan(0)
        expect(Number.isFinite(chunk.timestampMs)).toBe(true)
      }
    })

    it('accepts voice, speed and language overrides', async () => {
      const tts = await factory('quick')
      const request = { text: TEXT, voice: 'F1', speed: 1.2, language: 'en' }
      const chunks = await collect(tts.synthesize(request, new AbortController().signal))
      expect(chunks.length).toBeGreaterThan(0)
    })

    it('yields nothing and throws nothing when already aborted', async () => {
      const tts = await factory('quick')
      const controller = new AbortController()
      controller.abort()
      const chunks = await within(collect(tts.synthesize({ text: TEXT }, controller.signal)), PROMPT_MS, 'aborted synthesis')
      expect(chunks).toEqual([])
    })

    it('stops promptly and silently when aborted mid-stream', async () => {
      const tts = await factory('endless')
      const controller = new AbortController()
      let received = 0
      const run = (async () => {
        for await (const _chunk of tts.synthesize({ text: TEXT }, controller.signal)) {
          received++
          if (received === 2) controller.abort()
        }
      })()
      await within(run, PROMPT_MS, 'abort of a running synthesis')
      expect(received).toBeGreaterThanOrEqual(2)
    })

    it('can be abandoned early and the engine keeps working afterwards', async () => {
      const tts = await factory('endless')
      const controller = new AbortController()
      for await (const _chunk of tts.synthesize({ text: TEXT }, controller.signal)) break
      controller.abort()
      const fresh = await factory('quick')
      const chunks = await collect(fresh.synthesize({ text: TEXT }, new AbortController().signal))
      expect(chunks.length).toBeGreaterThan(0)
    })
  })
}
