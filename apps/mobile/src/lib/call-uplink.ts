/**
 * Pure logic of the microphone side of the streaming call: cutting the capture into fixed frames,
 * the half-duplex gate, and a bounded send queue that drops the OLDEST frame when congested.
 */

/** Uplink frame length. 30 ms = 480 samples at 16 kHz, inside the protocol's 20-40 ms window. */
export const UPLINK_FRAME_MS = 30
export const UPLINK_SAMPLE_RATE = 16_000
/** At most this many frames wait for the socket (~0.75 s): older audio is worthless to a live call. */
export const UPLINK_MAX_QUEUED_FRAMES = 25
/** Above this many unsent bytes in the socket, frames stay in the queue instead of being written. */
export const UPLINK_MAX_BUFFERED_BYTES = 64 * 1024
/** After the agent's audio ends the loudspeaker still rings in the room: keep the mic shut a bit. */
export const HALF_DUPLEX_TAIL_MS = 350

/** Collects capture buffers of any size and hands out frames of exactly `frameSamples`. */
export class FrameAccumulator {
  private pending = new Int16Array(0)

  constructor(private readonly frameSamples: number) {}

  push(samples: Int16Array): Int16Array[] {
    const merged = new Int16Array(this.pending.length + samples.length)
    merged.set(this.pending)
    merged.set(samples, this.pending.length)
    const frames: Int16Array[] = []
    let offset = 0
    while (merged.length - offset >= this.frameSamples) {
      frames.push(merged.slice(offset, offset + this.frameSamples))
      offset += this.frameSamples
    }
    this.pending = merged.slice(offset)
    return frames
  }

  reset(): void {
    this.pending = new Int16Array(0)
  }
}

/** Linear resampling, for hardware that does not deliver the requested 16 kHz. */
export function resampleLinear(samples: Int16Array, from: number, to: number): Int16Array {
  if (from === to || samples.length === 0) return samples
  const length = Math.max(1, Math.round((samples.length * to) / from))
  const out = new Int16Array(length)
  const ratio = from / to
  for (let i = 0; i < length; i++) {
    const pos = i * ratio
    const base = Math.floor(pos)
    const a = samples[Math.min(base, samples.length - 1)]
    const b = samples[Math.min(base + 1, samples.length - 1)]
    out[i] = Math.round(a + (b - a) * (pos - base))
  }
  return out
}

export interface MicGateState {
  readonly fullDuplex: boolean
  /** Agent audio is queued or playing on the phone. */
  readonly playbackActive: boolean
  /** When the agent's audio last stopped (ms, same clock as `now`), or null if it never played. */
  readonly playbackEndedAt: number | null
  readonly now: number
}

/**
 * Whether microphone audio may be sent. Half-duplex (no echo cancellation on the phone): shut
 * while the agent's voice plays and for a short tail after it. Nothing is sent while shut (not
 * even silence); the desktop bridges the timing gap. Full duplex: always open.
 */
export function micOpen(state: MicGateState): boolean {
  if (state.fullDuplex) return true
  if (state.playbackActive) return false
  return state.playbackEndedAt === null || state.now - state.playbackEndedAt >= HALF_DUPLEX_TAIL_MS
}

export interface UplinkFrame {
  readonly seq: number
  readonly samples: Int16Array
}

/** Bounded FIFO of microphone frames; when full the oldest is dropped and counted. */
export class UplinkQueue {
  private frames: UplinkFrame[] = []
  private nextSeq = 0
  private droppedCount = 0

  constructor(private readonly maxFrames = UPLINK_MAX_QUEUED_FRAMES) {}

  /** Numbers the frame (seq counts every frame ever captured, so drops show as gaps). */
  enqueue(samples: Int16Array): void {
    this.frames.push({ seq: this.nextSeq++, samples })
    while (this.frames.length > this.maxFrames) {
      this.frames.shift()
      this.droppedCount++
    }
  }

  /** Takes the queued frames while `canSend()` says the socket has room. */
  drain(canSend: () => boolean): UplinkFrame[] {
    const out: UplinkFrame[] = []
    while (this.frames.length > 0 && canSend()) out.push(this.frames.shift()!)
    return out
  }

  get size(): number {
    return this.frames.length
  }

  get dropped(): number {
    return this.droppedCount
  }

  clear(): void {
    this.frames = []
  }
}
