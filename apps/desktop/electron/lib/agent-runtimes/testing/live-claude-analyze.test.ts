import { mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { streamText } from 'ai'
import { claudeCodeDriver } from '../drivers/claude-code'
import { RuntimeLanguageModel } from '../model/runtime-language-model'
import { memoryBindingStore } from '../session/binding-store'
import { RuntimeSessionManager } from '../session/manager'
import { McpBridge } from '../tools/mcp-bridge'
import { withRuntimeTurn } from '../turn-context'

// ORBIT_LIVE_CLAUDE=1: a real Claude Code turn that reads a folder (uses the person's plan: a few small requests).
describe.skipIf(!process.env.ORBIT_LIVE_CLAUDE)('live claude: analyze a folder, answer a greeting, stop', () => {
  it('finishes each turn and can be stopped', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'orbit-claude-live-'))
    await writeFile(path.join(dir, 'README.md'), '# Tiny\nA two-file demo.\n')
    await writeFile(path.join(dir, 'main.ts'), 'export const hello = () => "hi"\n')
    const bridge = new McpBridge()
    await bridge.start()
    const manager = new RuntimeSessionManager({
      driver: (id) => (id === 'claude-code' ? claudeCodeDriver : undefined),
      cli: (d) => d.detect(),
      store: memoryBindingStore(),
      bridge: async () => bridge,
    })
    const model = new RuntimeLanguageModel('claude-code', 'haiku', { manager, bridge: async () => bridge, fallbackCwd: () => dir })
    const asked: string[] = []
    const run = async (messages: Parameters<typeof streamText>[0]['messages'] & object, stopAfterMs?: number) => {
      const controller = new AbortController()
      const t0 = Date.now()
      const result = await withRuntimeTurn(
        {
          sessionId: 'live_claude_1',
          tools: {},
          abort: controller.signal,
          directory: dir,
          approve: async ({ toolCall }) => {
            asked.push(toolCall.toolName)
            return ['bash', 'write', 'edit'].includes(toolCall.toolName) ? { type: 'denied' as const, reason: 'read-only test' } : 'approved'
          },
        },
        async () => streamText({ model, system: 'You are a test agent. Be brief.', messages, abortSignal: controller.signal, onError: () => undefined }),
      )
      if (stopAfterMs) setTimeout(() => controller.abort(), stopAfterMs)
      const kinds: string[] = []
      for await (const part of result.fullStream) {
        if (!['text-delta', 'reasoning-delta', 'tool-input-delta'].includes(part.type)) kinds.push(part.type + (part.type === 'tool-call' ? `:${part.toolName}` : ''))
      }
      return { kinds, ms: Date.now() - t0 }
    }
    try {
      const a = await run([{ role: 'user', content: 'Look at the files in this folder and describe the project in two sentences.' }])
      console.log('ANALYZE', JSON.stringify(a), 'approvals', asked)
      expect(a.kinds).toContain('finish')
      const b = await run([{ role: 'user', content: 'oi' }])
      console.log('GREETING', JSON.stringify(b))
      expect(b.kinds).toContain('finish')
      const c = await run([{ role: 'user', content: 'Count from 1 to 200, one number per line, slowly.' }], 3000)
      console.log('STOP', JSON.stringify(c))
      expect(c.ms).toBeLessThan(20_000)
    } finally {
      await manager.closeAll()
      await bridge.close()
    }
  }, 240_000)
})
