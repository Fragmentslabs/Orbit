import type { PcmChunk, SpeechRequest, TextToSpeech } from '@orbit/voice-call'
import type { SynthesizedAudio, SynthesisSource } from './source'

export interface OrbitTtsAdapterOptions {
  readonly source: SynthesisSource
}

/**
 * `TextToSpeech` over Orbit's speech synthesis (local engine or provider route with fallback).
 *
 * Voice, speed and language default to the user's voice settings (the source applies them);
 * the `SpeechRequest` overrides them. The text is spoken as given: the call normalises it
 * before it gets here. `timestampMs` is the scheduled start of each chunk inside the request,
 * counted from its first sample.
 */
export class OrbitTtsAdapter implements TextToSpeech {
  readonly id = 'orbit-speech'

  constructor(private readonly options: OrbitTtsAdapterOptions) {}

  async *synthesize(request: SpeechRequest, signal: AbortSignal): AsyncGenerator<PcmChunk> {
    if (signal.aborted || request.text.trim() === '') return
    const source = this.options.source(
      { text: request.text, voice: request.voice, lang: request.language, speed: request.speed },
      signal,
    )
    const stream = source[Symbol.asyncIterator]()
    const aborted = new Promise<'aborted'>((resolve) => signal.addEventListener('abort', () => resolve('aborted'), { once: true }))
    let scheduledMs = 0
    try {
      while (!signal.aborted) {
        const pending = stream.next()
        pending.catch(() => {})
        const step = await Promise.race([pending, aborted])
        if (step === 'aborted' || step.done) return
        const chunk = toChunk(step.value, scheduledMs)
        if (chunk.samples.length === 0) continue
        scheduledMs += (chunk.samples.length / chunk.sampleRate) * 1000
        yield chunk
      }
    } catch (err) {
      // An abort is a normal end for the caller, whatever the engine throws while stopping.
      if (!signal.aborted) throw err
    } finally {
      void Promise.resolve(stream.return?.()).catch(() => {})
    }
  }
}

function toChunk(audio: SynthesizedAudio, timestampMs: number): PcmChunk {
  const { pcm } = audio
  const length = pcm.byteLength - (pcm.byteLength % 2)
  // Copy into an aligned buffer: a Buffer slice may start at an odd byte offset.
  const samples = new Int16Array(new Uint8Array(pcm.buffer, pcm.byteOffset, length).slice().buffer)
  return { samples, sampleRate: audio.sampleRate, timestampMs }
}
