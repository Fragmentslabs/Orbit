import { describe, expect, it } from 'vitest'
import { N_FRAMES, N_MELS, WINDOW_SAMPLES, logMelFeatures, toModelWindow } from './mel-features'
import { createFftPlan, factorize } from './fft'
import { buildMelFilterbank } from './mel-filterbank'
import reference from './fixtures/reference.json'

function decodePcm(b64: string): Float32Array {
  const bytes = Buffer.from(b64, 'base64')
  const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2)
  return Float32Array.from(int16, (v) => v / 32768)
}

describe('fft', () => {
  it('factorises 400 into small primes', () => {
    expect(factorize(400)).toEqual([2, 2, 2, 2, 5, 5])
  })

  it('matches a direct DFT for n = 400', () => {
    const n = 400
    const re = Float64Array.from({ length: n }, (_, i) => Math.sin(i * 0.37) + (i % 7) * 0.1)
    const im = new Float64Array(n)
    const outRe = new Float64Array(n)
    const outIm = new Float64Array(n)
    createFftPlan(n).transform(re, im, outRe, outIm)
    let worst = 0
    for (const k of [0, 1, 17, 199, 200, 201, 399]) {
      let sr = 0
      let si = 0
      for (let t = 0; t < n; t++) {
        sr += re[t] * Math.cos((2 * Math.PI * k * t) / n)
        si -= re[t] * Math.sin((2 * Math.PI * k * t) / n)
      }
      worst = Math.max(worst, Math.abs(sr - outRe[k]), Math.abs(si - outIm[k]))
    }
    expect(worst).toBeLessThan(1e-9)
  })
})

describe('mel filterbank', () => {
  it('has 80 filters over 201 bins', () => {
    const bank = buildMelFilterbank(16000, 400, 80)
    expect(bank).toHaveLength(80)
    for (const f of bank) expect(f.start + f.weights.length).toBeLessThanOrEqual(201)
  })
})

describe('toModelWindow', () => {
  it('pads short audio on the left and keeps the end of long audio', () => {
    const short = toModelWindow(Float32Array.of(1, 2, 3))
    expect(short).toHaveLength(WINDOW_SAMPLES)
    expect(Array.from(short.subarray(-3))).toEqual([1, 2, 3])
    expect(short[0]).toBe(0)
    const long = Float32Array.from({ length: WINDOW_SAMPLES + 5 }, (_, i) => i)
    expect(toModelWindow(long)[WINDOW_SAMPLES - 1]).toBe(WINDOW_SAMPLES + 4)
    expect(toModelWindow(long)[0]).toBe(5)
  })
})

describe('logMelFeatures vs the reference', () => {
  it.each(reference.features)('matches the reference for $name', (fixture) => {
    const features = logMelFeatures(decodePcm(fixture.pcm))
    expect(features).toHaveLength(N_MELS * N_FRAMES)
    expect(fixture.shape).toEqual([N_MELS, N_FRAMES])
    let worst = 0
    let total = 0
    for (let m = 0; m < N_MELS; m++) {
      worst = Math.max(worst, Math.abs(features[m * N_FRAMES] - fixture.first[m]))
      for (let j = 0; j < reference.tailFrames; j++) {
        const mine = features[m * N_FRAMES + (N_FRAMES - reference.tailFrames + j)]
        worst = Math.max(worst, Math.abs(mine - fixture.tail[m][j]))
      }
    }
    for (const v of features) total += v
    expect(worst).toBeLessThan(1e-4)
    expect(Math.abs(total - fixture.sum) / Math.abs(fixture.sum || 1)).toBeLessThan(1e-4)
    console.info(`[${fixture.name}] max abs error ${worst.toExponential(2)}`)
  })

  it('computes a full window well under 100 ms', () => {
    const audio = decodePcm(reference.probabilities[2].pcm)
    logMelFeatures(audio)
    const t0 = performance.now()
    const runs = 5
    for (let i = 0; i < runs; i++) logMelFeatures(audio)
    const ms = (performance.now() - t0) / runs
    console.info(`feature extraction: ${ms.toFixed(1)} ms per 8 s window`)
    expect(ms).toBeLessThan(100)
  })
})
