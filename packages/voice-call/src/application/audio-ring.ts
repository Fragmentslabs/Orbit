import type { PcmChunk } from '../domain/audio'

/** Fixed-size ring of the most recent mono PCM16 samples, at one sample rate. */
export class AudioRing {
  private readonly buffer: Int16Array
  private writeIndex = 0
  private filled = 0
  private endTimestampMs = 0

  constructor(
    readonly sampleRate: number,
    maxMs: number,
  ) {
    this.buffer = new Int16Array(Math.max(1, Math.round((sampleRate * maxMs) / 1000)))
  }

  get durationMs(): number {
    return (this.filled / this.sampleRate) * 1000
  }

  append(chunk: PcmChunk): void {
    const capacity = this.buffer.length
    const samples = chunk.samples.length > capacity ? chunk.samples.subarray(chunk.samples.length - capacity) : chunk.samples
    const firstPart = Math.min(samples.length, capacity - this.writeIndex)
    this.buffer.set(samples.subarray(0, firstPart), this.writeIndex)
    this.buffer.set(samples.subarray(firstPart), 0)
    this.writeIndex = (this.writeIndex + samples.length) % capacity
    this.filled = Math.min(capacity, this.filled + samples.length)
    this.endTimestampMs = chunk.timestampMs + (chunk.samples.length / chunk.sampleRate) * 1000
  }

  /** The last `ms` milliseconds (or less when fewer are stored), oldest first; null when empty. */
  recent(ms: number): PcmChunk | null {
    const wanted = Math.min(this.filled, Math.round((this.sampleRate * ms) / 1000))
    if (wanted <= 0) return null
    const out = new Int16Array(wanted)
    const start = (this.writeIndex - wanted + this.buffer.length) % this.buffer.length
    const firstPart = Math.min(wanted, this.buffer.length - start)
    out.set(this.buffer.subarray(start, start + firstPart), 0)
    out.set(this.buffer.subarray(0, wanted - firstPart), firstPart)
    return {
      samples: out,
      sampleRate: this.sampleRate,
      timestampMs: this.endTimestampMs - (wanted / this.sampleRate) * 1000,
    }
  }
}
