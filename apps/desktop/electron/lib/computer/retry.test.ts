import { describe, expect, it } from 'vitest'
import { boundedPolicy, DEFAULT_RETRY, nextRetry, type RetryContext } from './retry'

const ctx = (over: Partial<RetryContext> = {}): RetryContext => ({
  action: 'left_click',
  attempts: 1,
  unconfirmed: false,
  treeChanged: false,
  reResolvable: true,
  pointer: 'directed',
  hidMovesUsed: 0,
  ...over,
})

describe('nextRetry', () => {
  it('step 2 is a re-resolve through accessibility', () => {
    expect(nextRetry(DEFAULT_RETRY, ctx())).toEqual({ retry: true, step: 'reresolve-accessibility', attempt: 2 })
  })

  it('step 3 is the real pointer, only with the global pointer on and budget left', () => {
    expect(nextRetry(DEFAULT_RETRY, ctx({ attempts: 2, pointer: 'global' }))).toEqual({ retry: true, step: 'hid', attempt: 3 })
    const off = nextRetry(DEFAULT_RETRY, ctx({ attempts: 2, pointer: 'directed' }))
    expect(off).toMatchObject({ retry: false })
    expect((off as { reason: string }).reason).toContain('pointer is off')
    const spent = nextRetry(DEFAULT_RETRY, ctx({ attempts: 2, pointer: 'global', hidMovesUsed: 3 }))
    expect((spent as { reason: string }).reason).toContain('budget 3')
  })

  it('stops at the attempt budget, whatever else holds', () => {
    expect(nextRetry({ maxAttempts: 2, hidMovesPerSession: 3 }, ctx({ attempts: 2, pointer: 'global' }))).toMatchObject({ retry: false })
  })

  it('never repeats what may already have happened', () => {
    for (const action of ['type', 'key', 'scroll', 'drag', 'double_click', 'open_app']) {
      expect(nextRetry(DEFAULT_RETRY, ctx({ action }))).toMatchObject({ retry: false })
    }
    expect(nextRetry(DEFAULT_RETRY, ctx({ unconfirmed: true }))).toMatchObject({ retry: false })
    expect(nextRetry(DEFAULT_RETRY, ctx({ treeChanged: true }))).toMatchObject({ retry: false })
  })

  it('does not guess a target it cannot find again', () => {
    expect(nextRetry(DEFAULT_RETRY, ctx({ reResolvable: false }))).toMatchObject({ retry: false })
  })

  it('invoke/set_value can retry quietly but have no pointer form', () => {
    expect(nextRetry(DEFAULT_RETRY, ctx({ action: 'set_value' }))).toMatchObject({ retry: true })
    expect(nextRetry(DEFAULT_RETRY, ctx({ action: 'set_value', attempts: 2, pointer: 'global' }))).toMatchObject({ retry: false })
  })
})

describe('boundedPolicy', () => {
  it('clamps whatever configuration asks for', () => {
    expect(boundedPolicy({ maxAttempts: 99, hidMovesPerSession: 99 })).toEqual({ maxAttempts: 4, hidMovesPerSession: 10 })
    expect(boundedPolicy({ maxAttempts: 0, hidMovesPerSession: -5 })).toEqual({ maxAttempts: 1, hidMovesPerSession: 0 })
  })
})
