import { describe, expect, it } from 'vitest'
import { createDesktopCallPorts } from './compose'
import { EnergyVad } from './vad'
import { failingTurn, FakeChatGateway } from './testing/fake-chat-gateway'

describe('createDesktopCallPorts', () => {
  it('returns every port but the sink, wired to the injected pieces', async () => {
    const chat = new FakeChatGateway(failingTurn)
    const ports = createDesktopCallPorts({
      sessionId: 's',
      chatGateway: chat,
      resolveContext: async () => ({ providerId: 'p', modelId: 'm', mode: 'chat' }),
      sttGateway: { start: async () => ({ id: '1' }), push: () => {}, stop: async () => ({ text: '' }), cancel: async () => {} },
      sttPreferences: () => ({ engine: 'parakeet', modelId: null, language: 'auto' }),
      synthesisSource: async function* () {},
    })
    expect(Object.keys(ports).sort()).toEqual(['agent', 'stt', 'tts', 'vad'])
    expect(ports.stt.sampleRate).toBe(16000)
    expect(ports.vad).toBeInstanceOf(EnergyVad)
    await expect((async () => { for await (const _e of ports.agent.ask({ text: 'x', signal: new AbortController().signal })); })()).rejects.toThrow('provider exploded')
    expect(chat.sent[0].options.voiceCall).toBe(true)
  })
})
