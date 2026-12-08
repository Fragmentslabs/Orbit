/**
 * Mixed-radix complex FFT for any length whose prime factors are small (the Whisper frame is 400
 * = 2^4 * 5^2, not a power of two). Decimation in time, recursive over the factor list, with the
 * twiddle factors computed once per plan. Float64 internally so the features keep the precision
 * of the reference implementation.
 */

export interface FftPlan {
  readonly size: number
  /** Complex transform of `re`/`im` (length `size`), written to `outRe`/`outIm`. */
  transform(re: Float64Array, im: Float64Array, outRe: Float64Array, outIm: Float64Array): void
}

/** Prime factors of `n`, smallest first (4 is kept as 2*2 for simplicity). */
export function factorize(n: number): number[] {
  const factors: number[] = []
  let rest = n
  for (let p = 2; p * p <= rest; p += p === 2 ? 1 : 2) {
    while (rest % p === 0) {
      factors.push(p)
      rest /= p
    }
  }
  if (rest > 1) factors.push(rest)
  return factors
}

export function createFftPlan(size: number): FftPlan {
  if (!Number.isInteger(size) || size < 1) throw new Error(`FFT size must be a positive integer, got ${size}`)
  const factors = factorize(size)
  const cos = new Float64Array(size)
  const sin = new Float64Array(size)
  for (let i = 0; i < size; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / size)
    sin[i] = -Math.sin((2 * Math.PI * i) / size)
  }
  const maxRadix = factors.reduce((a, b) => Math.max(a, b), 1)
  const tmpRe = new Float64Array(maxRadix)
  const tmpIm = new Float64Array(maxRadix)

  /** Transforms the `n` samples read from `inOff` with `stride` into `out[outOff .. outOff + n)`. */
  function run(
    re: Float64Array,
    im: Float64Array,
    inOff: number,
    stride: number,
    outRe: Float64Array,
    outIm: Float64Array,
    outOff: number,
    n: number,
    level: number,
  ): void {
    if (n === 1) {
      outRe[outOff] = re[inOff]
      outIm[outOff] = im[inOff]
      return
    }
    const p = factors[level]
    const m = n / p
    for (let r = 0; r < p; r++) {
      run(re, im, inOff + r * stride, stride * p, outRe, outIm, outOff + r * m, m, level + 1)
    }
    // Butterflies: X[k + q*m] = sum_r W_n^(r*(k + q*m)) * sub_r[k], with W_n = W_size^(size/n).
    const twiddleStep = size / n
    for (let k = 0; k < m; k++) {
      for (let r = 0; r < p; r++) {
        const idx = outOff + r * m + k
        const t = (r * k * twiddleStep) % size
        tmpRe[r] = outRe[idx] * cos[t] - outIm[idx] * sin[t]
        tmpIm[r] = outRe[idx] * sin[t] + outIm[idx] * cos[t]
      }
      for (let q = 0; q < p; q++) {
        let sumRe = 0
        let sumIm = 0
        for (let r = 0; r < p; r++) {
          const t = (((r * q * m) % n) * twiddleStep) % size
          sumRe += tmpRe[r] * cos[t] - tmpIm[r] * sin[t]
          sumIm += tmpRe[r] * sin[t] + tmpIm[r] * cos[t]
        }
        outRe[outOff + q * m + k] = sumRe
        outIm[outOff + q * m + k] = sumIm
      }
    }
  }

  return {
    size,
    transform(re, im, outRe, outIm) {
      run(re, im, 0, 1, outRe, outIm, 0, size, 0)
    },
  }
}
