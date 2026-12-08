import type { CallSession } from '../../application/session'
import type { FakeClock } from '../fake-clock'

export interface ReplaySourceOptions {
  /** Chunk size, in milliseconds of audio (default 20, like a microphone callback). */
  readonly frameMs?: number
  /** Awaited after every frame; lets a real (non-virtual) engine make progress. */
  readonly afterFrame?: () => Promise<void>
}

/**
 * Plays PCM into a call in small chunks while moving the call's fake clock in step, so a 10 s
 * clip replays in milliseconds of real time. Chunk timestamps are call-clock times.
 */
export class ReplaySource {
  constructor(
    private readonly session: CallSession,
    private readonly clock: FakeClock,
    private readonly options: ReplaySourceOptions = {},
  ) {}

  get nowMs(): number {
    return this.clock.now()
  }

  async play(samples: Int16Array, sampleRate: number): Promise<void> {
    const frame = Math.max(1, Math.round((sampleRate * (this.options.frameMs ?? 20)) / 1000))
    for (let start = 0; start < samples.length; start += frame) {
      const chunk = samples.subarray(start, Math.min(samples.length, start + frame))
      this.session.pushAudio({ samples: chunk, sampleRate, timestampMs: this.clock.now() })
      await this.clock.advance((chunk.length / sampleRate) * 1000)
      await this.options.afterFrame?.()
    }
  }

  /** Digital silence for `ms`. */
  silence(ms: number, sampleRate = 16000): Promise<void> {
    return this.play(new Int16Array(Math.round((sampleRate * ms) / 1000)), sampleRate)
  }
}
