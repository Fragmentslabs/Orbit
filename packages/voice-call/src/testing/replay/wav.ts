/** A decoded clip: mono PCM16 at the file's own sample rate. */
export interface DecodedWav {
  readonly samples: Int16Array
  readonly sampleRate: number
  readonly channels: number
}

const FORMAT_PCM = 1
const FORMAT_FLOAT = 3
const FORMAT_EXTENSIBLE = 0xfffe

function tag(view: DataView, offset: number): string {
  return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3))
}

const clamp16 = (value: number): number => Math.max(-32768, Math.min(32767, Math.round(value)))

/** Reads one sample of any supported layout as a float in -1..1. */
function readSample(view: DataView, offset: number, format: number, bits: number): number {
  if (format === FORMAT_FLOAT) return bits === 64 ? view.getFloat64(offset, true) : view.getFloat32(offset, true)
  if (bits === 8) return (view.getUint8(offset) - 128) / 128
  if (bits === 16) return view.getInt16(offset, true) / 32768
  if (bits === 24) {
    const raw = view.getUint8(offset) | (view.getUint8(offset + 1) << 8) | (view.getUint8(offset + 2) << 16)
    return (raw & 0x800000 ? raw - 0x1000000 : raw) / 8388608
  }
  return view.getInt32(offset, true) / 2147483648
}

/**
 * Decodes a RIFF/WAVE file: PCM (8/16/24/32 bit) or IEEE float (32/64 bit), any channel count,
 * mixed down to mono PCM16. Throws a readable error for anything else.
 */
export function decodeWav(bytes: Uint8Array): DecodedWav {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.byteLength < 12 || tag(view, 0) !== 'RIFF' || tag(view, 8) !== 'WAVE') throw new Error('not a RIFF/WAVE file')
  let format = 0
  let channels = 0
  let sampleRate = 0
  let bits = 0
  let data: { start: number; length: number } | null = null
  let offset = 12
  while (offset + 8 <= bytes.byteLength) {
    const id = tag(view, offset)
    const declared = view.getUint32(offset + 4, true)
    const start = offset + 8
    const length = Math.min(declared, bytes.byteLength - start)
    if (id === 'fmt ') {
      if (length < 16) throw new Error('truncated fmt chunk')
      format = view.getUint16(start, true)
      channels = view.getUint16(start + 2, true)
      sampleRate = view.getUint32(start + 4, true)
      bits = view.getUint16(start + 14, true)
      if (format === FORMAT_EXTENSIBLE && length >= 26) format = view.getUint16(start + 24, true)
    } else if (id === 'data') {
      data = { start, length }
      break
    }
    offset = start + declared + (declared % 2)
  }
  if (!data) throw new Error('no data chunk')
  if (format !== FORMAT_PCM && format !== FORMAT_FLOAT) throw new Error(`unsupported WAV format ${format} (need PCM or float)`)
  if (channels < 1 || sampleRate <= 0) throw new Error('invalid fmt chunk')
  const supported = format === FORMAT_FLOAT ? [32, 64] : [8, 16, 24, 32]
  if (!supported.includes(bits)) throw new Error(`unsupported bit depth ${bits}`)
  const bytesPerSample = bits / 8
  const frames = Math.floor(data.length / (bytesPerSample * channels))
  const samples = new Int16Array(frames)
  for (let frame = 0; frame < frames; frame++) {
    let sum = 0
    for (let channel = 0; channel < channels; channel++) {
      sum += readSample(view, data.start + (frame * channels + channel) * bytesPerSample, format, bits)
    }
    samples[frame] = clamp16((sum / channels) * 32768)
  }
  return { samples, sampleRate, channels }
}

/** Writes mono PCM16 as a canonical 44-byte-header WAV file. */
export function encodeWav(samples: Int16Array, sampleRate: number): Uint8Array {
  const dataBytes = samples.length * 2
  const out = new Uint8Array(44 + dataBytes)
  const view = new DataView(out.buffer)
  const write = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  write(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  write(8, 'WAVE')
  write(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, FORMAT_PCM, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  write(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i], true)
  return out
}
