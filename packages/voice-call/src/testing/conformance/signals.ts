import type { PcmChunk } from '../../domain/audio'

/** Silence: digital zeros. */
export function silence(durationMs: number, sampleRate: number): Int16Array {
  return new Int16Array(Math.round((durationMs / 1000) * sampleRate))
}

/** Faint broadband room noise, deterministic (a small linear congruential generator). */
export function roomNoise(durationMs: number, sampleRate: number, amplitude = 60): Int16Array {
  const out = new Int16Array(Math.round((durationMs / 1000) * sampleRate))
  let seed = 12345
  for (let i = 0; i < out.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    out[i] = Math.round(((seed / 0x7fffffff) * 2 - 1) * amplitude)
  }
  return out
}

/**
 * Loud, syllable-like signal: a few harmonics of a voiced pitch with a 4 Hz amplitude envelope.
 * Not speech, but any energy- or model-free detector must treat it as speech; engines that
 * need real speech get their own audio through the suites' options.
 */
export function voicedTone(durationMs: number, sampleRate: number, amplitude = 9000): Int16Array {
  const out = new Int16Array(Math.round((durationMs / 1000) * sampleRate))
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate
    const envelope = 0.65 + 0.35 * Math.sin(2 * Math.PI * 4 * t)
    const wave =
      Math.sin(2 * Math.PI * 140 * t) + 0.6 * Math.sin(2 * Math.PI * 280 * t) + 0.4 * Math.sin(2 * Math.PI * 560 * t)
    out[i] = Math.round((amplitude * envelope * wave) / 2)
  }
  return out
}

export function concatPcm(...parts: Int16Array[]): Int16Array {
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** Cuts samples into chunks of `size`, stamping call-clock times. The last chunk may be shorter. */
export function toChunks(samples: Int16Array, sampleRate: number, size: number): PcmChunk[] {
  const chunks: PcmChunk[] = []
  for (let at = 0; at < samples.length; at += size) {
    chunks.push({
      samples: samples.subarray(at, Math.min(samples.length, at + size)),
      sampleRate,
      timestampMs: (at / sampleRate) * 1000,
    })
  }
  return chunks
}
