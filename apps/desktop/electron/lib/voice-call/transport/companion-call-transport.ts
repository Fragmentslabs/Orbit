import type { AudioSink, CallSession, PcmChunk, Unsubscribe } from '@orbit/voice-call'
import {
  CALL_UPLINK_SAMPLE_RATE,
  classifySeq,
  decodePcm16,
  encodePcm16,
  samplesToMs,
  splitIntoFrames,
  type CallAudioRequest,
  type CallEndReason,
  type CallPlaybackRequest,
  type CompanionEvent,
} from '@orbit/shared'
import { callEventToWire } from './call-event-wire'
import type { CallSessionFactory, CallStartOptions } from './call-session-factory'
import { PlaybackLedger } from './playback-ledger'

/** Downlink messages stay small: the voice's audio goes out in pieces of this length. */
const DOWNLINK_PIECE_MS = 120
/** A hole of up to this much lost uplink audio is bridged with silence so the engine's clock holds. */
const MAX_BRIDGED_GAP_MS = 500
/** The socket holds this much unsent data (bytes) before the call is judged dead. */
const MAX_BUFFERED_BYTES = 4 * 1024 * 1024

export interface CallTransportOptions {
  readonly callId: string
  readonly options: CallStartOptions
  readonly createSession: CallSessionFactory
  /** Sends one event to the phone; never throws and never blocks. */
  readonly send: (event: CompanionEvent) => void
  /** Bytes the socket has accepted but not yet written (ws `bufferedAmount`). */
  readonly bufferedAmount?: () => number
  /** Keep taking microphone audio while the agent talks. False unless the phone cancels echo. */
  readonly fullDuplex: boolean
  /** Told once when the call is over, whatever the reason. */
  readonly onEnded?: (reason: CallEndReason) => void
  readonly now?: () => number
}

/**
 * One streaming call with one phone: an `AudioSink` whose loudspeaker is the phone, and the
 * feeder of the phone's microphone into a `CallSession`.
 *
 * Downlink: `play` cuts the voice into 120 ms pieces and sends them as `call:audio-out`;
 * `flush` bumps the epoch and tells the phone to drop its queue. What the person heard comes
 * from the phone's `call:playback` reports (`PlaybackLedger`).
 * Uplink: `call:audio` frames are decoded and pushed. Unless `fullDuplex`, frames that arrive
 * while the phone is still playing are dropped (a safety net: the phone gates its own mic too).
 */
export class CompanionCallTransport implements AudioSink {
  readonly callId: string
  private readonly ledger: PlaybackLedger
  private readonly now: () => number
  private session: CallSession | null = null
  private unsubscribe: Unsubscribe | null = null
  private closed = false
  private drainWaiters: Array<() => void> = []
  private startListeners = new Set<() => void>()
  private expectedUplinkSeq = 0
  private uplinkSamples = 0
  private lastFrameSamples = 0

  constructor(private readonly opts: CallTransportOptions) {
    this.callId = opts.callId
    this.now = opts.now ?? Date.now
    this.ledger = new PlaybackLedger(this.now)
  }

  get fullDuplex(): boolean {
    return this.opts.fullDuplex
  }

  get isClosed(): boolean {
    return this.closed
  }

  /** Builds and starts the engine. Resolves false when the call was closed meanwhile. */
  async start(): Promise<boolean> {
    const session = await this.opts.createSession(this, this.opts.options)
    if (this.closed) {
      await session.hangUp().catch(() => undefined)
      return false
    }
    this.session = session
    this.unsubscribe = session.subscribe((event) => {
      const wire = callEventToWire(event)
      if (wire) this.opts.send({ type: 'call:event', callId: this.callId, event: wire })
      if (event.type === 'error' && event.error.fatal) void this.close('error')
      else if (event.type === 'phase-changed' && event.phase === 'ended') void this.close('error')
    })
    await session.start()
    return !this.closed
  }

  // ── AudioSink (the loudspeaker is on the phone) ───────────────────────────────

  play(chunk: PcmChunk): void {
    if (this.closed) return
    if ((this.opts.bufferedAmount?.() ?? 0) > MAX_BUFFERED_BYTES) {
      void this.close('error')
      return
    }
    for (const piece of splitIntoFrames(chunk.samples, chunk.sampleRate, DOWNLINK_PIECE_MS)) {
      const seq = this.ledger.enqueue(samplesToMs(piece.length, chunk.sampleRate))
      this.opts.send({
        type: 'call:audio-out',
        callId: this.callId,
        epoch: this.ledger.epoch,
        seq,
        sampleRate: chunk.sampleRate,
        pcm: encodePcm16(piece),
      })
    }
  }

  flush(): void {
    if (this.closed) return
    const epoch = this.ledger.flush()
    this.opts.send({ type: 'call:flush', callId: this.callId, epoch })
    this.settleDrained()
  }

  playedMs(): number {
    return this.ledger.playedMs()
  }

  whenDrained(): Promise<void> {
    if (this.closed || this.ledger.isDrained()) return Promise.resolve()
    return new Promise((resolve) => this.drainWaiters.push(resolve))
  }

  onPlaybackStarted(listener: () => void): Unsubscribe {
    this.startListeners.add(listener)
    return () => {
      this.startListeners.delete(listener)
    }
  }

  // ── From the phone ─────────────────────────────────────────────────────────

  /** A microphone frame. Malformed, stale or (half-duplex) echo-prone frames are dropped. */
  pushUplink(message: CallAudioRequest): void {
    const session = this.session
    if (this.closed || !session) return
    const decoded = decodePcm16(message.pcm, message.sampleRate ?? CALL_UPLINK_SAMPLE_RATE)
    if (!decoded) return
    const { gap, stale } = classifySeq(this.expectedUplinkSeq, message.seq)
    if (stale) return
    this.expectedUplinkSeq = message.seq + 1
    if (!this.opts.fullDuplex && this.ledger.isBusy()) return
    try {
      const missing = gap * (this.lastFrameSamples || decoded.samples.length)
      if (gap > 0 && samplesToMs(missing, decoded.sampleRate) <= MAX_BRIDGED_GAP_MS) {
        this.feed(session, new Int16Array(missing), decoded.sampleRate)
      }
      this.lastFrameSamples = decoded.samples.length
      this.feed(session, decoded.samples, decoded.sampleRate)
    } catch {
      void this.close('error')
    }
  }

  applyPlayback(report: CallPlaybackRequest): void {
    if (this.closed) return
    const { accepted, started } = this.ledger.applyAck(report)
    if (!accepted) return
    if (started) for (const listener of [...this.startListeners]) listener()
    this.settleDrained()
  }

  interrupt(): void {
    if (!this.closed) this.session?.interrupt()
  }

  /** Ends the call (idempotent): hangs the engine up and tells the phone unless it is gone. */
  async close(reason: CallEndReason): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.unsubscribe?.()
    this.unsubscribe = null
    this.startListeners.clear()
    this.settleDrained(true)
    if (reason !== 'closed') this.opts.send({ type: 'call:ended', callId: this.callId, reason })
    this.opts.onEnded?.(reason)
    const session = this.session
    this.session = null
    await session?.hangUp().catch(() => undefined)
  }

  private feed(session: CallSession, samples: Int16Array, sampleRate: number): void {
    session.pushAudio({ samples, sampleRate, timestampMs: samplesToMs(this.uplinkSamples, sampleRate) })
    this.uplinkSamples += samples.length
  }

  private settleDrained(force = false): void {
    if (!force && !this.ledger.isDrained()) return
    const waiters = this.drainWaiters
    this.drainWaiters = []
    for (const resolve of waiters) resolve()
  }
}
