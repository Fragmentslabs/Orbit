import { describe, expect, it } from 'vitest'
import { CodexTurnTranslator, codexErrorKind } from './events'
import { parseCodexLoginStatus, parseCodexModels } from './index'

const run = (t: CodexTurnTranslator, ...notes: [string, Record<string, unknown>][]) => notes.flatMap(([m, p]) => t.translate(m, p))

describe('CodexTurnTranslator', () => {
  it('streams text and reasoning, and does not repeat a message that already streamed', () => {
    const t = new CodexTurnTranslator()
    const events = run(
      t,
      ['item/reasoning/summaryTextDelta', { delta: 'thinking' }],
      ['item/agentMessage/delta', { itemId: 'm1', delta: 'ok' }],
      ['item/completed', { item: { type: 'agentMessage', id: 'm1', text: 'ok' } }],
      ['item/completed', { item: { type: 'agentMessage', id: 'm2', text: 'whole' } }],
    )
    expect(events).toEqual([
      { type: 'reasoning-delta', delta: 'thinking' },
      { type: 'text-delta', delta: 'ok' },
      { type: 'text-delta', delta: 'whole' },
    ])
  })

  it('shows a command as the shell tool of Orbit and pairs its result', () => {
    const t = new CodexTurnTranslator()
    const events = run(
      t,
      ['item/started', { item: { type: 'commandExecution', id: 'c1', command: 'ls -la' } }],
      ['item/completed', { item: { type: 'commandExecution', id: 'c1', status: 'completed', exitCode: 0, aggregatedOutput: 'a.txt\n' } }],
    )
    expect(events).toEqual([
      { type: 'tool-start', callId: 'c1', name: 'bash', origin: 'native' },
      { type: 'tool-call', callId: 'c1', name: 'bash', input: { command: 'ls -la' }, origin: 'native' },
      { type: 'tool-result', callId: 'c1', output: 'a.txt\n' },
    ])
  })

  it('marks a call of the Orbit MCP server as an Orbit tool, and a failed command as an error', () => {
    const t = new CodexTurnTranslator()
    const orbit = run(t, ['item/started', { item: { type: 'mcpToolCall', id: 'x', server: 'orbit', tool: 'panel_open', arguments: { url: 'u' } } }])
    expect(orbit.map((e) => (e as { origin?: string }).origin)).toEqual(['orbit', 'orbit'])
    run(t, ['item/started', { item: { type: 'commandExecution', id: 'c2', command: 'false' } }])
    const failed = run(t, ['item/completed', { item: { type: 'commandExecution', id: 'c2', exitCode: 1, aggregatedOutput: '' } }])
    expect(failed).toEqual([{ type: 'tool-result', callId: 'c2', output: '', isError: true }])
  })

  it('journals the files of a change', () => {
    const t = new CodexTurnTranslator()
    const events = run(t, ['item/started', { item: { type: 'fileChange', id: 'f1', changes: [{ path: '/w/a.ts', kind: { type: 'update' } }] } }])
    expect(events.map((e) => e.type)).toEqual(['tool-start', 'tool-call', 'file-write'])
    expect(events[1]).toMatchObject({ name: 'edit', input: { filePath: '/w/a.ts' } })
  })

  it('ends a turn with its usage, its context window and a finish; an interrupted one as aborted', () => {
    const t = new CodexTurnTranslator()
    run(t, ['thread/tokenUsage/updated', { tokenUsage: { last: { inputTokens: 100, outputTokens: 7, cachedInputTokens: 60 }, modelContextWindow: 258000 } }])
    expect(run(t, ['turn/completed', { turn: { status: 'completed' } }])).toEqual([
      { type: 'usage', input: 100, output: 7, cacheRead: 60 },
      { type: 'context-window', tokens: 258000 },
      { type: 'finish', reason: 'stop' },
    ])
    expect(run(new CodexTurnTranslator(), ['turn/completed', { turn: { status: 'interrupted' } }])).toEqual([{ type: 'finish', reason: 'aborted' }])
  })

  it('turns a failed turn into an error that names the cause, and ignores an error Codex retries', () => {
    const t = new CodexTurnTranslator()
    expect(run(t, ['error', { willRetry: true, error: { message: 'x' } }])).toEqual([])
    const failed = run(t, ['turn/completed', { turn: { status: 'failed', error: { message: "The 'x' model is not supported when using Codex with a ChatGPT account." } } }])
    expect(failed.at(-1)).toMatchObject({ type: 'error', kind: 'model-unavailable' })
    expect(codexErrorKind('You hit your usage limit')).toBe('usage-limit')
  })

  it('reads the rate limit windows of an update', () => {
    const events = run(new CodexTurnTranslator(), ['account/rateLimits/updated', { rateLimits: { primary: { usedPercent: 4, windowDurationMins: 300, resetsAt: 1_900_000_000 } } }])
    expect(events).toEqual([{ type: 'rate-limit', window: 'five_hour', usedPercent: 4, resetsAt: 1_900_000_000_000 }])
  })
})

describe('Codex readings', () => {
  it('lists the visible models of the account, the default first, with levels and images', () => {
    const models = parseCodexModels({
      data: [
        { id: 'b', model: 'b', displayName: 'B', hidden: false, isDefault: false, supportedReasoningEfforts: [{ reasoningEffort: 'low' }], inputModalities: ['text'] },
        { id: 'a', model: 'a', displayName: 'A', hidden: false, isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'max' }], inputModalities: ['text', 'image'] },
        { id: 'h', model: 'h', hidden: true },
      ],
    })
    expect(models).toEqual([
      { id: 'a', name: 'A', efforts: ['low', 'max'], vision: true },
      { id: 'b', name: 'B', efforts: ['low'] },
    ])
  })

  it('reads the sign-in from the exit code of `codex login status`', () => {
    expect(parseCodexLoginStatus('Not logged in', 1)).toEqual({ kind: 'signed-out' })
    expect(parseCodexLoginStatus('Logged in using ChatGPT', 0)).toEqual({ kind: 'signed-in', method: 'chatgpt' })
    expect(parseCodexLoginStatus('Logged in using an API key', 0)).toEqual({ kind: 'signed-in', method: 'api-key' })
  })
})
