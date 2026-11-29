import type { RuntimeErrorKind } from '@shared/agent-runtimes'
import { parseCodexRateLimits } from './usage'
import type { RuntimeEvent } from '../../types'

/**
 * Turns the notifications of one `codex app-server` turn into runtime events. It has no side effect:
 * the session feeds it each notification and sends what comes out. Make one per turn.
 */

type Json = Record<string, unknown>

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** The name of the bridge's MCP server in Codex's config: a call to it is an Orbit tool. */
export const ORBIT_SERVER = 'orbit'

export function codexErrorKind(message: string): RuntimeErrorKind {
  if (/usage limit|rate.?limit|quota|too many requests|hit your/iu.test(message)) return 'usage-limit'
  if (/model.{0,80}(not supported|not found|unavailable)|model_not_found/iu.test(message)) return 'model-unavailable'
  if (/log.?in|sign.?in|unauthori[sz]ed|authentication|token/iu.test(message)) return 'signed-out'
  return 'crashed'
}

export class CodexTurnTranslator {
  /** The agent messages that already streamed their text: the finished item must not repeat it. */
  readonly #streamed = new Set<string>()
  /** Items shown as a tool call, to pair the result. */
  readonly #tools = new Set<string>()
  #lastUsage: Json | null = null
  #contextWindow: number | undefined

  translate(method: string, params: Json): RuntimeEvent[] {
    switch (method) {
      case 'item/agentMessage/delta': {
        const id = str(params.itemId)
        const delta = str(params.delta)
        if (!delta) return []
        if (id) this.#streamed.add(id)
        return [{ type: 'text-delta', delta }]
      }
      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/textDelta': {
        const delta = str(params.delta)
        return delta ? [{ type: 'reasoning-delta', delta }] : []
      }
      case 'item/reasoning/summaryPartAdded':
        // A new summary paragraph: keep it apart from the one before.
        return typeof params.summaryIndex === 'number' && params.summaryIndex > 0 ? [{ type: 'reasoning-delta', delta: '\n\n' }] : []
      case 'item/started':
        return this.#itemStarted(isRecord(params.item) ? params.item : {})
      case 'item/completed':
        return this.#itemCompleted(isRecord(params.item) ? params.item : {})
      case 'thread/tokenUsage/updated': {
        if (isRecord(params.tokenUsage)) {
          this.#lastUsage = isRecord(params.tokenUsage.last) ? params.tokenUsage.last : null
          if (typeof params.tokenUsage.modelContextWindow === 'number') this.#contextWindow = params.tokenUsage.modelContextWindow
        }
        return []
      }
      case 'account/rateLimits/updated': {
        const reading = parseCodexRateLimits(params)
        return (reading?.windows ?? []).map((w) => ({
          type: 'rate-limit' as const,
          window: w.id,
          ...(w.usedPercent !== undefined ? { usedPercent: w.usedPercent } : {}),
          ...(w.resetsAt !== undefined ? { resetsAt: w.resetsAt } : {}),
        }))
      }
      case 'turn/completed':
        return this.#completed(isRecord(params.turn) ? params.turn : {})
      case 'error': {
        // `willRetry`: Codex tries again by itself; the turn's own end says how it went.
        if (params.willRetry === true) return []
        const error = isRecord(params.error) ? params.error : {}
        const message = str(error.message) ?? 'Codex reported an error.'
        return [{ type: 'error', kind: codexErrorKind(message), message }]
      }
      default:
        return []
    }
  }

  #itemStarted(item: Json): RuntimeEvent[] {
    const id = str(item.id)
    if (!id) return []
    switch (item.type) {
      case 'commandExecution': {
        this.#tools.add(id)
        const input = { command: str(item.command) ?? '' }
        return [
          { type: 'tool-start', callId: id, name: 'bash', origin: 'native' },
          { type: 'tool-call', callId: id, name: 'bash', input, origin: 'native' },
        ]
      }
      case 'mcpToolCall': {
        this.#tools.add(id)
        const orbit = item.server === ORBIT_SERVER
        const name = str(item.tool) ?? 'tool'
        const origin = orbit ? 'orbit' : 'native'
        return [
          { type: 'tool-start', callId: id, name, origin },
          { type: 'tool-call', callId: id, name, input: item.arguments ?? {}, origin },
        ]
      }
      case 'webSearch': {
        this.#tools.add(id)
        return [
          { type: 'tool-start', callId: id, name: 'websearch', origin: 'native' },
          { type: 'tool-call', callId: id, name: 'websearch', input: { query: str(item.query) ?? '' }, origin: 'native' },
        ]
      }
      case 'fileChange': {
        this.#tools.add(id)
        const changes = Array.isArray(item.changes) ? item.changes.filter(isRecord) : []
        const first = changes[0]
        const name = isRecord(first?.kind) && first.kind.type === 'add' ? 'write' : 'edit'
        const events: RuntimeEvent[] = [
          { type: 'tool-start', callId: id, name, origin: 'native' },
          {
            type: 'tool-call',
            callId: id,
            name,
            input: { filePath: str(first?.path) ?? '', files: changes.map((c) => str(c.path)).filter(Boolean) },
            origin: 'native',
          },
        ]
        for (const change of changes) {
          const path = str(change.path)
          if (path) events.push({ type: 'file-write', callId: id, path })
        }
        return events
      }
      default:
        return []
    }
  }

  #itemCompleted(item: Json): RuntimeEvent[] {
    const id = str(item.id)
    if (!id) return []
    if (item.type === 'agentMessage') {
      const text = str(item.text)
      // Text that streamed is already shown; a message that arrived whole is shown now.
      return text && !this.#streamed.has(id) ? [{ type: 'text-delta', delta: text }] : []
    }
    if (!this.#tools.has(id)) return []
    switch (item.type) {
      case 'commandExecution': {
        const failed = item.status === 'failed' || (typeof item.exitCode === 'number' && item.exitCode !== 0)
        return [{ type: 'tool-result', callId: id, output: str(item.aggregatedOutput) ?? '', ...(failed ? { isError: true } : {}) }]
      }
      case 'mcpToolCall': {
        const error = isRecord(item.error) ? str(item.error.message) : undefined
        return [{ type: 'tool-result', callId: id, output: error ?? item.result ?? '', ...(error ? { isError: true } : {}) }]
      }
      case 'fileChange': {
        const failed = item.status === 'failed' || item.status === 'declined'
        return [{ type: 'tool-result', callId: id, output: failed ? String(item.status) : 'ok', ...(failed ? { isError: true } : {}) }]
      }
      case 'webSearch':
        return [{ type: 'tool-result', callId: id, output: '' }]
      default:
        return []
    }
  }

  #completed(turn: Json): RuntimeEvent[] {
    const events: RuntimeEvent[] = []
    const last = this.#lastUsage
    if (last) {
      const input = typeof last.inputTokens === 'number' ? last.inputTokens : 0
      const output = typeof last.outputTokens === 'number' ? last.outputTokens : 0
      const cacheRead = typeof last.cachedInputTokens === 'number' ? last.cachedInputTokens : undefined
      if (input > 0 || output > 0) events.push({ type: 'usage', input, output, ...(cacheRead !== undefined ? { cacheRead } : {}) })
    }
    if (this.#contextWindow) events.push({ type: 'context-window', tokens: this.#contextWindow })
    if (turn.status === 'failed') {
      const error = isRecord(turn.error) ? turn.error : {}
      const message = str(error.message) ?? 'The turn failed.'
      events.push({ type: 'error', kind: codexErrorKind(message), message })
    } else {
      events.push({ type: 'finish', reason: turn.status === 'interrupted' ? 'aborted' : 'stop' })
    }
    return events
  }
}

