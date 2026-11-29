import { describe, expect, it } from 'vitest'
import { parseClaudeAuthStatus } from './index'
import { ClaudeTurnTranslator, claudeErrorKind, toolResultText } from './events'

const stream = (event: unknown, parent: string | null = null) => ({ type: 'stream_event', parent_tool_use_id: parent, event })
const assistant = (content: unknown[], extra: Record<string, unknown> = {}) => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: { role: 'assistant', content },
  ...extra,
})

describe('ClaudeTurnTranslator', () => {
  it('streams text and thinking from partial messages, and does not repeat the finished text', () => {
    const t = new ClaudeTurnTranslator()
    const events = [
      ...t.translate(stream({ type: 'content_block_start', index: 0, content_block: { type: 'thinking' } })),
      ...t.translate(stream({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hmm' } })),
      ...t.translate(stream({ type: 'content_block_start', index: 1, content_block: { type: 'text' } })),
      ...t.translate(stream({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Hi' } })),
      ...t.translate(assistant([{ type: 'text', text: 'Hi' }])),
    ]
    expect(events).toEqual([
      { type: 'reasoning-delta', delta: 'hmm' },
      { type: 'text-delta', delta: 'Hi' },
    ])
  })

  it('shows a native tool with Orbit names, journals a file write, and pairs the result', () => {
    const t = new ClaudeTurnTranslator()
    const events = [
      ...t.translate(stream({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'tu_1', name: 'Write' } })),
      ...t.translate(stream({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"file_pa' } })),
      ...t.translate(assistant([{ type: 'tool_use', id: 'tu_1', name: 'Write', input: { file_path: '/p/a.ts', content: 'x' } }])),
      ...t.translate({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: [{ type: 'text', text: 'ok' }], is_error: false }] } }),
    ]
    expect(events).toEqual([
      { type: 'tool-start', callId: 'tu_1', name: 'write', origin: 'native' },
      { type: 'tool-input-delta', callId: 'tu_1', delta: '{"file_pa' },
      { type: 'tool-call', callId: 'tu_1', name: 'write', input: { file_path: '/p/a.ts', content: 'x', filePath: '/p/a.ts' }, origin: 'native' },
      { type: 'file-write', callId: 'tu_1', path: '/p/a.ts' },
      { type: 'tool-result', callId: 'tu_1', output: 'ok' },
    ])
  })

  it('marks a call of the Orbit bridge as an Orbit tool, with the bridge prefix removed', () => {
    const t = new ClaudeTurnTranslator()
    const events = t.translate(assistant([{ type: 'tool_use', id: 'tu_2', name: 'mcp__orbit__panel_open', input: { url: 'x' } }]))
    expect(events).toContainEqual({ type: 'tool-call', callId: 'tu_2', name: 'panel_open', input: { url: 'x' }, origin: 'orbit' })
  })

  it('ignores what a subagent does: its parent call stands for it', () => {
    const t = new ClaudeTurnTranslator()
    expect(t.translate(stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'inner' } }, 'tu_parent'))).toEqual([])
    expect(t.translate({ type: 'assistant', parent_tool_use_id: 'tu_parent', message: { content: [{ type: 'text', text: 'inner' }] } })).toEqual([])
  })

  it('ends a good turn with the usage of the whole turn and a finish', () => {
    const t = new ClaudeTurnTranslator()
    const events = t.translate({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 7, cache_read_input_tokens: 20, cache_creation_input_tokens: 3 } })
    expect(events).toEqual([
      { type: 'usage', input: 28, output: 7, cacheRead: 20, cacheWrite: 3 },
      { type: 'finish', reason: 'stop' },
    ])
  })

  // Captured from `claude --print` 2.1.317 with no sign-in.
  it('turns the "Not logged in" answer of a signed-out CLI into a signed-out error', () => {
    const t = new ClaudeTurnTranslator()
    const events = [
      ...t.translate(assistant([{ type: 'text', text: 'Not logged in · Please run /login' }], { error: 'authentication_failed' })),
      ...t.translate({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'api_error', usage: { input_tokens: 0, output_tokens: 0 } }),
    ]
    expect(events).toEqual([{ type: 'error', kind: 'signed-out', message: 'Not logged in · Please run /login' }])
  })

  it('reports a rate limit event and a rejected window', () => {
    const t = new ClaudeTurnTranslator()
    expect(t.translate({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 1_700_000_000, utilization: 1 } })).toEqual([
      { type: 'rate-limit', window: 'five_hour', usedPercent: 100, resetsAt: 1_700_000_000_000, rejected: true },
    ])
  })

  it('reads every plan window and the context window that the CLI reports', () => {
    const t = new ClaudeTurnTranslator()
    const windows = t.translate({
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'allowed',
        rateLimitType: 'five_hour',
        unifiedWindows: {
          five_hour: { utilization: 0.29, resetsAt: 1_700_000_000, status: 'allowed' },
          seven_day: { utilization: 0.13, resetsAt: 1_700_500_000, status: 'allowed' },
        },
      },
    })
    expect(windows).toEqual([
      { type: 'rate-limit', window: 'five_hour', usedPercent: 29, resetsAt: 1_700_000_000_000, rejected: false },
      { type: 'rate-limit', window: 'seven_day', usedPercent: 13, resetsAt: 1_700_500_000_000, rejected: false },
    ])
    const end = t.translate({
      type: 'result',
      subtype: 'success',
      usage: { input_tokens: 2, output_tokens: 4 },
      modelUsage: { 'claude-haiku-5-5': { contextWindow: 1_000_000 } },
    })
    expect(end).toContainEqual({ type: 'context-window', tokens: 1_000_000 })
  })

  it('shows what a subagent runs, but not its text', () => {
    const t = new ClaudeTurnTranslator()
    const events = [
      ...t.translate({
        type: 'assistant',
        parent_tool_use_id: 'task_1',
        message: {
          role: 'assistant',
          content: [
            { type: 'text', text: 'private thinking aloud' },
            { type: 'tool_use', id: 'sub_1', name: 'WebSearch', input: { query: 'x' } },
          ],
        },
      }),
      ...t.translate({
        type: 'user',
        parent_tool_use_id: 'task_1',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'sub_1', content: 'found' }] },
      }),
    ]
    expect(events.map((e) => e.type)).toEqual(['tool-start', 'tool-call', 'tool-result'])
    expect(events.some((e) => e.type === 'text-delta')).toBe(false)
  })

  it('ignores a message it does not know', () => {
    expect(new ClaudeTurnTranslator().translate({ type: 'brand_new_thing' })).toEqual([])
  })
})

describe('claude error kinds and auth status', () => {
  it('maps the CLI error names to what Orbit explains', () => {
    expect(claudeErrorKind('authentication_failed')).toBe('signed-out')
    expect(claudeErrorKind('rate_limit')).toBe('usage-limit')
    expect(claudeErrorKind('model_not_found')).toBe('model-unavailable')
    expect(claudeErrorKind('server_error')).toBe('crashed')
  })

  it('reads `claude auth status`, and says "unknown" (never "signed out") when it cannot read it', () => {
    expect(parseClaudeAuthStatus('{"loggedIn":false,"authMethod":"none"}')).toEqual({ kind: 'signed-out' })
    expect(parseClaudeAuthStatus('{"loggedIn":true,"authMethod":"claude.ai","email":"a@b.c"}')).toEqual({ kind: 'signed-in', account: 'a@b.c', method: 'claude.ai' })
    expect(parseClaudeAuthStatus('Error: something')).toMatchObject({ kind: 'unknown' })
  })

  it('reads a tool result given as text or as blocks', () => {
    expect(toolResultText('plain')).toBe('plain')
    expect(toolResultText([{ type: 'text', text: 'a' }, { type: 'image' }])).toBe('a\n[image]')
  })
})
