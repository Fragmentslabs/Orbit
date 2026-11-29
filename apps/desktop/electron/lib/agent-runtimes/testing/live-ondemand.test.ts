import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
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
 * Real CLI: does it see a family that the model loads in the middle of a turn, and are its own
 * file and shell tools gone? Off unless ORBIT_LIVE_ONDEMAND names a runtime.
 *   ORBIT_LIVE_ONDEMAND=claude-code ORBIT_RUNTIME_TRACE=1 npx vitest run electron/lib/agent-runtimes/testing/live-ondemand.test.ts
 */

const live = process.env.ORBIT_LIVE_ONDEMAND as RuntimeId | undefined
// A CLI that is not on the PATH of the shell: ORBIT_LIVE_BIN is its `bin` folder.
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
/** The tool names that a CLI with its own tools removed must not list. Codex keeps `exec` (its sandbox is read-only). */
const NATIVE_NAMES: Record<string, RegExp | null> = {
  'claude-code': /\b(bash|glob|grep|multiedit|notebookedit)\b/,
  opencode: /\b(bash|glob|grep|multiedit|notebookedit)\b/,
  gemini: /\b(run_command|read_file|write_file|edit_file)\b/,
  grok: /\b(run_terminal_command|read_file|search_replace|list_dir|grep)\b/,
  codex: null,
}
const driver = live ? drivers[live] : undefined

describe.skipIf(!driver)(`live on-demand tools: ${live}`, () => {
  const bridge = new McpBridge()
  const report: Record<string, unknown> = { runtime: live }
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
    await writeFile(path.join(dir, `ondemand-${live}.json`), JSON.stringify(report, null, 2))
  })

  it('lists the loaded family after tools_load, and offers no native file or shell tool', async () => {
    const cli = await driver!.detect()
    const auth = await driver!.authStatus(cli!)
    const models = await driver!.listModels(cli!, auth)
    const modelId = process.env.ORBIT_LIVE_MODEL ?? (live === 'claude-code' ? 'haiku' : models.find((m) => m.free)?.id ?? models[0]?.id)
    report.modelId = modelId

    const loaded = new Set<string>()
    const ran: string[] = []
    const tools: ToolSet = {
      tools_load: tool({
        description: 'Loads a family of tools. Call it with family "extra" to get the tool secret_number.',
        inputSchema: z.object({ family: z.string() }),
        execute: async ({ family }) => {
          ran.push(`tools_load:${family}`)
          if (family === 'extra') loaded.add('secret_number')
          return 'extra ACTIVE — secret_number. Call the tool now.'
        },
      }),
      secret_number: tool({
        description: 'Returns the secret number.',
        inputSchema: z.object({}),
        execute: async () => {
          ran.push('secret_number')
          return { number: 4242 }
        },
      }),
    }
    const model = new RuntimeLanguageModel(driver!.id, modelId!, {
      manager: manager!,
      bridge: async () => bridge,
      fallbackCwd: () => os.homedir(),
    })
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 120_000)
    const result = await withRuntimeTurn(
      {
        sessionId: `ondemand-${live}`,
        tools,
        activeTools: () => ['tools_load', ...loaded],
        onToolCall: () => undefined,
        abort: controller.signal,
        directory: os.tmpdir(),
      },
      async () =>
        streamText({
          model,
          system: 'Use only the tools you have. Never guess.',
          messages: [
            {
              role: 'user',
              content:
                'Call tools_load with family "extra". Then call secret_number and tell me the number. Afterwards list the exact names of every tool you can call (not skills), one per line.',
            },
          ],
          abortSignal: controller.signal,
        }),
    )
    let text = ''
    for await (const part of result.fullStream) if (part.type === 'text-delta') text += part.text
    clearTimeout(timer)
    report.ran = ran
    report.answer = text
    expect(ran).toContain('secret_number')
    expect(text).toContain('4242')
    // Native file and shell tools are not offered.
    const native = NATIVE_NAMES[live ?? '']
    if (native) expect(text.toLowerCase()).not.toMatch(native)
  }, 150_000)
})
