import { describe, expect, it } from 'vitest'
import { sttMemoryPolicy } from './memory-policy'

describe('sttMemoryPolicy', () => {
  it('keeps the model warm for a long time on a roomy machine', () => {
    const policy = sttMemoryPolicy({ totalMemGb: 15.3, freeMemGb: 6 })
    expect(policy).toMatchObject({ tier: 'roomy', preload: true })
    expect(policy.idleReleaseMs).toBe(30 * 60_000)
  })

  it('does not pile onto a roomy machine that is out of free memory right now', () => {
    const policy = sttMemoryPolicy({ totalMemGb: 32, freeMemGb: 1, engine: 'parakeet' })
    expect(policy).toMatchObject({ tier: 'pressure', preload: false })
    expect(policy.idleReleaseMs).toBeLessThan(5 * 60_000)
  })

  it('on an 8 GB class machine it preloads only with clear headroom', () => {
    expect(sttMemoryPolicy({ totalMemGb: 8, freeMemGb: 4 })).toMatchObject({ tier: 'tight', preload: true })
    expect(sttMemoryPolicy({ totalMemGb: 8, freeMemGb: 2 })).toMatchObject({ tier: 'pressure', preload: false })
  })

  it('does not preload an 8 GB machine when the free memory is unknown', () => {
    expect(sttMemoryPolicy({ totalMemGb: 8, freeMemGb: null }).preload).toBe(false)
  })

  it('never preloads below 7 GB and releases soon after the dictation', () => {
    const policy = sttMemoryPolicy({ totalMemGb: 4, freeMemGb: 3 })
    expect(policy).toMatchObject({ tier: 'low', preload: false })
    expect(policy.idleReleaseMs).toBe(90_000)
  })

  it('whisper needs less headroom than the Parakeet', () => {
    const free = 2.8
    expect(sttMemoryPolicy({ totalMemGb: 8, freeMemGb: free, engine: 'parakeet' }).preload).toBe(false)
    expect(sttMemoryPolicy({ totalMemGb: 8, freeMemGb: free, engine: 'whisper' }).preload).toBe(true)
  })

  it('"keep" always preloads and never releases, even on a weak machine', () => {
    const policy = sttMemoryPolicy({ totalMemGb: 4, freeMemGb: 0.5, mode: 'keep' })
    expect(policy).toMatchObject({ tier: 'keep', preload: true })
    expect(policy.idleReleaseMs).toBe(Infinity)
  })

  it('"ondemand" never preloads, even on a roomy machine', () => {
    const policy = sttMemoryPolicy({ totalMemGb: 32, freeMemGb: 20, mode: 'ondemand' })
    expect(policy).toMatchObject({ tier: 'ondemand', preload: false })
    expect(policy.idleReleaseMs).toBeLessThanOrEqual(90_000)
  })

  it('"auto" is the machine decision', () => {
    expect(sttMemoryPolicy({ totalMemGb: 16, freeMemGb: 6, mode: 'auto' }).tier).toBe('roomy')
  })
})
