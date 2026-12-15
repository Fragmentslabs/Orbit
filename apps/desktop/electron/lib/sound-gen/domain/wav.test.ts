import { describe, expect, it } from 'vitest'
import { wavDurationMs } from './wav'

/** A minimal PCM WAV header with `dataSize` bytes of silence. */
function wavOf(byteRate: number, dataSize: number): Uint8Array {
  const bytes = new Uint8Array(44 + dataSize)
  const view = new DataView(bytes.buffer)
  const text = (at: number, value: string) => {
    for (let i = 0; i < value.length; i++) bytes[at + i] = value.charCodeAt(i)
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 44100, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, dataSize, true)
  return bytes
}

describe('wavDurationMs', () => {
  it('reads the duration from the header', () => {
    expect(wavDurationMs(wavOf(88200, 88200 * 5))).toBe(5000)
  })

  it('returns 0 for something that is not a WAV', () => {
    expect(wavDurationMs(new Uint8Array([1, 2, 3]))).toBe(0)
    expect(wavDurationMs(new Uint8Array(100))).toBe(0)
  })
})
