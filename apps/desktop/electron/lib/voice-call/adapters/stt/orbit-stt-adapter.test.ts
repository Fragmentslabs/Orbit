import { describe, expect, it, vi } from 'vitest'
import type { PcmChunk } from '@orbit/voice-call'
import { describeSpeechToTextConformance, silence, toChunks, voicedTone } from '../testing/conformance'
import type { SttGateway, SttPreferences, SttStartRequest } from './gateway'
import { ORBIT_STT_SAMPLE_RATE, OrbitSttAdapter } from './orbit-stt-adapter'

const PREFERENCES: SttPreferences = { engine: 'parakeet', modelId: null, language: 'auto' }

/** A fake engine: counts the audio it receives and "recognises" a fixed text when there is any. */
class FakeGateway implements SttGateway {
  started: SttStartRequest[] = []
  pushed: Buffer[] = []
  cancelled: string[] = []
  stopped: string[] = []
  private onPartial: (text: string) => void = () => {}
  constructor(private readonly text = 'hello world') {}

  async start(request: SttStartRequest, onPartial: (text: string) => void) {
    this.started.push(request)
    this.onPartial = onPartial
    return { id: `s${this.started.length}` }
  }
  push(_id: string, pcm: Buffer) {
    this.pushed.push(pcm)
    this.onPartial(`partial ${this.pushed.length}`)
  }
  async stop(id: string) {
    this.stopped.push(id)
    return { text: this.pushed.length > 0 ? `  ${this.text} ` : '' }
  }
  async cancel(id: string) {
    this.cancelled.push(id)
  }
}

const adapterOf = (gateway: SttGateway, preferences = PREFERENCES) =>
  new OrbitSttAdapter({ gateway, preferences: () => preferences })

const speechChunks = (): PcmChunk[] => toChunks(voicedTone(300, ORBIT_STT_SAMPLE_RATE), ORBIT_STT_SAMPLE_RATE, 480)

describeSpeechToTextConformance('OrbitSttAdapter (fake engine)', () => adapterOf(new FakeGateway()), {
  speech: { chunks: speechChunks(), expectedText: 'hello world' },
})

describe('OrbitSttAdapter', () => {
  it('uses 16 kHz and the user preferences, with the call language taking precedence', async () => {
    const gateway = new FakeGateway()
    const adapter = adapterOf(gateway, { engine: 'whisper', modelId: 'm', language: 'pt', threads: 4 })
    await adapter.open()
    await adapter.open({ language: 'en', vocabulary: ['Orbit'] })
    expect(gateway.started[0]).toMatchObject({ engine: 'whisper', modelId: 'm', language: 'pt', sampleRate: 16000, threads: 4 })
    expect(gateway.started[1].language).toBe('en')
  })

  it('sends the samples as little-endian PCM16 bytes, copied', async () => {
    const gateway = new FakeGateway()
    const session = await adapterOf(gateway).open()
    const samples = new Int16Array([1, -2, 3])
    session.push({ samples, sampleRate: 16000, timestampMs: 0 })
    samples[0] = 99
    expect([...new Int16Array(gateway.pushed[0].buffer.slice(gateway.pushed[0].byteOffset, gateway.pushed[0].byteOffset + 6))]).toEqual([1, -2, 3])
  })

  it('rejects audio at another sample rate', async () => {
    const session = await adapterOf(new FakeGateway()).open()
    expect(() => session.push({ samples: new Int16Array(10), sampleRate: 48000, timestampMs: 0 })).toThrow(RangeError)
  })

  it('does not start the engine transcription when nothing was pushed', async () => {
    const gateway = new FakeGateway()
    const session = await adapterOf(gateway).open()
    session.push({ samples: silence(0, 16000), sampleRate: 16000, timestampMs: 0 })
    expect((await session.finish()).text).toBe('')
    expect(gateway.stopped).toEqual([])
    expect(gateway.cancelled).toEqual(['s1'])
  })

  it('trims the final text, finishes once and forwards partials to every listener', async () => {
    const gateway = new FakeGateway()
    const session = await adapterOf(gateway).open()
    const a = vi.fn()
    const b = vi.fn()
    session.onPartial(a)
    session.onPartial(b)()
    session.push(speechChunks()[0])
    const [first, second] = await Promise.all([session.finish(), session.finish()])
    expect(first.text).toBe('hello world')
    expect(second).toBe(first)
    expect(a).toHaveBeenCalledWith('partial 1')
    expect(b).not.toHaveBeenCalled()
    expect(gateway.stopped).toHaveLength(1)
  })

  it('cancel releases the engine session once and swallows its failure', async () => {
    const gateway = new FakeGateway()
    gateway.cancel = vi.fn().mockRejectedValue(new Error('boom'))
    const session = await adapterOf(gateway).open()
    session.cancel()
    session.cancel()
    expect(gateway.cancel).toHaveBeenCalledTimes(1)
    await new Promise((r) => setTimeout(r, 0))
  })

  it('survives a throwing partial listener', async () => {
    const session = await adapterOf(new FakeGateway()).open()
    session.onPartial(() => {
      throw new Error('listener bug')
    })
    expect(() => session.push(speechChunks()[0])).not.toThrow()
  })
})
