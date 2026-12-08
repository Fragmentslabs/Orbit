/**
 * The accounting of the call's loudspeaker, with no platform code: streamed PCM chunks are merged
 * into short segments (each becomes one WAV in a gapless playlist), and the playlist's position
 * is turned into "how much of this answer was heard" for the desktop. The real player is behind
 * `SegmentPlayer` (see call-playback.ts), so all of this runs in tests.
 */

/** Segments are cut at this much audio, or when the burst of chunks ends. */
export const SEGMENT_TARGET_MS = 240
/** A burst is over when no chunk arrived for this long: the partial segment is cut and queued. */
export const SEGMENT_MAX_WAIT_MS = 25
/** Reports of a moving position are sent at most this often. */
export const REPORT_EVERY_MS = 100

export interface SegmentPlayer {
  /** Appends a WAV (base64) to the playlist as segment `index`. */
  addSegment(wavBase64: string, index: number): void
  /** Starts (or resumes) playing at segment `index`. */
  playFrom(index: number): void
  /** Stops and empties the playlist and deletes its files. */
  clear(): void
}

export interface PlaybackReport {
  epoch: number
  playedMs: number
  upToSeq: number
  playing: boolean
}

export interface PlayerStatus {
  /** Index of the segment the playlist is on. */
  index: number
  /** Position inside that segment, in seconds. */
  timeSec: number
  playing: boolean
  /** The playlist reached the end of its last track. */
  finished: boolean
}

export interface PlaybackCoreDeps {
  readonly player: SegmentPlayer
  readonly toWav: (samples: Int16Array, sampleRate: number) => string
  readonly onReport: (report: PlaybackReport) => void
  readonly now: () => number
  readonly schedule: (fn: () => void, ms: number) => () => void
}

export interface IncomingChunk {
  epoch: number
  seq: number
  sampleRate: number
  samples: Int16Array
}

/** Position of playback in ms: whole segments behind the current one plus the time inside it. */
export function playedFromPosition(durationsMs: readonly number[], index: number, timeSec: number): number {
  let total = 0
  for (let i = 0; i < Math.min(index, durationsMs.length); i++) total += durationsMs[i]
  const inside = index < durationsMs.length ? Math.min(Math.max(timeSec, 0) * 1000, durationsMs[index]) : 0
  return Math.round(total + inside)
}

export class PlaybackCore {
  private epoch = 0
  private upToSeq = -1
  private durations: number[] = []
  private pending: Int16Array[] = []
  private pendingRate = 0
  private pendingMs = 0
  private cancelCut: (() => void) | null = null
  private playing = false
  private finishedAll = false
  private lastReport: PlaybackReport | null = null
  private lastReportAt = 0
  private nextSeqExpected = 0

  constructor(private readonly deps: PlaybackCoreDeps) {}

  get currentEpoch(): number {
    return this.epoch
  }

  /** Agent audio is queued, pending or playing: the microphone must stay shut (half-duplex). */
  get active(): boolean {
    return this.pending.length > 0 || (this.durations.length > 0 && !this.finishedAll)
  }

  /** A chunk from the desktop. Stale epochs and out-of-order seqs are dropped. */
  receive(chunk: IncomingChunk): void {
    if (chunk.epoch < this.epoch) return
    if (chunk.epoch > this.epoch) this.reset(chunk.epoch)
    if (chunk.seq < this.nextSeqExpected || chunk.samples.length === 0) return
    this.nextSeqExpected = chunk.seq + 1
    this.upToSeq = chunk.seq
    if (this.pending.length > 0 && this.pendingRate !== chunk.sampleRate) this.cut()
    this.pending.push(chunk.samples)
    this.pendingRate = chunk.sampleRate
    this.pendingMs += (chunk.samples.length / chunk.sampleRate) * 1000
    if (this.pendingMs >= SEGMENT_TARGET_MS) {
      this.cut()
    } else if (!this.cancelCut) {
      this.cancelCut = this.deps.schedule(() => {
        this.cancelCut = null
        this.cut()
      }, SEGMENT_MAX_WAIT_MS)
    }
  }

  /** The desktop said stop: drop everything and start the new epoch. */
  flush(epoch: number): void {
    if (epoch < this.epoch) return
    this.reset(epoch)
    this.emit(true)
  }

  /** Feed from the player's status updates. */
  onStatus(status: PlayerStatus): void {
    if (this.durations.length === 0) return
    this.finishedAll = status.finished && status.index >= this.durations.length - 1
    this.playing = status.playing && !this.finishedAll
    this.playedMs = this.finishedAll
      ? this.durations.reduce((a, b) => a + b, 0)
      : playedFromPosition(this.durations, status.index, status.timeSec)
    this.emit(false)
  }

  /** Drops timers and the playlist (hang-up). */
  dispose(): void {
    this.reset(this.epoch)
  }

  private playedMs = 0

  private cut(): void {
    this.cancelCut?.()
    this.cancelCut = null
    if (this.pending.length === 0) return
    const total = this.pending.reduce((n, p) => n + p.length, 0)
    const merged = new Int16Array(total)
    let offset = 0
    for (const part of this.pending) {
      merged.set(part, offset)
      offset += part.length
    }
    const rate = this.pendingRate
    this.pending = []
    this.pendingMs = 0
    const index = this.durations.length
    this.durations.push((total / rate) * 1000)
    this.deps.player.addSegment(this.deps.toWav(merged, rate), index)
    // First segment, or the playlist ran dry before this one arrived: start it.
    if (!this.playing || this.finishedAll) {
      this.finishedAll = false
      this.deps.player.playFrom(index)
    }
    this.emit(true)
  }

  private reset(epoch: number): void {
    this.cancelCut?.()
    this.cancelCut = null
    this.deps.player.clear()
    this.epoch = epoch
    this.upToSeq = -1
    this.nextSeqExpected = 0
    this.durations = []
    this.pending = []
    this.pendingMs = 0
    this.playing = false
    this.finishedAll = false
    this.playedMs = 0
    this.lastReport = null
  }

  private emit(force: boolean): void {
    const now = this.deps.now()
    const report: PlaybackReport = {
      epoch: this.epoch,
      playedMs: this.playedMs,
      upToSeq: this.upToSeq,
      playing: this.playing,
    }
    const last = this.lastReport
    const changed = !last || last.playing !== report.playing || last.upToSeq !== report.upToSeq
    if (!force && !changed && now - this.lastReportAt < REPORT_EVERY_MS) return
    if (!force && last && !changed && report.playedMs === last.playedMs) return
    this.lastReport = report
    this.lastReportAt = now
    this.deps.onReport(report)
  }
}
