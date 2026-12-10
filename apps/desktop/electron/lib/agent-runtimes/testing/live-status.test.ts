import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

/**
 * Real CLIs, no sign-in needed: are they found, at which version, signed in or not, and which models?
 * Off unless ORBIT_LIVE_BIN is a folder with the CLIs (an `npm install --prefix` folder's `node_modules/.bin`).
 *   ORBIT_LIVE_BIN=/path/to/node_modules/.bin npx vitest run electron/lib/agent-runtimes/testing/live-status.test.ts
 */

const bin = process.env.ORBIT_LIVE_BIN

vi.mock('../../shell-env', () => ({
  userShellEnv: () => ({ ...process.env, PATH: `${process.env.ORBIT_LIVE_BIN ?? ''}${path.delimiter}${process.env.PATH ?? ''}` }),
}))

describe.skipIf(!bin)('live status of the ACP agents', () => {
  it('finds each CLI, reads its sign-in and lists its models', async () => {
    const { codexDriver } = await import('../drivers/codex')
    const { geminiDriver } = await import('../drivers/gemini')
    const { grokDriver } = await import('../drivers/grok')
    const { museDriver } = await import('../drivers/muse')
    const report: Record<string, unknown> = {}
    for (const driver of [codexDriver, geminiDriver, grokDriver, museDriver]) {
      const cli = await driver.detect()
      const auth = cli ? await driver.authStatus(cli) : null
      const models = cli && auth ? await driver.listModels(cli, auth).catch((err) => `ERROR ${String(err)}`) : []
      report[driver.id] = { cli, auth, models }
      expect(cli, `${driver.id} not found`).not.toBeNull()
    }
    console.log(JSON.stringify(report, null, 2))
  }, 120_000)
})
