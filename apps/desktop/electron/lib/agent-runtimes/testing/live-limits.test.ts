import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { codexDriver } from '../drivers/codex'

/**
 * Real `codex app-server`: with no sign-in it must answer at once and give no limits (no hang, no crash).
 * With a signed-in Codex it prints the reading. Off unless ORBIT_LIVE_BIN is a folder with the `codex` program.
 */
describe.skipIf(!process.env.ORBIT_LIVE_BIN)('live Codex limits', () => {
  it('answers without hanging', async () => {
    const started = Date.now()
    const cli = { path: path.join(process.env.ORBIT_LIVE_BIN ?? '', 'codex'), version: '0.172.0' }
    const reading = await codexDriver.readUsage!(cli, [])
    console.log(JSON.stringify({ ms: Date.now() - started, reading }))
    expect(Date.now() - started).toBeLessThan(11_000)
  }, 20_000)
})
