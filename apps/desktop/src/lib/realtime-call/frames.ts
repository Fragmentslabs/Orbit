/** Sample rate the main process expects for the microphone. */
export const CALL_CAPTURE_RATE = 16000
/** 20 ms at 16 kHz. */
export const CALL_FRAME_SAMPLES = 320

export function floatToPcm16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length)
  for (let i = 0; i < input.length; i++) {
    const v = Math.max(-1, Math.min(1, input[i]))
    out[i] = v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff)
  }
  return out
}

export function pcm16ToFloat32(input: Int16Array): Float32Array {
  const out = new Float32Array(input.length)
  for (let i = 0; i < input.length; i++) out[i] = input[i] / (input[i] < 0 ? 0x8000 : 0x7fff)
  return out
}

/** Peak level 0..1 of a PCM16 block, for the wave meter. */
export function frameLevel(frame: Int16Array): number {
  let peak = 0
  for (let i = 0; i < frame.length; i++) peak = Math.max(peak, Math.abs(frame[i]))
  return peak / 0x8000
}

/**
 * Turns microphone blocks of any size and sample rate into 16 kHz mono PCM16 frames of exactly
 * 20 ms. Streaming linear resampling, so state carries over from one block to the next.
 */
export class PcmFramer {
  private readonly step: number
  private position = 0
  private last = 0
  private pending: number[] = []

  constructor(
    inputRate: number,
    private readonly frameSamples = CALL_FRAME_SAMPLES,
    targetRate = CALL_CAPTURE_RATE,
  ) {
    this.step = inputRate / targetRate
  }

  push(block: Float32Array): Int16Array[] {
    const resampled: number[] = []
    // `position` counts input samples from the previous block's last sample (index -1).
    while (this.position < block.length) {
      const index = Math.floor(this.position)
      const frac = this.position - index
      const a = index < 0 ? this.last : block[index]
      const b = block[index + 1 < block.length ? index + 1 : index]
      resampled.push(a + (b - a) * frac)
      this.position += this.step
    }
    this.position -= block.length
    if (block.length > 0) this.last = block[block.length - 1]
    this.pending.push(...resampled)
    const frames: Int16Array[] = []
    while (this.pending.length >= this.frameSamples) {
      frames.push(floatToPcm16(Float32Array.from(this.pending.splice(0, this.frameSamples))))
    }
    return frames
  }
}
