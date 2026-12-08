import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4Content,
  LanguageModelV4GenerateResult,
  LanguageModelV4StreamPart,
  LanguageModelV4StreamResult,
} from '@ai-sdk/provider'
import type { RuntimeId } from '@shared/agent-runtimes'
import { currentRuntimeTurn, type ApproveToolCall } from '../turn-context'
import type { McpBridge } from '../tools/mcp-bridge'
import type { RuntimeSessionManager } from '../session/manager'
import { trace } from '../tools/mcp-bridge'
import { AsyncQueue } from '../util/async-queue'
import { RuntimeError, type NativeApprovalRequest, type NativeVerdict, type RuntimeEvent } from '../types'
import { splitPrompt, withHandoff } from './prompt-input'
import { emptyUsage, StreamPartWriter } from './stream-parts'

/**
 * An agent CLI as an AI SDK language model.
 *
 * One `doStream` is one whole turn of the CLI, with all its inner steps. Inside
 * a chat turn (`withRuntimeTurn` open) the native session of the conversation is
 * reused and Orbit's tools reach the CLI through the MCP bridge. Outside one
 * (title, suggestion, summary) the call is a one-shot session with no tools.
 */

export interface RuntimeModelDeps {
  manager: RuntimeSessionManager
  bridge(): Promise<McpBridge>
  /** Working folder for a call outside a chat turn. */
  fallbackCwd(): string
  /** A file that a native tool wrote, for the revert journal. */
  onFileWrite?(sessionId: string, path: string): void
  onContextWindow?(runtimeId: RuntimeId, modelId: string, tokens: number): void
  onRateLimit?(runtimeId: RuntimeId, event: Extract<RuntimeEvent, { type: 'rate-limit' }>): void
}

export class RuntimeLanguageModel implements LanguageModelV4 {
  readonly specificationVersion = 'v4' as const
  readonly supportedUrls = {}

  constructor(
    readonly runtimeId: RuntimeId,
    readonly modelId: string,
    private readonly deps: RuntimeModelDeps,
    private readonly effort?: string,
  ) {}

  get provider(): string {
    return `cli:${this.runtimeId}`
  }

  async doGenerate(options: LanguageModelV4CallOptions): Promise<LanguageModelV4GenerateResult> {
    const { stream } = await this.doStream(options)
    const content: LanguageModelV4Content[] = []
    const texts = new Map<string, string>()
    let usage = emptyUsage()
    let finishReason: LanguageModelV4GenerateResult['finishReason'] = { unified: 'stop', raw: undefined }
    const reader = stream.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value.type === 'text-delta') texts.set(value.id, (texts.get(value.id) ?? '') + value.delta)
      else if (value.type === 'text-end') content.push({ type: 'text', text: texts.get(value.id) ?? '' })
      else if (value.type === 'tool-call' || value.type === 'tool-result') content.push(value)
      else if (value.type === 'error') throw value.error
      else if (value.type === 'finish') {
        usage = value.usage
        finishReason = value.finishReason
      }
    }
    return { content, finishReason, usage, warnings: [] }
  }

  async doStream(options: LanguageModelV4CallOptions): Promise<LanguageModelV4StreamResult> {
    const turn = currentRuntimeTurn()
    const split = splitPrompt(options.prompt)
    const oneShot = !turn
    trace(`doStream ${this.runtimeId}/${this.modelId} session=${turn?.sessionId ?? 'oneshot'} tools=${turn ? Object.keys(turn.tools).length : 0} instructions=${split.instructions.length} chars`)
    const abort = turn?.abort ?? options.abortSignal
    const lease = await this.deps.manager.acquire({
      runtimeId: this.runtimeId,
      orbitSessionId: turn?.sessionId ?? 'oneshot',
      modelId: this.modelId,
      effort: this.effort,
      instructions: split.instructions,
      toolNames: turn ? Object.keys(turn.tools).sort() : [],
      cwd: turn?.directory ?? this.deps.fallbackCwd(),
      extraDirectories: turn?.extraDirectories ?? [],
      oneShot,
      ...(turn ? { turn: { ...turn, abort } } : {}),
    })

    const bridge = lease.bridgeKey ? await this.deps.bridge() : null
    if (bridge && lease.bridgeKey && turn) bridge.setTurn(lease.bridgeKey, { ...turn, abort })

    // Two sources feed one stream: the CLI says what it did itself (native tools, text),
    // and the bridge says what Orbit's tools did, with their real name and result. The
    // CLI's own report of an Orbit tool call is left out: it would show the call twice.
    const merged = new AsyncQueue<RuntimeEvent>()
    const orbitCalls = new Set<string>()
    const stopListening =
      bridge && lease.bridgeKey ? bridge.onToolEvents(lease.bridgeKey, (event) => merged.push(event)) : () => undefined

    // The turn's step ceiling is Orbit's: past it the CLI is interrupted and the turn ends as "length",
    // which the chat continues in a new turn, as it does for an API model that ran out of steps.
    const stop = new AbortController()
    const maxSteps = turn?.maxSteps
    let toolCalls = 0
    let stepLimitHit = false
    const userAbort = options.abortSignal
    if (userAbort?.aborted) stop.abort()
    else userAbort?.addEventListener('abort', () => stop.abort(), { once: true })

    const writer = new StreamPartWriter()
    const text = lease.isNew ? withHandoff(split) : split.text
    const events = lease.session.prompt(
      {
        text,
        // A new session has not seen the images of the earlier turns; a live one already holds them.
        images: lease.driver.capabilities.images ? [...(lease.isNew ? split.earlierImages : []), ...split.images] : [],
        ...(lease.sendInstructions && split.instructions ? { instructions: split.instructions } : {}),
        ...(turn?.approve ? { approveNative: nativeApproval(turn.approve) } : {}),
      },
      stop.signal,
    )
    const iterator = events[Symbol.asyncIterator]()
    options.abortSignal?.addEventListener('abort', () => trace('abort signal reached the model'), { once: true })
    const pump = (async () => {
      try {
        for (;;) {
          const next = await iterator.next()
          if (next.done) break
          const event = next.value
          trace(`event ${event.type}${'name' in event ? ` ${event.name}` : ''}`)
          if ((event.type === 'tool-start' || event.type === 'tool-call') && event.origin === 'orbit') {
            orbitCalls.add(event.callId)
            continue
          }
          if ((event.type === 'tool-input-delta' || event.type === 'tool-result') && orbitCalls.has(event.callId)) continue
          merged.push(event)
        }
      } catch (err) {
        merged.push({
          type: 'error',
          kind: err instanceof RuntimeError ? err.kind : 'crashed',
          message: err instanceof Error ? err.message : String(err),
        })
      } finally {
        merged.end()
      }
    })()
    void pump

    const deps = this.deps
    const runtimeId = this.runtimeId
    const modelId = this.modelId
    const sessionId = turn?.sessionId
    let released = false
    const finish = () => {
      if (released) return
      released = true
      trace('stream finished, lease released')
      stopListening()
      if (bridge && lease.bridgeKey) bridge.setTurn(lease.bridgeKey, undefined)
      lease.release()
    }

    const reader = merged[Symbol.asyncIterator]()
    let closed = false
    const stream = new ReadableStream<LanguageModelV4StreamPart>({
      start(controller) {
        controller.enqueue({ type: 'stream-start', warnings: [] })
        controller.enqueue({ type: 'response-metadata', modelId: runtimeId })
      },
      async pull(controller) {
        // A stream calls `pull` again only after something was enqueued. Events that make no part
        // (usage, rate limit, file write) must not end the call, or the turn would never finish.
        while (!closed) {
          const next = await reader.next()
          if (next.done) {
            for (const part of writer.end(options.abortSignal?.aborted === true)) controller.enqueue(part)
            closed = true
            controller.close()
            finish()
            return
          }
          let event = next.value
          if (event.type === 'tool-call' && ++toolCalls > (maxSteps ?? Number.POSITIVE_INFINITY) && !stepLimitHit) {
            stepLimitHit = true
            trace(`step limit ${maxSteps} reached, interrupting the CLI`)
            stop.abort()
          }
          if (stepLimitHit && event.type === 'finish') event = { type: 'finish', reason: 'length' }
          if (event.type === 'file-write' && sessionId) deps.onFileWrite?.(sessionId, event.path)
          if (event.type === 'rate-limit') deps.onRateLimit?.(runtimeId, event)
          if (event.type === 'context-window') deps.onContextWindow?.(runtimeId, modelId, event.tokens)
          const parts = writer.write(event)
          for (const part of parts) controller.enqueue(part)
          if (writer.finished) {
            closed = true
            controller.close()
            finish()
            void iterator.return?.()
            return
          }
          if (parts.length > 0) return
        }
      },
      async cancel() {
        trace('stream cancelled by the consumer')
        closed = true
        merged.end()
        // Do not wait: the generator may be mid-`next()`, and the abort already ends the CLI turn.
        void iterator.return?.()
        finish()
      },
    })
    return { stream }
  }
}

/** Orbit's permission flow as the answer to a CLI's own permission request. */
function nativeApproval(approve: ApproveToolCall) {
  return async (request: NativeApprovalRequest): Promise<NativeVerdict> => {
    const verdict = await approve({
      toolCall: { toolCallId: request.callId, toolName: request.toolName, input: request.input },
    })
    if (typeof verdict === 'object' && verdict !== null && (verdict as { type?: unknown }).type === 'denied') {
      return { allow: false, reason: (verdict as { reason?: string }).reason ?? 'The person denied this call.' }
    }
    return { allow: true }
  }
}
