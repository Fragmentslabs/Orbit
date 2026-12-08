import { describe, expect, it } from 'vitest'
import { AudioRing } from './audio-ring'

const chunk = (values: number[], timestampMs = 0) => ({ samples: Int16Array.from(values), sampleRate: 1000, timestampMs })

describe('AudioRing', () => {
  it('returns the most recent samples oldest first, across the wrap point', () => {
    const ring = new AudioRing(1000, 8)
    ring.append(chunk([1, 2, 3, 4, 5]))
    ring.append(chunk([6, 7, 8, 9, 10], 5))
    expect(Array.from(ring.recent(5)?.samples ?? [])).toEqual([6, 7, 8, 9, 10])
    expect(Array.from(ring.recent(100)?.samples ?? [])).toEqual([3, 4, 5, 6, 7, 8, 9, 10])
  })

  it('stamps the returned audio with where it starts and is empty at first', () => {
    const ring = new AudioRing(1000, 8)
    expect(ring.recent(10)).toBeNull()
    ring.append(chunk([1, 2, 3, 4], 100))
    expect(ring.recent(2)?.timestampMs).toBe(102)
    expect(ring.durationMs).toBe(4)
  })

  it('keeps only the tail of a chunk larger than the ring', () => {
    const ring = new AudioRing(1000, 3)
    ring.append(chunk([1, 2, 3, 4, 5, 6]))
    expect(Array.from(ring.recent(10)?.samples ?? [])).toEqual([4, 5, 6])
  })
})
