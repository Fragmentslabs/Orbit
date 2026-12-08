import type { PcmChunk } from '../../domain/audio'
import { chunkDurationMs } from '../../domain/audio'
import type { Clock } from '../../ports/clock'
import type { SpeechToText, SttResult, SttSession, Unsubscribe } from '../../ports/stt'
import { sleep } from '../fake-clock'
import { wordsBetween, type WordTiming } from './word-timeline'

/** The reference words of everything that will be played into a call, on the call clock. */
export class WordTimeline {
  private readonly all: WordTiming[] = []

  add(words: readonly WordTiming[]): void {
    this.all.push(...words)
  }

  between(fromMs: number, toMs: number): string {
    return wordsBetween(this.all, fromMs, toMs)
  }
}

export interface OracleSttOptions {
  readonly timeline: WordTimeline
  readonly clock: Clock
  readonly sampleRate?: number
  /** A word shows up in the live partial this long after it was spoken. */
  readonly partialLagMs?: number
  /** Time `finish()` takes (a real engine is not instant). */
  readonly finalDelayMs?: number
}

class OracleSession implements SttSession {
  private startMs: number | null = null
  private endMs = 0
  private lastPartial = ''
  private closed = false
  private readonly listeners = new Set<(text: string) => void>()

  constructor(private readonly options: OracleSttOptions) {}

  push(chunk: PcmChunk): void {
    if (this.closed) return
    this.startMs ??= chunk.timestampMs
    this.endMs = Math.max(this.endMs, chunk.timestampMs + chunkDurationMs(chunk))
    const text = this.options.timeline.between(this.startMs, this.endMs - (this.options.partialLagMs ?? 300))
    if (text === this.lastPartial) return
    this.lastPartial = text
    if (text !== '') for (const listener of [...this.listeners]) listener(text)
  }

  onPartial(listener: (text: string) => void): Unsubscribe {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  async finish(): Promise<SttResult> {
    this.closed = true
    const delay = this.options.finalDelayMs ?? 0
    if (delay > 0) await sleep(this.options.clock, delay)
    const text = this.startMs === null ? '' : this.options.timeline.between(this.startMs, this.endMs)
    return { text }
  }

  cancel(): void {
    this.closed = true
  }
}

/**
 * Recogniser that knows the reference transcript and the timing of every word, so it always
 * "hears" correctly: partials grow as audio is pushed and the final text is the reference words
 * that fall inside the audio the session received. It isolates endpointing, merging and
 * interruption logic from recognition accuracy.
 */
export class OracleStt implements SpeechToText {
  readonly id = 'oracle'
  readonly sampleRate: number

  constructor(private readonly options: OracleSttOptions) {
    this.sampleRate = options.sampleRate ?? 16000
  }

  async open(): Promise<SttSession> {
    return new OracleSession(this.options)
  }
}
