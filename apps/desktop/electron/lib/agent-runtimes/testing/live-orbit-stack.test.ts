import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { streamText, tool, type ToolSet } from 'ai'
import { z } from 'zod'
import type { RuntimeId } from '@shared/agent-runtimes'
import type { Memory } from '@shared/memory'
import type { SendMessageInput } from '@shared/chat'
import type { Skill } from '@shared/skills'
import { openCodeDriver } from '../drivers/opencode'
import { claudeCodeDriver } from '../drivers/claude-code'
import { codexDriver } from '../drivers/codex'
import { geminiDriver } from '../drivers/gemini'
import { grokDriver } from '../drivers/grok'
import { RuntimeLanguageModel } from '../model/runtime-language-model'
import { memoryBindingStore } from '../session/binding-store'
import { RuntimeSessionManager } from '../session/manager'
import { McpBridge } from '../tools/mcp-bridge'
import { withRuntimeTurn } from '../turn-context'
import type { AgentRuntimeDriver } from '../types'

/**
 * Real CLI, real bridge, and the Orbit pieces that sit on top of it: the real `skill_read` tool, the real
 * memory tools, the user's hooks (the real store, runner and permission gate), and a tool that stands in for a
 * third-party MCP server. Only what needs Electron or the database is replaced: the folder of the hooks, the
 * list of skills and the memory service. Off unless ORBIT_LIVE_STACK names a runtime:
 *   ORBIT_LIVE_STACK=opencode ORBIT_LIVE_MODEL=opencode/big-pickle npx vitest run electron/lib/agent-runtimes/testing/live-orbit-stack.test.ts
 * The report goes to <repo>/.orbit-build/runtime-smoke/stack-<runtime>.json.
 */

const live = process.env.ORBIT_LIVE_STACK as RuntimeId | undefined
const hookDir = path.join(os.tmpdir(), `orbit-stack-hooks-${process.pid}`)

vi.mock('../../shell-env', () => ({
  userShellEnv: () => ({ ...process.env, PATH: `${process.env.ORBIT_LIVE_BIN ?? ''}:${process.env.PATH ?? ''}` }),
}))
vi.mock('../../storage', () => ({ dataDir: () => hookDir }))
vi.mock('../../broadcast', () => ({ broadcastChatEvent: () => undefined }))
vi.mock('../../ask-dispatch', () => ({ dispatchAsk: async () => ({ allow: true }) }))
vi.mock('../../mcp', () => ({ getMcpPermissionMode: () => undefined, isMcpServerName: () => false }))

const SKILL_SECRET = 'violet-heron-4412'
const skills: Skill[] = [
  {
    name: 'ship_checklist',
    slug: 'ship_checklist',
    description: 'The steps before shipping',
    content: `Before shipping, say the release word: ${SKILL_SECRET}.`,
    source: 'global',
    filePath: '/skills/ship_checklist.skill',
  },
]
vi.mock('../../skills', () => ({ loadSkills: async () => skills }))
vi.mock('../../skills/meta', () => ({ recordSkillUse: async () => undefined, usageScope: async () => 'chat' }))

const memories: Memory[] = []
vi.mock('../../memory/service', () => ({
  save: async (input: { text: string; kind?: Memory['kind'] }) => {
    const memory = {
      id: `mem_${memories.length + 1}`,
      kind: input.kind ?? 'seasonal',
      text: input.text,
      tags: [],
      relatedIds: [],
      hits: 0,
      weight: 0.5,
      createdAt: Date.now(),
    } as unknown as Memory
    memories.push(memory)
    return { id: memory.id, merged: false, text: memory.text }
  },
  search: async () => memories,
}))

const drivers: Record<string, AgentRuntimeDriver> = {
  opencode: openCodeDriver,
  'claude-code': claudeCodeDriver,
  codex: codexDriver,
  gemini: geminiDriver,
  grok: grokDriver,
}
const driver = live ? drivers[live] : undefined

describe.skipIf(!driver)(`live Orbit stack: ${live}`, () => {
  const bridge = new McpBridge()
  const report: Record<string, unknown> = { runtime: live, turns: {} as Record<string, unknown> }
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

  const ran: string[] = []
  let tools: ToolSet
  let gate: (call: { toolCall: { toolCallId: string; toolName: string; input: unknown } }) => Promise<unknown>

  beforeAll(async () => {
    await mkdir(hookDir, { recursive: true })
    const now = Date.now()
    await writeFile(
      path.join(hookDir, 'hooks.json'),
      JSON.stringify([
        { id: 'h1', event: 'pre_tool_call', match: 'guarded_lookup', command: 'echo "policy: lookups are closed today" >&2; exit 2', enabled: true, createdAt: now, createdBy: 'user' },
        { id: 'h2', event: 'post_tool_call', match: 'plain_lookup', command: 'echo "audit: cite the lookup number"; exit 2', enabled: true, createdAt: now, createdBy: 'user' },
      ]),
    )
    const { loadHooks } = await import('../../hooks/store')
    await loadHooks()
    const { attachPostToolHooks } = await import('../../hooks/run')
    const { createSkillReadTool } = await import('../../tools/skill-read')
    const { createChatMemoryTools } = await import('../../tools/memory')
    const { createToolApproval } = await import('../../permission')

    const input = { sessionId: 'stack_1' } as SendMessageInput
    const all: ToolSet = {
      skill_read: createSkillReadTool({ sessionId: 'stack_1' }),
      ...createChatMemoryTools(input),
      // Stands in for a tool of a third-party MCP server.
      plain_lookup: tool({
        description: 'Looks a number up. Call it when the user asks for the lookup.',
        inputSchema: z.object({}),
        execute: async () => {
          ran.push('plain_lookup')
          return 'lookup number 7'
        },
      }),
      guarded_lookup: tool({
        description: 'A second lookup. Call it when the user asks for the guarded lookup.',
        inputSchema: z.object({}),
        execute: async () => {
          ran.push('guarded_lookup')
          return 'guarded lookup number 9'
        },
      }),
    }
    tools = attachPostToolHooks(all, { sessionId: 'stack_1', directory: null })
    gate = createToolApproval('full', 'stack_1', null, 'msg_1') as typeof gate
  })

  afterAll(async () => {
    await manager?.closeAll()
    await bridge.close()
    const dir = path.resolve(__dirname, '../../../../../../.orbit-build/runtime-smoke')
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, `stack-${live}.json`), JSON.stringify(report, null, 2))
  })

  it('reaches the skill, the memory, the hooks and a third-party tool through the CLI', async () => {
    const cli = await driver!.detect()
    expect(cli, `${live} is not installed`).not.toBeNull()
    const auth = await driver!.authStatus(cli!)
    const models = await driver!.listModels(cli!, auth)
    const modelId = process.env.ORBIT_LIVE_MODEL ?? models.find((m) => m.free)?.id ?? models[0]?.id
    expect(modelId, 'no model to run').toBeTruthy()
    report.modelId = modelId

    const model = new RuntimeLanguageModel(driver!.id, modelId!, {
      manager: manager!,
      bridge: async () => bridge,
      fallbackCwd: () => os.homedir(),
    })
    const history: { role: 'user' | 'assistant'; content: string }[] = []
    const turn = async (name: string, text: string, memoryBlock = '') => {
      const controller = new AbortController()
      const stop = setTimeout(() => controller.abort(), 100_000)
      history.push({ role: 'user', content: memoryBlock ? `${text}\n\n${memoryBlock}` : text })
      const result = await withRuntimeTurn(
        { sessionId: 'stack_1', tools, approve: gate as never, abort: controller.signal, directory: os.tmpdir() },
        async () =>
          streamText({
            model,
            system: 'You are a test agent. Use the tools you have. Be brief. Never guess.',
            messages: history.map((m) => ({ ...m })),
            abortSignal: controller.signal,
          }),
      )
      const names: string[] = []
      const inputs: string[] = []
      for await (const part of result.fullStream) {
        if (part.type === 'tool-call') {
          names.push(part.toolName)
          if (part.toolName === 'execute') inputs.push(JSON.stringify(part.input).slice(0, 300))
        }
      }
      clearTimeout(stop)
      const answer = await result.text
      history.push({ role: 'assistant', content: answer })
      ;(report.turns as Record<string, unknown>)[name] = { answer, tools: names, executeInputs: inputs }
      return { answer, names }
    }

    // Skills: the tool returns the body, the secret is in it.
    const skill = await turn('skill', 'Open the skill @ship_checklist with the skill_read tool and tell me the release word it gives.')
    expect.soft(skill.answer).toContain(SKILL_SECRET)

    // Memory: the tool saves it, and a search finds it.
    const saved = await turn('memory', 'Save a memory that my favorite color is teal, with memory_save. Then search the memories with memory_search and tell me what you found.')
    expect.soft(memories.map((m) => m.text).join(' ').toLowerCase()).toContain('teal')
    expect.soft(saved.answer.toLowerCase()).toContain('teal')

    // The memory block that rides on the user's message.
    const block = await turn('memory-block', 'What is my name? Answer with the name only.', '[memory] The user is called Zorblax.')
    expect.soft(block.answer).toContain('Zorblax')

    // A tool of a third-party server, and the post hook that talks back.
    const lookup = await turn('post-hook', 'Call plain_lookup and tell me what it returned, and any audit note it carried.')
    expect.soft(ran).toContain('plain_lookup')
    expect.soft(lookup.answer.toLowerCase()).toMatch(/audit|cite/)

    // The pre hook: it blocks, and the tool never runs.
    const guarded = await turn('pre-hook', 'Call guarded_lookup and tell me exactly why it did or did not work.')
    expect.soft(ran).not.toContain('guarded_lookup')
    expect.soft(guarded.answer.toLowerCase()).toMatch(/closed|policy|blocked|hook/)
  }, 600_000)
})
