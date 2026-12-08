import { describe, expect, it } from 'vitest'
import { CALL_FRAME_SAMPLES, PcmFramer, floatToPcm16, frameLevel, pcm16ToFloat32 } from './frames'

describe('pcm conversion', () => {
  it('clamps and round-trips', () => {
    const pcm = floatToPcm16(Float32Array.from([0, 1, -1, 2, -2, 0.5]))
    expect(Array.from(pcm)).toEqual([0, 32767, -32768, 32767, -32768, 16384])
    expect(pcm16ToFloat32(pcm)[5]).toBeCloseTo(0.5, 2)
  })
  it('measures the peak level', () => {
    expect(frameLevel(Int16Array.from([0, -16384, 100]))).toBeCloseTo(0.5)
  })
})

describe('PcmFramer', () => {
  it('cuts 16 kHz input into exact 20 ms frames across uneven blocks', () => {
    const framer = new PcmFramer(16000)
    const frames = [...framer.push(new Float32Array(100)), ...framer.push(new Float32Array(500)), ...framer.push(new Float32Array(100))]
    expect(frames).toHaveLength(2)
    expect(frames.every((f) => f.length === CALL_FRAME_SAMPLES)).toBe(true)
  })

  it('downsamples 48 kHz to the same duration and keeps a tone', () => {
    const framer = new PcmFramer(48000)
    const block = new Float32Array(4800)
    for (let i = 0; i < block.length; i++) block[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 48000)
    const frames = framer.push(block)
    expect(frames).toHaveLength(5) // 100 ms
    expect(Math.max(...frames.map(frameLevel))).toBeGreaterThan(0.45)
  })

  it('keeps the total length steady over many small blocks', () => {
    const framer = new PcmFramer(44100)
    let samples = 0
    for (let i = 0; i < 100; i++) samples += framer.push(new Float32Array(441)).length * CALL_FRAME_SAMPLES
    expect(Math.abs(samples - 16000 * 1)).toBeLessThanOrEqual(CALL_FRAME_SAMPLES)
  })
})
