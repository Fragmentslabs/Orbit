import { bytesToBase64, pcm16ToBytes } from '@orbit/shared'

/** A mono PCM16 WAV file (44-byte header + data) for `samples`. */
export function pcm16ToWav(samples: Int16Array, sampleRate: number): Uint8Array {
  const data = pcm16ToBytes(samples)
  const out = new Uint8Array(44 + data.length)
  const view = new DataView(out.buffer)
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) out[offset + i] = value.charCodeAt(i)
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + data.length, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, data.length, true)
  out.set(data, 44)
  return out
}

export function pcm16ToWavBase64(samples: Int16Array, sampleRate: number): string {
  return bytesToBase64(pcm16ToWav(samples, sampleRate))
}
