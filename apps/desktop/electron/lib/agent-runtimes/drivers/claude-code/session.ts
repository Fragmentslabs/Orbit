import type { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readJsonLines, writeJsonLine } from '../../cli/jsonl'
import { claudeNativeCall } from '../../tools/native-tools'
import { trace } from '../../tools/mcp-bridge'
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
import { ClaudeTurnTranslator } from './events'
import { buildClaudeLaunch, type ClaudeLaunch, removeLaunchFiles } from './launch'

/** How long an interrupt gets before the process is ended. */
const INTERRUPT_GRACE_MS = 4_000
/** How long the CLI gets to answer the `initialize` handshake. */
const HANDSHAKE_TIMEOUT_MS = 20_000

type Json = Record<string, unknown>

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

interface ActiveTurn {
  queue: AsyncQueue<RuntimeEvent>
  translator: ClaudeTurnTranslator
  approve: TurnInput['approveNative']
  done: boolean
}

export class ClaudeSession implements AgentSession {
  readonly #child: ChildProcess
  readonly #stderr = new StderrTail()
  readonly #launch: ClaudeLaunch
  readonly #pending = new Map<string, (response: Json) => void>()
  #turn: ActiveTurn | null = null
  #closed = false

  readonly nativeSessionId: string

  private constructor(child: ChildProcess, launch: ClaudeLaunch, stderr: StderrTail, readonly cli: CliInfo) {
    this.#child = child
    this.#launch = launch
    this.nativeSessionId = launch.sessionId
    this.#stderr = stderr
    child.stderr?.on('data', (chunk) => this.#stderr.add(chunk))
    void this.#read()
    child.once('exit', () => this.#onExit())
  }

  static async open(cli: CliInfo, options: SessionOpenOptions, env: NodeJS.ProcessEnv): Promise<ClaudeSession> {
    const launch = await buildClaudeLaunch(options)
    const child = spawnAgent(cli.path, launch.args, { cwd: options.cwd, env })
    const stderr = new StderrTail()
    const session = new ClaudeSession(child, launch, stderr, cli)
    try {
      await session.#handshake()
    } catch (err) {
      await session.close()
      throw err
    }
    return session
  }

  /**
   * `initialize` answers at once when the process started well, and the process
   * exits when it could not (a resume of a session that no longer exists). Either
   * way the manager learns now, not at the first message.
   */
  async #handshake(): Promise<void> {
    const response = await Promise.race([
      this.#request({ subtype: 'initialize' }),
      exited(this.#child).then(() => {
        throw new RuntimeError('protocol', this.#stderr.text || 'Claude Code stopped while starting.')
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new RuntimeError('stalled', 'Claude Code did not start in time.')), HANDSHAKE_TIMEOUT_MS).unref?.(),
      ),
    ])
    if (response.subtype === 'error') {
      // The CLI says why on stderr just before it exits ("No conversation found with session ID").
      await new Promise((resolve) => setTimeout(resolve, 60))
      throw new RuntimeError('protocol', this.#stderr.text || String(response.error ?? 'Claude Code refused to start.'))
    }
  }

  #request(request: Json): Promise<Json> {
    const id = randomUUID()
    return new Promise((resolve) => {
      this.#pending.set(id, resolve)
      writeJsonLine(this.#child.stdin!, { type: 'control_request', request_id: id, request })
    })
  }

  async #read(): Promise<void> {
    try {
      for await (const message of readJsonLines(this.#child.stdout!)) this.#onMessage(message)
    } catch {
      // the stream ended with the process
    }
  }

  #onMessage(message: unknown): void {
    if (!isRecord(message)) return
    if (process.env.ORBIT_RUNTIME_TRACE) {
      const event = isRecord(message.event) ? message.event : null
      const detail = event ? `${String(event.type)}${isRecord(event.delta) ? `/${String(event.delta.type)}` : isRecord(event.content_block) ? `/${String(event.content_block.type)}` : ''}` : ''
      trace(`claude ${String(message.type)}${message.subtype ? `:${String(message.subtype)}` : ''}${detail ? ` ${detail}` : ''}${message.parent_tool_use_id ? ' (subagent)' : ''}${isRecord(message.request) ? ` ${String(message.request.subtype)} ${String(message.request.tool_name ?? '')}` : ''}`)
    }
    if (message.type === 'control_response' && isRecord(message.response)) {
      const id = String(message.response.request_id ?? '')
      this.#pending.get(id)?.(message.response)
      this.#pending.delete(id)
      return
    }
    if (message.type === 'control_request' && isRecord(message.request)) {
      void this.#answerControl(String(message.request_id ?? ''), message.request)
      return
    }
    const turn = this.#turn
    if (!turn || turn.done) return
    for (const event of turn.translator.translate(message)) {
      turn.queue.push(event)
      if (event.type === 'finish' || event.type === 'error') {
        turn.done = true
        turn.queue.end()
        break
      }
    }
  }

  /** The CLI asks to run a tool: Orbit's permission flow decides. Anything else it asks is refused. */
  async #answerControl(requestId: string, request: Json): Promise<void> {
    const respond = (response: Json) =>
      writeJsonLine(this.#child.stdin!, {
        type: 'control_response',
        response: { subtype: 'success', request_id: requestId, response },
      })
    if (request.subtype !== 'can_use_tool') {
      writeJsonLine(this.#child.stdin!, {
        type: 'control_response',
        response: { subtype: 'error', request_id: requestId, error: 'Not supported by this host.' },
      })
      return
    }
    const reported = String(request.tool_name ?? '')
    const input = isRecord(request.input) ? request.input : {}
    const callId = String(request.tool_use_id ?? request.request_id ?? randomUUID())
    // Orbit's own tools were approved by the bridge when they ran: asking twice would show two cards.
    if (bridgeToolName(reported)) return respond({ behavior: 'allow', updatedInput: input })
    const approve = this.#turn?.approve
    if (!approve) return respond({ behavior: 'deny', message: 'No turn is waiting for this tool.' })
    const call = claudeNativeCall(reported, input)
    try {
      const verdict = await approve({ callId, toolName: call.name, input: call.input })
      respond(verdict.allow ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: verdict.reason })
    } catch {
      respond({ behavior: 'deny', message: 'The permission check failed.' })
    }
  }

  #onExit(): void {
    const turn = this.#turn
    for (const resolve of this.#pending.values()) resolve({ subtype: 'error', error: 'The process ended.' })
    this.#pending.clear()
    if (turn && !turn.done) {
      turn.done = true
      const tail = this.#stderr.text
      const signedOut = /not logged in|\/login|authentication/iu.test(tail)
      turn.queue.push({
        type: 'error',
        kind: this.#closed ? 'crashed' : signedOut ? 'signed-out' : 'crashed',
        message: tail || 'Claude Code stopped before the turn ended.',
      })
      turn.queue.end()
    }
  }

  async *prompt(turn: TurnInput, signal: AbortSignal): AsyncGenerator<RuntimeEvent> {
    if (this.#closed || this.#child.exitCode !== null) {
      throw new RuntimeError('crashed', 'The Claude Code session has ended.')
    }
    const active: ActiveTurn = {
      queue: new AsyncQueue<RuntimeEvent>(),
      translator: new ClaudeTurnTranslator(),
      approve: turn.approveNative,
      done: false,
    }
    this.#turn = active
    const content: Json[] = []
    if (turn.text) content.push({ type: 'text', text: turn.text })
    for (const image of turn.images) {
      content.push({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } })
    }
    if (content.length === 0) content.push({ type: 'text', text: ' ' })

    let aborted = false
    const onAbort = () => {
      aborted = true
      void this.#request({ subtype: 'interrupt' })
      setTimeout(() => {
        if (!active.done) killTree(this.#child)
      }, INTERRUPT_GRACE_MS).unref?.()
    }
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })

    writeJsonLine(this.#child.stdin!, {
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
      session_id: this.nativeSessionId,
    })
    try {
      for await (const event of active.queue) {
        // An interrupted turn ends in a result with an error: the person stopped it, so it is no failure.
        if (aborted && (event.type === 'error' || event.type === 'finish')) {
          yield { type: 'finish', reason: 'aborted' }
          return
        }
        yield event
      }
    } finally {
      signal.removeEventListener('abort', onAbort)
      active.done = true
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
    await removeLaunchFiles(this.#launch)
  }
}
