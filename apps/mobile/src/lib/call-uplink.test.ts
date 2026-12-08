import { describe, expect, it } from 'vitest'
import { FrameAccumulator, HALF_DUPLEX_TAIL_MS, UplinkQueue, micOpen, resampleLinear } from './call-uplink'

describe('FrameAccumulator', () => {
  it('re-cuts buffers of any size into exact frames without losing samples', () => {
    const acc = new FrameAccumulator(480)
    expect(acc.push(new Int16Array(300))).toHaveLength(0)
    const frames = acc.push(new Int16Array(700))
    expect(frames.map((f) => f.length)).toEqual([480, 480])
    expect(acc.push(new Int16Array(440))[0]?.length).toBe(480)
  })
  it('reset drops the remainder', () => {
    const acc = new FrameAccumulator(10)
    acc.push(new Int16Array(7))
    acc.reset()
    expect(acc.push(new Int16Array(5))).toHaveLength(0)
  })
})

describe('resampleLinear', () => {
  it('keeps the duration', () => {
    expect(resampleLinear(new Int16Array(480), 48000, 16000)).toHaveLength(160)
    const same = new Int16Array(4)
    expect(resampleLinear(same, 16000, 16000)).toBe(same)
  })
})

describe('micOpen (half-duplex gate)', () => {
  const base = { fullDuplex: false, playbackActive: false, playbackEndedAt: null, now: 10_000 }
  it('is open when nothing played', () => expect(micOpen(base)).toBe(true))
  it('is shut during playback and for a tail after it', () => {
    expect(micOpen({ ...base, playbackActive: true })).toBe(false)
    expect(micOpen({ ...base, playbackEndedAt: 10_000 - (HALF_DUPLEX_TAIL_MS - 1) })).toBe(false)
    expect(micOpen({ ...base, playbackEndedAt: 10_000 - HALF_DUPLEX_TAIL_MS })).toBe(true)
  })
  it('stays open in full duplex', () => {
    expect(micOpen({ ...base, fullDuplex: true, playbackActive: true })).toBe(true)
  })
})

describe('UplinkQueue', () => {
  it('numbers frames and drops the oldest when congested, leaving a seq gap', () => {
    const q = new UplinkQueue(3)
    for (let i = 0; i < 5; i++) q.enqueue(new Int16Array([i]))
    expect(q.dropped).toBe(2)
    expect(q.drain(() => true).map((f) => f.seq)).toEqual([2, 3, 4])
  })
  it('keeps frames while the socket has no room', () => {
    const q = new UplinkQueue(3)
    q.enqueue(new Int16Array(1))
    expect(q.drain(() => false)).toEqual([])
    expect(q.size).toBe(1)
    q.clear()
    expect(q.size).toBe(0)
  })
})
