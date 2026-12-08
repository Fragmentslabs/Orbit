/**
 * Pure helpers of the streaming call's audio on the wire: PCM16 <-> base64, frame sizes and
 * sequence accounting. No Buffer, no btoa (Hermes ships neither), no platform code, so the phone
 * and the desktop use the very same functions.
 */

/** Rate of the microphone audio the phone sends. */
export const CALL_UPLINK_SAMPLE_RATE = 16_000
/** Rate the desktop's voice usually answers at (every chunk also says its own rate). */
export const CALL_DOWNLINK_SAMPLE_RATE = 24_000
/** Microphone frames are 20-40 ms: small enough to keep the socket moving, big enough to batch. */
export const CALL_FRAME_MIN_MS = 20
export const CALL_FRAME_MAX_MS = 40
/** Longest audio chunk either side accepts in one message (a guard against garbage). */
export const CALL_MAX_CHUNK_MS = 1_000
/** Sample rates the decoder accepts. */
const MIN_RATE = 8_000
const MAX_RATE = 48_000

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const LOOKUP = new Int8Array(128).fill(-1)
for (let i = 0; i < ALPHABET.length; i++) LOOKUP[ALPHABET.charCodeAt(i)] = i

/** Bytes -> base64 with padding. */
export function bytesToBase64(bytes: Uint8Array): string {
  const out: string[] = []
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]
    const has1 = i + 1 < bytes.length
    const has2 = i + 2 < bytes.length
    const b1 = has1 ? bytes[i + 1] : 0
    const b2 = has2 ? bytes[i + 2] : 0
    out.push(
      ALPHABET[b0 >> 2] +
        ALPHABET[((b0 & 3) << 4) | (b1 >> 4)] +
        (has1 ? ALPHABET[((b1 & 15) << 2) | (b2 >> 6)] : '=') +
        (has2 ? ALPHABET[b2 & 63] : '='),
    )
  }
  return out.join('')
}

/** Base64 -> bytes, or null when the text is not valid padded base64. */
export function base64ToBytes(text: string): Uint8Array | null {
  const len = text.length
  if (len % 4 !== 0) return null
  let padding = 0
  if (len > 0 && text[len - 1] === '=') padding = text[len - 2] === '=' ? 2 : 1
  const out = new Uint8Array((len / 4) * 3 - padding)
  let o = 0
  for (let i = 0; i < len; i += 4) {
    const last = i + 4 === len
    let acc = 0
    for (let j = 0; j < 4; j++) {
      const code = text.charCodeAt(i + j)
      if (text[i + j] === '=') {
        if (!last || j < 4 - padding) return null
        acc <<= 6
        continue
      }
      const v = code < 128 ? LOOKUP[code] : -1
      if (v < 0) return null
      acc = (acc << 6) | v
    }
    if (o < out.length) out[o++] = (acc >> 16) & 255
    if (o < out.length) out[o++] = (acc >> 8) & 255
    if (o < out.length) out[o++] = acc & 255
  }
  return out
}

/** PCM16 samples -> little-endian bytes (explicit, so a big-endian host would still be right). */
export function pcm16ToBytes(samples: Int16Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2)
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i]
    out[i * 2] = v & 255
    out[i * 2 + 1] = (v >> 8) & 255
  }
  return out
}

/** Little-endian bytes -> PCM16 samples; null when the length is odd. */
export function bytesToPcm16(bytes: Uint8Array): Int16Array | null {
  if (bytes.length % 2 !== 0) return null
  const out = new Int16Array(bytes.length / 2)
  for (let i = 0; i < out.length; i++) {
    out[i] = ((bytes[i * 2 + 1] << 8) | bytes[i * 2]) << 16 >> 16
  }
  return out
}

export function encodePcm16(samples: Int16Array): string {
  return bytesToBase64(pcm16ToBytes(samples))
}

export interface DecodedAudio {
  samples: Int16Array
  sampleRate: number
}

/**
 * Decodes the `pcm` + `sampleRate` of an audio message. Returns null for anything malformed:
 * bad base64, an odd byte count, an unsupported rate, an empty or over-long chunk.
 */
export function decodePcm16(pcm: unknown, sampleRate: unknown = CALL_UPLINK_SAMPLE_RATE): DecodedAudio | null {
  if (typeof pcm !== 'string' || pcm.length === 0) return null
  if (typeof sampleRate !== 'number' || !Number.isInteger(sampleRate)) return null
  if (sampleRate < MIN_RATE || sampleRate > MAX_RATE) return null
  // Reject before decoding: the longest legal chunk, as base64.
  const maxBytes = Math.ceil((sampleRate * CALL_MAX_CHUNK_MS) / 1000) * 2
  if (pcm.length > Math.ceil(maxBytes / 3) * 4) return null
  const bytes = base64ToBytes(pcm)
  if (!bytes) return null
  const samples = bytesToPcm16(bytes)
  if (!samples || samples.length === 0) return null
  return { samples, sampleRate }
}

/** Duration of `sampleCount` samples at `sampleRate`, in milliseconds. */
export function samplesToMs(sampleCount: number, sampleRate: number): number {
  return sampleRate > 0 ? (sampleCount / sampleRate) * 1000 : 0
}

/** Samples in a frame of `frameMs` at `sampleRate`. */
export function frameSamples(sampleRate: number, frameMs: number): number {
  return Math.max(1, Math.round((sampleRate * frameMs) / 1000))
}

/**
 * Cuts audio into frames of `frameMs`. The last frame may be shorter. Frames are views on the
 * input, not copies.
 */
export function splitIntoFrames(samples: Int16Array, sampleRate: number, frameMs: number): Int16Array[] {
  const size = frameSamples(sampleRate, frameMs)
  const frames: Int16Array[] = []
  for (let i = 0; i < samples.length; i += size) frames.push(samples.subarray(i, Math.min(i + size, samples.length)))
  return frames
}

/**
 * What a sequence number tells the receiver: `gap` frames are missing before this one,
 * `stale` means it repeats or goes back (duplicate / reordered) and should be dropped.
 */
export function classifySeq(expected: number, seq: number): { gap: number; stale: boolean } {
  if (!Number.isInteger(seq) || seq < 0) return { gap: 0, stale: true }
  if (seq < expected) return { gap: 0, stale: true }
  return { gap: seq - expected, stale: false }
}
