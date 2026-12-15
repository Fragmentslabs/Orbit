/**
 * Just enough of the WAV format for what the voice engine needs: reading the header of what a
 * runtime returned (is it audio? how long?) and writing a plain PCM file (the fake engine, the
 * tests, the reference converter's output).
 */

export interface WavInfo {
  sampleRate: number
  channels: number
  bitsPerSample: number
  /** Bytes of audio data. */
  dataBytes: number
  durationMs: number
}

/** The header of a PCM WAV, or null when the bytes are not one. Tolerates streamed files whose sizes are 0 or too big. */
export function parseWav(bytes: Uint8Array): WavInfo | null {
  if (bytes.length < 44) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (offset: number) => String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3])
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null

  let sampleRate = 0
  let channels = 0
  let bits = 0
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const id = tag(offset)
    const size = view.getUint32(offset + 4, true)
    if (id === 'fmt ' && offset + 24 <= bytes.length) {
      channels = view.getUint16(offset + 10, true)
      sampleRate = view.getUint32(offset + 12, true)
      bits = view.getUint16(offset + 22, true)
    } else if (id === 'data') {
      if (!sampleRate || !channels || !bits) return null
      const available = bytes.length - (offset + 8)
      // A streaming writer leaves 0 or 0xFFFFFFFF here: trust what is really there.
      const dataBytes = size === 0 || size > available ? available : size
      const frameBytes = channels * (bits / 8)
      return { sampleRate, channels, bitsPerSample: bits, dataBytes, durationMs: Math.round((dataBytes / frameBytes / sampleRate) * 1000) }
    }
    offset += 8 + size + (size % 2)
  }
  return null
}

/** A mono 16-bit PCM WAV from samples in -1..1. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const dataBytes = samples.length * 2
  const out = new Uint8Array(44 + dataBytes)
  const view = new DataView(out.buffer)
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i)
  }
  write(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  write(8, 'WAVE')
  write(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  write(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, Math.round(s * 32767), true)
  }
  return out
}

/** A sine tone: what the fake engine "says". */
export function tone(durationMs: number, sampleRate: number, hz = 220): Float32Array {
  const count = Math.max(1, Math.round((durationMs / 1000) * sampleRate))
  const samples = new Float32Array(count)
  for (let i = 0; i < count; i++) samples[i] = 0.3 * Math.sin((2 * Math.PI * hz * i) / sampleRate)
  return samples
}
