import { describe, expect, it } from 'vitest'
import { pcm16ToWav } from './call-wav'

describe('pcm16ToWav', () => {
  it('writes a valid mono 16-bit header and the samples', () => {
    const wav = pcm16ToWav(Int16Array.from([1, -2]), 24000)
    const view = new DataView(wav.buffer)
    const tag = (o: number) => String.fromCharCode(...wav.slice(o, o + 4))
    expect([tag(0), tag(8), tag(12), tag(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data'])
    expect(view.getUint32(4, true)).toBe(wav.length - 8)
    expect(view.getUint32(24, true)).toBe(24000)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint32(40, true)).toBe(4)
    expect(view.getInt16(44, true)).toBe(1)
    expect(view.getInt16(46, true)).toBe(-2)
  })
})
