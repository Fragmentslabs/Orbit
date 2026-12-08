import { pcm16ToFloat32 } from "./frames"

/** The slice of Web Audio the scheduler uses; real `AudioContext` satisfies it, tests fake it. */
export interface SchedulerSource {
  buffer: unknown
  connect(destination: unknown): void
  start(when: number): void
  stop(): void
}
export interface SchedulerContext {
  readonly currentTime: number
  readonly destination: unknown
  createBuffer(channels: number, length: number, sampleRate: number): { copyToChannel(data: Float32Array, channel: number): void }
  createBufferSource(): SchedulerSource
}

export type SchedulerAck = { state: "started" | "progress" | "drained"; chunks: number; playedMs: number }

const START_LEAD_S = 0.03
const PROGRESS_EVERY_S = 0.1

/**
 * Gapless playback of PCM chunks on one audio clock. Chunks are placed back to back; when the
 * queue runs dry the next chunk opens a new segment. `playedMs` counts only audio that actually
 * sounded (gaps between segments excluded) since the last flush. `tick()` yields the acks to send.
 */
export class PlaybackScheduler {
  private nextStart = 0
  private segmentStart: number | null = null
  private playedBefore = 0
  private ends: number[] = []
  private sources: SchedulerSource[] = []
  private startPending = false
  private lastProgressAt = -Infinity
  private completed = 0

  constructor(private readonly ctx: SchedulerContext) {}

  enqueue(pcm: Int16Array, sampleRate: number): void {
    if (pcm.length === 0) return
    this.settle()
    const now = this.ctx.currentTime
    const buffer = this.ctx.createBuffer(1, pcm.length, sampleRate)
    buffer.copyToChannel(pcm16ToFloat32(pcm), 0)
    const source = this.ctx.createBufferSource()
    source.buffer = buffer
    source.connect(this.ctx.destination)
    if (this.segmentStart === null) {
      this.nextStart = now + START_LEAD_S
      this.segmentStart = this.nextStart
      this.startPending = true
    }
    source.start(this.nextStart)
    this.nextStart += pcm.length / sampleRate
    this.ends.push(this.nextStart)
    this.sources.push(source)
  }

  /** Stops everything at once and forgets the queue. */
  flush(): void {
    for (const source of this.sources) {
      try {
        source.stop()
      } catch {
        // A source that never started or already ended cannot be stopped; it is silent anyway.
      }
    }
    this.sources = []
    this.ends = []
    this.nextStart = 0
    this.segmentStart = null
    this.playedBefore = 0
    this.completed = 0
    this.startPending = false
  }

  playedMs(): number {
    this.settle()
    if (this.segmentStart === null) return Math.round(this.playedBefore * 1000)
    const elapsed = Math.max(0, Math.min(this.ctx.currentTime, this.nextStart) - this.segmentStart)
    return Math.round((this.playedBefore + elapsed) * 1000)
  }

  /** The ack to send now, if any. Call it on a ~100 ms timer and right after `enqueue`. */
  tick(): SchedulerAck | null {
    const wasPlaying = this.segmentStart !== null
    this.settle()
    const base = { chunks: this.completed, playedMs: this.playedMs() }
    if (this.startPending) {
      this.startPending = false
      this.lastProgressAt = this.ctx.currentTime
      return { state: "started", ...base }
    }
    if (wasPlaying && this.segmentStart === null) return { state: "drained", ...base }
    if (this.segmentStart !== null && this.ctx.currentTime - this.lastProgressAt >= PROGRESS_EVERY_S) {
      this.lastProgressAt = this.ctx.currentTime
      return { state: "progress", ...base }
    }
    return null
  }

  get playing(): boolean {
    return this.segmentStart !== null
  }

  /** Closes the current segment when its audio has all sounded. */
  private settle(): void {
    const now = this.ctx.currentTime
    this.completed += this.ends.filter((end) => end <= now).length
    this.ends = this.ends.filter((end) => end > now)
    if (this.segmentStart !== null && now >= this.nextStart) {
      this.playedBefore += this.nextStart - this.segmentStart
      this.segmentStart = null
      this.sources = []
    }
  }
}
