import { describe, expect, it } from 'vitest'
import { claudeCodeDriver } from '../drivers/claude-code'

/**
 * Real Claude Code: does it say the plan limits and the context windows without a turn? Off unless
 * ORBIT_LIVE_USAGE=1. It spends none of the plan: no model is called.
 */
describe.skipIf(process.env.ORBIT_LIVE_USAGE !== '1')('live usage reading', () => {
  it('reads the limits and the context windows', async () => {
    const cli = await claudeCodeDriver.detect()
    expect(cli).not.toBeNull()
    const started = Date.now()
    const reading = await claudeCodeDriver.readUsage!(cli!, ['sonnet', 'opus', 'haiku'])
    console.log(JSON.stringify({ ms: Date.now() - started, reading }, null, 2))
    expect(reading?.windows.length).toBeGreaterThan(0)
  }, 40_000)
})
