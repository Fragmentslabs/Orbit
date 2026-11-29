import { acpNativeCall, writtenFile } from '../../tools/native-tools'
import { bridgeToolName } from '../../tools/tool-names'
import type { RuntimeEvent } from '../../types'

/**
 * ACP `session/update` notifications, as RuntimeEvents.
 *
 * An ACP tool call comes in pieces: a `tool_call` when it starts (often with an empty
 * input), then `tool_call_update`s that fill the input and end in `completed` or
 * `failed`. The translator holds what it has seen, so the stream gets one start, one
 * call with the whole input, and one result.
 */

type Json = Record<string, unknown>

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

interface Call {
  title?: string
  kind?: string
  rawInput?: unknown
  locations?: { path?: string }[]
  started: boolean
  called: boolean
  done: boolean
}

/** The text of an ACP content block or a tool call's content list. */
export function acpContentText(content: unknown): string {
  if (Array.isArray(content)) return content.map(acpContentText).filter(Boolean).join('\n')
  if (!isRecord(content)) return ''
  if (content.type === 'text') return str(content.text) ?? ''
  if (content.type === 'content') return acpContentText(content.content)
  if (content.type === 'diff') return `Edited ${str(content.path) ?? 'a file'}`
  if (content.type === 'image') return '[image]'
  return ''
}

export class AcpTurnTranslator {
  readonly #calls = new Map<string, Call>()

  translate(update: unknown): RuntimeEvent[] {
    if (!isRecord(update)) return []
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        const text = isRecord(update.content) && update.content.type === 'text' ? str(update.content.text) : undefined
        return text ? [{ type: 'text-delta', delta: text }] : []
      }
      case 'agent_thought_chunk': {
        const text = isRecord(update.content) && update.content.type === 'text' ? str(update.content.text) : undefined
        return text ? [{ type: 'reasoning-delta', delta: text }] : []
      }
      case 'tool_call':
      case 'tool_call_update':
        return this.#toolCall(update)
      case 'usage_update': {
        // The agent says how much context the session holds, not what one request cost.
        return []
      }
      default:
        return []
    }
  }

  #toolCall(update: Json): RuntimeEvent[] {
    const callId = str(update.toolCallId)
    if (!callId) return []
    const call = this.#calls.get(callId) ?? { started: false, called: false, done: false }
    this.#calls.set(callId, call)
    if (str(update.title)) call.title = str(update.title)
    if (str(update.kind)) call.kind = str(update.kind)
    if (update.rawInput !== undefined && !(isRecord(update.rawInput) && Object.keys(update.rawInput).length === 0)) {
      call.rawInput = update.rawInput
    }
    if (Array.isArray(update.locations)) call.locations = update.locations.filter(isRecord) as { path?: string }[]
    const status = str(update.status)

    const events: RuntimeEvent[] = []
    const reported = call.title ?? call.kind ?? 'tool'
    const orbit = bridgeToolName(reported)
    const resolved = orbit
      ? { name: orbit, input: (isRecord(call.rawInput) ? call.rawInput : {}) as Record<string, unknown> }
      : acpNativeCall(call.kind, call.title, call.rawInput, call.locations)
    const origin = orbit ? ('orbit' as const) : ('native' as const)

    if (!call.started) {
      call.started = true
      events.push({ type: 'tool-start', callId, name: resolved.name, origin })
    }
    const ready = status === 'in_progress' || status === 'completed' || status === 'failed' || call.rawInput !== undefined
    if (ready && !call.called) {
      call.called = true
      events.push({ type: 'tool-call', callId, name: resolved.name, input: resolved.input, origin })
      const file = origin === 'native' ? writtenFile(resolved) : null
      if (file) events.push({ type: 'file-write', callId, path: file })
    }
    if ((status === 'completed' || status === 'failed') && !call.done) {
      call.done = true
      const text = acpContentText(update.content)
      events.push({
        type: 'tool-result',
        callId,
        output: text || (isRecord(update.rawOutput) ? JSON.stringify(update.rawOutput) : str(update.rawOutput) ?? ''),
        ...(status === 'failed' ? { isError: true } : {}),
      })
    }
    return events
  }
}
