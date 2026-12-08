import type { CallSession } from '../application/session'
import { silenceChunk, speechChunk, TEST_SAMPLE_RATE } from './test-audio'
import type { FakeClock } from './fake-clock'

/** Feeds a session with frames of speech or silence while moving the fake clock in step. */
export class CallDriver {
  private timestampMs = 0

  constructor(
    private readonly session: CallSession,
    private readonly clock: FakeClock,
    private readonly options: { readonly sampleRate?: number; readonly frameMs?: number } = {},
  ) {}

  /** The person talks for `ms`. */
  speak(ms: number): Promise<void> {
    return this.feed(ms, speechChunk)
  }

  /** The line is quiet for `ms`. */
  silence(ms: number): Promise<void> {
    return this.feed(ms, silenceChunk)
  }

  private async feed(ms: number, make: typeof speechChunk): Promise<void> {
    const frameMs = this.options.frameMs ?? 20
    const sampleRate = this.options.sampleRate ?? TEST_SAMPLE_RATE
    for (let elapsed = 0; elapsed < ms; elapsed += frameMs) {
      this.session.pushAudio(make(frameMs, sampleRate, this.timestampMs))
      this.timestampMs += frameMs
      await this.clock.advance(frameMs)
    }
  }
}
