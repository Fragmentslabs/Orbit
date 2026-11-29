import type { ChildProcess } from 'node:child_process'
import { readJsonLines, writeJsonLine } from '../../cli/jsonl'

/**
 * JSON-RPC 2.0 over a child's stdio, as the Agent Client Protocol uses it.
 * Requests go both ways: Orbit asks the agent (`session/prompt`) and the agent asks
 * Orbit (`session/request_permission`).
 */

export class AcpRequestError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message)
    this.name = 'AcpRequestError'
  }
}

type Json = Record<string, unknown>
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void }

export interface AcpHandlers {
  /** A notification from the agent (no id, no answer). */
  onNotification(method: string, params: Json): void
  /** A request from the agent; the return value is the answer. Throw to answer with an error. */
  onRequest(method: string, params: Json): Promise<unknown>
  /** The process ended. */
  onClose(): void
}

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export class AcpConnection {
  readonly #pending = new Map<number, Pending>()
  #nextId = 1
  #closed = false

  constructor(
    private readonly child: ChildProcess,
    private readonly handlers: AcpHandlers,
  ) {
    void this.#read()
    child.once('exit', () => this.#end(new Error('The agent process ended.')))
    child.once('error', (err) => this.#end(err))
  }

  get closed(): boolean {
    return this.#closed
  }

  request<T = unknown>(method: string, params: Json): Promise<T> {
    if (this.#closed) return Promise.reject(new Error('The agent process ended.'))
    const id = this.#nextId++
    return new Promise<T>((resolve, reject) => {
      this.#pending.set(id, { resolve: resolve as (value: unknown) => void, reject })
      writeJsonLine(this.child.stdin!, { jsonrpc: '2.0', id, method, params })
    })
  }

  notify(method: string, params: Json): void {
    if (this.#closed) return
    writeJsonLine(this.child.stdin!, { jsonrpc: '2.0', method, params })
  }

  async #read(): Promise<void> {
    try {
      for await (const message of readJsonLines(this.child.stdout!)) this.#onMessage(message)
    } catch {
      // the stream ended with the process
    }
    this.#end(new Error('The agent process ended.'))
  }

  #onMessage(message: unknown): void {
    if (!isRecord(message)) return
    const id = message.id
    if (typeof message.method === 'string') {
      const params = isRecord(message.params) ? message.params : {}
      if (id === undefined || id === null) {
        this.handlers.onNotification(message.method, params)
        return
      }
      void this.handlers
        .onRequest(message.method, params)
        .then((result) => writeJsonLine(this.child.stdin!, { jsonrpc: '2.0', id, result: result ?? null }))
        .catch((err: unknown) => {
          const code = err instanceof AcpRequestError ? err.code : -32603
          const text = err instanceof Error ? err.message : String(err)
          writeJsonLine(this.child.stdin!, { jsonrpc: '2.0', id, error: { code, message: text } })
        })
      return
    }
    if (typeof id === 'number') {
      const pending = this.#pending.get(id)
      if (!pending) return
      this.#pending.delete(id)
      if (isRecord(message.error)) {
        pending.reject(
          new AcpRequestError(
            typeof message.error.code === 'number' ? message.error.code : -32603,
            typeof message.error.message === 'string' ? message.error.message : 'The agent returned an error.',
            message.error.data,
          ),
        )
      } else pending.resolve(message.result)
    }
  }

  #end(error: Error): void {
    if (this.#closed) return
    this.#closed = true
    for (const pending of this.#pending.values()) pending.reject(error)
    this.#pending.clear()
    this.handlers.onClose()
  }
}
