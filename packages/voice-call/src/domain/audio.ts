/**
 * A block of mono PCM16 audio.
 *
 * `timestampMs` is the time the block was captured (input) or scheduled (output) on the call
 * clock, in milliseconds since the call started. Adapters must not rely on wall-clock time.
 */
export interface PcmChunk {
  readonly samples: Int16Array
  readonly sampleRate: number
  readonly timestampMs: number
}

/** Duration of a chunk in milliseconds. */
export function chunkDurationMs(chunk: Pick<PcmChunk, 'samples' | 'sampleRate'>): number {
  return (chunk.samples.length / chunk.sampleRate) * 1000
}
