import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { RuntimeEvent, SessionOpenOptions, TurnInput } from '../../types'
import { AcpSession, type AcpFlavor } from './session'

const FAKE = path.resolve(__dirname, '../../testing/fake-acp-agent.mjs')
const cli = { path: FAKE, version: '2.0.28' }
const flavor = (scenario: string): AcpFlavor => ({
  argv: [],
  env: () => ({ ...process.env, FAKE_ACP_SCENARIO: scenario }),
  signedOutPattern: /login/iu,
})

const options = (over: Partial<SessionOpenOptions> = {}): SessionOpenOptions => ({
  orbitSessionId: 'chat_1',
  cwd: process.cwd(),
  extraDirectories: [],
  modelId: 'm1',
  instructions: 'Be brief.',
  mcpServers: [{ name: 'orbit', url: 'http://127.0.0.1:1/mcp/x', headers: { Authorization: 'Bearer secret' } }],
  ...over,
})
const turn = (over: Partial<TurnInput> = {}): TurnInput => ({ text: 'hi', images: [], ...over })

async function collect(events: AsyncIterable<RuntimeEvent>): Promise<RuntimeEvent[]> {
  const out: RuntimeEvent[] = []
  for await (const event of events) out.push(event)
  return out
}
const text = (events: RuntimeEvent[]) =>
  events.filter((e) => e.type === 'text-delta').map((e) => (e as { delta: string }).delta).join('')

describe('AcpSession with a stand-in agent', () => {
  it('starts a session, reads the models it offers, and answers a turn with usage', async () => {
    const session = await AcpSession.open(cli, options(), flavor('text'))
    expect(session.nativeSessionId).toBe('ses_1')
    expect(session.configOptions.find((o) => o.category === 'model')?.options.map((o) => o.value)).toEqual(['m1', 'm2'])
    const events = await collect(session.prompt(turn(), new AbortController().signal))
    expect(text(events)).toBe('echo:plain')
    expect(events.find((e) => e.type === 'usage')).toEqual({ type: 'usage', input: 12, output: 3 })
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'stop' })
    await session.close()
  })

  it('puts the instructions in the prompt, since ACP has no system prompt field', async () => {
    const session = await AcpSession.open(cli, options(), flavor('text'))
    const events = await collect(session.prompt(turn({ instructions: 'Be brief.' }), new AbortController().signal))
    expect(text(events)).toBe('echo:with-instructions')
    await session.close()
  })

  it('selects the model the chat asked for, and refuses one the agent does not have', async () => {
    const session = await AcpSession.open(cli, options({ modelId: 'm2' }), flavor('text'))
    expect(session.configOptions.find((o) => o.category === 'model')?.currentValue).toBe('m2')
    await session.close()
    await expect(AcpSession.open(cli, options({ modelId: 'nope' }), flavor('text'))).rejects.toMatchObject({ kind: 'model-unavailable' })
  })

  it('answers a permission request with the choice that Orbit made', async () => {
    const run = async (allow: boolean) => {
      const session = await AcpSession.open(cli, options(), flavor('permission'))
      const asked: unknown[] = []
      const events = await collect(
        session.prompt(
          turn({
            approveNative: async (request) => {
              asked.push(request)
              return allow ? { allow: true } : { allow: false, reason: 'no' }
            },
          }),
          new AbortController().signal,
        ),
      )
      await session.close()
      return { asked, said: text(events) }
    }
    const yes = await run(true)
    expect(yes.asked).toEqual([{ callId: 'c1', toolName: 'bash', input: { command: 'ls' } }])
    expect(yes.said).toBe('outcome:selected:ok')
    expect((await run(false)).said).toBe('outcome:selected:no')
  })

  it('cancels the turn on abort and reports it as stopped', async () => {
    const session = await AcpSession.open(cli, options(), flavor('hang'))
    const controller = new AbortController()
    const run = collect(session.prompt(turn(), controller.signal))
    setTimeout(() => controller.abort(), 150)
    const events = await run
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'aborted' })
    await session.close()
  })

  it('resumes a session the agent still has, and fails when it does not', async () => {
    const resumed = await AcpSession.open(cli, options({ resumeNativeSessionId: 'ses_old' }), flavor('text'))
    expect(resumed.nativeSessionId).toBe('ses_old')
    await resumed.close()
    await expect(AcpSession.open(cli, options({ resumeNativeSessionId: 'gone' }), flavor('text'))).rejects.toThrow(/not found/iu)
  })
})

describe('AcpSession that needs authenticate', () => {
  const authFlavor = (withMethod: boolean): AcpFlavor => ({
    argv: [],
    env: () => ({ ...process.env, FAKE_ACP_SCENARIO: 'text', FAKE_ACP_AUTH: '1' }),
    signedOutPattern: /auth/iu,
    ...(withMethod ? { authMethodId: () => 'browser' } : {}),
  })

  it('authenticates once when the agent asks, reads the models state, and switches model with set_model', async () => {
    const session = await AcpSession.open(cli, options({ modelId: 'm2' }), authFlavor(true))
    expect(session.modelState?.models.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(session.modelState?.current).toBe('m1')
    // The model of the request was applied through session/set_model: the next change back works too.
    await session.setModel('m1')
    await expect(session.setModel('nope')).rejects.toMatchObject({ kind: 'model-unavailable' })
    const events = await collect(session.prompt(turn(), new AbortController().signal))
    expect(text(events)).toBe('echo:plain')
    await session.close()
  })

  it('says "signed out" when the agent asks for authentication and the flavor has no method', async () => {
    await expect(AcpSession.open(cli, options(), authFlavor(false))).rejects.toMatchObject({ kind: 'signed-out' })
  })
})

describe('AcpSession when the agent answers only "Internal error"', () => {
  it('reads the real reason from the agent\'s log and says the model is unavailable', async () => {
    const session = await AcpSession.open(cli, options(), flavor('internal-error'))
    const events = await collect(session.prompt(turn(), new AbortController().signal))
    const error = events.find((e) => e.type === 'error') as { kind: string; message: string } | undefined
    expect(error?.kind).toBe('model-unavailable')
    expect(error?.message).toContain("The 'x' model is not supported")
    await session.close()
  })
})
