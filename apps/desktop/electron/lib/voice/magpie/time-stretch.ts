/**
 * Pitch-preserving time stretch (WSOLA) for 16-bit mono PCM.
 *
 * The Magpie runtime only speaks at its natural pace (it rejects any `speed` other than 1.0), so
 * the pace preference is applied here, on each piece of audio it returns. WSOLA overlaps short
 * windows of the original and, for each one, picks the spot (within `TOLERANCE` samples of the
 * nominal one) whose waveform best continues the previous window — that is what keeps the voice
 * from getting "robotic" or changing pitch when the audio is sped up or slowed down.
 *
 * `rate` > 1 makes the speech faster (shorter audio), < 1 slower. It is clamped to 0.5–2, the
 * same range the speed preference allows.
 */

const FRAME = 1024
const HOP = FRAME / 2
const TOLERANCE = 256
/** Candidates are tried every `SEARCH_STEP` samples: half the cost, no audible difference. */
const SEARCH_STEP = 2

export const MIN_RATE = 0.5
export const MAX_RATE = 2

/** Below this distance from 1 the stretch is skipped (nobody hears 0.5 %). */
const NEUTRAL_EPSILON = 0.01

const WINDOW = Float32Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME))

export function timeStretch(input: Int16Array, requestedRate: number): Int16Array {
  const rate = Math.min(MAX_RATE, Math.max(MIN_RATE, Number.isFinite(requestedRate) ? requestedRate : 1))
  if (Math.abs(rate - 1) < NEUTRAL_EPSILON || input.length < FRAME * 2) return input

  const outLength = Math.floor(input.length / rate)
  const sum = new Float32Array(outLength + FRAME)
  const weight = new Float32Array(outLength + FRAME)
  const maxPos = input.length - FRAME
  const analysisHop = HOP * rate

  let prevPos = 0
  for (let k = 0; ; k++) {
    const outPos = k * HOP
    if (outPos >= outLength) break

    let pos = 0
    if (k > 0) {
      // The natural continuation of the previous window is what the new one should line up with.
      const target = prevPos + HOP
      const nominal = Math.round(k * analysisHop)
      const lo = Math.max(0, nominal - TOLERANCE)
      const hi = Math.min(maxPos, nominal + TOLERANCE)
      if (target > maxPos || lo > hi) break
      let best = -Infinity
      pos = Math.min(hi, Math.max(lo, nominal))
      for (let candidate = lo; candidate <= hi; candidate += SEARCH_STEP) {
        let corr = 0
        for (let i = 0; i < HOP; i += 2) corr += input[candidate + i] * input[target + i]
        if (corr > best) {
          best = corr
          pos = candidate
        }
      }
    }

    for (let i = 0; i < FRAME; i++) {
      sum[outPos + i] += WINDOW[i] * input[pos + i]
      weight[outPos + i] += WINDOW[i]
    }
    prevPos = pos
  }

  const out = new Int16Array(outLength)
  for (let i = 0; i < outLength; i++) {
    const w = weight[i]
    const value = w > 1e-6 ? sum[i] / w : 0
    out[i] = Math.max(-32768, Math.min(32767, Math.round(value)))
  }
  return out
}

/** Same stretch for a little-endian PCM16 buffer (what the engine delivers). */
export function stretchPcm16(pcm: Buffer, rate: number): Buffer {
  const samples = new Int16Array(pcm.length >> 1)
  for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2)
  const stretched = timeStretch(samples, rate)
  if (stretched === samples) return pcm
  const out = Buffer.alloc(stretched.length * 2)
  for (let i = 0; i < stretched.length; i++) out.writeInt16LE(stretched[i], i * 2)
  return out
}
