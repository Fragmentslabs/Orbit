import { claudeNativeCall, writtenFile } from '../../tools/native-tools'
import { bridgeToolName } from '../../tools/tool-names'
import type { RuntimeErrorKind } from '@shared/agent-runtimes'
import type { RuntimeEvent } from '../../types'

/**
 * Claude Code's `--output-format stream-json` messages, as RuntimeEvents.
 *
 * Only the main agent is shown: a message with a `parent_tool_use_id` belongs to a
 * subagent that the main agent started, and the `Task` call that started it
 * already stands for that work in the chat.
 *
 * The shapes are the CLI's own (checked on 2.1.317). An unknown message is
 * ignored, so a newer CLI that adds one does not break a turn.
 */

type Json = Record<string, unknown>

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/** The CLI's `error` on an assistant message, as the kind Orbit explains to the person. */
export function claudeErrorKind(error: string): RuntimeErrorKind {
  switch (error) {
    case 'authentication_failed':
    case 'oauth_org_not_allowed':
    case 'verification_required':
      return 'signed-out'
    case 'rate_limit':
    case 'billing_error':
    case 'account_on_hold':
      return 'usage-limit'
    case 'model_not_found':
      return 'model-unavailable'
    case 'invalid_request':
      return 'refused'
    default:
      return 'crashed'
  }
}

interface OpenBlock {
  type: 'text' | 'thinking' | 'tool_use' | 'other'
  callId?: string
}

/** Holds what one turn needs between messages. Make one per prompt. */
export class ClaudeTurnTranslator {
  readonly #blocks = new Map<number, OpenBlock>()
  readonly #started = new Set<string>()
  readonly #called = new Set<string>()
  readonly #callNames = new Map<string, string>()
  #assistantError: { kind: RuntimeErrorKind; text: string } | null = null
  #sawText = false

  /** Translates one message. A `control_request` is not handled here (the session answers it). */
  translate(message: unknown): RuntimeEvent[] {
    if (!isRecord(message)) return []
    switch (message.type) {
      case 'stream_event':
        return message.parent_tool_use_id ? [] : this.#streamEvent(message.event)
      case 'assistant':
        return this.#assistant(message, Boolean(message.parent_tool_use_id))
      case 'user':
        return this.#user(message)
      case 'result':
        return this.#result(message)
      case 'rate_limit_event':
        return this.#rateLimit(message.rate_limit_info)
      default:
        return []
    }
  }

  #streamEvent(raw: unknown): RuntimeEvent[] {
    if (!isRecord(raw)) return []
    const index = typeof raw.index === 'number' ? raw.index : -1
    switch (raw.type) {
      case 'content_block_start': {
        const block = isRecord(raw.content_block) ? raw.content_block : {}
        if (block.type === 'tool_use') {
          const callId = str(block.id)
          const name = str(block.name)
          if (!callId || !name) return []
          this.#blocks.set(index, { type: 'tool_use', callId })
          return this.#start(callId, name)
        }
        this.#blocks.set(index, { type: block.type === 'text' ? 'text' : block.type === 'thinking' ? 'thinking' : 'other' })
        return []
      }
      case 'content_block_delta': {
        const delta = isRecord(raw.delta) ? raw.delta : {}
        if (delta.type === 'text_delta' && typeof delta.text === 'string') {
          this.#sawText = true
          return [{ type: 'text-delta', delta: delta.text }]
        }
        if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
          return [{ type: 'reasoning-delta', delta: delta.thinking }]
        }
        if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          const block = this.#blocks.get(index)
          if (block?.type === 'tool_use' && block.callId) {
            return [{ type: 'tool-input-delta', callId: block.callId, delta: delta.partial_json }]
          }
        }
        return []
      }
      case 'content_block_stop':
        this.#blocks.delete(index)
        return []
      default:
        return []
    }
  }

  #start(callId: string, reportedName: string): RuntimeEvent[] {
    if (this.#started.has(callId)) return []
    this.#started.add(callId)
    this.#callNames.set(callId, reportedName)
    const orbit = bridgeToolName(reportedName)
    const name = orbit ?? claudeNativeCall(reportedName, {}).name
    return [{ type: 'tool-start', callId, name, origin: orbit ? 'orbit' : 'native' }]
  }

  /** The finished message of one assistant step: its tool calls now have their whole input. */
  /**
   * A subagent (`parent_tool_use_id` set) shows its tool calls and their results, so the person sees
   * what it does under the call that started it. Its text and its errors stay out: its result comes back
   * as the result of that call.
   */
  #assistant(message: Json, nested = false): RuntimeEvent[] {
    const body = isRecord(message.message) ? message.message : {}
    const events: RuntimeEvent[] = []
    const error = str(message.error)
    const content = Array.isArray(body.content) ? body.content : []
    if (error && nested) return []
    if (error) {
      const text = content.map((b) => (isRecord(b) ? str(b.text) ?? '' : '')).join('').trim()
      this.#assistantError = { kind: claudeErrorKind(error), text: text || error }
      return []
    }
    for (const block of content) {
      if (!isRecord(block)) continue
      if (nested && block.type !== 'tool_use') continue
      if (block.type === 'text' && !this.#sawText && typeof block.text === 'string' && block.text) {
        // The CLI sent no partial messages: the whole text comes here.
        events.push({ type: 'text-delta', delta: block.text })
      } else if (block.type === 'tool_use') {
        const callId = str(block.id)
        const reportedName = str(block.name)
        if (!callId || !reportedName || this.#called.has(callId)) continue
        this.#called.add(callId)
        events.push(...this.#start(callId, reportedName))
        const orbit = bridgeToolName(reportedName)
        if (orbit) {
          events.push({ type: 'tool-call', callId, name: orbit, input: block.input ?? {}, origin: 'orbit' })
        } else {
          const call = claudeNativeCall(reportedName, block.input)
          events.push({ type: 'tool-call', callId, name: call.name, input: call.input, origin: 'native' })
          const file = writtenFile(call)
          if (file) events.push({ type: 'file-write', callId, path: file })
        }
      }
    }
    // The next assistant step starts a new text block: partial text from it is not a repeat.
    if (!nested) this.#sawText = false
    return events
  }

  /** Tool results come back as a user message of `tool_result` blocks. */
  #user(message: Json): RuntimeEvent[] {
    const body = isRecord(message.message) ? message.message : {}
    const content = Array.isArray(body.content) ? body.content : []
    const events: RuntimeEvent[] = []
    for (const block of content) {
      if (!isRecord(block) || block.type !== 'tool_result') continue
      const callId = str(block.tool_use_id)
      if (!callId || !this.#called.has(callId)) continue
      events.push({
        type: 'tool-result',
        callId,
        output: toolResultText(block.content),
        ...(block.is_error === true ? { isError: true } : {}),
      })
    }
    return events
  }

  #result(message: Json): RuntimeEvent[] {
    const events: RuntimeEvent[] = []
    const usage = isRecord(message.usage) ? message.usage : {}
    const cacheRead = num(usage.cache_read_input_tokens)
    const cacheWrite = num(usage.cache_creation_input_tokens)
    const input = num(usage.input_tokens) + cacheRead + cacheWrite
    const output = num(usage.output_tokens)
    if (input > 0 || output > 0) events.push({ type: 'usage', input, output, cacheRead, cacheWrite })
    const modelUsage = isRecord(message.modelUsage) ? Object.values(message.modelUsage).find(isRecord) : undefined
    if (modelUsage && typeof modelUsage.contextWindow === 'number' && modelUsage.contextWindow > 0) {
      events.push({ type: 'context-window', tokens: modelUsage.contextWindow })
    }

    if (this.#assistantError) {
      events.push({ type: 'error', kind: this.#assistantError.kind, message: this.#assistantError.text })
      return events
    }
    if (message.is_error === true || (typeof message.subtype === 'string' && message.subtype !== 'success')) {
      const errors = Array.isArray(message.errors) ? message.errors.filter((e): e is string => typeof e === 'string') : []
      const text = str(message.result) ?? errors.join('\n')
      events.push({
        type: 'error',
        kind: message.terminal_reason === 'api_error' ? 'crashed' : 'protocol',
        message: text || `The turn ended with ${String(message.subtype ?? 'an error')}.`,
      })
      return events
    }
    events.push({ type: 'finish', reason: message.stop_reason === 'max_tokens' ? 'length' : 'stop' })
    return events
  }

  #rateLimit(raw: unknown): RuntimeEvent[] {
    if (!isRecord(raw)) return []
    // `unifiedWindows` has every window of the plan (five hours, a week); the top level has only the one that matters now.
    if (isRecord(raw.unifiedWindows)) {
      const events: RuntimeEvent[] = []
      for (const [window, value] of Object.entries(raw.unifiedWindows)) {
        if (!isRecord(value)) continue
        events.push({
          type: 'rate-limit',
          window,
          ...(typeof value.utilization === 'number' ? { usedPercent: Math.round(value.utilization * 1000) / 10 } : {}),
          ...(typeof value.resetsAt === 'number' ? { resetsAt: value.resetsAt * 1000 } : {}),
          rejected: value.status === 'rejected',
        })
      }
      if (events.length > 0) return events
    }
    const window = str(raw.rateLimitType) ?? 'window'
    const utilization = typeof raw.utilization === 'number' ? raw.utilization : undefined
    return [
      {
        type: 'rate-limit',
        window,
        ...(utilization !== undefined ? { usedPercent: utilization <= 1 ? utilization * 100 : utilization } : {}),
        ...(typeof raw.resetsAt === 'number' ? { resetsAt: raw.resetsAt * 1000 } : {}),
        rejected: raw.status === 'rejected',
      },
    ]
  }
}

/** A tool result's content (a string, or blocks of text and images) as one text. */
export function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => {
      if (!isRecord(block)) return ''
      if (block.type === 'text') return str(block.text) ?? ''
      if (block.type === 'image') return '[image]'
      return ''
    })
    .filter(Boolean)
    .join('\n')
}
