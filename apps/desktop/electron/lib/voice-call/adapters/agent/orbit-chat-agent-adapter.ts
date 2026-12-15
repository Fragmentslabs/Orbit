import { prepareForSpeech, type AgentEvent, type AgentPort, type AgentRequest } from '@orbit/voice-call'
import type { SendMessageInput } from '@shared/chat'
import { AsyncQueue } from '../support/async-queue'
import type { AgentSessionContext, ChatGateway } from './gateway'
import { trimToSpoken } from './spoken-trim'
import { TurnTranslator } from './turn-translator'

export interface OrbitChatAgentOptions {
  readonly gateway: ChatGateway
  /** The conversation the call talks in. */
  readonly sessionId: string
  /** Model and mode of the answer, read when each turn starts (the user may switch models mid-call). */
  readonly resolveContext: (sessionId: string) => Promise<AgentSessionContext>
  /** Marker appended to an interrupted answer in the history (default "…"; pass a localised one). */
  readonly interruptionMarker?: string
  /** How long `commitSpoken` waits for an aborted turn to wind down (default 5 s). */
  readonly settleTimeoutMs?: number
  /**
   * How the call turns answer text into spoken text (its `toSpeech`). Used to find, in the written
   * answer, the point where the voice was cut off. Defaults to the package's `prepareForSpeech`.
   */
  readonly normalize?: (text: string) => string
  readonly now?: () => number
  /**
   * Runs before the chat is asked, for what the person said (never for a system note). It returns the
   * line to speak when it handled the sentence by itself, or null to let the chat answer as usual. A
   * throw also means "not handled".
   */
  readonly intercept?: (text: string) => Promise<string | null>
}

interface Turn {
  readonly translator: TurnTranslator
  /** Resolves when the engine reports the turn over (idle or error), or after the timeout. */
  readonly settled: Promise<void>
  committed: boolean
}

const DEFAULT_SETTLE_MS = 5000

/**
 * `AgentPort` over Orbit's chat engine, in the same process.
 *
 * `ask` sends the person's words as a normal user message with `options.voiceCall = true` (the
 * engine then writes short, speakable answers and exposes `end_call`), follows the chat event
 * stream of that session and translates it. Aborting calls `abortSession`, which also stops loops,
 * orchestrations and pending questions.
 *
 * `commitSpoken` rewrites the persisted answer so the conversation does not claim more than the
 * person heard (see `trimToSpoken`).
 */
export class OrbitChatAgentAdapter implements AgentPort {
  private turn: Turn | null = null

  constructor(private readonly options: OrbitChatAgentOptions) {}

  async *ask(request: AgentRequest): AsyncGenerator<AgentEvent> {
    if (request.signal.aborted) return
    const { gateway, sessionId } = this.options
    if (this.options.intercept && request.origin !== 'system') {
      const line = await this.options.intercept(request.text).catch(() => null)
      if (request.signal.aborted) return
      if (line) {
        yield { type: 'text-delta', text: line }
        yield { type: 'done', text: line }
        return
      }
    }
    const context = await this.options.resolveContext(sessionId)
    if (request.signal.aborted) return

    const translator = new TurnTranslator(sessionId, (this.options.now ?? Date.now)())
    const queue = new AsyncQueue<AgentEvent>()
    const settle = deferred()
    const turn: Turn = { translator, settled: settle.promise, committed: false }
    this.turn = turn

    const unsubscribe = gateway.subscribe((event) => {
      const step = translator.handle(event)
      for (const item of step.events) queue.push(item)
      if (!step.end) return
      if (step.end.error !== undefined) queue.fail(new Error(step.end.error))
      else queue.end()
      settle.resolve()
    })
    // Safety net for a turn that never reports idle (engine crash): once nobody listens to the
    // answer any more, give the engine a moment to wind down, then stop waiting for it.
    let timeout: ReturnType<typeof setTimeout> | undefined
    const armTimeout = (): void => {
      if (timeout) return
      timeout = setTimeout(settle.resolve, this.options.settleTimeoutMs ?? DEFAULT_SETTLE_MS)
      timeout.unref?.()
    }
    void settle.promise.then(() => {
      unsubscribe()
      clearTimeout(timeout)
    })

    let stopped = false
    const stopEngine = (): void => {
      if (stopped) return
      stopped = true
      gateway.abort(sessionId)
      armTimeout()
    }
    const onAbort = (): void => {
      queue.discard()
      stopEngine()
    }
    request.signal.addEventListener('abort', onAbort, { once: true })

    try {
      await gateway.send(buildInput(sessionId, request, context))
      // Aborted while the send was being accepted: the turn exists now, so stop it.
      if (request.signal.aborted) stopEngine()
      for await (const item of queue) {
        if (request.signal.aborted) return
        yield item
      }
    } catch (err) {
      if (!request.signal.aborted) throw err
    } finally {
      request.signal.removeEventListener('abort', onAbort)
      // Leaving early (break, error) must stop the engine; a finished turn is already idle.
      if (!translator.isFinished) stopEngine()
    }
  }

  async commitSpoken(spokenText: string): Promise<void> {
    const turn = this.turn
    if (!turn || turn.committed) return
    turn.committed = true
    await turn.settled
    const messageId = turn.translator.assistantMessageId
    if (!messageId) return
    const { gateway, sessionId } = this.options
    const messages = await gateway.loadMessages(sessionId)
    const index = messages.findIndex((message) => message.id === messageId)
    if (index < 0) return
    const trimmed = trimToSpoken(messages[index], spokenText, {
      normalize: this.options.normalize ?? ((text) => prepareForSpeech(text)),
      marker: this.options.interruptionMarker,
    })
    if (!trimmed) return
    const next = [...messages]
    next[index] = trimmed
    await gateway.saveMessages(sessionId, next)
    gateway.emit({ type: 'message', sessionId, message: trimmed })
  }
}

function buildInput(sessionId: string, request: AgentRequest, context: AgentSessionContext): SendMessageInput {
  return {
    sessionId,
    text: request.text,
    providerId: context.providerId,
    modelId: context.modelId,
    mode: context.mode,
    options: { ...context.options, voiceCall: true },
    // Nobody spoke: the text is the report of work the person started, not words they typed.
    ...(request.origin === 'system' ? { messageOrigin: 'computer' as const } : {}),
    ...(context.visionModel ? { visionModel: context.visionModel } : {}),
    ...(context.directory ? { directory: context.directory } : {}),
    ...(context.extraDirectories ? { extraDirectories: context.extraDirectories } : {}),
    ...(context.language ? { language: context.language } : {}),
  }
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}
