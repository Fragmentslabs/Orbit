import { describe, expect, it } from 'vitest'
import { AcpTurnTranslator } from './events'

describe('AcpTurnTranslator', () => {
  it('streams message and thought chunks', () => {
    const t = new AcpTurnTranslator()
    expect(t.translate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hi' } })).toEqual([{ type: 'text-delta', delta: 'Hi' }])
    expect(t.translate({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hm' } })).toEqual([{ type: 'reasoning-delta', delta: 'hm' }])
    expect(t.translate({ sessionUpdate: 'available_commands_update', availableCommands: [] })).toEqual([])
  })

  // The shapes are the ones OpenCode 2.0.28 sent in a live turn.
  it('gives one start, one call with the whole input, and one result for a tool that arrives in pieces', () => {
    const t = new AcpTurnTranslator()
    const events = [
      ...t.translate({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'execute', kind: 'other', status: 'pending', rawInput: {} }),
      ...t.translate({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'in_progress', kind: 'other', title: 'execute', rawInput: { code: 'return 1' } }),
      ...t.translate({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'in_progress', rawInput: { code: 'return 1' } }),
      ...t.translate({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: '1' } }] }),
    ]
    expect(events).toEqual([
      { type: 'tool-start', callId: 'c1', name: 'execute', origin: 'native' },
      { type: 'tool-call', callId: 'c1', name: 'execute', input: { code: 'return 1' }, origin: 'native' },
      { type: 'tool-result', callId: 'c1', output: '1' },
    ])
  })

  it('maps a shell call and an edit to Orbit names, and journals the file an edit writes', () => {
    const t = new AcpTurnTranslator()
    const shell = t.translate({ sessionUpdate: 'tool_call', toolCallId: 's', title: 'ls -la', kind: 'execute', status: 'in_progress', rawInput: { command: 'ls -la' } })
    expect(shell).toContainEqual({ type: 'tool-call', callId: 's', name: 'bash', input: { command: 'ls -la' }, origin: 'native' })
    const edit = t.translate({ sessionUpdate: 'tool_call', toolCallId: 'e', title: 'edit a.ts', kind: 'edit', status: 'in_progress', rawInput: {}, locations: [{ path: '/p/a.ts' }] })
    expect(edit).toContainEqual({ type: 'file-write', callId: 'e', path: '/p/a.ts' })
  })

  it('marks a failed tool call as an error result', () => {
    const t = new AcpTurnTranslator()
    const events = t.translate({ sessionUpdate: 'tool_call', toolCallId: 'f', title: 'x', kind: 'other', status: 'failed', rawInput: { a: 1 }, content: [{ type: 'content', content: { type: 'text', text: 'boom' } }] })
    expect(events.at(-1)).toEqual({ type: 'tool-result', callId: 'f', output: 'boom', isError: true })
  })
})
