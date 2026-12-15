import type { SpeechModelSpec } from '@shared/voice-gen'
import { describe, expect, it } from 'vitest'
import { resolveSynthesis } from '../domain/synthesis'
import { parseWav } from '../domain/wav'
import type { SpeechEnginePort, SpeechProgress } from '../ports/speech-engine'

/**
 * What ANY adapter of `SpeechEnginePort` has to do. Each adapter's test file calls this with its
 * own factory, so a new runtime is accepted only when it behaves like the others: it returns a
 * WAV, reports progress, stops when asked, and can be released and reused.
 */
export interface SpeechHarness {
  adapter: SpeechEnginePort
  model: SpeechModelSpec
  paths: { model: string }
  /** A reference recording of a voice, when the model clones. */
  reference?: { path: string; transcript: string }
  dispose?: () => Promise<void> | void
}

export function describeSpeechEngineContract(name: string, create: () => Promise<SpeechHarness> | SpeechHarness): void {
  describe(`SpeechEnginePort contract: ${name}`, () => {
    async function withHarness<T>(run: (h: SpeechHarness) => Promise<T>): Promise<T> {
      const harness = await create()
      try {
        return await run(harness)
      } finally {
        await harness.adapter.release()
        await harness.dispose?.()
      }
    }

    it('returns a WAV with sound and reports its progress', () =>
      withHarness(async ({ adapter, model, paths }) => {
        const events: SpeechProgress[] = []
        const audio = await adapter.synthesize({
          model,
          paths,
          synthesis: resolveSynthesis(model, { text: 'Hello from the contract.', seed: 3 }),
          signal: new AbortController().signal,
          onProgress: (progress) => events.push(progress),
        })
        const info = parseWav(audio.wav)
        expect(info).not.toBeNull()
        expect(info!.durationMs).toBeGreaterThan(0)
        expect(events.some((e) => e.stage === 'synthesizing')).toBe(true)
      }))

    it('speaks with a reference when the model clones', () =>
      withHarness(async ({ adapter, model, paths, reference }) => {
        if (!model.speech.clone || !reference) return
        const audio = await adapter.synthesize({
          model,
          paths,
          synthesis: resolveSynthesis(model, { text: 'In another voice.', voice: 'someone', seed: 1 }),
          reference,
          signal: new AbortController().signal,
          onProgress: () => undefined,
        })
        expect(parseWav(audio.wav)?.durationMs).toBeGreaterThan(0)
      }))

    it('rejects with `cancelled` when the signal is already aborted', () =>
      withHarness(async ({ adapter, model, paths }) => {
        const controller = new AbortController()
        controller.abort()
        await expect(
          adapter.synthesize({ model, paths, synthesis: resolveSynthesis(model, { text: 'Never said.' }), signal: controller.signal, onProgress: () => undefined }),
        ).rejects.toMatchObject({ code: 'cancelled' })
      }))

    it('rejects with `cancelled` when aborted in the middle, and works again afterwards', () =>
      withHarness(async ({ adapter, model, paths }) => {
        const controller = new AbortController()
        const pending = adapter.synthesize({
          model,
          paths,
          synthesis: resolveSynthesis(model, { text: 'A sentence long enough to be interrupted.' }),
          signal: controller.signal,
          onProgress: (progress) => {
            if (progress.stage === 'synthesizing') controller.abort()
          },
        })
        await expect(pending).rejects.toMatchObject({ code: 'cancelled' })
        const again = await adapter.synthesize({
          model,
          paths,
          synthesis: resolveSynthesis(model, { text: 'Fine again.' }),
          signal: new AbortController().signal,
          onProgress: () => undefined,
        })
        expect(parseWav(again.wav)?.durationMs).toBeGreaterThan(0)
      }))

    it('can be released at any time, twice, and used afterwards', () =>
      withHarness(async ({ adapter, model, paths }) => {
        await adapter.release()
        await adapter.release()
        expect(adapter.status().running).toBe(false)
        const audio = await adapter.synthesize({
          model,
          paths,
          synthesis: resolveSynthesis(model, { text: 'After release.' }),
          signal: new AbortController().signal,
          onProgress: () => undefined,
        })
        expect(parseWav(audio.wav)).not.toBeNull()
      }))
  })
}
