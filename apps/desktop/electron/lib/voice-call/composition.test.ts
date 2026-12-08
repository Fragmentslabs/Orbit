import { describe, expect, it } from 'vitest'
import type { TurnDetector, VoiceActivityDetector } from '@orbit/voice-call'
import { VOICE_DEFAULTS, type VoiceSettings } from '@shared/voice'
import { FakeAgent, FakeClock, FakeSink, FakeStt, FakeTts, FakeVad } from '../../../../../packages/voice-call/src/testing'
import { composeCall, type CompositionDeps } from './composition'

function setup(call: Partial<VoiceSettings['call']> = {}, installed = false) {
  const clock = new FakeClock()
  const logs: string[] = []
  const created: Array<{ toSpeech?: unknown; vad?: VoiceActivityDetector }> = []
  const downloads: number[] = []
  const detector: TurnDetector = { id: 'fake', evaluate: async () => ({ complete: true, confidence: 1 }) }
  const deps: CompositionDeps = {
    createPorts: (options) => {
      created.push({ toSpeech: options.toSpeech, vad: options.vad })
      return { stt: new FakeStt(), tts: new FakeTts(clock), agent: new FakeAgent(clock), vad: options.vad ?? new FakeVad() }
    },
    createSileroVad: async () => new FakeVad(),
    smartTurn: { isInstalled: () => installed, create: () => detector, download: async () => void downloads.push(1) },
    log: (m) => logs.push(m),
  }
  const voice: VoiceSettings = { ...VOICE_DEFAULTS, call: { ...VOICE_DEFAULTS.call, ...call } }
  return { deps, voice, clock, logs, created, downloads }
}

describe('composeCall', () => {
  it('builds a session that starts listening and passes the speech normaliser to the ports', async () => {
    const t = setup()
    const session = await composeCall({ sessionId: 's', voice: t.voice, sink: new FakeSink(t.clock), deps: t.deps })
    await session.start()
    expect(session.phase).toBe('listening')
    expect(typeof t.created[0].toSpeech).toBe('function')
    await session.hangUp()
  })

  it('falls back to the energy detector when Silero is unavailable', async () => {
    const t = setup()
    t.deps.createSileroVad = async () => {
      throw new Error('no addon')
    }
    await composeCall({ sessionId: 's', voice: t.voice, sink: new FakeSink(t.clock), deps: t.deps })
    expect(t.created[0].vad?.sampleRate).toBeGreaterThan(0)
    expect(t.logs.join()).toContain('energy')
  })

  it('downloads Smart Turn in the background when it is on but missing', async () => {
    const t = setup({ smartTurn: true }, false)
    await composeCall({ sessionId: 's', voice: t.voice, sink: new FakeSink(t.clock), deps: t.deps })
    expect(t.downloads).toHaveLength(1)
  })

  it('does not download when the model is installed, nor when the option is off', async () => {
    const on = setup({ smartTurn: true }, true)
    await composeCall({ sessionId: 's', voice: on.voice, sink: new FakeSink(on.clock), deps: on.deps })
    const off = setup({ smartTurn: false }, false)
    await composeCall({ sessionId: 's', voice: off.voice, sink: new FakeSink(off.clock), deps: off.deps })
    expect(on.downloads.length + off.downloads.length).toBe(0)
  })
})
