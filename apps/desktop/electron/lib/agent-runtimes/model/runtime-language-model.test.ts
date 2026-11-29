import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { generateText, streamText, tool, type ModelMessage, type TextStreamPart, type ToolSet } from 'ai'
import { z } from 'zod'
import { RuntimeLanguageModel } from './runtime-language-model'
import { RuntimeSessionManager } from '../session/manager'
import { memoryBindingStore } from '../session/binding-store'
import { McpBridge } from '../tools/mcp-bridge'
import { withRuntimeTurn } from '../turn-context'
import { fakeDriver, type FakeDriver, type FakeScript } from '../testing/fake-driver'
import type { RuntimeEvent } from '../types'

let bridge: McpBridge

beforeEach(async () => {
  bridge = new McpBridge()
  await bridge.start()
})

afterEach(async () => {
  await bridge.close()
})

function setup(script: FakeScript, extra: Parameters<typeof fakeDriver>[0] extends infer O ? Partial<O> : never = {}) {
  const driver = fakeDriver({ script, ...extra })
  const manager = new RuntimeSessionManager({
    driver: (id) => (id === driver.id ? driver : undefined),
    cli: (d) => d.detect(),
    store: memoryBindingStore(),
    bridge: async () => bridge,
    idleMs: 60_000,
  })
  const model = new RuntimeLanguageModel(driver.id, 'fake-model', {
    manager,
    bridge: async () => bridge,
    fallbackCwd: () => '/tmp',
  })
  return { driver, manager, model }
}

const orbitTools = (calls: unknown[]): ToolSet => ({
  panel_open: tool({
    description: 'Opens the side panel',
    inputSchema: z.object({ url: z.string() }),
    execute: async (input) => {
      calls.push(input)
      return { opened: true, documentId: 'doc_1' }
    },
  }),
})

async function collect(stream: AsyncIterable<TextStreamPart<ToolSet>>) {
  const parts: TextStreamPart<ToolSet>[] = []
  for await (const part of stream) parts.push(part)
  return parts
}

describe('RuntimeLanguageModel with streamText', () => {
  it('streams text and an Orbit tool call that the CLI ran through the bridge', async () => {
    const calls: unknown[] = []
    const { model, driver, manager } = setup(async function* (turn): AsyncGenerator<RuntimeEvent> {
      yield { type: 'text-delta', delta: 'Opening it. ' }
      yield { type: 'tool-start', callId: 'tu_1', name: 'panel_open', origin: 'orbit' }
      yield { type: 'tool-call', callId: 'tu_1', name: 'panel_open', input: { url: 'https://x.test' }, origin: 'orbit' }
      const result = await turn.callTool('panel_open', { url: 'https://x.test' })
      yield { type: 'tool-result', callId: 'tu_1', output: result.content }
      yield { type: 'tool-call', callId: 'tu_2', name: 'bash', input: { command: 'ls' }, origin: 'native' }
      yield { type: 'tool-result', callId: 'tu_2', output: 'a.txt\n' }
      yield { type: 'text-delta', delta: 'Done.' }
      yield { type: 'usage', input: 100, output: 20, cacheRead: 40 }
      yield { type: 'finish', reason: 'stop' }
    })

    const controller = new AbortController()
    // The scope is open only while streamText is called; the stream is read after it.
    const result = await withRuntimeTurn(
      { sessionId: 'session_1', tools: orbitTools(calls), abort: controller.signal, directory: '/work' },
      async () =>
        streamText({
          model,
          system: 'You are Orbit.',
          messages: [{ role: 'user', content: 'open the page' }],
          abortSignal: controller.signal,
        }),
    )
    const parts = await collect(result.fullStream)

    expect(calls).toEqual([{ url: 'https://x.test' }])
    const toolCalls = parts.filter((p) => p.type === 'tool-call')
    expect(toolCalls.map((p) => [p.toolName, p.providerExecuted])).toEqual([
      ['panel_open', true],
      ['bash', true],
    ])
    const toolResults = parts.filter((p) => p.type === 'tool-result')
    // The chat engine gets the tool's real value, not the MCP text the CLI saw.
    expect(toolResults[0]).toMatchObject({ toolName: 'panel_open', output: { opened: true, documentId: 'doc_1' } })
    expect(toolResults[1]).toMatchObject({ toolName: 'bash', output: 'a.txt\n' })
    expect(await result.text).toBe('Opening it. Done.')
    expect((await result.usage).inputTokens).toBe(100)
    expect(await result.finishReason).toBe('stop')

    // Instructions go to the session at open (append style) and the first turn has no handoff.
    expect(driver.opened[0]).toMatchObject({ instructions: 'You are Orbit.', cwd: '/work', orbitSessionId: 'session_1' })
    expect(driver.prompts[0].text).toBe('open the page')
    await manager.closeAll()
  })

  it('finishes the turn when events without a stream part come before the finish, and lets Stop end it', async () => {
    const later = () => new Promise((resolve) => setTimeout(resolve, 20))
    const { model, manager } = setup(async function* (): AsyncGenerator<RuntimeEvent> {
      yield { type: 'text-delta', delta: 'hi' }
      await later()
      yield { type: 'usage', input: 1, output: 1 }
      yield { type: 'rate-limit', window: 'five_hour' }
      await later()
      yield { type: 'finish', reason: 'stop' }
    })
    const controller = new AbortController()
    const result = await withRuntimeTurn(
      { sessionId: 'session_stall', tools: {}, abort: controller.signal, directory: '/work' },
      async () => streamText({ model, messages: [{ role: 'user', content: 'oi' }], abortSignal: controller.signal }),
    )
    const parts = await Promise.race([
      collect(result.fullStream),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('the stream never finished')), 3000)),
    ])
    expect(parts.some((p) => p.type === 'finish')).toBe(true)
    await manager.closeAll()
  })

  it('stops a turn that runs past the step ceiling and ends it as "length"', async () => {
    const { model, manager } = setup(async function* (turn): AsyncGenerator<RuntimeEvent> {
      for (let i = 1; i <= 10; i++) {
        if (turn.signal.aborted) break
        yield { type: 'tool-call', callId: `c${i}`, name: 'bash', input: { command: 'ls' }, origin: 'native' }
        yield { type: 'tool-result', callId: `c${i}`, output: 'ok' }
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      yield { type: 'finish', reason: turn.signal.aborted ? 'aborted' : 'stop' }
    })
    const controller = new AbortController()
    const result = await withRuntimeTurn(
      { sessionId: 'session_steps', tools: {}, abort: controller.signal, directory: '/work', maxSteps: 3 },
      async () => streamText({ model, messages: [{ role: 'user', content: 'go' }], abortSignal: controller.signal }),
    )
    const parts = await collect(result.fullStream)
    expect(parts.filter((p) => p.type === 'tool-call').length).toBeLessThan(10)
    expect(await result.finishReason).toBe('length')
    await manager.closeAll()
  })

  it('sends only the new message to a live session, and the handoff to a new one', async () => {
    const { model, driver, manager } = setup(function* (): Generator<RuntimeEvent> {
      yield { type: 'text-delta', delta: 'ok' }
      yield { type: 'finish', reason: 'stop' }
    })
    const run = (messages: ModelMessage[]) =>
      withRuntimeTurn({ sessionId: 'session_2', tools: {} }, async () => {
        const r = streamText({ model, system: 'S', messages })
        return r.text
      })

    await run([
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'earlier answer' },
      { role: 'user', content: 'second' },
    ])
    // A new native session with history: the earlier part travels as a handoff.
    expect(driver.prompts[0].text).toContain('<earlier-conversation>')
    expect(driver.prompts[0].text).toContain('earlier answer')
    expect(driver.prompts[0].text.endsWith('second')).toBe(true)

    await run([
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'earlier answer' },
      { role: 'user', content: 'second' },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: 'third' },
    ])
    expect(driver.prompts[1].text).toBe('third')
    expect(driver.opened).toHaveLength(1)
    await manager.closeAll()
  })

  it('answers a call outside a chat turn with a one-shot session and no tools', async () => {
    const { model, driver } = setup(function* (): Generator<RuntimeEvent> {
      yield { type: 'text-delta', delta: 'A title' }
      yield { type: 'finish', reason: 'stop' }
    })
    const { text } = await generateText({ model, system: 'Write a title', prompt: 'hello' })
    expect(text).toBe('A title')
    expect(driver.opened[0]).toMatchObject({ oneShot: true, mcpServers: [] })
    expect(driver.closed).toHaveLength(1)
  })

  it('turns a runtime error into a stream error with its kind', async () => {
    const { model } = setup(function* (): Generator<RuntimeEvent> {
      yield { type: 'error', kind: 'usage-limit', message: 'Five-hour limit reached' }
    })
    const result = await withRuntimeTurn({ sessionId: 'session_3', tools: {} }, async () =>
      streamText({ model, prompt: 'hi', onError: () => undefined }),
    )
    const parts = await collect(result.fullStream)
    const error = parts.find((p) => p.type === 'error') as { error: { kind?: string } } | undefined
    expect(error?.error.kind).toBe('usage-limit')
  })

  it('reports a missing CLI as not-installed', async () => {
    const driver: FakeDriver = fakeDriver({ script: () => [] })
    const manager = new RuntimeSessionManager({
      driver: () => driver,
      cli: async () => null,
      store: memoryBindingStore(),
      bridge: async () => bridge,
    })
    const model = new RuntimeLanguageModel(driver.id, 'm', { manager, bridge: async () => bridge, fallbackCwd: () => '/tmp' })
    await expect(generateText({ model, prompt: 'hi' })).rejects.toMatchObject({ kind: 'not-installed' })
  })
})
