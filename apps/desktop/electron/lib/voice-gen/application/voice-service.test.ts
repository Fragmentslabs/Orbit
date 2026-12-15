import { describe, expect, it } from 'vitest'
import { encodeWav, tone } from '../domain/wav'
import { BUILTIN_SPEECH_MODELS } from '../catalog/builtin-models'
import {
  FakeSpeechEngine,
  InMemoryLicenses,
  InMemorySpeechLibrary,
  InMemorySpeechStore,
  InMemoryVoiceLibrary,
  PassthroughConverter,
  RecordingEvents,
  StaticSpeechCatalog,
} from '../adapters/fake/fakes'
import { SpeechEngineRegistry } from './engine-registry'
import { VoiceService } from './voice-service'

const [audio8, omni] = BUILTIN_SPEECH_MODELS

function setup(options: { engine?: ConstructorParameters<typeof FakeSpeechEngine>[0]; totalMemGb?: number } = {}) {
  const engine = new FakeSpeechEngine(options.engine)
  const store = new InMemorySpeechStore()
  const events = new RecordingEvents()
  const licenses = new InMemoryLicenses()
  const voices = new InMemoryVoiceLibrary()
  const loads: string[] = []
  let n = 0
  const service = new VoiceService({
    catalog: new StaticSpeechCatalog(BUILTIN_SPEECH_MODELS),
    store,
    voices,
    history: new InMemorySpeechLibrary(),
    events,
    engines: new SpeechEngineRegistry().register(engine),
    converter: new PassthroughConverter(),
    licenses,
    totalMemGb: () => options.totalMemGb ?? 16,
    beforeLoad: (model) => void loads.push(model.id),
    now: () => 1000 + n,
    newId: () => `id${++n}`,
    random: () => 0.25,
  })
  return { service, engine, store, events, licenses, voices, loads }
}

const consent = { basis: 'self' as const, statement: 'This is my own voice.', accepted: true }
const clip = (seconds: number) => Buffer.from(encodeWav(tone(seconds * 1000, 24000), 24000)).toString('base64')
const cloneRequest = (over: Partial<Parameters<VoiceService['cloneVoice']>[0]> = {}) => ({
  name: 'Ana',
  audioBase64: clip(5),
  extension: 'wav',
  transcript: 'Hello there, this is a sample.',
  consent,
  ...over,
})

describe('VoiceService models', () => {
  it('lists the catalog with state, size, fit and whether a licence is pending', async () => {
    const { service } = setup()
    const models = await service.models()
    const a = models.find((m) => m.spec.id === audio8.id)!
    const o = models.find((m) => m.spec.id === omni.id)!
    expect(a).toMatchObject({ state: 'not-installed', totalBytes: 1429460800, fit: 'comfortable', needsAcceptance: false })
    expect(o.needsAcceptance).toBe(true)
  })

  it('flags a model as too heavy for a small machine', async () => {
    const { service } = setup({ totalMemGb: 6 })
    expect((await service.models())[0].fit).toBe('too-heavy')
  })

  it('refuses to download a non-commercial model before its licence is accepted, then downloads it', async () => {
    const { service, store, events } = setup()
    await expect(service.startDownload(omni.id)).rejects.toMatchObject({ code: 'license-not-accepted' })
    expect(store.installed.has(omni.id)).toBe(false)

    await service.acceptLicense(omni.id)
    expect((await service.models())[1].needsAcceptance).toBe(false)
    expect(await service.startDownload(omni.id)).toEqual({ started: true })
    await vi_waitFor(() => events.downloads.some((d) => d.done))
    expect(store.installed.has(omni.id)).toBe(true)
    expect((await service.models())[1].state).toBe('installed')
  })

  it('downloads a commercial-safe model without asking', async () => {
    const { service, store, events } = setup()
    await service.startDownload(audio8.id)
    await vi_waitFor(() => events.downloads.some((d) => d.done))
    expect(store.installed.has(audio8.id)).toBe(true)
  })

  it('reports a failed download and a cancelled one differently', async () => {
    const failing = setup()
    failing.store.downloadError = 'boom'
    await failing.service.startDownload(audio8.id)
    await vi_waitFor(() => failing.events.downloads.some((d) => d.done))
    expect(failing.events.downloads.at(-1)?.error).toBe('boom')
    expect((await failing.service.models())[0].error).toBe('boom')

    const cancelled = setup()
    cancelled.store.gate = new Promise(() => undefined)
    await cancelled.service.startDownload(audio8.id)
    await cancelled.service.startDownload(audio8.id).then((r) => expect(r.started).toBe(false))
    cancelled.service.cancelDownload(audio8.id)
    await vi_waitFor(() => cancelled.events.downloads.some((d) => d.done))
    expect(cancelled.events.downloads.at(-1)?.error).toBeUndefined()
  })

  it('removing a model stops the engine first and deletes the files', async () => {
    const { service, store, engine } = setup()
    store.installed.add(audio8.id)
    await service.removeModel(audio8.id)
    expect(engine.releases).toBe(1)
    expect(store.removed).toEqual([audio8.id])
  })

  it('picks the model that spoke last, else the first installed', async () => {
    const { service, store } = setup()
    expect(await service.activeModel()).toBeNull()
    store.installed.add(audio8.id)
    store.installed.add(omni.id)
    expect((await service.activeModel())?.spec.id).toBe(audio8.id)
    await service.synthesizeAndWait({ modelId: omni.id, text: 'hi' })
    expect((await service.activeModel())?.spec.id).toBe(omni.id)
    expect((await service.activeModel(undefined, audio8.id))?.spec.id).toBe(audio8.id)
  })
})

describe('VoiceService cloning', () => {
  it('registers a voice with the declaration that came with it', async () => {
    const { service } = setup()
    const record = await service.cloneVoice(cloneRequest())
    expect(record).toMatchObject({ name: 'Ana', kind: 'cloned', transcript: 'Hello there, this is a sample.', referenceSeconds: 5 })
    expect(record.consent).toMatchObject({ basis: 'self', statement: 'This is my own voice.' })
    expect((await service.voices()).map((v) => v.name)).toEqual(['default', 'Ana'])
  })

  it('refuses without the declaration', async () => {
    const { service } = setup()
    await expect(service.cloneVoice(cloneRequest({ consent: { ...consent, accepted: false } }))).rejects.toMatchObject({ code: 'consent-required' })
    await expect(service.cloneVoice(cloneRequest({ consent: { ...consent, statement: '  ' } }))).rejects.toMatchObject({ code: 'consent-required' })
  })

  it('refuses a missing transcript, the reserved name, an empty or unreadable file', async () => {
    const { service } = setup()
    await expect(service.cloneVoice(cloneRequest({ transcript: ' ' }))).rejects.toMatchObject({ code: 'invalid-request' })
    await expect(service.cloneVoice(cloneRequest({ name: 'default' }))).rejects.toMatchObject({ code: 'invalid-request' })
    await expect(service.cloneVoice(cloneRequest({ audioBase64: '' }))).rejects.toMatchObject({ code: 'reference-invalid' })
    await expect(service.cloneVoice(cloneRequest({ extension: 'bad', audioBase64: Buffer.from('xx').toString('base64') }))).rejects.toMatchObject({ code: 'reference-invalid' })
  })

  it('refuses a recording longer than the models accept, and one too short', async () => {
    const { service } = setup()
    await expect(service.cloneVoice(cloneRequest({ audioBase64: clip(20) }))).rejects.toMatchObject({ code: 'reference-invalid', message: expect.stringMatching(/at most 15 s/) })
    await expect(service.cloneVoice(cloneRequest({ audioBase64: clip(0.3) }))).rejects.toMatchObject({ code: 'reference-invalid' })
  })

  it('deletes a voice, but not the default one or one that does not exist', async () => {
    const { service } = setup()
    await service.cloneVoice(cloneRequest())
    await service.deleteVoice('Ana')
    expect((await service.voices()).map((v) => v.name)).toEqual(['default'])
    await expect(service.deleteVoice('Ana')).rejects.toMatchObject({ code: 'not-found' })
    await expect(service.deleteVoice('default')).rejects.toMatchObject({ code: 'invalid-request' })
  })
})

describe('VoiceService synthesis', () => {
  it('synthesizes, keeps the recording and reports the stages of the job', async () => {
    const { service, store, events, engine, loads } = setup()
    store.installed.add(audio8.id)
    const record = await service.synthesizeAndWait({ text: 'Hello world', seed: 5 })
    expect(record).toMatchObject({ modelId: audio8.id, voice: 'default', text: 'Hello world', seed: 5, origin: 'lab', sampleRate: 44100 })
    expect(record.durationMs).toBeGreaterThan(0)
    expect(events.jobs.map((e) => e.stage)).toEqual(['queued', 'loading', 'loading', 'synthesizing', 'done'])
    expect(loads).toEqual([audio8.id])
    expect(engine.calls[0].synthesis.seed).toBe(5)
    expect((await service.history()).map((r) => r.id)).toEqual([record.id])
    expect((await service.audio(record.id)).byteLength).toBeGreaterThan(44)
  })

  it('uses the reference of a cloned voice', async () => {
    const { service, store, engine } = setup()
    store.installed.add(audio8.id)
    await service.cloneVoice(cloneRequest())
    await service.synthesizeAndWait({ text: 'In her voice', voice: 'Ana' })
    expect(engine.calls[0].reference).toEqual({ path: '/voices/Ana.wav', transcript: 'Hello there, this is a sample.' })
  })

  it('fails early, with a clear code, for a missing model, voice or bad request', async () => {
    const { service, store } = setup()
    await expect(service.synthesize({ text: 'hi' })).rejects.toMatchObject({ code: 'model-not-installed' })
    await expect(service.synthesize({ modelId: audio8.id, text: 'hi' })).rejects.toMatchObject({ code: 'model-not-installed' })
    await expect(service.synthesize({ modelId: 'nope', text: 'hi' })).rejects.toMatchObject({ code: 'unknown-model' })
    store.installed.add(audio8.id)
    await expect(service.synthesize({ text: 'hi', voice: 'Ghost' })).rejects.toMatchObject({ code: 'not-found' })
    await expect(service.synthesize({ text: '' })).rejects.toMatchObject({ code: 'invalid-request' })
  })

  it('reports an engine failure and a silent result as errors', async () => {
    const failing = setup({ engine: { failWith: 'kaput' } })
    failing.store.installed.add(audio8.id)
    await expect(failing.service.synthesizeAndWait({ text: 'hi' })).rejects.toMatchObject({ code: 'engine-failed', message: 'kaput' })
    expect(failing.events.jobs.at(-1)).toMatchObject({ stage: 'error', error: 'kaput' })

    const silent = setup({ engine: { silent: true } })
    silent.store.installed.add(audio8.id)
    await expect(silent.service.synthesizeAndWait({ text: 'hi' })).rejects.toMatchObject({ message: expect.stringMatching(/no audio/) })
  })

  it('runs one job at a time, in order, and can cancel one that waits', async () => {
    const { service, store, events } = setup({ engine: { stepMs: 20 } })
    store.installed.add(audio8.id)
    const first = await service.synthesize({ text: 'first' })
    const second = await service.synthesize({ text: 'second' })
    expect(service.cancel(second.jobId)).toBe(true)
    expect(service.cancel('unknown')).toBe(false)
    await vi_waitFor(() => events.jobs.some((e) => e.jobId === second.jobId && e.stage === 'cancelled'))
    await vi_waitFor(() => events.jobs.some((e) => e.jobId === first.jobId && e.stage === 'done'))
    expect(await service.history()).toHaveLength(1)
  })

  it('cancels a running job through the abort signal of the chat', async () => {
    const { service, store } = setup({ engine: { stepMs: 200 } })
    store.installed.add(audio8.id)
    const controller = new AbortController()
    const pending = service.synthesizeAndWait({ text: 'a long one', origin: 'chat' }, controller.signal)
    setTimeout(() => controller.abort(), 20)
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' })
    expect(await service.history()).toHaveLength(0)
  })

  it('manages favourites and deletion of recordings', async () => {
    const { service, store } = setup()
    store.installed.add(audio8.id)
    const record = await service.synthesizeAndWait({ text: 'keep me' })
    expect((await service.setFavorite(record.id, true))?.favorite).toBe(true)
    await service.deleteRecording(record.id)
    expect(await service.history()).toEqual([])
    await expect(service.audio(record.id)).rejects.toMatchObject({ code: 'not-found' })
  })

  it('reports whether the engine is running', async () => {
    const { service, store } = setup()
    store.installed.add(audio8.id)
    expect(service.status().running).toBe(false)
    await service.synthesizeAndWait({ text: 'warm up' })
    expect(service.status()).toEqual({ running: true, modelId: audio8.id })
    await service.releaseAll()
    expect(service.status().running).toBe(false)
  })
})

async function vi_waitFor(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now()
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for the condition')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
