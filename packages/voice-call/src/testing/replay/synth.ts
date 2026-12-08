/** One piece of a synthetic utterance: speech (with the words it stands for) or a pause. */
export type SynthPart = { readonly speechMs: number; readonly text: string } | { readonly pauseMs: number }

export interface SynthOptions {
  readonly sampleRate?: number
  readonly seed?: number
  /** Silence before the first and after the last part. */
  readonly edgeMs?: number
  /** Level of speech, RMS in dBFS. */
  readonly levelDb?: number
}

function prng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A speech-like burst: band-limited noise (about 150-3000 Hz) with a syllable rhythm and soft edges. */
export function speechBurst(ms: number, sampleRate: number, levelDb: number, random: () => number): Float64Array {
  const count = Math.round((sampleRate * ms) / 1000)
  const out = new Float64Array(count)
  const high = 1 - Math.exp((-2 * Math.PI * 3000) / sampleRate)
  const low = 1 - Math.exp((-2 * Math.PI * 150) / sampleRate)
  let a = 0
  let b = 0
  const phase = random() * Math.PI * 2
  const edge = Math.min(count / 2, (sampleRate * 25) / 1000)
  let energy = 0
  for (let i = 0; i < count; i++) {
    const noise = random() * 2 - 1
    a += high * (noise - a)
    b += low * (noise - b)
    const syllable = 0.7 + 0.3 * Math.sin((2 * Math.PI * 4.5 * i) / sampleRate + phase) ** 2
    const fade = Math.min(1, i / edge, (count - 1 - i) / edge)
    out[i] = (a - b) * syllable * fade
    energy += out[i] * out[i]
  }
  const rms = Math.sqrt(energy / Math.max(1, count))
  const gain = rms > 0 ? 10 ** (levelDb / 20) / rms : 0
  for (let i = 0; i < count; i++) out[i] *= gain
  return out
}

/** Renders the parts into one clip (mono PCM16) with faint dither as a noise floor. Deterministic. */
export function synthesizeSpeech(parts: readonly SynthPart[], options: SynthOptions = {}): { samples: Int16Array; sampleRate: number } {
  const sampleRate = options.sampleRate ?? 16000
  const random = prng(options.seed ?? 1)
  const levelDb = options.levelDb ?? -20
  const edgeMs = options.edgeMs ?? 400
  const pieces: Float64Array[] = [new Float64Array(Math.round((sampleRate * edgeMs) / 1000))]
  for (const part of parts) {
    pieces.push('speechMs' in part ? speechBurst(part.speechMs, sampleRate, levelDb, random) : new Float64Array(Math.round((sampleRate * part.pauseMs) / 1000)))
  }
  pieces.push(new Float64Array(Math.round((sampleRate * edgeMs) / 1000)))
  const total = pieces.reduce((sum, piece) => sum + piece.length, 0)
  const samples = new Int16Array(total)
  let cursor = 0
  for (const piece of pieces) {
    for (let i = 0; i < piece.length; i++) {
      const dither = (random() * 2 - 1) * 4
      samples[cursor + i] = Math.max(-32768, Math.min(32767, Math.round(piece[i] * 32768 + dither)))
    }
    cursor += piece.length
  }
  return { samples, sampleRate }
}

/** The reference transcript of a synthetic clip: the text of its speech parts, in order. */
export function synthText(parts: readonly SynthPart[]): string {
  return parts.flatMap((part) => ('text' in part ? [part.text] : [])).join(' ')
}
