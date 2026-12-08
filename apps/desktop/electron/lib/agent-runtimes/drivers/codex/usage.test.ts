import { describe, expect, it } from 'vitest'
import { codexWindowId, parseCodexRateLimits } from './usage'

describe('parseCodexRateLimits', () => {
  it('names the windows by their length and reads the reset in seconds', () => {
    const reading = parseCodexRateLimits({
      rateLimits: {
        planType: 'plus',
        primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1_900_000_000 },
        secondary: { usedPercent: 40, windowDurationMins: 10_080, resetsAt: 1_900_500_000 },
      },
    })
    expect(reading).toEqual({
      plan: 'plus',
      contextWindows: {},
      windows: [
        { id: 'five_hour', usedPercent: 12, resetsAt: 1_900_000_000_000 },
        { id: 'seven_day', usedPercent: 40, resetsAt: 1_900_500_000_000 },
      ],
    })
  })

  it('keeps an unknown length under its own name and drops a window with no percent', () => {
    expect(codexWindowId(1440, 'primary')).toBe('primary')
    expect(codexWindowId(43_200, 'x')).toBe('monthly')
    const reading = parseCodexRateLimits({ rateLimits: { primary: { windowDurationMins: 60 }, secondary: { usedPercent: 5 } } })
    expect(reading?.windows).toEqual([{ id: 'secondary', usedPercent: 5 }])
  })

  it('answers null when there is no limit to show', () => {
    expect(parseCodexRateLimits({ rateLimits: null })).toBeNull()
    expect(parseCodexRateLimits(null)).toBeNull()
  })
})
