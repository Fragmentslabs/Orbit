import { describe, expect, it } from 'vitest'
import { describeTextToSpeechConformance } from '../testing/conformance'
import { OrbitTtsAdapter } from './orbit-tts-adapter'
import type { SynthesisInput, SynthesisSource } from './source'

const pcmOf = (samples: number[]): Buffer => Buffer.from(new Int16Array(samples).buffer)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Two short chunks, then it ends. */
const quickSource: SynthesisSource = async function* () {
  yield { pcm: pcmOf(new Array<number>(2400).fill(100)), sampleRate: 24000 }
  yield { pcm: pcmOf(new Array<number>(2400).fill(-100)), sampleRate: 24000 }
}

/** Never ends by itself; honours the signal like the real engines do. */
const endlessSource: SynthesisSource = async function* (_input, signal) {
  while (!signal.aborted) {
    yield { pcm: pcmOf(new Array<number>(240).fill(5)), sampleRate: 24000 }
    await sleep(2)
  }
}

describeTextToSpeechConformance('OrbitTtsAdapter (fake source)', (scenario) =>
  new OrbitTtsAdapter({ source: scenario === 'quick' ? quickSource : endlessSource }),
)

describe('OrbitTtsAdapter', () => {
  it('passes the request fields to the source and leaves unset ones for the settings', async () => {
    let seen: SynthesisInput | null = null
    const adapter = new OrbitTtsAdapter({
      source: async function* (input) {
        seen = input
        yield { pcm: pcmOf([1, 2]), sampleRate: 24000 }
      },
    })
    for await (const _chunk of adapter.synthesize({ text: 'Hi', voice: 'M2', language: 'pt', speed: 1.3 }, new AbortController().signal));
    expect(seen).toEqual({ text: 'Hi', voice: 'M2', lang: 'pt', speed: 1.3 })
  })

  it('converts PCM16 bytes to samples and schedules chunks back to back', async () => {
    const adapter = new OrbitTtsAdapter({ source: quickSource })
    const chunks = []
    for await (const chunk of adapter.synthesize({ text: 'Hi' }, new AbortController().signal)) chunks.push(chunk)
    expect(chunks.map((c) => c.sampleRate)).toEqual([24000, 24000])
    expect(chunks[0].samples[0]).toBe(100)
    expect(chunks[1].samples[0]).toBe(-100)
    expect(chunks[0].timestampMs).toBe(0)
    expect(chunks[1].timestampMs).toBeCloseTo(100)
  })

  it('handles an odd byte count and a Buffer that starts at an odd offset', async () => {
    const backing = Buffer.concat([Buffer.from([0]), pcmOf([7, 8]), Buffer.from([9])])
    const adapter = new OrbitTtsAdapter({
      source: async function* () {
        yield { pcm: backing.subarray(1), sampleRate: 16000 }
      },
    })
    const chunks = []
    for await (const chunk of adapter.synthesize({ text: 'Hi' }, new AbortController().signal)) chunks.push(chunk)
    expect([...chunks[0].samples]).toEqual([7, 8])
  })

  it('ends at once on abort even if the source ignores the signal', async () => {
    const stuck: SynthesisSource = async function* () {
      yield { pcm: pcmOf([1, 2]), sampleRate: 24000 }
      await new Promise(() => {})
    }
    const controller = new AbortController()
    const adapter = new OrbitTtsAdapter({ source: stuck })
    const started = Date.now()
    for await (const _chunk of adapter.synthesize({ text: 'Hi' }, controller.signal)) setTimeout(() => controller.abort(), 20)
    expect(Date.now() - started).toBeLessThan(500)
  })

  it('rethrows a source failure that is not an abort, and skips blank text', async () => {
    const failing = new OrbitTtsAdapter({
      // A source that fails before producing anything (the generator form keeps the async-iterable shape).
      // eslint-disable-next-line require-yield
      source: async function* () {
        throw new Error('engine down')
      },
    })
    await expect((async () => { for await (const _c of failing.synthesize({ text: 'Hi' }, new AbortController().signal)); })()).rejects.toThrow('engine down')
    const blank = []
    for await (const chunk of failing.synthesize({ text: '  ' }, new AbortController().signal)) blank.push(chunk)
    expect(blank).toEqual([])
  })
})
