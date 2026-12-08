import { describe, expect, it } from 'vitest'
import type { PcmChunk } from '../../domain/audio'
import type { SpeechToText } from '../../ports/stt'
import { silence, toChunks } from './signals'

export interface SpeechToTextConformanceOptions {
  /**
   * Audio the engine recognises and what it should come back as. Engines that cannot be fed
   * real speech in a unit test (a fake that echoes a fixed text) still provide it, so the
   * ordering of partials and the final result are checked. Omit it and only the
   * speech-independent behaviour is checked.
   */
  readonly speech?: { readonly chunks: readonly PcmChunk[]; readonly expectedText: string }
}

/** Behavioural contract of `SpeechToText`, from the port's documentation. */
export function describeSpeechToTextConformance(
  name: string,
  factory: () => SpeechToText | Promise<SpeechToText>,
  options: SpeechToTextConformanceOptions = {},
): void {
  describe(`SpeechToText conformance: ${name}`, () => {
    const silentChunks = (stt: SpeechToText) => toChunks(silence(500, stt.sampleRate), stt.sampleRate, 480)

    it('declares an id and a usable sample rate', async () => {
      const stt = await factory()
      expect(stt.id.length).toBeGreaterThan(0)
      expect(Number.isInteger(stt.sampleRate)).toBe(true)
      expect(stt.sampleRate).toBeGreaterThanOrEqual(8000)
    })

    it('finishes with empty text when nothing was pushed', async () => {
      const session = await (await factory()).open()
      const result = await session.finish()
      expect(result.text.trim()).toBe('')
    })

    it('finishes with a string (empty for silence) after audio was pushed', async () => {
      const stt = await factory()
      const session = await stt.open({ language: 'en' })
      for (const chunk of silentChunks(stt)) session.push(chunk)
      const result = await session.finish()
      expect(typeof result.text).toBe('string')
      if (result.confidence !== undefined) {
        expect(result.confidence).toBeGreaterThanOrEqual(0)
        expect(result.confidence).toBeLessThanOrEqual(1)
      }
    })

    it('cancel drops the utterance and is safe to repeat and to call after finish', async () => {
      const stt = await factory()
      const cancelled = await stt.open()
      for (const chunk of silentChunks(stt)) cancelled.push(chunk)
      cancelled.cancel()
      expect(() => cancelled.cancel()).not.toThrow()
      expect(() => cancelled.push(silentChunks(stt)[0])).not.toThrow()

      const finished = await stt.open()
      await finished.finish()
      expect(() => finished.cancel()).not.toThrow()
    })

    it('opens independent sessions one after the other', async () => {
      const stt = await factory()
      const first = await stt.open()
      await first.finish()
      const second = await stt.open()
      const result = await second.finish()
      expect(result.text.trim()).toBe('')
    })

    it('stops calling a partial listener after it unsubscribes', async () => {
      const { speech } = options
      if (!speech) return
      const stt = await factory()
      const session = await stt.open()
      const heard: string[] = []
      const off = session.onPartial((text) => heard.push(text))
      off()
      for (const chunk of speech.chunks) session.push(chunk)
      await session.finish()
      expect(heard).toEqual([])
    })

    if (options.speech) {
      const { chunks, expectedText } = options.speech

      it('recognises the provided speech', async () => {
        const session = await (await factory()).open()
        for (const chunk of chunks) session.push(chunk)
        const result = await session.finish()
        expect(result.text.trim()).toBe(expectedText)
      })

      it('delivers partials before the final result and none after it', async () => {
        const session = await (await factory()).open()
        const partials: string[] = []
        let finished = false
        let lateCall = false
        session.onPartial((text) => {
          if (finished) lateCall = true
          partials.push(text)
        })
        for (const chunk of chunks) session.push(chunk)
        await session.finish()
        finished = true
        await new Promise((resolve) => setTimeout(resolve, 10))
        expect(lateCall).toBe(false)
        for (const text of partials) expect(typeof text).toBe('string')
      })
    }
  })
}
