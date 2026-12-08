import type { ChildProcess } from 'node:child_process'
import { acpNativeCall } from '../../tools/native-tools'
import { bridgeToolName } from '../../tools/tool-names'
import { AsyncQueue } from '../../util/async-queue'
import { exited, killTree, spawnAgent, StderrTail } from '../../util/child-process'
import {
  type AgentSession,
  type CliInfo,
  RuntimeError,
  type RuntimeEvent,
  type SessionOpenOptions,
  type TurnInput,
} from '../../types'
import { trace } from '../../tools/mcp-bridge'
import { type AcpConfigOption, parseConfigOptions } from './config-options'
import { type AcpModelState, parseAcpModels } from './models'
import { AcpConnection, AcpRequestError } from './connection'
import { AcpTurnTranslator } from './events'

/**
 * One agent over the Agent Client Protocol (ACP): OpenCode, Gemini CLI, a custom agent.
 *
 * ACP has no field for a system prompt, so Orbit's instructions travel in the first
 * prompt of the session (`TurnInput.instructions`). Orbit declares no `fs` and no
 * `terminal` capability, so the agent reads files and runs commands itself.
 */

const PROTOCOL_VERSION = 1
const START_TIMEOUT_MS = 30_000

type Json = Record<string, unknown>

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export interface AcpFlavor {
  /** Arguments after the executable (`['acp']`). */
  argv: string[]
  /** The environment for the process. */
  env(): NodeJS.ProcessEnv
  /** Runs before the process starts: it writes a file that `argv` names. It must be safe to run again. */
  prepare?(): void
  /** Matches an error message that means "not signed in". */
  signedOutPattern?: RegExp
  /**
   * The method the agent needs `authenticate` with before it makes a session, when it does not
   * start one signed in by itself (Gemini, Grok, Codex). It runs only after `session/new` says
   * authentication is required, so an agent that needs none (OpenCode) never sees it. A method
   * that opens a browser is the sign-in's, not a turn's: it is used only when the person already
   * signed in, which the driver's `authStatus` checks first.
   */
  authMethodId?(init: Record<string, unknown>): string | undefined
}

interface ActiveTurn {
  queue: AsyncQueue<RuntimeEvent>
  translator: AcpTurnTranslator
  approve: TurnInput['approveNative']
}

export class AcpSession implements AgentSession {
  readonly #child: ChildProcess
  readonly #stderr = new StderrTail()
  #connection!: AcpConnection
  #turn: ActiveTurn | null = null
  #closed = false
  /** Updates replayed while a `session/load` runs are history, not this turn. */
  #replaying = false
  nativeSessionId = ''
  configOptions: AcpConfigOption[] = []
  /** The models the agent offers, from wherever it says them (see `models.ts`). */
  modelState: AcpModelState | null = null
  /** Set when the agent has no model option and takes `session/set_model` instead. */
  #currentModel: string | undefined

  private constructor(
    child: ChildProcess,
    private readonly flavor: AcpFlavor,
  ) {
    this.#child = child
    child.stderr?.on('data', (chunk) => this.#stderr.add(chunk))
  }

  static async open(cli: CliInfo, options: SessionOpenOptions, flavor: AcpFlavor): Promise<AcpSession> {
    flavor.prepare?.()
    const child = spawnAgent(cli.path, flavor.argv, { cwd: options.cwd, env: flavor.env() })
    const session = new AcpSession(child, flavor)
    try {
      await Promise.race([
        session.#start(options),
        exited(child).then(() => {
          throw new RuntimeError('crashed', session.#stderr.text || 'The agent stopped while starting.')
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new RuntimeError('stalled', 'The agent did not start in time.')), START_TIMEOUT_MS).unref?.(),
        ),
      ])
    } catch (err) {
      await session.close()
      throw err
    }
    return session
  }

  async #start(options: SessionOpenOptions): Promise<void> {
    this.#connection = new AcpConnection(this.#child, {
      onNotification: (method, params) => this.#onNotification(method, params),
      onRequest: (method, params) => this.#onRequest(method, params),
      onClose: () => this.#onClose(),
    })
    const init = await this.#connection.request<Json>('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    })
    const caps = isRecord(init.agentCapabilities) ? init.agentCapabilities : {}
    const sessionCaps = isRecord(caps.sessionCapabilities) ? caps.sessionCapabilities : {}
    const mcpServers = options.mcpServers.map((server) => ({
      type: 'http',
      name: server.name,
      url: server.url,
      headers: Object.entries(server.headers).map(([name, value]) => ({ name, value })),
    }))
    const base: Json = { cwd: options.cwd, mcpServers }
    if (options.extraDirectories.length > 0 && isRecord(sessionCaps.additionalDirectories)) {
      base.additionalDirectories = options.extraDirectories
    }

    let created: Json
    if (options.resumeNativeSessionId) {
      this.nativeSessionId = options.resumeNativeSessionId
      if (isRecord(sessionCaps.resume)) {
        created = (await this.#connection.request<Json>('session/resume', { ...base, sessionId: this.nativeSessionId })) ?? {}
      } else if (caps.loadSession === true) {
        this.#replaying = true
        try {
          created = (await this.#connection.request<Json>('session/load', { ...base, sessionId: this.nativeSessionId })) ?? {}
        } finally {
          this.#replaying = false
        }
      } else {
        throw new RuntimeError('protocol', 'This agent cannot resume a session.')
      }
    } else {
      created = await this.#newSession(init, base)
      this.nativeSessionId = String(created.sessionId ?? '')
      if (!this.nativeSessionId) throw new RuntimeError('protocol', 'The agent did not start a session.')
    }
    this.configOptions = parseConfigOptions(created.configOptions)
    this.modelState = parseAcpModels(init, created)
    this.#currentModel = this.modelState?.current
    await this.#applyConfig('model', options.modelId)
    if (options.effort) await this.#applyConfig('thought_level', options.effort)
  }

  /**
   * `session/new`, with the one `authenticate` that an agent such as Gemini, Grok or Codex wants
   * first. An agent that is not signed in answers with an authentication error instead; that is
   * "signed out", not a crash.
   */
  async #newSession(init: Json, base: Json): Promise<Json> {
    const authRequired = (err: unknown) =>
      err instanceof AcpRequestError && /auth|api key|log.?in|credential/iu.test(err.message)
    try {
      return await this.#connection.request<Json>('session/new', base)
    } catch (err) {
      const methodId = this.flavor.authMethodId?.(init)
      if (!authRequired(err) || !methodId) throw this.#asSignedOut(err)
    }
    const methodId = this.flavor.authMethodId?.(init)
    try {
      await this.#connection.request('authenticate', { methodId })
      return await this.#connection.request<Json>('session/new', base)
    } catch (err) {
      throw this.#asSignedOut(err)
    }
  }

  #asSignedOut(err: unknown): unknown {
    if (err instanceof AcpRequestError && /auth|api key|log.?in|credential/iu.test(err.message)) {
      return new RuntimeError('signed-out', err.message)
    }
    return err
  }

  async #applyConfig(category: string, value: string): Promise<void> {
    if (!value) return
    const option = this.configOptions.find((o) => o.category === category)
    if (!option && category === 'model' && this.modelState) return this.#applyModelState(value)
    if (!option || option.currentValue === value) return
    if (!option.options.some((o) => o.value === value)) {
      if (category === 'model') throw new RuntimeError('model-unavailable', `The agent has no model named ${value}.`)
      return
    }
    await this.#connection.request('session/set_config_option', { sessionId: this.nativeSessionId, configId: option.id, value })
    option.currentValue = value
  }

  /** An agent that lists models in `models` changes them with `session/set_model`. */
  async #applyModelState(modelId: string): Promise<void> {
    if (this.#currentModel === modelId) return
    if (!this.modelState?.models.some((m) => m.id === modelId)) {
      throw new RuntimeError('model-unavailable', `The agent has no model named ${modelId}.`)
    }
    await this.#connection.request('session/set_model', { sessionId: this.nativeSessionId, modelId })
    this.#currentModel = modelId
  }

  async setModel(modelId: string, effort?: string): Promise<void> {
    await this.#applyConfig('model', modelId)
    if (effort) await this.#applyConfig('thought_level', effort)
  }

  #onNotification(method: string, params: Json): void {
    if (method !== 'session/update' || this.#replaying) return
    trace(`acp update ${JSON.stringify(params.update).slice(0, 600)}`)
    if (params.sessionId !== this.nativeSessionId) return
    const turn = this.#turn
    if (!turn) return
    for (const event of turn.translator.translate(params.update)) turn.queue.push(event)
  }

  async #onRequest(method: string, params: Json): Promise<unknown> {
    if (method !== 'session/request_permission') {
      throw new AcpRequestError(-32601, `Method not supported: ${method}`)
    }
    const options = Array.isArray(params.options) ? params.options.filter(isRecord) : []
    const pick = (...kinds: string[]) => {
      for (const kind of kinds) {
        const found = options.find((o) => o.kind === kind && typeof o.optionId === 'string')
        if (found) return { outcome: { outcome: 'selected', optionId: found.optionId as string } }
      }
      return { outcome: { outcome: 'cancelled' } }
    }
    const call = isRecord(params.toolCall) ? params.toolCall : {}
    const title = typeof call.title === 'string' ? call.title : undefined
    // Orbit's own tools were approved by the bridge when they ran: asking twice would show two cards.
    if (title && bridgeToolName(title)) return pick('allow_once', 'allow_always')
    const approve = this.#turn?.approve
    if (!approve) return pick('reject_once', 'reject_always')
    const native = acpNativeCall(
      typeof call.kind === 'string' ? call.kind : undefined,
      title,
      call.rawInput,
      Array.isArray(call.locations) ? (call.locations.filter(isRecord) as { path?: string }[]) : undefined,
    )
    try {
      const verdict = await approve({
        callId: typeof call.toolCallId === 'string' ? call.toolCallId : `perm_${Date.now()}`,
        toolName: native.name,
        input: native.input,
      })
      return verdict.allow ? pick('allow_once', 'allow_always') : pick('reject_once', 'reject_always')
    } catch {
      return pick('reject_once', 'reject_always')
    }
  }

  #onClose(): void {
    const turn = this.#turn
    if (!turn) return
    const tail = this.#stderr.text
    turn.queue.push({
      type: 'error',
      kind: this.#closed ? 'crashed' : this.flavor.signedOutPattern?.test(tail) ? 'signed-out' : 'crashed',
      message: tail || 'The agent stopped before the turn ended.',
    })
    turn.queue.end()
  }

  /**
   * `Internal error` says nothing. The agent's own log, on stderr, has the provider's JSON error just
   * before it ("The 'x' model is not supported ..."): its last `message` is what the person needs to read.
   */
  #reasonFromStderr(message: string): string {
    if (!/^internal error$/iu.test(message.trim())) return message
    const found = [...this.#stderr.text.matchAll(/"message"\s*:\s*"((?:[^"\\]|\\.)*)"/gu)].pop()
    if (!found) return message
    try {
      return JSON.parse(`"${found[1]}"`) as string
    } catch {
      return found[1]
    }
  }

  async *prompt(turn: TurnInput, signal: AbortSignal): AsyncGenerator<RuntimeEvent> {
    if (this.#closed || this.#connection.closed) throw new RuntimeError('crashed', 'The agent session has ended.')
    const active: ActiveTurn = { queue: new AsyncQueue<RuntimeEvent>(), translator: new AcpTurnTranslator(), approve: turn.approveNative }
    this.#turn = active

    const text = turn.instructions
      ? `<orbit-instructions>\n${turn.instructions}\n</orbit-instructions>\n\n${turn.text}`
      : turn.text
    const blocks: Json[] = [{ type: 'text', text: text || ' ' }]
    for (const image of turn.images) blocks.push({ type: 'image', mimeType: image.mediaType, data: image.data })

    let aborted = false
    const onAbort = () => {
      aborted = true
      this.#connection.notify('session/cancel', { sessionId: this.nativeSessionId })
      setTimeout(() => {
        if (!active.queue.ended) killTree(this.#child)
      }, 4_000).unref?.()
    }
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })

    void this.#connection
      .request<Json>('session/prompt', { sessionId: this.nativeSessionId, prompt: blocks })
      .then((result) => {
        const usage = isRecord(result?.usage) ? result.usage : {}
        const input = typeof usage.inputTokens === 'number' ? usage.inputTokens : 0
        const output = typeof usage.outputTokens === 'number' ? usage.outputTokens : 0
        if (input > 0 || output > 0) active.queue.push({ type: 'usage', input, output })
        const stop = result?.stopReason
        if (stop === 'refusal') {
          active.queue.push({ type: 'error', kind: 'refused', message: 'The model refused this request.' })
        } else {
          active.queue.push({
            type: 'finish',
            reason: stop === 'cancelled' ? 'aborted' : stop === 'max_tokens' || stop === 'max_turn_requests' ? 'length' : 'stop',
          })
        }
        active.queue.end()
      })
      .catch((err: unknown) => {
        if (active.queue.ended) return
        const raw = err instanceof Error ? err.message : String(err)
        // Some agents answer only "Internal error" and say the real reason on stderr, as a JSON error.
        const message = this.#reasonFromStderr(raw)
        const signedOut = this.flavor.signedOutPattern?.test(message) === true
        const limit = /rate.?limit|quota|usage limit|too many requests/iu.test(message)
        const model = /model.{0,60}(not supported|not found|unavailable|not available)|model_not_found/iu.test(message)
        active.queue.push({
          type: 'error',
          kind: signedOut ? 'signed-out' : limit ? 'usage-limit' : model ? 'model-unavailable' : 'crashed',
          message: this.#stderr.text && !message ? this.#stderr.text : message,
        })
        active.queue.end()
      })

    try {
      for await (const event of active.queue) {
        if (aborted && (event.type === 'error' || event.type === 'finish')) {
          yield { type: 'finish', reason: 'aborted' }
          return
        }
        yield event
      }
    } finally {
      signal.removeEventListener('abort', onAbort)
      if (this.#turn === active) this.#turn = null
    }
  }

  async close(): Promise<void> {
    if (this.#closed) return
    this.#closed = true
    try {
      this.#child.stdin?.end()
    } catch {
      // already closed
    }
    killTree(this.#child)
    await Promise.race([exited(this.#child), new Promise((resolve) => setTimeout(resolve, 1500).unref?.())])
    killTree(this.#child, 'SIGKILL')
  }
}
