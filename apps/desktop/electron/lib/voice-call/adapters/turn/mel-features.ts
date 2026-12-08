import { createFftPlan } from './fft'
import { buildMelFilterbank } from './mel-filterbank'

/** The audio format the Smart Turn model was trained on. */
export const SAMPLE_RATE = 16_000
export const N_FFT = 400
export const HOP = 160
export const N_MELS = 80
/** The model looks at the last 8 seconds. */
export const WINDOW_SECONDS = 8
export const WINDOW_SAMPLES = WINDOW_SECONDS * SAMPLE_RATE
/** Frames of the feature matrix: one per hop, the trailing partial frame dropped. */
export const N_FRAMES = WINDOW_SAMPLES / HOP
const BINS = N_FFT / 2 + 1
const LOG_FLOOR = 1e-10
const NORM_EPS = 1e-7

const fft = createFftPlan(N_FFT)
const filters = buildMelFilterbank(SAMPLE_RATE, N_FFT, N_MELS)
/** Periodic Hann window. */
const window = Float64Array.from({ length: N_FFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT))

/**
 * The audio the model expects: exactly `WINDOW_SAMPLES` floats ending at the last sample of the
 * input. Shorter input is padded with silence on the LEFT (the end of speech has to sit at the
 * right edge), longer input keeps only its last 8 seconds.
 */
export function toModelWindow(samples: Float32Array): Float32Array {
  const out = new Float32Array(WINDOW_SAMPLES)
  if (samples.length >= WINDOW_SAMPLES) {
    out.set(samples.subarray(samples.length - WINDOW_SAMPLES))
  } else {
    out.set(samples, WINDOW_SAMPLES - samples.length)
  }
  return out
}

/** Zero-mean, unit-variance over the whole window, padding included. */
function normalise(win: Float32Array): Float64Array {
  let sum = 0
  for (let i = 0; i < win.length; i++) sum += win[i]
  const mean = sum / win.length
  let sq = 0
  for (let i = 0; i < win.length; i++) sq += (win[i] - mean) ** 2
  const inv = 1 / Math.sqrt(sq / win.length + NORM_EPS)
  const out = new Float64Array(win.length)
  for (let i = 0; i < win.length; i++) out[i] = (win[i] - mean) * inv
  return out
}

/** Index into the signal after reflecting it around both ends (frames are centred on the hop). */
function reflect(index: number, length: number): number {
  if (index < 0) return -index
  if (index >= length) return 2 * (length - 1) - index
  return index
}

/**
 * Log-mel spectrogram of one 8-second window, row-major `[N_MELS][N_FRAMES]` (mel bin outer),
 * which is the layout of the model input `[1, 80, 800]`.
 *
 * Two real frames share one complex FFT (frame A in the real part, frame B in the imaginary
 * part, separated afterwards by conjugate symmetry), which halves the transform work.
 */
export function logMelFeatures(samples: Float32Array): Float32Array {
  const signal = normalise(toModelWindow(samples))
  const re = new Float64Array(N_FFT)
  const im = new Float64Array(N_FFT)
  const outRe = new Float64Array(N_FFT)
  const outIm = new Float64Array(N_FFT)
  const powerA = new Float64Array(BINS)
  const powerB = new Float64Array(BINS)
  const logMel = new Float64Array(N_MELS * N_FRAMES)
  let maxLog = -Infinity

  const project = (power: Float64Array, frame: number) => {
    for (let m = 0; m < N_MELS; m++) {
      const { start, weights } = filters[m]
      let acc = 0
      for (let i = 0; i < weights.length; i++) acc += weights[i] * power[start + i]
      const value = Math.log10(Math.max(acc, LOG_FLOOR))
      logMel[m * N_FRAMES + frame] = value
      if (value > maxLog) maxLog = value
    }
  }

  for (let frame = 0; frame < N_FRAMES; frame += 2) {
    const originA = frame * HOP - N_FFT / 2
    const originB = originA + HOP
    for (let i = 0; i < N_FFT; i++) {
      re[i] = signal[reflect(originA + i, signal.length)] * window[i]
      im[i] = signal[reflect(originB + i, signal.length)] * window[i]
    }
    fft.transform(re, im, outRe, outIm)
    for (let k = 0; k < BINS; k++) {
      const mirror = k === 0 ? 0 : N_FFT - k
      const aRe = (outRe[k] + outRe[mirror]) / 2
      const aIm = (outIm[k] - outIm[mirror]) / 2
      const bRe = (outIm[k] + outIm[mirror]) / 2
      const bIm = (outRe[mirror] - outRe[k]) / 2
      powerA[k] = aRe * aRe + aIm * aIm
      powerB[k] = bRe * bRe + bIm * bIm
    }
    project(powerA, frame)
    project(powerB, frame + 1)
  }

  const out = new Float32Array(logMel.length)
  for (let i = 0; i < logMel.length; i++) out[i] = (Math.max(logMel[i], maxLog - 8) + 4) / 4
  return out
}
