import { describe, expect, it } from 'vitest'
import type { ImageModelSpec } from '@shared/image-gen'
import { CollectingEvents, FakeGenerator, MemoryCatalog, MemoryLibrary, MemoryModelStore, makePng } from '../adapters/fake/fakes'
import { nodeCodec } from '../adapters/node/codec'
import { encodeMaskPng } from '../adapters/node/png-codec'
import { generatorSpec } from '../contract/fixtures'
import { EngineRegistry } from './engine-registry'
import { ImageService } from './image-service'

function spec(mode: 'instruct' | 'img2img' | undefined, overrides: Partial<ImageModelSpec> = {}) {
  const base = generatorSpec({ id: 'editor', ...overrides })
  if (mode) base.generator!.edit = { mode, references: 2 }
  base.generator!.sizeMultiple = 16
  base.generator!.nativeSize = 64
  base.generator!.maxSize = 128
  return base
}

async function setup(model: ImageModelSpec) {
  const generator = new FakeGenerator()
  const library = new MemoryLibrary()
  const store = new MemoryModelStore()
  const events = new CollectingEvents()
  let n = 0
  const service = new ImageService({
    catalog: new MemoryCatalog([model]),
    store,
    library,
    events,
    engines: new EngineRegistry().registerGenerator(generator),
    codec: nodeCodec,
    totalMemGb: () => 16,
    newId: () => `id-${++n}`,
    random: () => 0,
  })
  store.install(model.id)
  const original = await service.importImage({ png: Buffer.from(makePng(64, 32, [200, 0, 0])).toString('base64') })
  const run = async (request: Parameters<ImageService['generate']>[0]) => {
    const { jobId } = await service.generate(request)
    for (let i = 0; i < 200 && !events.stagesOf(jobId).includes('done'); i++) {
      if (events.stagesOf(jobId).includes('error')) throw new Error(events.jobEvents.find((e) => e.stage === 'error')?.error)
      await new Promise((r) => setTimeout(r, 5))
    }
    const record = events.jobEvents.find((e) => e.jobId === jobId && e.stage === 'done')!.record!
    return { record, png: nodeCodec.decode(await library.read(record.id)) }
  }
  return { service, generator, library, original, run }
}

const maskOf = (width: number, height: number, on: (x: number, y: number) => boolean) => {
  const data = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * width + x] = on(x, y) ? 255 : 0
  return Buffer.from(encodeMaskPng({ width, height, data })).toString('base64')
}

describe('importing', () => {
  it('keeps a picture the person brought, with its size', async () => {
    const { original, library } = await setup(spec('instruct'))
    expect(original).toMatchObject({ origin: 'imported', width: 64, height: 32 })
    expect(await library.get(original.id)).toBeDefined()
  })
})

describe('instruct editing', () => {
  it('sends the picture as the first reference and links the result to it', async () => {
    const { original, generator, run } = await setup(spec('instruct'))
    const { record } = await run({ modelId: 'editor', prompt: 'make it blue', edit: { imageId: original.id } })
    const input = generator.calls.at(-1)!
    expect(input.edit?.references).toHaveLength(1)
    expect(input.edit?.init).toBeUndefined()
    expect(record).toMatchObject({ origin: 'edited', parentId: original.id })
    expect(input.generation).toMatchObject({ width: 64, height: 32 }) // the picture's own proportion
  })

  it('remembers the pictures and the strength an edit was made with, so it can be recreated', async () => {
    const { original, service, run } = await setup(spec('instruct'))
    const other = await service.importImage({ png: Buffer.from(makePng(32, 32)).toString('base64') })
    const { record } = await run({ modelId: 'editor', prompt: 'x', edit: { imageId: original.id, referenceIds: [other.id], strength: 0.6 } })
    expect(record).toMatchObject({ parentId: original.id, referenceIds: [other.id], strength: 0.6 })
    const plain = await run({ modelId: 'editor', prompt: 'y', edit: { imageId: original.id } })
    expect(plain.record.referenceIds).toBeUndefined()
  })

  it('takes more references up to what the model accepts', async () => {
    const { original, service, generator, run } = await setup(spec('instruct'))
    const other = await service.importImage({ png: Buffer.from(makePng(32, 32)).toString('base64') })
    await run({ modelId: 'editor', prompt: 'x', edit: { imageId: original.id, referenceIds: [other.id] } })
    expect(generator.calls.at(-1)!.edit?.references).toHaveLength(2)
    await expect(
      service.generate({ modelId: 'editor', prompt: 'x', edit: { imageId: original.id, referenceIds: [other.id, other.id] } }),
    ).rejects.toMatchObject({ code: 'invalid-request' })
  })

  it('keeps the original outside the selection even though the model ignores masks', async () => {
    const { original, run } = await setup(spec('instruct'))
    const mask = maskOf(16, 8, (x) => x >= 8) // right half of the picture
    const { png } = await run({ modelId: 'editor', prompt: 'grey it', edit: { imageId: original.id, mask } })
    const px = (x: number, y: number) => Array.from(png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3))
    expect(px(2, 16)).toEqual([200, 0, 0]) // left: untouched
    expect(px(60, 16)).toEqual([128, 128, 128]) // right: edited (the fake paints grey)
  })

  it('refuses an empty selection', async () => {
    const { original, service } = await setup(spec('instruct'))
    const empty = maskOf(8, 8, () => false)
    await expect(service.generate({ modelId: 'editor', prompt: 'x', edit: { imageId: original.id, mask: empty } })).rejects.toMatchObject({
      code: 'invalid-request',
    })
  })
})

describe('expanding the canvas', () => {
  it('grows the picture, asks for the new area and keeps the original in the middle', async () => {
    const { original, generator, run } = await setup(spec('instruct'))
    const { png, record } = await run({
      modelId: 'editor',
      prompt: '',
      edit: { imageId: original.id, expand: { top: 0, right: 64, bottom: 0, left: 0 } },
    })
    expect(generator.calls.at(-1)!.generation.prompt).toMatch(/Extend the picture/)
    expect(record).toMatchObject({ width: 128, height: 32 })
    expect(Array.from(png.data.subarray((16 * 128 + 10) * 4, (16 * 128 + 10) * 4 + 3))).toEqual([200, 0, 0])
    expect(Array.from(png.data.subarray((16 * 128 + 120) * 4, (16 * 128 + 120) * 4 + 3))).toEqual([128, 128, 128])
  })

  it('refuses a negative or fractional pad', async () => {
    const { original, service } = await setup(spec('instruct'))
    await expect(
      service.generate({ modelId: 'editor', prompt: 'x', edit: { imageId: original.id, expand: { top: -1, right: 0, bottom: 0, left: 0 } } }),
    ).rejects.toMatchObject({ code: 'invalid-request' })
  })
})

describe('img2img editing', () => {
  it('sends the picture as init with a strength and the mask as one channel', async () => {
    const { original, generator, run } = await setup(spec('img2img'))
    await run({ modelId: 'editor', prompt: 'x', edit: { imageId: original.id, mask: maskOf(16, 8, () => true), strength: 0.5 } })
    const input = generator.calls.at(-1)!.edit!
    expect(input.references).toHaveLength(0)
    expect(input.init).toBeDefined()
    expect(input.strength).toBe(0.5)
    expect(input.mask?.[25]).toBe(0) // grayscale PNG
  })
})

describe('models that cannot edit', () => {
  it('says so instead of guessing', async () => {
    const { original, service } = await setup(spec(undefined))
    await expect(service.generate({ modelId: 'editor', prompt: 'x', edit: { imageId: original.id } })).rejects.toMatchObject({
      code: 'invalid-request',
      message: expect.stringMatching(/cannot edit/),
    })
  })
})
