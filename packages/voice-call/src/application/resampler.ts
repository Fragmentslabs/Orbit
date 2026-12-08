/**
 * Streaming linear resampler for mono PCM16. It keeps one sample and a fractional read position
 * between calls, so feeding a signal in chunks of any size gives the same output as feeding it
 * whole (no clicks at chunk borders).
 */
export class StreamResampler {
  private previous: number | null = null
  /**
   * Read position of the next output sample relative to index 0 of the next chunk, in units of
   * 1/toRate input samples. Integers keep the result identical for any chunking (no float drift).
   */
  private position = 0

  constructor(
    readonly fromRate: number,
    readonly toRate: number,
  ) {
    if (fromRate <= 0 || toRate <= 0) throw new RangeError('sample rates must be positive')
  }

  get isIdentity(): boolean {
    return this.fromRate === this.toRate
  }

  process(samples: Int16Array): Int16Array {
    if (this.isIdentity) return samples
    const count = samples.length
    if (count === 0) return new Int16Array(0)

    const out = new Int16Array(Math.ceil(((count + 1) * this.toRate) / this.fromRate) + 1)
    let written = 0
    let position = this.position
    for (;;) {
      const index = Math.floor(position / this.toRate)
      if (index > count - 2) break
      const fraction = (position - index * this.toRate) / this.toRate
      const a = index < 0 ? (this.previous ?? samples[0]) : samples[index]
      const b = samples[index + 1]
      out[written++] = Math.round(a + (b - a) * fraction)
      position += this.fromRate
    }
    this.position = position - count * this.toRate
    this.previous = samples[count - 1]
    return out.slice(0, written)
  }

  reset(): void {
    this.previous = null
    this.position = 0
  }
}

/** One-shot conversion of a whole buffer. The last fraction of a sample interval is dropped. */
export function resample(samples: Int16Array, fromRate: number, toRate: number): Int16Array {
  return new StreamResampler(fromRate, toRate).process(samples)
}
