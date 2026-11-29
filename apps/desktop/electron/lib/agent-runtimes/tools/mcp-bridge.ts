import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { asSchema, type Tool, type ToolSet } from 'ai'
import type { RuntimeTurnContext } from '../turn-context'
import type { RuntimeEvent, RuntimeMcpServer } from '../types'
import { BRIDGE_SERVER_NAME } from './tool-names'
import { type McpToolResult, toolResultToMcp } from './tool-output'

/**
 * The MCP server through which a CLI calls Orbit's tools.
 *
 * One HTTP server on 127.0.0.1, a random port. Each native session gets its own
 * route and bearer: the bearer is an HMAC of the route with a secret of this
 * process, so it opens that route only. A request with another Host, an unknown
 * route or a wrong bearer gets 403. The bearer never leaves this computer (the
 * phone companion never sees it).
 *
 * Each call runs the turn's approval first, then the tool's own `execute` with
 * the turn's abort, exactly as an API model's call would.
 */

const ROUTE_KEY = /^[A-Za-z0-9_-]{1,128}$/
const MAX_BODY_BYTES = 8 * 1024 * 1024

interface Route {
  bearer: string
  turn?: RuntimeTurnContext
  /** The tools of the last turn: a CLI can list them before or between turns. */
  lastTools?: ToolSet
  /** Hears each Orbit tool call as it happens: the stream shows it with the real name and result. */
  listener?: (event: RuntimeEvent) => void
  /** The CLI's open notification streams (MCP "GET" streams): `tools/list_changed` goes out on them. */
  streams: Set<http.ServerResponse>
  /** The tool names last listed to the CLI: a change after a call is told to it. */
  listedKey?: string
  /** The CLI does not refresh its list in a turn: it gets `tools_call` to run a tool that it cannot see. */
  gateway: boolean
}

/** Always listed, whatever the turn has loaded: the way to load the rest. */
const ALWAYS_LISTED = ['tools_load', 'tools_list']

/** The tool that a CLI with a fixed tool list uses to run what `tools_load` loaded. */
export const GATEWAY_TOOL = 'tools_call'
const GATEWAY_DESCRIPTION =
  'Runs a tool that tools_load loaded, when your own tool list does not show it. Pass the exact tool name in `name` and its input in `arguments`. If you leave `arguments` out, or they are wrong, the answer is the tool input schema; then call again.'
const HEARTBEAT_MS = 25_000

/** `ORBIT_RUNTIME_TRACE=1` prints what the CLIs ask of the bridge (names only, never secrets). */
export function trace(line: string): void {
  if (process.env.ORBIT_RUNTIME_TRACE) console.log(`[runtime-trace] ${line}`)
}

const GATEWAY_HINT = `Your tool list does not update while you work. Run a loaded tool with ${GATEWAY_TOOL}: ${GATEWAY_TOOL}({ name: "<tool>", arguments: { ... } }).`

const GATEWAY_LISTING = {
  name: GATEWAY_TOOL,
  description: GATEWAY_DESCRIPTION,
  inputSchema: {
    type: 'object' as const,
    properties: {
      name: { type: 'string', description: 'The exact name of the tool.' },
      arguments: { type: 'object', description: 'The input of the tool.' },
    },
    required: ['name'],
  },
}

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

function isDenied(verdict: unknown): verdict is { type: 'denied'; reason?: string } {
  return typeof verdict === 'object' && verdict !== null && (verdict as { type?: unknown }).type === 'denied'
}

export interface McpBridgeOptions {
  /** Called for a request that was refused, without its secrets. */
  onRefused?: (reason: string) => void
}

export class McpBridge {
  readonly #secret = randomBytes(32)
  readonly #routes = new Map<string, Route>()
  #server: http.Server | null = null
  #port = 0

  constructor(private readonly options: McpBridgeOptions = {}) {}

  get port(): number {
    return this.#port
  }

  async start(): Promise<void> {
    if (this.#server) return
    const server = http.createServer((req, res) => {
      this.#handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500).end()
      })
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => resolve())
    })
    this.#server = server
    this.#port = (server.address() as AddressInfo).port
  }

  async close(): Promise<void> {
    const server = this.#server
    this.#server = null
    this.#routes.clear()
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  /** Opens a route for one native session. The key is the binding's own id. */
  register(key: string, options: { refreshesToolList?: boolean } = {}): RuntimeMcpServer {
    if (!this.#server) throw new Error('The MCP bridge is not started')
    if (!ROUTE_KEY.test(key)) throw new Error('Invalid bridge route key')
    const bearer = createHmac('sha256', this.#secret).update(key).digest('base64url')
    const gateway = options.refreshesToolList === false
    const existing = this.#routes.get(key)
    if (existing) existing.gateway = gateway
    else this.#routes.set(key, { bearer, streams: new Set(), gateway })
    return {
      name: BRIDGE_SERVER_NAME,
      url: `http://127.0.0.1:${this.#port}/mcp/${key}`,
      headers: { Authorization: `Bearer ${bearer}` },
    }
  }

  unregister(key: string): void {
    const route = this.#routes.get(key)
    for (const stream of route?.streams ?? []) stream.end()
    this.#routes.delete(key)
  }

  /** The turn whose tools the route serves. `undefined` ends the turn. */
  setTurn(key: string, turn: RuntimeTurnContext | undefined): void {
    const route = this.#routes.get(key)
    if (!route) return
    route.turn = turn
    if (turn) route.lastTools = turn.tools
  }

  /**
   * Listens to the Orbit tool calls of a route. The CLI also reports them, under a name
   * and with a result of its own; the chat shows these instead, which carry the tool's
   * real name, input and output. Returns the function that stops listening.
   */
  onToolEvents(key: string, listener: (event: RuntimeEvent) => void): () => void {
    const route = this.#routes.get(key)
    if (!route) return () => undefined
    route.listener = listener
    return () => {
      if (route.listener === listener) route.listener = undefined
    }
  }

  #refuse(res: http.ServerResponse, reason: string): void {
    this.options.onRefused?.(reason)
    res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden')
  }

  async #handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const host = req.headers.host ?? ''
    if (host !== `127.0.0.1:${this.#port}` && host !== `localhost:${this.#port}`) return this.#refuse(res, 'host')
    const match = /^\/mcp\/([^/?#]+)(?:[?#].*)?$/.exec(req.url ?? '')
    const key = match?.[1]
    const route = key ? this.#routes.get(key) : undefined
    if (!key || !route) return this.#refuse(res, 'route')
    const auth = req.headers.authorization ?? ''
    if (!auth.startsWith('Bearer ') || !sameSecret(auth.slice(7), route.bearer)) return this.#refuse(res, 'bearer')

    if (req.method === 'GET') return this.#openStream(route, req, res)
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'GET, POST' }).end()
      return
    }
    const body = await readBody(req)
    if (body === null) {
      res.writeHead(413).end()
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(body)
    } catch {
      res.writeHead(400).end()
      return
    }
    // Stateless: one MCP server and transport per request. They are cheap, and no
    // MCP session id has to be kept beside the bearer.
    const mcp = this.#mcpServer(route)
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on('close', () => {
      void transport.close()
      void mcp.close()
    })
    await mcp.connect(transport)
    await transport.handleRequest(req, res, parsed)
  }

  /**
   * The standalone stream of the MCP transport. The CLI keeps it open to hear
   * `tools/list_changed`: a family loaded in the middle of a turn gets its tools in the CLI's list.
   */
  #openStream(route: Route, req: http.IncomingMessage, res: http.ServerResponse): void {
    if (!(req.headers.accept ?? '').includes('text/event-stream')) {
      res.writeHead(406).end()
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
    res.write(': orbit\n\n')
    route.streams.add(res)
    const beat = setInterval(() => res.write(': \n\n'), HEARTBEAT_MS)
    beat.unref?.()
    res.on('close', () => {
      clearInterval(beat)
      route.streams.delete(res)
    })
  }

  #notifyToolsChanged(route: Route): void {
    for (const stream of route.streams) {
      stream.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })}\n\n`)
    }
  }

  /** After a call: a tool loaded by it changes the list, and the CLI is told. */
  #refreshList(route: Route): void {
    const key = this.#listedNames(route).join('\n')
    if (route.listedKey === undefined || key === route.listedKey) return
    route.listedKey = key
    trace('tools/list_changed sent')
    this.#notifyToolsChanged(route)
  }

  #mcpServer(route: Route): Server {
    const server = new Server({ name: 'orbit', version: '1.0.0' }, { capabilities: { tools: { listChanged: true } } })
    server.setRequestHandler(ListToolsRequestSchema, async () => {
      const tools = await this.#listTools(route)
      trace(`tools/list -> ${tools.map((t) => t.name).join(', ') || '(none)'}`)
      return { tools }
    })
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      trace(`tools/call ${request.params.name}`)
      const result = await this.#callTool(route, request.params.name, request.params.arguments ?? {})
      return result as never
    })
    return server
  }

  /**
   * The tools the CLI sees. A turn with an active set lists that set (the families that
   * were loaded or named) and the two tools that load more, so the long tail of Orbit's
   * tools costs no context until the model asks for it. A call to a tool outside the list
   * still runs: only the list is trimmed.
   */
  #listedNames(route: Route): string[] {
    const tools = route.turn?.tools ?? route.lastTools ?? {}
    const active = route.turn?.activeTools?.()
    const names = Object.keys(tools).filter((name) => typeof tools[name]?.execute === 'function')
    if (!active) return names
    const shown = new Set([...active, ...ALWAYS_LISTED])
    return names.filter((name) => shown.has(name))
  }

  async #listTools(route: Route) {
    const tools = route.turn?.tools ?? route.lastTools ?? {}
    const listed = this.#listedNames(route)
    route.listedKey = listed.join('\n')
    const gateway = route.gateway && listed.length > 0 ? [GATEWAY_LISTING] : []
    const own = await Promise.all(
      listed.map(async (name) => {
        const tool = tools[name] as Tool
        const schema = (await asSchema(tool.inputSchema as never).jsonSchema) as Record<string, unknown>
        return {
          name,
          description: tool.description ?? '',
          inputSchema: { type: 'object', ...schema } as { type: 'object'; [k: string]: unknown },
        }
      }),
    )
    return [...own, ...gateway]
  }

  /** `tools_call`: runs the tool that `name` says, as if the CLI had called it. */
  async #gateway(route: Route, args: unknown): Promise<McpToolResult> {
    const input = (typeof args === 'object' && args !== null ? args : {}) as { name?: unknown; arguments?: unknown }
    const name = typeof input.name === 'string' ? input.name : ''
    const tool = route.turn?.tools[name] as Tool | undefined
    const error = (text: string): McpToolResult => ({ content: [{ type: 'text', text }], isError: true })
    if (!name || name === GATEWAY_TOOL || !tool || typeof tool.execute !== 'function') {
      return error(`Unknown tool: ${name || '(no name)'}. Load its family with tools_load first; tools_list shows the names.`)
    }
    // No arguments: the schema, so the model can write them. A tool that takes none still runs.
    if (input.arguments === undefined) {
      const schema = (await asSchema(tool.inputSchema as never).jsonSchema) as { required?: unknown[] }
      if ((schema.required?.length ?? 0) > 0) {
        return { content: [{ type: 'text', text: `${name} needs this input: ${JSON.stringify(schema)}\nCall tools_call again with \`arguments\`.` }] }
      }
    }
    return this.#callTool(route, name, input.arguments ?? {}, true)
  }

  async #callTool(route: Route, name: string, args: unknown, viaGateway = false): Promise<McpToolResult> {
    const turn = route.turn
    const error = (text: string): McpToolResult => ({ content: [{ type: 'text', text }], isError: true })
    if (!turn) return error('No Orbit turn is running: this tool can only run during a turn.')
    if (name === GATEWAY_TOOL && route.gateway && !viaGateway) return this.#gateway(route, args)
    const tool = turn.tools[name] as Tool | undefined
    if (!tool || typeof tool.execute !== 'function') return error(`Unknown tool: ${name}`)

    let input: unknown = args
    const schema = asSchema(tool.inputSchema as never)
    if (schema.validate) {
      const checked = await schema.validate(args)
      if (!checked.success) {
        const shape = viaGateway ? `\nInput schema: ${JSON.stringify(await schema.jsonSchema)}` : ''
        return error(`Invalid input for ${name}: ${checked.error.message}${shape}`)
      }
      input = checked.value
    }

    // The chat's own call id, not the CLI's: one tool card per call, with the tool's real name.
    const shown = `orbit-${randomUUID()}`
    const emit = (event: RuntimeEvent) => route.listener?.(event)
    emit({ type: 'tool-start', callId: shown, name, origin: 'orbit' })
    emit({ type: 'tool-call', callId: shown, name, input, origin: 'orbit' })
    const fail = (text: string): McpToolResult => {
      emit({ type: 'tool-result', callId: shown, output: text, isError: true })
      return error(text)
    }

    if (turn.approve) {
      const verdict = await turn.approve({ toolCall: { toolCallId: shown, toolName: name, input } })
      if (isDenied(verdict)) return fail(verdict.reason ?? 'The person denied this call.')
    }

    if (turn.abort?.aborted) return fail('The turn was stopped.')
    let output: unknown
    try {
      output = await tool.execute(input as never, {
        toolCallId: shown,
        messages: [],
        abortSignal: turn.abort,
        context: undefined,
      } as never)
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err))
    }
    emit({ type: 'tool-result', callId: shown, output })
    turn.onToolCall?.(name, input)
    this.#refreshList(route)
    // A CLI that cannot see what was just loaded is told how to call it. The chat's card keeps the plain result.
    const told = route.gateway && name === 'tools_load' && typeof output === 'string' ? `${output}\n\n${GATEWAY_HINT}` : output
    return toolResultToMcp(tool, { toolCallId: shown, input, output: told })
  }
}

function readBody(req: http.IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        resolve(null)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

let shared: McpBridge | null = null

/** The process-wide bridge, started on first use. */
export async function sharedBridge(): Promise<McpBridge> {
  if (!shared) {
    shared = new McpBridge({ onRefused: (reason) => console.warn(`[runtimes] bridge refused a request (${reason})`) })
  }
  await shared.start()
  return shared
}

export async function closeSharedBridge(): Promise<void> {
  const bridge = shared
  shared = null
  await bridge?.close()
}
