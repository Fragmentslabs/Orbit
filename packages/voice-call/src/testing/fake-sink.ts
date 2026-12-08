import type { PcmChunk } from '../domain/audio'
import { chunkDurationMs } from '../domain/audio'
import type { AudioSink } from '../ports/audio-io'
import type { Clock } from '../ports/clock'
import type { Unsubscribe } from '../ports/stt'

/**
 * Sink that records what it is given and simulates playback on the clock: audio plays in real
 * (fake) time as soon as it is queued, so `playedMs()` grows as the clock advances.
 */
export class FakeSink implements AudioSink {
  /** Every chunk handed to `play`, since the last flush. */
  played: PcmChunk[] = []
  /** Number of times the sink was flushed. */
  flushes = 0
  /** Every chunk ever handed to `play`, across flushes. */
  readonly allChunks: PcmChunk[] = []
  private baseMs = 0
  private segmentStart: number | null = null
  private queuedEnd = 0
  private readonly started = new Set<() => void>()
  private readonly waiters = new Set<() => void>()

  constructor(private readonly clock: Clock) {}

  play(chunk: PcmChunk): void {
    const now = this.clock.now()
    this.played.push(chunk)
    this.allChunks.push(chunk)
    const duration = chunkDurationMs(chunk)
    if (this.segmentStart === null || this.queuedEnd <= now) {
      if (this.segmentStart !== null) this.baseMs += this.queuedEnd - this.segmentStart
      this.segmentStart = now
      this.queuedEnd = now + duration
      for (const listener of [...this.started]) listener()
    } else {
      this.queuedEnd += duration
    }
  }

  flush(): void {
    this.flushes++
    this.played = []
    this.baseMs = 0
    this.segmentStart = null
    this.queuedEnd = 0
    for (const resolve of [...this.waiters]) resolve()
  }

  playedMs(): number {
    if (this.segmentStart === null) return this.baseMs
    return this.baseMs + Math.max(0, Math.min(this.clock.now(), this.queuedEnd) - this.segmentStart)
  }

  whenDrained(): Promise<void> {
    return new Promise((resolve) => {
      let handle: unknown
      const done = (): void => {
        this.waiters.delete(done)
        this.clock.clearTimeout(handle)
        resolve()
      }
      const check = (): void => {
        const remaining = this.queuedEnd - this.clock.now()
        if (this.segmentStart === null || remaining <= 0) done()
        else handle = this.clock.setTimeout(check, remaining)
      }
      this.waiters.add(done)
      check()
    })
  }

  onPlaybackStarted(listener: () => void): Unsubscribe {
    this.started.add(listener)
    return () => {
      this.started.delete(listener)
    }
  }
}
