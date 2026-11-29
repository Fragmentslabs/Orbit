import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { streamText, tool, type ToolSet } from 'ai'
import { z } from 'zod'
import type { RuntimeId } from '@shared/agent-runtimes'
import { claudeCodeDriver } from '../drivers/claude-code'
import { codexDriver } from '../drivers/codex'
import { geminiDriver } from '../drivers/gemini'
import { grokDriver } from '../drivers/grok'
import { openCodeDriver } from '../drivers/opencode'
import { RuntimeLanguageModel } from '../model/runtime-language-model'
import { memoryBindingStore } from '../session/binding-store'
import { RuntimeSessionManager } from '../session/manager'
import { McpBridge } from '../tools/mcp-bridge'
import { withRuntimeTurn } from '../turn-context'
import type { AgentRuntimeDriver } from '../types'

/**
 * Real CLI, real bridge. Off unless ORBIT_LIVE_RUNTIME names a runtime:
 *   ORBIT_LIVE_RUNTIME=opencode ORBIT_LIVE_MODEL=opencode/big-pickle npx vitest run electron/lib/agent-runtimes/testing/live-smoke.test.ts
 * OpenCode answers with a free model and no sign-in. Claude Code needs `claude auth login`.
 * The report goes to <repo>/.orbit-build/runtime-smoke/<runtime>.json.
 */

const live = process.env.ORBIT_LIVE_RUNTIME as RuntimeId | undefined
// A CLI that is not on the PATH of the shell (an `npm install --prefix` folder): ORBIT_LIVE_BIN is its `bin` folder.
vi.mock('../../shell-env', () => ({
  userShellEnv: () => ({ ...process.env, PATH: `${process.env.ORBIT_LIVE_BIN ?? ''}:${process.env.PATH ?? ''}` }),
}))

const drivers: Record<string, AgentRuntimeDriver> = {
  'claude-code': claudeCodeDriver,
  opencode: openCodeDriver,
  codex: codexDriver,
  gemini: geminiDriver,
  grok: grokDriver,
}
const driver = live ? drivers[live] : undefined

describe.skipIf(!driver)(`live runtime: ${live}`, () => {
  const bridge = new McpBridge()
  const report: Record<string, unknown> = { runtime: live, steps: [] as unknown[] }
  const manager = driver
    ? new RuntimeSessionManager({
        driver: (id) => (id === driver.id ? driver : undefined),
        cli: (d) => d.detect(),
        store: memoryBindingStore(),
        bridge: async () => {
          await bridge.start()
          return bridge
        },
      })
    : null

  afterAll(async () => {
    await manager?.closeAll()
    await bridge.close()
    const dir = path.resolve(__dirname, '../../../../../../.orbit-build/runtime-smoke')
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, `${live}.json`), JSON.stringify(report, null, 2))
  })

  it('answers a turn, calls an Orbit tool through the bridge, and keeps the session for the next turn', async () => {
    const cli = await driver!.detect()
    report.cli = cli
    expect(cli, `${live} is not installed`).not.toBeNull()
    const auth = await driver!.authStatus(cli!)
    report.auth = auth
    const models = await driver!.listModels(cli!, auth)
    report.models = models.map((m) => m.id)
    const modelId = process.env.ORBIT_LIVE_MODEL ?? models.find((m) => m.free)?.id ?? models[0]?.id
    expect(modelId, 'no model to run').toBeTruthy()
    report.modelId = modelId

    const calls: unknown[] = []
    const tools: ToolSet = {
      echo_word: tool({
        description: 'Echoes a word back. Call it when the user asks to echo a word.',
        inputSchema: z.object({ word: z.string() }),
        execute: async (input) => {
          calls.push(input)
          return { echoed: input.word }
        },
      }),
    }
    const model = new RuntimeLanguageModel(driver!.id, modelId!, {
      manager: manager!,
      bridge: async () => bridge,
      fallbackCwd: () => os.homedir(),
    })
    const run = async (messages: Parameters<typeof streamText>[0]['messages'] & object) => {
      const controller = new AbortController()
      const stop = setTimeout(() => controller.abort(), 100_000)
      const result = await withRuntimeTurn(
        { sessionId: 'smoke_1', tools, abort: controller.signal, directory: os.tmpdir(), approve: async ({ toolCall }) => (toolCall.toolName === 'echo_word' ? 'approved' : { type: 'denied' as const, reason: 'This smoke test allows only echo_word.' }) },
        async () => streamText({ model, system: 'You are a test agent. Be brief.', messages, abortSignal: controller.signal }),
      )
      const parts: unknown[] = []
      for await (const part of result.fullStream) {
        if (part.type !== 'text-delta' && part.type !== 'reasoning-delta' && part.type !== 'tool-input-delta') parts.push(part)
      }
      clearTimeout(stop)
      return { parts, text: await result.text }
    }

    const first = await run([{ role: 'user', content: 'Call the echo_word tool with the word "pelican", then tell me what it returned.' }])
    ;(report.steps as unknown[]).push({ turn: 1, text: first.text, parts: first.parts, bridgeCalls: calls })
    expect(first.text.length).toBeGreaterThan(0)

    const second = await run([
      { role: 'user', content: 'Call the echo_word tool with the word "pelican", then tell me what it returned.' },
      { role: 'assistant', content: first.text },
      { role: 'user', content: 'What word did I ask you to echo? Answer with that one word.' },
    ])
    ;(report.steps as unknown[]).push({ turn: 2, text: second.text })
    expect(second.text.toLowerCase()).toContain('pelican')
  }, 240_000)
})
