import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { RuntimeEvent, SessionOpenOptions, TurnInput } from '../../types'
import { ClaudeSession } from './session'

const FAKE = path.resolve(__dirname, '../../testing/fake-claude.mjs')
const cli = { path: FAKE, version: '2.1.317' }

const options = (over: Partial<SessionOpenOptions> = {}): SessionOpenOptions => ({
  orbitSessionId: 'chat_1',
  cwd: process.cwd(),
  extraDirectories: [],
  modelId: 'sonnet',
  instructions: 'Be brief.',
  mcpServers: [{ name: 'orbit', url: 'http://127.0.0.1:1/mcp/x', headers: { Authorization: 'Bearer secret' } }],
  ...over,
})

const env = (scenario: string) => ({ ...process.env, FAKE_CLAUDE_SCENARIO: scenario })
const turn = (over: Partial<TurnInput> = {}): TurnInput => ({ text: 'hi', images: [], ...over })

async function collect(events: AsyncIterable<RuntimeEvent>): Promise<RuntimeEvent[]> {
  const out: RuntimeEvent[] = []
  for await (const event of events) out.push(event)
  return out
}

describe('ClaudeSession with a stand-in CLI', () => {
  it('starts, streams a turn and ends it with usage and a finish', async () => {
    const session = await ClaudeSession.open(cli, options(), env('text'))
    const events = await collect(session.prompt(turn(), new AbortController().signal))
    expect(events.filter((e) => e.type === 'text-delta').map((e) => (e as { delta: string }).delta).join('')).toBe('Hello there.')
    expect(events.find((e) => e.type === 'usage')).toMatchObject({ input: 110, output: 5, cacheRead: 100 })
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'stop' })
    // The same session answers a second turn.
    const again = await collect(session.prompt(turn({ text: 'again' }), new AbortController().signal))
    expect(again.at(-1)).toEqual({ type: 'finish', reason: 'stop' })
    await session.close()
  })

  it('asks Orbit before a native tool runs, and runs it after a yes', async () => {
    const session = await ClaudeSession.open(cli, options(), env('approve-bash'))
    const asked: unknown[] = []
    const events = await collect(
      session.prompt(
        turn({
          approveNative: async (request) => {
            asked.push(request)
            return { allow: true }
          },
        }),
        new AbortController().signal,
      ),
    )
    // The request reaches Orbit with Orbit's names: `bash` and its `command`.
    expect(asked).toEqual([{ callId: 'tu_1', toolName: 'bash', input: { command: 'ls -la' } }])
    expect(events.find((e) => e.type === 'tool-call')).toMatchObject({ name: 'bash', origin: 'native', input: { command: 'ls -la' } })
    expect(events.find((e) => e.type === 'tool-result')).toMatchObject({ callId: 'tu_1', output: 'a.txt' })
    await session.close()
  })

  it('tells the CLI "no" when Orbit denies a native tool, with the reason', async () => {
    const session = await ClaudeSession.open(cli, options(), env('approve-bash'))
    const events = await collect(
      session.prompt(turn({ approveNative: async () => ({ allow: false, reason: 'Not in this folder.' }) }), new AbortController().signal),
    )
    expect(events.some((e) => e.type === 'tool-call')).toBe(false)
    expect(events.filter((e) => e.type === 'text-delta').map((e) => (e as { delta: string }).delta).join('')).toBe('Denied: Not in this folder.')
    await session.close()
  })

  it('denies a native tool when no turn can answer for it', async () => {
    const session = await ClaudeSession.open(cli, options(), env('approve-bash'))
    const events = await collect(session.prompt(turn(), new AbortController().signal))
    expect(events.filter((e) => e.type === 'text-delta').map((e) => (e as { delta: string }).delta).join('')).toContain('Denied')
    await session.close()
  })

  it('interrupts a running turn on abort and reports it as stopped, not failed', async () => {
    const session = await ClaudeSession.open(cli, options(), env('hang'))
    const controller = new AbortController()
    const run = collect(session.prompt(turn(), controller.signal))
    setTimeout(() => controller.abort(), 150)
    const events = await run
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'aborted' })
    expect(events.some((e) => e.type === 'error')).toBe(false)
    await session.close()
  })

  it('fails to open when the CLI cannot resume the session, so the caller can start a new one', async () => {
    await expect(ClaudeSession.open(cli, options({ resumeNativeSessionId: 'missing-session' }), env('text'))).rejects.toMatchObject({
      kind: 'protocol',
      message: expect.stringContaining('No conversation found'),
    })
  })
})
