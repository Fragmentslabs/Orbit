import http from 'node:http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import { McpBridge } from './mcp-bridge'
import type { RuntimeMcpServer } from '../types'

let bridge: McpBridge
const refused: string[] = []

beforeEach(async () => {
  refused.length = 0
  bridge = new McpBridge({ onRefused: (reason) => refused.push(reason) })
  await bridge.start()
})

afterEach(async () => {
  await bridge.close()
})

async function connect(server: RuntimeMcpServer, headers = server.headers, url = server.url) {
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }))
  return client
}

const tools = (log: string[]): ToolSet => ({
  echo: tool({
    description: 'Echoes',
    inputSchema: z.object({ text: z.string() }),
    execute: async ({ text }) => {
      log.push(text)
      return { echoed: text }
    },
  }),
  shot: tool({
    description: 'A screenshot',
    inputSchema: z.object({}),
    execute: async () => ({ url: 'orbit-media://1' }),
    toModelOutput: () => ({
      type: 'content',
      value: [
        { type: 'text', text: 'here' },
        { type: 'image-data', data: 'aGVsbG8=', mediaType: 'image/png' },
      ],
    }),
  }),
})

describe('McpBridge', () => {
  it('lists and runs the turn tools, and reports each call with its real result', async () => {
    const log: string[] = []
    const server = bridge.register('s1')
    bridge.setTurn('s1', { sessionId: 's1', tools: tools(log) })
    const client = await connect(server)

    const listed = await client.listTools()
    expect(listed.tools.map((t) => t.name).sort()).toEqual(['echo', 'shot'])
    expect(listed.tools.find((t) => t.name === 'echo')?.inputSchema).toMatchObject({ type: 'object' })

    const seen: unknown[] = []
    const stop = bridge.onToolEvents('s1', (event) => seen.push(event))
    const result = await client.callTool({ name: 'echo', arguments: { text: 'hi' } })
    stop()
    expect(log).toEqual(['hi'])
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify({ echoed: 'hi' }, null, 2) }])
    // The chat gets the call with the tool's real name and its real result, not the MCP text.
    expect(seen).toMatchObject([
      { type: 'tool-start', name: 'echo', origin: 'orbit' },
      { type: 'tool-call', name: 'echo', input: { text: 'hi' }, origin: 'orbit' },
      { type: 'tool-result', output: { echoed: 'hi' } },
    ])

    const shot = await client.callTool({ name: 'shot', arguments: {} })
    expect(shot.content).toEqual([
      { type: 'text', text: 'here' },
      { type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' },
    ])
    await client.close()
  })

  it('lists only the active tools and tells the CLI when a call loads more', async () => {
    const loaded = new Set<string>()
    const set: ToolSet = {
      tools_load: tool({
        description: 'Loads a family',
        inputSchema: z.object({}),
        execute: async () => {
          loaded.add('extra_tool')
          return 'loaded'
        },
      }),
      extra_tool: tool({ description: 'Needs loading', inputSchema: z.object({}), execute: async () => 'ok' }),
      never_tool: tool({ description: 'Never loaded', inputSchema: z.object({}), execute: async () => 'no' }),
    }
    const server = bridge.register('s2')
    bridge.setTurn('s2', { sessionId: 's2', tools: set, activeTools: () => ['tools_load', ...loaded] })
    const client = await connect(server)
    let changed = 0
    client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
      changed++
    })
    await client.listTools().then((r) => expect(r.tools.map((t) => t.name)).toEqual(['tools_load']))
    // The standalone stream is open once the client is connected.
    await new Promise((resolve) => setTimeout(resolve, 100))

    await client.callTool({ name: 'tools_load', arguments: {} })
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no list_changed')), 2000)
      const check = setInterval(() => {
        if (changed > 0) {
          clearTimeout(timer)
          clearInterval(check)
          resolve()
        }
      }, 10)
    })
    await client.listTools().then((r) => expect(r.tools.map((t) => t.name).sort()).toEqual(['extra_tool', 'tools_load']))
    // A tool that is not listed still runs: only the list is short.
    const direct = await client.callTool({ name: 'never_tool', arguments: {} })
    expect(direct.isError).not.toBe(true)
    await client.close()
  })

  it('gives a CLI that keeps a fixed list tools_call, and runs the loaded tool through it', async () => {
    const ran: string[] = []
    const set: ToolSet = {
      tools_load: tool({ description: 'Loads a family', inputSchema: z.object({}), execute: async () => 'extra ACTIVE. Call the tool now.' }),
      extra_tool: tool({
        description: 'Needs loading',
        inputSchema: z.object({ word: z.string() }),
        execute: async ({ word }) => {
          ran.push(word)
          return { word }
        },
      }),
    }
    const server = bridge.register('s3', { refreshesToolList: false })
    bridge.setTurn('s3', { sessionId: 's3', tools: set, activeTools: () => ['tools_load'] })
    const client = await connect(server)
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual(['tools_call', 'tools_load'])

    // The answer of tools_load tells the CLI how to call what it loaded.
    const loaded = await client.callTool({ name: 'tools_load', arguments: {} })
    expect(JSON.stringify(loaded.content)).toContain('tools_call')

    // No arguments for a tool that needs some: the schema, and nothing runs.
    const asked = await client.callTool({ name: 'tools_call', arguments: { name: 'extra_tool' } })
    expect(JSON.stringify(asked.content)).toContain('word')
    expect(ran).toEqual([])

    const done = await client.callTool({ name: 'tools_call', arguments: { name: 'extra_tool', arguments: { word: 'pelican' } } })
    expect(done.isError).not.toBe(true)
    expect(ran).toEqual(['pelican'])

    const wrong = await client.callTool({ name: 'tools_call', arguments: { name: 'extra_tool', arguments: { word: 1 } } })
    expect(wrong.isError).toBe(true)
    expect(JSON.stringify(wrong.content)).toContain('Input schema')
    const unknown = await client.callTool({ name: 'tools_call', arguments: { name: 'nope' } })
    expect(unknown.isError).toBe(true)
    await client.close()
  })

  it('does not add tools_call for a CLI that refreshes its list', async () => {
    const server = bridge.register('s4', { refreshesToolList: true })
    bridge.setTurn('s4', { sessionId: 's4', tools: tools([]), activeTools: undefined })
    const client = await connect(server)
    expect((await client.listTools()).tools.map((t) => t.name)).not.toContain('tools_call')
    await client.close()
  })

  it('refuses a wrong bearer, another route and an unknown route', async () => {
    const one = bridge.register('one')
    const two = bridge.register('two')
    bridge.setTurn('one', { sessionId: 'one', tools: tools([]) })

    await expect(connect(one, { Authorization: 'Bearer nope' })).rejects.toThrow()
    // The bearer of route "two" does not open route "one".
    await expect(connect(one, two.headers)).rejects.toThrow()
    await expect(connect(one, one.headers, one.url.replace('/one', '/three'))).rejects.toThrow()
    expect(refused).toEqual(expect.arrayContaining(['bearer', 'route']))
  })

  it('refuses a request whose Host is not the loopback address', async () => {
    const server = bridge.register('h1')
    // A page that rebinds a DNS name to 127.0.0.1 still sends its own name as Host.
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        server.url,
        { method: 'POST', headers: { ...server.headers, Host: 'evil.test', 'Content-Type': 'application/json' } },
        (res) => {
          res.resume()
          resolve(res.statusCode ?? 0)
        },
      )
      req.on('error', reject)
      req.end('{}')
    })
    expect(status).toBe(403)
    expect(refused).toContain('host')
  })

  it('runs the approval first, and a denied call never executes', async () => {
    const log: string[] = []
    const server = bridge.register('s2')
    bridge.setTurn('s2', {
      sessionId: 's2',
      tools: tools(log),
      approve: async () => ({ type: 'denied', reason: 'Not now.' }),
    })
    const client = await connect(server)
    const result = await client.callTool({ name: 'echo', arguments: { text: 'x' } })
    expect(result.isError).toBe(true)
    expect(result.content).toEqual([{ type: 'text', text: 'Not now.' }])
    expect(log).toEqual([])
    await client.close()
  })

  it('refuses invalid input and calls outside a turn', async () => {
    const server = bridge.register('s3')
    bridge.setTurn('s3', { sessionId: 's3', tools: tools([]) })
    const client = await connect(server)
    const invalid = await client.callTool({ name: 'echo', arguments: { text: 3 } })
    expect(invalid.isError).toBe(true)

    bridge.setTurn('s3', undefined)
    // The list still answers between turns, but a call needs a running turn.
    expect((await client.listTools()).tools).toHaveLength(2)
    const outside = await client.callTool({ name: 'echo', arguments: { text: 'x' } })
    expect(outside.isError).toBe(true)
    await client.close()
  })
})
