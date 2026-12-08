import { chunkDurationMs, type AudioSink, type Clock, type PcmChunk, type Unsubscribe } from '@orbit/voice-call'
import type { AudioOutMessage, FlushMessage, PlaybackAck } from './protocol'

export interface IpcSinkTransport {
  sendAudio(message: AudioOutMessage): void
  sendFlush(message: FlushMessage): void
}

/**
 * An `AudioSink` that plays in the renderer. Chunks go over IPC; the renderer reports what it has
 * played, and `playedMs()` interpolates between acks so an interruption cuts at the right word.
 * Acks of an older epoch (before a flush) are ignored.
 */
export class IpcSink implements AudioSink {
  private epoch = 0
  private seq = 0
  private queuedMs = 0
  private ackedMs = 0
  private ackAt = 0
  private playing = false
  private drainedChunks = 0
  private readonly started = new Set<() => void>()
  private readonly waiters = new Set<() => void>()

  constructor(
    private readonly transport: IpcSinkTransport,
    private readonly clock: Pick<Clock, 'now'>,
  ) {}

  play(chunk: PcmChunk): void {
    if (chunk.samples.length === 0) return
    // A copy: the chunk may be a view over a larger buffer that must not travel whole.
    const pcm = chunk.samples.slice()
    this.queuedMs += chunkDurationMs(chunk)
    this.transport.sendAudio({ epoch: this.epoch, seq: this.seq++, sampleRate: chunk.sampleRate, pcm })
  }

  flush(): void {
    this.epoch++
    this.seq = 0
    this.queuedMs = 0
    this.ackedMs = 0
    this.drainedChunks = 0
    this.playing = false
    this.transport.sendFlush({ epoch: this.epoch })
    this.release()
  }

  playedMs(): number {
    if (!this.playing) return Math.min(this.ackedMs, this.queuedMs)
    return Math.min(this.queuedMs, this.ackedMs + Math.max(0, this.clock.now() - this.ackAt))
  }

  whenDrained(): Promise<void> {
    if (this.isDrained()) return Promise.resolve()
    return new Promise((resolve) => {
      this.waiters.add(resolve)
    })
  }

  onPlaybackStarted(listener: () => void): Unsubscribe {
    this.started.add(listener)
    return () => {
      this.started.delete(listener)
    }
  }

  /** Feeds an ack received from the renderer. */
  handleAck(ack: PlaybackAck): void {
    if (ack.epoch !== this.epoch) return
    this.ackedMs = Math.min(ack.playedMs, this.queuedMs)
    this.ackAt = this.clock.now()
    this.drainedChunks = ack.chunks
    if (ack.state === 'started') {
      this.playing = true
      for (const listener of [...this.started]) listener()
    } else if (ack.state === 'progress') {
      this.playing = true
    } else {
      this.playing = false
      if (this.isDrained()) this.release()
    }
  }

  private isDrained(): boolean {
    return this.seq === 0 || (!this.playing && this.drainedChunks >= this.seq)
  }

  private release(): void {
    for (const resolve of [...this.waiters]) resolve()
    this.waiters.clear()
  }
}
