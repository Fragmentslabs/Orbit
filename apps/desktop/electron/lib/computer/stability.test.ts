import { describe, expect, it } from 'vitest'
import { waitForStable } from './stability'

/** Virtual clock: each read costs `readMs`, each sleep advances the time. */
function harness(digestAt: (t: number) => string | null, readMs = 50) {
  let t = 0
  const reads: number[] = []
  return {
    reads,
    deps: {
      now: () => t,
      sleep: async (ms: number) => {
        t += ms
      },
      read: async () => {
        t += readMs
        reads.push(t)
        return digestAt(t)
      },
    },
  }
}

describe('waitForStable', () => {
  it('settles after the quiet window once the tree changed and stopped changing', async () => {
    const h = harness(() => 'after')
    const r = await waitForStable(h.deps, 'before')
    expect(r).toMatchObject({ digest: 'after', settled: true })
    expect(r.waitedMs).toBeGreaterThanOrEqual(300)
    expect(r.waitedMs).toBeLessThan(600)
  })

  it('restarts the quiet window when the tree keeps changing, and returns the last digest', async () => {
    const h = harness((t) => `d${Math.floor(t / 250)}`)
    const r = await waitForStable(h.deps, 'before', { maxMs: 1500 })
    expect(r.settled).toBe(false)
    expect(r.waitedMs).toBeGreaterThanOrEqual(1500)
    expect(r.waitedMs).toBeLessThan(1700)
  })

  it('is capped even if the tree never settles', async () => {
    let n = 0
    const h = harness(() => `d${n++}`)
    const r = await waitForStable(h.deps, 'before')
    expect(r.settled).toBe(false)
    expect(r.waitedMs).toBeLessThan(3200)
  })

  it('waits longer while the tree still equals the one before the action', async () => {
    const h = harness(() => 'same')
    const r = await waitForStable(h.deps, 'same')
    expect(r.settled).toBe(true)
    expect(r.waitedMs).toBeGreaterThanOrEqual(700)
  })

  it('catches a slow app that changes late inside the unchanged window', async () => {
    const h = harness((t) => (t < 500 ? 'same' : 'late'))
    const r = await waitForStable(h.deps, 'same')
    expect(r.digest).toBe('late')
    expect(r.settled).toBe(true)
  })

  it('does not loop on an app with no tree', async () => {
    const h = harness(() => null)
    const r = await waitForStable(h.deps, null)
    expect(r).toMatchObject({ settled: true, reads: 1 })
  })
})
