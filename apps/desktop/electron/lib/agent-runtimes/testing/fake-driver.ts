import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { RuntimeId } from '@shared/agent-runtimes'
import type {
  AgentRuntimeDriver,
  AgentSession,
  RuntimeCapabilities,
  RuntimeEvent,
  RuntimeMcpServer,
  SessionOpenOptions,
  TurnInput,
} from '../types'

/**
 * A driver with no CLI behind it, for tests of the core: each turn runs a script.
 * The script can call Orbit tools through the real MCP bridge, over HTTP, as a
 * CLI would.
 */

export interface FakeTurn {
  turn: TurnInput
  options: SessionOpenOptions
  nativeSessionId: string
  signal: AbortSignal
  /** Calls a tool of the bridge server the session was opened with. */
  callTool(name: string, args: Record<string, unknown>): Promise<{ content: unknown[]; isError?: boolean }>
  listTools(): Promise<string[]>
}

export type FakeScript = (turn: FakeTurn) => AsyncIterable<RuntimeEvent> | Iterable<RuntimeEvent>

export interface FakeDriver extends AgentRuntimeDriver {
  readonly opened: SessionOpenOptions[]
  readonly prompts: TurnInput[]
  readonly closed: string[]
}

async function bridgeClient(server: RuntimeMcpServer): Promise<Client> {
  const client = new Client({ name: 'fake-cli', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: server.headers } }),
  )
  return client
}

export function fakeDriver(options: {
  id?: RuntimeId
  script: FakeScript
  capabilities?: Partial<RuntimeCapabilities>
  minVersion?: string
  version?: string
  /** Throw when a session is opened with this native id (a resume that fails). */
  failResumeOf?: string
}): FakeDriver {
  const opened: SessionOpenOptions[] = []
  const prompts: TurnInput[] = []
  const closed: string[] = []
  return {
    id: options.id ?? 'acp:fake',
    label: 'Fake CLI',
    minVersion: options.minVersion,
    capabilities: { resume: true, systemPrompt: 'append', images: true, oneShot: true, nativeTools: 'removed', refreshesToolList: true, ...options.capabilities },
    opened,
    prompts,
    closed,
    async detect() {
      return { path: '/fake/cli', version: options.version ?? '1.0.0' }
    },
    async authStatus() {
      return { kind: 'not-required' }
    },
    async listModels() {
      return [{ id: 'fake-model', name: 'Fake model' }]
    },
    async open(_cli, open): Promise<AgentSession> {
      if (open.resumeNativeSessionId && open.resumeNativeSessionId === options.failResumeOf) {
        throw new Error('no such session')
      }
      opened.push(open)
      const nativeSessionId = open.resumeNativeSessionId ?? `fake-${randomUUID()}`
      let client: Client | null = null
      const connect = async () => {
        const server = open.mcpServers[0]
        if (!server) throw new Error('The session has no bridge server')
        client ??= await bridgeClient(server)
        return client
      }
      return {
        nativeSessionId,
        async *prompt(turn, signal) {
          prompts.push(turn)
          yield* options.script({
            turn,
            options: open,
            nativeSessionId,
            signal,
            callTool: async (name, args) => {
              const result = await (await connect()).callTool({ name, arguments: args })
              return result as { content: unknown[]; isError?: boolean }
            },
            listTools: async () => (await (await connect()).listTools()).tools.map((t) => t.name),
          })
        },
        async close() {
          closed.push(nativeSessionId)
          await (client as Client | null)?.close().catch(() => undefined)
        },
      }
    },
  }
}
