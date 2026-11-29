import { describe, expect, it } from 'vitest'
import { parseGrokBilling } from './usage'

describe('parseGrokBilling', () => {
  it('reads the credit percent of a weekly period', () => {
    const reading = parseGrokBilling({
      config: { creditUsagePercent: 37.5, currentPeriod: { start: '2026-11-21T00:00:00Z', end: '2026-11-28T00:00:00Z' } },
    })
    expect(reading?.windows).toEqual([{ id: 'seven_day', usedPercent: 37.5, resetsAt: Date.parse('2026-11-28T00:00:00Z') }])
  })

  it('reads a period with no usage as 0% and a month as monthly', () => {
    const reading = parseGrokBilling({ config: { currentPeriod: { start: '2026-11-01T00:00:00Z', end: '2026-12-01T00:00:00Z' } } })
    expect(reading?.windows[0]).toMatchObject({ id: 'monthly', usedPercent: 0 })
  })

  it('answers null without a period', () => {
    expect(parseGrokBilling({ config: {} })).toBeNull()
    expect(parseGrokBilling(undefined)).toBeNull()
  })
})
