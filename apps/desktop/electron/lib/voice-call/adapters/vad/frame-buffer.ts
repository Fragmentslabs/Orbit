/**
 * Regroups audio of any chunk size into fixed windows, which is what frame-based detectors need.
 * Keeps the remainder between calls.
 */
export class FrameBuffer {
  private rest = new Int16Array(0)

  constructor(readonly frameSize: number) {
    if (!Number.isInteger(frameSize) || frameSize <= 0) throw new RangeError('frameSize must be a positive integer')
  }

  /** Appends samples and returns every complete window now available (possibly none). */
  push(samples: Int16Array): Int16Array[] {
    let all = samples
    if (this.rest.length > 0) {
      all = new Int16Array(this.rest.length + samples.length)
      all.set(this.rest)
      all.set(samples, this.rest.length)
    }
    const frames: Int16Array[] = []
    let at = 0
    for (; at + this.frameSize <= all.length; at += this.frameSize) frames.push(all.subarray(at, at + this.frameSize))
    this.rest = all.slice(at)
    return frames
  }

  reset(): void {
    this.rest = new Int16Array(0)
  }
}
