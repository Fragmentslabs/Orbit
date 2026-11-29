import type { ChildProcess } from 'node:child_process'
import { trace } from '../../tools/mcp-bridge'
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
import { AcpConnection, AcpRequestError } from '../acp/connection'
import { CodexTurnTranslator, codexErrorKind, ORBIT_SERVER } from './events'

/**
 * One conversation with `codex app-server`, Codex's own protocol (one JSON object per line). A session is
 * a Codex *thread*: it keeps the conversation, so a later turn sends only the new message. Orbit's tools
 * reach Codex as an MCP server in the thread's config; Codex asks Orbit before it runs a command of its own.
 * Checked against Codex 0.172.0.
 */

const START_TIMEOUT_MS = 30_000
const INTERRUPT_GRACE_MS = 4_000

type Json = Record<string, unknown>

/**
 * Codex's own extras that Orbit has no use for: the clock, ChatGPT apps and connectors, goals, image tools,
 * the browser and computer tools, and the tool suggestions. Checked against Codex 0.172.0.
 */
export const CODEX_FEATURES_OFF = Object.fromEntries(
  ['sleep_tool', 'apps', 'goals', 'image_generation', 'view_image', 'browser_use', 'computer_use', 'tool_suggest', 'enable_mcp_apps'].map((name) => [name, false]),
)

/** Tells the model why its own tools are refused. */
const NATIVE_TOOLS_NOTE =
  `Do the work with the tools of the "${ORBIT_SERVER}" MCP server. Your own shell and file-change tools are refused here.`

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

interface ActiveTurn {
  queue: AsyncQueue<RuntimeEvent>
  translator: CodexTurnTranslator
  turnId?: string
}

export class CodexSession implements AgentSession {
  readonly #child: ChildProcess
  readonly #stderr = new StderrTail()
  #connection!: AcpConnection
  #turn: ActiveTurn | null = null
  #closed = false
  #model: string
  #effort: string | undefined
  nativeSessionId = ''

  private constructor(child: ChildProcess, options: SessionOpenOptions) {
    this.#child = child
    this.#model = options.modelId
    this.#effort = options.effort
    child.stderr?.on('data', (chunk) => this.#stderr.add(chunk))
  }

  static async open(cli: CliInfo, options: SessionOpenOptions, env: NodeJS.ProcessEnv): Promise<CodexSession> {
    const child = spawnAgent(cli.path, ['app-server'], { cwd: options.cwd, env })
    const session = new CodexSession(child, options)
    try {
      await Promise.race([
        session.#start(options),
        exited(child).then(() => {
          throw new RuntimeError('crashed', session.#stderr.text || 'Codex stopped while starting.')
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new RuntimeError('stalled', 'Codex did not start in time.')), START_TIMEOUT_MS).unref?.(),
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
    await this.#connection.request('initialize', { clientInfo: { name: 'orbit', title: 'Orbit', version: '1' } })
    this.#connection.notify('initialized', {})

    // Orbit's tools are one MCP server of this thread; a folder the person added can be written to.
    const config: Json = {}
    if (options.mcpServers.length > 0) {
      config.mcp_servers = Object.fromEntries(
        options.mcpServers.map((server) => [ORBIT_SERVER, { url: server.url, http_headers: server.headers }]),
      )
    }
    // Its shell (`exec`) cannot be turned off: the sandbox and the refusal below govern it.
    config.features = CODEX_FEATURES_OFF
    config.web_search = 'disabled'
    const settings: Json = {
      cwd: options.cwd,
      ...(options.modelId ? { model: options.modelId } : {}),
      // Orbit's tools do the work. Codex's own shell and file tools cannot change anything: the sandbox is
      // read-only, and a request to leave it is refused (`#onRequest`).
      approvalPolicy: options.oneShot ? 'never' : 'on-request',
      sandbox: 'read-only',
      developerInstructions: [options.instructions, options.mcpServers.length > 0 ? NATIVE_TOOLS_NOTE : ''].filter(Boolean).join('\n\n'),
      ...(Object.keys(config).length > 0 ? { config } : {}),
    }
    const result = options.resumeNativeSessionId
      ? await this.#connection.request<Json>('thread/resume', { ...settings, threadId: options.resumeNativeSessionId })
      : await this.#connection.request<Json>('thread/start', { ...settings, ephemeral: options.oneShot === true })
    const thread = isRecord(result.thread) ? result.thread : {}
    this.nativeSessionId = typeof thread.id === 'string' ? thread.id : ''
    if (!this.nativeSessionId) throw new RuntimeError('protocol', 'Codex did not start a thread.')
  }

  /** Codex takes the model and the reasoning level with each turn. */
  async setModel(modelId: string, effort?: string): Promise<void> {
    this.#model = modelId
    this.#effort = effort
  }

  #onNotification(method: string, params: Json): void {
    trace(`codex ${method}`)
    const turn = this.#turn
    if (!turn) return
    if (typeof params.threadId === 'string' && params.threadId !== this.nativeSessionId) return
    for (const event of turn.translator.translate(method, params)) {
      turn.queue.push(event)
      if (event.type === 'finish' || event.type === 'error') {
        // `error` can arrive before the turn's end: only the end of the turn closes the stream.
        if (method === 'turn/completed') turn.queue.end()
      }
    }
  }

  /** Codex asks to run or change something with its own tools: Orbit refuses, and the model uses the Orbit tools. */
  async #onRequest(method: string, params: Json): Promise<unknown> {
    switch (method) {
      case 'item/commandExecution/requestApproval':
      case 'item/fileChange/requestApproval':
        return { decision: 'decline' }
      case 'execCommandApproval':
      case 'applyPatchApproval':
        return { decision: 'denied' }
      case 'item/permissions/requestApproval':
        // No extra reach: what the thread's sandbox already allows is all.
        return { permissions: {}, scope: 'turn' }
      case 'mcpServer/elicitation/request':
        // Orbit's own tools were approved by the bridge when they ran; another server's ask is refused.
        return { action: params.serverName === ORBIT_SERVER ? 'accept' : 'decline', content: null }
      default:
        throw new AcpRequestError(-32601, `Method not supported: ${method}`)
    }
  }

  #onClose(): void {
    const turn = this.#turn
    if (!turn) return
    turn.queue.push({
      type: 'error',
      kind: this.#closed ? 'crashed' : codexErrorKind(this.#stderr.text),
      message: this.#stderr.text || 'Codex stopped before the turn ended.',
    })
    turn.queue.end()
  }

  async *prompt(turn: TurnInput, signal: AbortSignal): AsyncGenerator<RuntimeEvent> {
    if (this.#closed || this.#connection.closed) throw new RuntimeError('crashed', 'The Codex session has ended.')
    const active: ActiveTurn = { queue: new AsyncQueue<RuntimeEvent>(), translator: new CodexTurnTranslator() }
    this.#turn = active

    const input: Json[] = []
    if (turn.text) input.push({ type: 'text', text: turn.text, text_elements: [] })
    for (const image of turn.images) input.push({ type: 'image', url: `data:${image.mediaType};base64,${image.data}` })
    if (input.length === 0) input.push({ type: 'text', text: ' ', text_elements: [] })

    let aborted = false
    const interrupt = () => {
      if (!active.turnId) return
      void this.#connection.request('turn/interrupt', { threadId: this.nativeSessionId, turnId: active.turnId }).catch(() => undefined)
    }
    const onAbort = () => {
      aborted = true
      interrupt()
      setTimeout(() => {
        if (!active.queue.ended) killTree(this.#child)
      }, INTERRUPT_GRACE_MS).unref?.()
    }
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })

    void this.#connection
      .request<Json>('turn/start', {
        threadId: this.nativeSessionId,
        input,
        ...(this.#model ? { model: this.#model } : {}),
        ...(this.#effort ? { effort: this.#effort } : {}),
      })
      .then((result) => {
        active.turnId = isRecord(result.turn) && typeof result.turn.id === 'string' ? result.turn.id : undefined
        // The person pressed Stop before Codex said the turn's id.
        if (aborted) interrupt()
      })
      .catch((err: unknown) => {
        if (active.queue.ended) return
        const message = err instanceof Error ? err.message : String(err)
        active.queue.push({ type: 'error', kind: codexErrorKind(message), message })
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
