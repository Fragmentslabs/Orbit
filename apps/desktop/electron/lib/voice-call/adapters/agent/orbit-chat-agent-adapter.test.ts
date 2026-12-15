import { describe, expect, it } from 'vitest'
import type { AgentEvent } from '@orbit/voice-call'
import { describeAgentConformance } from '../testing/conformance'
import { failingTurn, FakeChatGateway, replyTurn, slowTurn, type FakeTurn } from '../testing/fake-chat-gateway'
import { OrbitChatAgentAdapter } from './orbit-chat-agent-adapter'

const SESSION = 'sess1'
const CONTEXT = { providerId: 'openai', modelId: 'gpt-x', mode: 'chat' as const, language: 'Portuguese' }

function build(turn: FakeTurn, extra: { interruptionMarker?: string; settleTimeoutMs?: number } = {}) {
  const gateway = new FakeChatGateway(turn)
  const agent = new OrbitChatAgentAdapter({
    gateway,
    sessionId: SESSION,
    resolveContext: async () => CONTEXT,
    now: () => Date.now() - 1,
    ...extra,
  })
  return { gateway, agent }
}

const run = async (agent: OrbitChatAgentAdapter, text = 'hi', signal = new AbortController().signal) => {
  const events: AgentEvent[] = []
  for await (const event of agent.ask({ text, signal })) events.push(event)
  return events
}

describeAgentConformance('OrbitChatAgentAdapter (fake chat)', (scenario) =>
  build(scenario === 'reply' ? replyTurn : scenario === 'slow' ? slowTurn : failingTurn).agent,
)

describe('OrbitChatAgentAdapter', () => {
  it('sends the words as a voice-call message with the resolved model and language', async () => {
    const { gateway, agent } = build(replyTurn)
    await run(agent, 'what is the weather')
    expect(gateway.sent).toHaveLength(1)
    expect(gateway.sent[0]).toMatchObject({
      sessionId: SESSION,
      text: 'what is the weather',
      providerId: 'openai',
      modelId: 'gpt-x',
      mode: 'chat',
      language: 'Portuguese',
      options: { voiceCall: true },
    })
  })

  it('marks a turn nobody spoke as a computer report, and a spoken one as plain', async () => {
    const { gateway, agent } = build(replyTurn)
    for await (const _ of agent.ask({ text: 'the task finished', origin: 'system', signal: new AbortController().signal })) void _
    await run(agent, 'and the weather?')
    expect(gateway.sent[0]).toMatchObject({ text: 'the task finished', messageOrigin: 'computer' })
    expect(gateway.sent[1].messageOrigin).toBeUndefined()
  })

  it('carries the options of the panel that started the call (the overlay\'s web and computer modes)', async () => {
    const gateway = new FakeChatGateway(replyTurn)
    const agent = new OrbitChatAgentAdapter({
      gateway,
      sessionId: SESSION,
      resolveContext: async () => ({
        ...CONTEXT,
        options: { overlay: true, research: true, browser: true, computer: true },
        visionModel: { providerId: 'openai', modelId: 'vision-x' },
      }),
      now: () => Date.now() - 1,
    })
    await run(agent)
    expect(gateway.sent[0]).toMatchObject({
      options: { overlay: true, research: true, browser: true, computer: true, voiceCall: true },
      visionModel: { modelId: 'vision-x' },
    })
  })

  it('translates the stream: text, tool, text, done with the whole answer', async () => {
    const { agent } = build(replyTurn)
    expect(await run(agent)).toEqual([
      { type: 'text-delta', text: 'Let me check. ' },
      { type: 'tool-started', name: 'search' },
      { type: 'tool-finished', name: 'search' },
      { type: 'text-delta', text: 'It is sunny.' },
      { type: 'done', text: 'Let me check. It is sunny.' },
    ])
  })

  it('stops listening once the turn is over', async () => {
    const { gateway, agent } = build(replyTurn)
    await run(agent)
    expect(gateway.listeners.size).toBe(0)
  })

  it('throws the engine error after delivering what had arrived', async () => {
    const { agent } = build(failingTurn)
    await expect(run(agent)).rejects.toThrow('provider exploded')
  })

  it('aborts the session and ends when the signal fires', async () => {
    const { gateway, agent } = build(slowTurn)
    const controller = new AbortController()
    const seen: AgentEvent[] = []
    for await (const event of agent.ask({ text: 'hi', signal: controller.signal })) {
      seen.push(event)
      controller.abort()
    }
    expect(gateway.aborted).toEqual([SESSION])
    expect(seen.length).toBeGreaterThanOrEqual(1)
  })

  it('does not even send when already aborted', async () => {
    const { gateway, agent } = build(replyTurn)
    const controller = new AbortController()
    controller.abort()
    await run(agent, 'hi', controller.signal)
    expect(gateway.sent).toEqual([])
  })

  it('ignores other sessions and messages that existed before the request', async () => {
    const turn: FakeTurn = async (bus, input) => {
      bus.status('other', 'streaming')
      const stale = { id: 'old', role: 'assistant' as const, parts: [], createdAt: 1 }
      bus.publish({ type: 'message', sessionId: input.sessionId, message: stale })
      bus.publish({ type: 'part-delta', sessionId: input.sessionId, messageId: 'old', partId: 'x', kind: 'text', delta: 'STALE' })
      bus.status(input.sessionId, 'idle') // the previous turn's tail: not ours
      await replyTurn(bus, input)
    }
    const { agent } = build(turn)
    const events = await run(agent)
    expect(events.some((e) => e.type === 'text-delta' && e.text.includes('STALE'))).toBe(false)
    expect(events[events.length - 1]).toEqual({ type: 'done', text: 'Let me check. It is sunny.' })
  })

  it('does not speak reasoning or text that is not the answer', async () => {
    const turn: FakeTurn = async (bus, input) => {
      const id = input.sessionId
      bus.status(id, 'streaming')
      const m = bus.assistant(id)
      bus.publish({ type: 'part', sessionId: id, messageId: m.id, part: { id: 'a', type: 'text', text: '', state: 'streaming', source: 'attachment' } })
      bus.delta(id, m.id, 'a', 'EXTRACTED')
      bus.publish({ type: 'part-delta', sessionId: id, messageId: m.id, partId: 'r', kind: 'reasoning', delta: 'THINKING' })
      bus.textPart(id, m.id, 'p')
      bus.delta(id, m.id, 'p', 'Answer.')
      bus.status(id, 'idle')
    }
    const events = await run(build(turn).agent)
    expect(events).toEqual([
      { type: 'text-delta', text: 'Answer.' },
      { type: 'done', text: 'Answer.' },
    ])
  })

  it('does not double-count text that arrives both as a delta and in a re-emitted part', async () => {
    const turn: FakeTurn = async (bus, input) => {
      const id = input.sessionId
      bus.status(id, 'streaming')
      const m = bus.assistant(id)
      bus.textPart(id, m.id, 'p')
      bus.delta(id, m.id, 'p', 'Hello')
      bus.publish({ type: 'part', sessionId: id, messageId: m.id, part: { id: 'p', type: 'text', text: 'Hello world', state: 'done' } })
      bus.publish({ type: 'part', sessionId: id, messageId: m.id, part: { id: 'p', type: 'text', text: 'Hello world', state: 'done' } })
      bus.status(id, 'idle')
    }
    const events = await run(build(turn).agent)
    expect(events.filter((e) => e.type === 'text-delta').map((e) => (e as { text: string }).text)).toEqual(['Hello', ' world'])
  })

  it('reports a tool that only shows up finished, once', async () => {
    const turn: FakeTurn = async (bus, input) => {
      const id = input.sessionId
      bus.status(id, 'streaming')
      const m = bus.assistant(id)
      bus.tool(id, m.id, 't', 'done')
      bus.tool(id, m.id, 't', 'done')
      bus.status(id, 'idle')
    }
    const events = await run(build(turn).agent)
    expect(events.map((e) => e.type)).toEqual(['tool-started', 'tool-finished', 'done'])
  })
})

describe('OrbitChatAgentAdapter.commitSpoken', () => {
  it('rewrites the stored answer to what was heard, with a marker, and announces the change', async () => {
    const { gateway, agent } = build(replyTurn, { interruptionMarker: '[cut]' })
    await run(agent)
    await agent.commitSpoken('Let me check.')
    const [message] = gateway.stored.get(SESSION) ?? []
    const prose = message.parts.flatMap((p) => (p.type === 'text' ? [p.text] : []))
    expect(prose).toEqual(['Let me check. [cut]'])
    expect(message.parts.some((p) => p.type === 'tool')).toBe(true)
    expect(gateway.emitted).toEqual([{ type: 'message', sessionId: SESSION, message }])
  })

  it('leaves the history alone when the whole answer was heard', async () => {
    const { gateway, agent } = build(replyTurn)
    await run(agent)
    await agent.commitSpoken('Let me check. It is sunny.')
    expect(gateway.emitted).toEqual([])
    expect(JSON.stringify(gateway.stored.get(SESSION))).not.toContain('…')
  })

  it('keeps only a marker when nothing was heard, and commits once', async () => {
    const { gateway, agent } = build(replyTurn)
    await run(agent)
    await agent.commitSpoken('')
    await agent.commitSpoken('It is sunny.')
    const [message] = gateway.stored.get(SESSION) ?? []
    expect(message.parts.flatMap((p) => (p.type === 'text' ? [p.text] : []))).toEqual(['…'])
    expect(gateway.emitted).toHaveLength(1)
  })

  it('waits for an aborted turn to wind down before rewriting, and gives up after the timeout', async () => {
    const stuck: FakeTurn = async (bus, input) => {
      bus.status(input.sessionId, 'streaming')
      bus.assistant(input.sessionId)
    }
    const { gateway, agent } = build(stuck, { settleTimeoutMs: 30 })
    const controller = new AbortController()
    const events: AgentEvent[] = []
    setTimeout(() => controller.abort(), 20)
    for await (const event of agent.ask({ text: 'hi', signal: controller.signal })) events.push(event)
    const started = Date.now()
    await agent.commitSpoken('hello')
    expect(Date.now() - started).toBeLessThan(500)
    expect(gateway.listeners.size).toBe(0)
  })
})

describe('OrbitChatAgentAdapter router intercept', () => {
  const withIntercept = (intercept: (text: string) => Promise<string | null>) => {
    const gateway = new FakeChatGateway(replyTurn)
    const agent = new OrbitChatAgentAdapter({
      gateway,
      sessionId: SESSION,
      resolveContext: async () => CONTEXT,
      now: () => Date.now() - 1,
      intercept,
    })
    return { gateway, agent }
  }

  it('speaks the line and never calls the chat when the router handled the sentence', async () => {
    const { gateway, agent } = withIntercept(async () => 'Abri o Figma')
    const events = await run(agent, 'abre o figma')
    expect(events).toEqual([
      { type: 'text-delta', text: 'Abri o Figma' },
      { type: 'done', text: 'Abri o Figma' },
    ])
    expect(gateway.sent).toEqual([])
  })

  it.each([
    ['declines', async () => null],
    ['throws', async () => Promise.reject(new Error('boom'))],
  ])('sends the untouched sentence to the chat when the router %s', async (_label, intercept) => {
    const { gateway, agent } = withIntercept(intercept)
    await run(agent, 'qual a capital da França')
    expect(gateway.sent).toHaveLength(1)
    expect(gateway.sent[0].text).toBe('qual a capital da França')
  })

  it('does not intercept a note nobody spoke', async () => {
    let calls = 0
    const { gateway, agent } = withIntercept(async () => {
      calls++
      return 'x'
    })
    for await (const _ of agent.ask({ text: 'the task finished', origin: 'system', signal: new AbortController().signal })) void _
    expect(calls).toBe(0)
    expect(gateway.sent).toHaveLength(1)
  })
})
