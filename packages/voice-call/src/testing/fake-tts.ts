import type { PcmChunk } from '../domain/audio'
import type { Clock } from '../ports/clock'
import type { SpeechRequest, TextToSpeech } from '../ports/tts'
import { sleep } from './fake-clock'

export interface FakeTtsOptions {
  readonly sampleRate?: number
  readonly chunksPerSentence?: number
  /** Duration of each audio chunk. */
  readonly chunkMs?: number
  /** Time it takes to produce each chunk (0 = instant). */
  readonly chunkDelayMs?: number
  /** Sentences for which synthesis throws. */
  readonly failOn?: (text: string) => boolean
}

/** Synthesiser that yields silent chunks of a fixed length and logs what it was asked. */
export class FakeTts implements TextToSpeech {
  readonly id = 'fake-tts'
  /** Texts in the order synthesis started. */
  readonly calls: string[] = []
  /** `start:<text>`, `end:<text>`, `abort:<text>` in the order they happened. */
  readonly log: string[] = []
  private readonly options: Required<Omit<FakeTtsOptions, 'failOn'>> & Pick<FakeTtsOptions, 'failOn'>

  constructor(
    private readonly clock: Clock,
    options: FakeTtsOptions = {},
  ) {
    this.options = {
      sampleRate: options.sampleRate ?? 24000,
      chunksPerSentence: options.chunksPerSentence ?? 2,
      chunkMs: options.chunkMs ?? 250,
      chunkDelayMs: options.chunkDelayMs ?? 0,
      failOn: options.failOn,
    }
  }

  async *synthesize(request: SpeechRequest, signal: AbortSignal): AsyncIterable<PcmChunk> {
    const { text } = request
    this.calls.push(text)
    this.log.push(`start:${text}`)
    if (this.options.failOn?.(text)) throw new Error('fake tts: synthesis failed')
    for (let i = 0; i < this.options.chunksPerSentence; i++) {
      if (this.options.chunkDelayMs > 0) await sleep(this.clock, this.options.chunkDelayMs, signal)
      if (signal.aborted) {
        this.log.push(`abort:${text}`)
        return
      }
      const samples = new Int16Array(Math.round((this.options.sampleRate * this.options.chunkMs) / 1000))
      yield { samples, sampleRate: this.options.sampleRate, timestampMs: 0 }
    }
    this.log.push(`end:${text}`)
  }
}
