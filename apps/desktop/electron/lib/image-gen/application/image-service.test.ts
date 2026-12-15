import { beforeEach, describe, expect, it } from 'vitest'
import { CollectingEvents, FakeGenerator, FakeUpscaler, MemoryCatalog, MemoryLibrary, MemoryModelStore } from '../adapters/fake/fakes'
import { nodeCodec } from '../adapters/node/codec'
import { generatorSpec, upscalerSpec } from '../contract/fixtures'
import { EngineRegistry } from './engine-registry'
import { ImageService } from './image-service'

async function until(predicate: () => boolean, label = 'condition'): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`timed out waiting for ${label}`)
}

function setup(options: { stepMs?: number; failWith?: string } = {}) {
  const gen = generatorSpec()
  const up = upscalerSpec()
  const generator = new FakeGenerator({ stepMs: options.stepMs ?? 0, failWith: options.failWith })
  const upscaler = new FakeUpscaler()
  const store = new MemoryModelStore()
  const library = new MemoryLibrary()
  const events = new CollectingEvents()
  let id = 0
  let clock = 1_000
  const service = new ImageService({
    catalog: new MemoryCatalog([gen, up]),
    store,
    library,
    events,
    engines: new EngineRegistry().registerGenerator(generator).registerUpscaler(upscaler),
    codec: nodeCodec,
    totalMemGb: () => 16,
    newId: () => `id-${++id}`,
    now: () => (clock += 10),
    random: () => 0,
  })
  return { service, store, library, events, generator, upscaler, gen, up }
}

describe('models and downloads', () => {
  it('lists the catalog with state, size and how well each model fits the machine', async () => {
    const { service, gen } = setup()
    const [first] = await service.models()
    expect(first).toMatchObject({ state: 'not-installed', totalBytes: 4_000_000, fit: 'comfortable' })
    expect(first.spec.id).toBe(gen.id)
  })

  it('downloads a model, announces the progress and ends installed', async () => {
    const { service, events } = setup()
    expect(await service.startDownload('test-gen')).toEqual({ started: true })
    await until(() => events.downloadEvents.some((e) => e.done), 'download end')
    const last = events.downloadEvents.at(-1)!
    expect(last).toMatchObject({ modelId: 'test-gen', done: true, receivedBytes: 4_000_000, totalBytes: 4_000_000 })
    expect(last.error).toBeUndefined()
    const info = (await service.models()).find((m) => m.spec.id === 'test-gen')!
    expect(info.state).toBe('installed')
  })

  it('does not start a second download of the same model', async () => {
    const { service, store } = setup()
    store.downloadMs = 50
    expect(await service.startDownload('test-gen')).toEqual({ started: true })
    expect(await service.startDownload('test-gen')).toEqual({ started: false })
    expect((await service.models()).find((m) => m.spec.id === 'test-gen')!.state).toBe('downloading')
  })

  it('reports a failed download and keeps the reason on the model', async () => {
    const { service, store, events } = setup()
    store.failDownloadWith = 'origin answered 503'
    await service.startDownload('test-gen')
    await until(() => events.downloadEvents.some((e) => e.done), 'download end')
    expect(events.downloadEvents.at(-1)).toMatchObject({ done: true, error: 'origin answered 503' })
    const info = (await service.models()).find((m) => m.spec.id === 'test-gen')!
    expect(info).toMatchObject({ state: 'not-installed', error: 'origin answered 503' })
  })

  it('closes the bar without an error when the download is cancelled', async () => {
    const { service, store, events } = setup()
    store.downloadMs = 500
    await service.startDownload('test-gen')
    service.cancelDownload('test-gen')
    await until(() => events.downloadEvents.some((e) => e.done), 'download end')
    expect(events.downloadEvents.at(-1)!.error).toBeUndefined()
    expect((await service.models())[0].state).toBe('not-installed')
  })

  it('removes a model and gives the memory back first', async () => {
    const { service, store, generator } = setup()
    store.install('test-gen')
    await service.removeModel('test-gen')
    expect(store.removed).toEqual(['test-gen'])
    expect(generator.released).toBe(1)
  })

  it('refuses an id that is not in the catalog', async () => {
    const { service } = setup()
    await expect(service.startDownload('nope')).rejects.toMatchObject({ code: 'unknown-model' })
  })
})

describe('generate', () => {
  let ctx: ReturnType<typeof setup>
  beforeEach(() => {
    ctx = setup()
    ctx.store.install('test-gen')
    ctx.store.install('test-up')
  })

  it('runs the job and stores the image with everything needed to reproduce it', async () => {
    const { service, events, library, generator } = ctx
    const { jobId } = await service.generate({ modelId: 'test-gen', prompt: 'a cat', width: 128, height: 192, steps: 2 })
    await until(() => events.stagesOf(jobId).includes('done'), 'job end')

    expect(events.stagesOf(jobId)).toEqual(['queued', 'loading', 'loading', 'sampling', 'sampling', 'decoding', 'done'])
    const done = events.jobEvents.find((e) => e.stage === 'done')!
    expect(done.record).toMatchObject({
      origin: 'generated',
      prompt: 'a cat',
      modelId: 'test-gen',
      width: 128,
      height: 192,
      steps: 2,
      guidance: 1,
      seed: 0,
      file: `${done.record!.id}.png`,
    })
    expect(await library.get(done.record!.id)).toEqual(done.record)
    expect(generator.calls[0].paths.checkpoint).toContain('model.gguf')
  })

  it('fails right away, with a clear error, for a model that is not installed', async () => {
    const { service, store } = ctx
    await store.remove(generatorSpec())
    await expect(service.generate({ modelId: 'test-gen', prompt: 'a cat' })).rejects.toMatchObject({ code: 'model-not-installed' })
  })

  it('refuses invalid requests before queueing anything', async () => {
    const { service, events } = ctx
    await expect(service.generate({ modelId: 'test-gen', prompt: '' })).rejects.toMatchObject({ code: 'invalid-request' })
    await expect(service.generate({ modelId: 'test-up', prompt: 'x' })).rejects.toMatchObject({ code: 'invalid-request' })
    await expect(service.generate({ modelId: 'nope', prompt: 'x' })).rejects.toMatchObject({ code: 'unknown-model' })
    expect(events.jobEvents).toEqual([])
  })

  it('reports an engine failure as an error event', async () => {
    const failing = setup({ failWith: 'out of memory' })
    failing.store.install('test-gen')
    const { jobId } = await failing.service.generate({ modelId: 'test-gen', prompt: 'a cat', steps: 1 })
    await until(() => failing.events.stagesOf(jobId).includes('error'), 'error')
    expect(failing.events.jobEvents.find((e) => e.stage === 'error')).toMatchObject({ error: 'out of memory' })
    expect(await failing.service.history()).toEqual([])
  })

  it('runs one job at a time, in order', async () => {
    const slow = setup({ stepMs: 5 })
    slow.store.install('test-gen')
    const a = await slow.service.generate({ modelId: 'test-gen', prompt: 'one', steps: 3 })
    const b = await slow.service.generate({ modelId: 'test-gen', prompt: 'two', steps: 3 })
    await until(() => slow.events.stagesOf(b.jobId).includes('done'), 'second job')
    expect(slow.generator.maxActive).toBe(1)
    const order = slow.events.jobEvents.filter((e) => e.stage === 'done').map((e) => e.jobId)
    expect(order).toEqual([a.jobId, b.jobId])
  })

  it('cancels a running job', async () => {
    const slow = setup({ stepMs: 20 })
    slow.store.install('test-gen')
    const { jobId } = await slow.service.generate({ modelId: 'test-gen', prompt: 'a cat', steps: 50 })
    await until(() => slow.events.stagesOf(jobId).includes('sampling'), 'sampling')
    expect(slow.service.cancel(jobId)).toBe(true)
    await until(() => slow.events.stagesOf(jobId).includes('cancelled'), 'cancelled')
    expect(slow.events.stagesOf(jobId)).not.toContain('done')
    expect(slow.service.cancel(jobId)).toBe(false)
  })

  it('waits for the picture when asked to (the chat tools)', async () => {
    const ctx = setup()
    ctx.store.install('test-gen')
    const record = await ctx.service.generateAndWait({ modelId: 'test-gen', prompt: 'a cat' })
    expect(record).toMatchObject({ origin: 'generated', prompt: 'a cat' })
    expect((await ctx.service.history()).map((r) => r.id)).toContain(record.id)
    // The Images page hears about it like any other job.
    expect(ctx.events.jobEvents.some((e) => e.stage === 'done' && e.record?.id === record.id)).toBe(true)
  })

  it('rejects the wait with the reason when the engine fails, and when it is aborted', async () => {
    const failing = setup({ failWith: 'out of memory' })
    failing.store.install('test-gen')
    await expect(failing.service.generateAndWait({ modelId: 'test-gen', prompt: 'a cat' })).rejects.toThrow(/out of memory/)

    const slow = setup({ stepMs: 20 })
    slow.store.install('test-gen')
    const controller = new AbortController()
    const waiting = slow.service.generateAndWait({ modelId: 'test-gen', prompt: 'a cat', steps: 50 }, controller.signal)
    await until(() => slow.events.jobEvents.some((e) => e.stage === 'sampling'), 'sampling')
    controller.abort()
    await expect(waiting).rejects.toMatchObject({ code: 'cancelled' })
  })

  it('cancels a waiting job before it ever starts', async () => {
    const slow = setup({ stepMs: 10 })
    slow.store.install('test-gen')
    const first = await slow.service.generate({ modelId: 'test-gen', prompt: 'one', steps: 3 })
    const second = await slow.service.generate({ modelId: 'test-gen', prompt: 'two', steps: 3 })
    expect(slow.service.cancel(second.jobId)).toBe(true)
    await until(() => slow.events.stagesOf(second.jobId).includes('cancelled'), 'second cancelled')
    await until(() => slow.events.stagesOf(first.jobId).includes('done'), 'first done')
    expect(slow.generator.calls).toHaveLength(1)
  })

  it('lists the history newest first and handles favourites and deletion', async () => {
    const { service, events } = ctx
    const a = await service.generate({ modelId: 'test-gen', prompt: 'one', steps: 1 })
    await until(() => events.stagesOf(a.jobId).includes('done'))
    const b = await service.generate({ modelId: 'test-gen', prompt: 'two', steps: 1 })
    await until(() => events.stagesOf(b.jobId).includes('done'))
    const history = await service.history()
    expect(history.map((r) => r.prompt)).toEqual(['two', 'one'])
    expect((await service.setFavorite(history[0].id, true))?.favorite).toBe(true)
    await service.deleteImage(history[1].id)
    expect(await service.history()).toHaveLength(1)
    await expect(service.image(history[1].id)).rejects.toMatchObject({ code: 'not-found' })
  })
})

describe('upscale', () => {
  it('enlarges an image of the library and keeps the link to the original', async () => {
    const { service, store, events, upscaler } = setup()
    store.install('test-gen')
    store.install('test-up')
    const gen = await service.generate({ modelId: 'test-gen', prompt: 'a fox', width: 128, height: 64, steps: 1 })
    await until(() => events.stagesOf(gen.jobId).includes('done'))
    const parent = events.jobEvents.find((e) => e.stage === 'done')!.record!

    const up = await service.upscale({ modelId: 'test-up', imageId: parent.id })
    await until(() => events.stagesOf(up.jobId).includes('done'), 'upscale end')
    const record = events.jobEvents.find((e) => e.jobId === up.jobId && e.stage === 'done')!.record!
    expect(record).toMatchObject({ origin: 'upscaled', parentId: parent.id, prompt: 'a fox', width: 512, height: 256, modelId: 'test-up' })
    expect(upscaler.calls).toHaveLength(1)
  })

  it('refuses an image that does not exist and a model that is not an upscaler', async () => {
    const { service, store } = setup()
    store.install('test-gen')
    store.install('test-up')
    await expect(service.upscale({ modelId: 'test-up', imageId: 'missing' })).rejects.toMatchObject({ code: 'not-found' })
    await expect(service.upscale({ modelId: 'test-gen', imageId: 'x' })).rejects.toMatchObject({ code: 'invalid-request' })
  })
})

describe('engine selection (dependency inversion)', () => {
  it('runs each model on the adapter its `engine` field names, with no change in the service', async () => {
    const alpha = new FakeGenerator({ engine: 'alpha' })
    const beta = new FakeGenerator({ engine: 'beta' })
    const store = new MemoryModelStore()
    const specA = generatorSpec({ id: 'on-alpha', engine: 'alpha' })
    const specB = generatorSpec({ id: 'on-beta', engine: 'beta' })
    const events = new CollectingEvents()
    const service = new ImageService({
      catalog: new MemoryCatalog([specA, specB]),
      store,
      library: new MemoryLibrary(),
      events,
      engines: new EngineRegistry().registerGenerator(alpha).registerGenerator(beta),
      codec: nodeCodec,
    totalMemGb: () => 16,
    })
    store.install('on-alpha')
    store.install('on-beta')
    const a = await service.generate({ modelId: 'on-alpha', prompt: 'x', steps: 1 })
    const b = await service.generate({ modelId: 'on-beta', prompt: 'x', steps: 1 })
    await until(() => events.stagesOf(b.jobId).includes('done'))
    expect(alpha.calls).toHaveLength(1)
    expect(beta.calls).toHaveLength(1)
    expect(events.stagesOf(a.jobId)).toContain('done')
  })

  it('says so when no adapter runs the engine of a model', async () => {
    const store = new MemoryModelStore()
    const orphan = generatorSpec({ id: 'orphan', engine: 'nobody' })
    const service = new ImageService({
      catalog: new MemoryCatalog([orphan]),
      store,
      library: new MemoryLibrary(),
      events: new CollectingEvents(),
      engines: new EngineRegistry(),
      codec: nodeCodec,
    totalMemGb: () => 16,
    })
    store.install('orphan')
    await expect(service.generate({ modelId: 'orphan', prompt: 'x' })).rejects.toMatchObject({ code: 'engine-unavailable' })
  })
})
