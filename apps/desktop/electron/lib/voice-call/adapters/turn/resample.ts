/**
 * Mono PCM16 to float at another sample rate, with a Hann-windowed sinc low-pass so that
 * downsampling from 24/44.1/48 kHz does not fold high frequencies back into the speech band.
 */

const ZERO_CROSSINGS = 8

function sinc(x: number): number {
  if (x === 0) return 1
  const a = Math.PI * x
  return Math.sin(a) / a
}

export function pcm16ToFloat(samples: Int16Array): Float32Array {
  const out = new Float32Array(samples.length)
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] / 32768
  return out
}

export function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate <= 0 || toRate <= 0) throw new Error(`invalid sample rate ${fromRate} -> ${toRate}`)
  if (fromRate === toRate) return input
  const ratio = fromRate / toRate
  const outLength = Math.floor(input.length / ratio)
  const out = new Float32Array(outLength)
  // Cut off at the lower of the two Nyquist frequencies; widen the kernel when downsampling.
  const cutoff = Math.min(1, toRate / fromRate)
  const half = ZERO_CROSSINGS / cutoff
  for (let i = 0; i < outLength; i++) {
    const center = i * ratio
    const from = Math.max(0, Math.ceil(center - half))
    const to = Math.min(input.length - 1, Math.floor(center + half))
    let acc = 0
    let weightSum = 0
    for (let j = from; j <= to; j++) {
      const d = j - center
      const w = cutoff * sinc(d * cutoff) * (0.5 + 0.5 * Math.cos((Math.PI * d) / half))
      acc += input[j] * w
      weightSum += w
    }
    out[i] = weightSum > 0 ? acc / weightSum : 0
  }
  return out
}
