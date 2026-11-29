import type { JSONValue, LanguageModelV4StreamPart, LanguageModelV4Usage } from '@ai-sdk/provider'
import { RuntimeError, type RuntimeEvent, type ToolOrigin } from '../types'

/**
 * Turns the events of one runtime turn into AI SDK stream parts.
 *
 * Every tool call is marked `providerExecuted` and `dynamic`: the CLI already ran
 * it, so the SDK only passes it on, and the chat engine's `fullStream` loop sees
 * the same parts it sees for an API model.
 */

interface ToolState {
  name: string
  origin: ToolOrigin
  input: unknown
  inputOpen: boolean
}

function jsonValue(value: unknown): NonNullable<JSONValue> {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  try {
    const copy = JSON.parse(JSON.stringify(value)) as JSONValue
    return copy ?? ''
  } catch {
    return String(value)
  }
}

export function emptyUsage(): LanguageModelV4Usage {
  return {
    inputTokens: { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: undefined, text: undefined, reasoning: undefined },
  }
}

export class StreamPartWriter {
  #textId: string | null = null
  #reasoningId: string | null = null
  #counter = 0
  #finished = false
  readonly #tools = new Map<string, ToolState>()
  #usage = emptyUsage()

  get finished(): boolean {
    return this.#finished
  }

  #closeText(out: LanguageModelV4StreamPart[]): void {
    if (this.#textId) out.push({ type: 'text-end', id: this.#textId })
    this.#textId = null
  }

  #closeReasoning(out: LanguageModelV4StreamPart[]): void {
    if (this.#reasoningId) out.push({ type: 'reasoning-end', id: this.#reasoningId })
    this.#reasoningId = null
  }

  #closeAll(out: LanguageModelV4StreamPart[]): void {
    this.#closeText(out)
    this.#closeReasoning(out)
    for (const [id, tool] of this.#tools) {
      if (tool.inputOpen) {
        out.push({ type: 'tool-input-end', id })
        tool.inputOpen = false
      }
    }
  }

  write(event: RuntimeEvent): LanguageModelV4StreamPart[] {
    const out: LanguageModelV4StreamPart[] = []
    if (this.#finished) return out
    switch (event.type) {
      case 'text-delta': {
        if (!event.delta) break
        this.#closeReasoning(out)
        if (!this.#textId) {
          this.#textId = `text-${++this.#counter}`
          out.push({ type: 'text-start', id: this.#textId })
        }
        out.push({ type: 'text-delta', id: this.#textId, delta: event.delta })
        break
      }
      case 'reasoning-delta': {
        if (!event.delta) break
        this.#closeText(out)
        if (!this.#reasoningId) {
          this.#reasoningId = `reasoning-${++this.#counter}`
          out.push({ type: 'reasoning-start', id: this.#reasoningId })
        }
        out.push({ type: 'reasoning-delta', id: this.#reasoningId, delta: event.delta })
        break
      }
      case 'tool-start': {
        this.#closeText(out)
        this.#closeReasoning(out)
        if (this.#tools.has(event.callId)) break
        this.#tools.set(event.callId, { name: event.name, origin: event.origin, input: undefined, inputOpen: true })
        out.push({ type: 'tool-input-start', id: event.callId, toolName: event.name, providerExecuted: true, dynamic: true })
        break
      }
      case 'tool-input-delta': {
        const tool = this.#tools.get(event.callId)
        if (tool?.inputOpen) out.push({ type: 'tool-input-delta', id: event.callId, delta: event.delta })
        break
      }
      case 'tool-call': {
        this.#closeText(out)
        this.#closeReasoning(out)
        const existing = this.#tools.get(event.callId)
        if (existing?.inputOpen) out.push({ type: 'tool-input-end', id: event.callId })
        this.#tools.set(event.callId, { name: event.name, origin: event.origin, input: event.input, inputOpen: false })
        out.push({
          type: 'tool-call',
          toolCallId: event.callId,
          toolName: event.name,
          input: JSON.stringify(event.input ?? {}),
          providerExecuted: true,
          dynamic: true,
        })
        break
      }
      case 'tool-result': {
        const tool = this.#tools.get(event.callId)
        if (!tool) break
        out.push({
          type: 'tool-result',
          toolCallId: event.callId,
          toolName: tool.name,
          result: jsonValue(event.output),
          ...(event.isError ? { isError: true } : {}),
          dynamic: true,
        })
        this.#tools.delete(event.callId)
        break
      }
      case 'usage': {
        const input = this.#usage.inputTokens
        const output = this.#usage.outputTokens
        input.total = (input.total ?? 0) + event.input
        input.cacheRead = event.cacheRead !== undefined ? (input.cacheRead ?? 0) + event.cacheRead : input.cacheRead
        input.cacheWrite = event.cacheWrite !== undefined ? (input.cacheWrite ?? 0) + event.cacheWrite : input.cacheWrite
        input.noCache = (input.total ?? 0) - (input.cacheRead ?? 0) - (input.cacheWrite ?? 0)
        output.total = (output.total ?? 0) + event.output
        break
      }
      case 'finish': {
        this.#closeAll(out)
        out.push({
          type: 'finish',
          usage: this.#usage,
          finishReason: { unified: event.reason === 'length' ? 'length' : event.reason === 'aborted' ? 'other' : 'stop', raw: event.reason },
        })
        this.#finished = true
        break
      }
      case 'error': {
        this.#closeAll(out)
        out.push({ type: 'error', error: new RuntimeError(event.kind, event.message) })
        out.push({ type: 'finish', usage: this.#usage, finishReason: { unified: 'error', raw: event.kind } })
        this.#finished = true
        break
      }
      case 'file-write':
      case 'rate-limit':
      case 'context-window':
        break
    }
    return out
  }

  /** Ends a stream that stopped without a `finish` (the CLI exited, the turn was aborted). */
  end(aborted: boolean): LanguageModelV4StreamPart[] {
    if (this.#finished) return []
    return aborted
      ? this.write({ type: 'finish', reason: 'aborted' })
      : this.write({ type: 'error', kind: 'crashed', message: 'The agent CLI stopped before the turn ended.' })
  }
}
