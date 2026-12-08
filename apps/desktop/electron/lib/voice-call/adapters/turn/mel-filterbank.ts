/** Slaney-scale mel filterbank with area normalisation, as used by Whisper-style features. */

const F_SP = 200 / 3
const MIN_LOG_HZ = 1000
const MIN_LOG_MEL = MIN_LOG_HZ / F_SP
const LOG_STEP = Math.log(6.4) / 27

export function hzToMel(hz: number): number {
  return hz < MIN_LOG_HZ ? hz / F_SP : MIN_LOG_MEL + Math.log(hz / MIN_LOG_HZ) / LOG_STEP
}

export function melToHz(mel: number): number {
  return mel < MIN_LOG_MEL ? mel * F_SP : MIN_LOG_HZ * Math.exp(LOG_STEP * (mel - MIN_LOG_MEL))
}

/** One triangular filter, stored sparsely: `weights[i]` applies to FFT bin `start + i`. */
export interface MelFilter {
  readonly start: number
  readonly weights: Float64Array
}

export function buildMelFilterbank(sampleRate: number, nFft: number, nMels: number): MelFilter[] {
  const bins = nFft / 2 + 1
  const binHz = (bin: number) => (bin * sampleRate) / nFft
  const lowMel = hzToMel(0)
  const highMel = hzToMel(sampleRate / 2)
  const edges: number[] = []
  for (let i = 0; i < nMels + 2; i++) {
    edges.push(melToHz(lowMel + ((highMel - lowMel) * i) / (nMels + 1)))
  }
  const filters: MelFilter[] = []
  for (let m = 0; m < nMels; m++) {
    const [left, center, right] = [edges[m], edges[m + 1], edges[m + 2]]
    const norm = 2 / (right - left)
    const weights: number[] = []
    let start = -1
    for (let bin = 0; bin < bins; bin++) {
      const hz = binHz(bin)
      const w = Math.max(0, Math.min((hz - left) / (center - left), (right - hz) / (right - center)))
      if (w > 0) {
        if (start < 0) start = bin
        weights.push(w * norm)
      } else if (start >= 0) {
        break
      }
    }
    filters.push({ start: Math.max(start, 0), weights: Float64Array.from(weights) })
  }
  return filters
}
