/** What the phone last reported about its loudspeaker (see `CallPlaybackRequest`). */
export interface PlaybackAck {
  readonly epoch: number
  readonly playedMs: number
  readonly upToSeq: number
  readonly playing: boolean
}

/** Tolerance when comparing "played" with "queued": the phone measures in its own clock. */
const DRAIN_TOLERANCE_MS = 25
/** How long past the expected end of the audio the ledger still believes it is playing. */
const BUSY_GRACE_MS = 1_500

/**
 * Book-keeping of what was sent to the phone and what it says it played, for one flush
 * generation ("epoch") at a time. Pure: the clock is injected.
 */
export class PlaybackLedger {
  private epochValue = 0
  private nextSeq = 0
  private queuedMs = 0
  private ack: (PlaybackAck & { at: number }) | null = null
  private busyUntil = 0
  private startedFired = false

  constructor(private readonly now: () => number) {}

  get epoch(): number {
    return this.epochValue
  }

  /** Registers an outgoing chunk and returns its sequence number. */
  enqueue(durationMs: number): number {
    const at = this.now()
    this.queuedMs += durationMs
    this.busyUntil = Math.max(this.busyUntil, at) + durationMs
    return this.nextSeq++
  }

  /** Drops everything: a new epoch begins and the old acks no longer count. */
  flush(): number {
    this.epochValue++
    this.nextSeq = 0
    this.queuedMs = 0
    this.ack = null
    this.busyUntil = 0
    this.startedFired = false
    return this.epochValue
  }

  /**
   * Applies a report from the phone. Returns `accepted: false` for a stale or nonsensical one and
   * `started: true` the first time sound is heard coming out in this burst of audio.
   */
  applyAck(ack: PlaybackAck): { accepted: boolean; started: boolean } {
    const valid =
      Number.isInteger(ack.epoch) &&
      Number.isFinite(ack.playedMs) &&
      ack.playedMs >= 0 &&
      Number.isInteger(ack.upToSeq) &&
      ack.upToSeq < this.nextSeq
    if (!valid || ack.epoch !== this.epochValue) return { accepted: false, started: false }
    this.ack = { ...ack, playedMs: Math.min(ack.playedMs, this.queuedMs), at: this.now() }
    let started = false
    if (ack.playing && !this.startedFired) {
      this.startedFired = true
      started = true
    }
    if (this.isDrained()) this.startedFired = false
    return { accepted: true, started }
  }

  /** Milliseconds of this epoch's audio the person has heard (interpolated between reports). */
  playedMs(): number {
    if (!this.ack) return 0
    if (!this.ack.playing) return this.ack.playedMs
    return Math.min(this.queuedMs, this.ack.playedMs + (this.now() - this.ack.at))
  }

  /** Everything sent has been received and played out (or nothing was sent). */
  isDrained(): boolean {
    if (this.nextSeq === 0) return true
    const ack = this.ack
    if (!ack) return false
    return !ack.playing && ack.upToSeq >= this.nextSeq - 1 && ack.playedMs >= this.queuedMs - DRAIN_TOLERANCE_MS
  }

  /** Sound is (or is about to be) coming out of the phone: its microphone hears it. */
  isBusy(): boolean {
    return !this.isDrained() && this.now() < this.busyUntil + BUSY_GRACE_MS
  }
}
