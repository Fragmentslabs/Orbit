import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { readClaudeUsage } from './usage'

const FAKE = path.resolve(__dirname, '../../testing/fake-claude.mjs')

describe('readClaudeUsage', () => {
  it('reads the plan windows and the context window of each model without a turn', async () => {
    const reading = await readClaudeUsage({ path: FAKE, version: '2.1.332' }, { ...process.env }, ['sonnet', 'haiku'])
    expect(reading).toEqual({
      plan: 'pro',
      windows: [
        { id: 'five_hour', usedPercent: 8, resetsAt: Date.parse('2099-01-01T05:00:00+00:00') },
        { id: 'seven_day', usedPercent: 17.3, resetsAt: Date.parse('2099-01-06T00:00:00+00:00') },
      ],
      contextWindows: { sonnet: 1000000, haiku: 1000000 },
    })
  })

  it('answers null for a CLI that cannot be started', async () => {
    expect(await readClaudeUsage({ path: '/nonexistent/claude', version: '0' }, { ...process.env }, ['sonnet'])).toBeNull()
  })
})
