import { describe, expect, it } from 'vitest'
import { CollectingEvents, FakeGenerator, MemoryCatalog, MemoryLibrary, MemoryModelStore, makePng } from '../adapters/fake/fakes'
import { nodeCodec } from '../adapters/node/codec'
import { encodeMaskPng } from '../adapters/node/png-codec'
import { generatorSpec } from '../contract/fixtures'
import type { PromptWriterPort } from '../ports/prompt-writer'
import { EngineRegistry } from './engine-registry'
import { ImageService } from './image-service'
import { cleanPrompt, leaningFor, systemPromptFor, temperatureFor } from './prompt-assistant'

function writerReturning(text: string, vision = true) {
  const calls: Array<Parameters<PromptWriterPort['write']>[0]> = []
  const writer: PromptWriterPort = {
    vision,
    async write(input) {
      calls.push(input)
      if (text === 'THROW') throw new Error('provider said no')
      return text
    },
  }
  return { writer, calls }
}

async function setup(promptStyle: 'natural' | 'keywords' = 'natural', editMode: 'instruct' | 'img2img' = 'instruct') {
  const spec = generatorSpec({ id: 'm' })
  spec.generator!.promptStyle = promptStyle
  spec.generator!.edit = { mode: editMode, references: 2 }
  const service = new ImageService({
    catalog: new MemoryCatalog([spec]),
    store: new MemoryModelStore(),
    library: new MemoryLibrary(),
    events: new CollectingEvents(),
    engines: new EngineRegistry().registerGenerator(new FakeGenerator()),
    codec: nodeCodec,
    totalMemGb: () => 16,
  })
  const picture = await service.importImage({ png: Buffer.from(makePng(32, 32)).toString('base64') })
  return { service, spec, picture }
}

const request = { imageModelId: 'm', writer: { providerId: 'p', modelId: 'x' } } as const

describe('prompt assistant', () => {
  it('writes a prompt for a generation with the rules of the model style', async () => {
    const { service } = await setup('keywords')
    const { writer, calls } = writerReturning('a red fox, snow, sharp focus')
    const result = await service.improvePrompt({ ...request, mode: 'generate', text: 'uma raposa na neve', style: 'watercolor' }, writer)
    expect(result).toEqual({ ok: true, prompt: 'a red fox, snow, sharp focus', usedVision: false })
    expect(calls[0].system).toMatch(/comma-separated/)
    expect(calls[0].user).toContain('uma raposa na neve')
    expect(calls[0].user).toContain('watercolor')
  })

  it('shows the picture, with the selection tinted, to a model that can see', async () => {
    const { service, picture } = await setup()
    const { writer, calls } = writerReturning('Make the scarf red.')
    const mask = Buffer.from(encodeMaskPng({ width: 4, height: 4, data: new Uint8Array(16).fill(255) })).toString('base64')
    const result = await service.improvePrompt({ ...request, mode: 'edit', text: 'cachecol vermelho', imageId: picture.id, mask }, writer)
    expect(result).toMatchObject({ ok: true, usedVision: true })
    expect(calls[0].images).toHaveLength(1)
    expect(calls[0].images[0]).toMatch(/^data:image\/png;base64,/)
    expect(calls[0].user).toMatch(/tinted red/)
    expect(calls[0].system).toMatch(/imperative/)
  })

  it('sends text only to a model that cannot see', async () => {
    const { service, picture } = await setup()
    const { writer, calls } = writerReturning('Make it blue.', false)
    const result = await service.improvePrompt({ ...request, mode: 'edit', text: 'azul', imageId: picture.id }, writer)
    expect(result).toMatchObject({ ok: true, usedVision: false })
    expect(calls[0].images).toEqual([])
  })

  it('asks img2img models for a full description of the result', async () => {
    const { spec } = await setup('keywords', 'img2img')
    expect(systemPromptFor(spec, { mode: 'edit' })).toMatch(/WHOLE picture/)
  })

  it('expanding needs no text', async () => {
    const { service } = await setup()
    const { writer } = writerReturning('More forest on both sides.')
    expect(await service.improvePrompt({ ...request, mode: 'expand', text: '' }, writer)).toMatchObject({ ok: true })
  })

  it('answers instead of throwing when the writer fails or the request is empty', async () => {
    const { service } = await setup()
    expect(await service.improvePrompt({ ...request, mode: 'generate', text: 'x' }, writerReturning('THROW').writer)).toEqual({
      ok: false,
      message: 'provider said no',
    })
    expect(await service.improvePrompt({ ...request, mode: 'generate', text: '  ' }, writerReturning('x').writer)).toMatchObject({ ok: false })
    expect(await service.improvePrompt({ ...request, mode: 'generate', text: 'x' }, writerReturning('  ').writer)).toMatchObject({ ok: false })
  })

  it('writes each picture of a batch in its own turn, leaning a different way and with more freedom', async () => {
    const { service } = await setup()
    const { writer, calls } = writerReturning('A fox.')
    const base = { ...request, mode: 'generate' as const, text: 'a fox' }
    await service.improvePrompt({ ...base, variation: { index: 0, total: 3 } }, writer)
    await service.improvePrompt({ ...base, variation: { index: 1, total: 3 } }, writer)
    expect(calls[0].user).toContain(leaningFor(0))
    expect(calls[1].user).toContain(leaningFor(1))
    expect(leaningFor(0)).not.toBe(leaningFor(1))
    expect(calls[0].temperature).toBeGreaterThan(0.8)
    // Nothing from one turn reaches the next: each call carries only its own words.
    expect(calls[1].user).not.toContain(leaningFor(0))
  })

  it('does not push variation on a single picture or on an edit', async () => {
    const { service } = await setup()
    const { writer, calls } = writerReturning('A fox.')
    await service.improvePrompt({ ...request, mode: 'generate', text: 'a fox', variation: { index: 0, total: 1 } }, writer)
    await service.improvePrompt({ ...request, mode: 'edit', text: 'make it red', variation: { index: 0, total: 3 } }, writer)
    expect(calls[0].user).not.toMatch(/distinct in composition/)
    expect(calls[1].user).not.toMatch(/distinct in composition/)
    expect(temperatureFor({ mode: 'generate' })).toBeLessThan(0.7)
  })

  it('strips the wrappers chat models add', () => {
    expect(cleanPrompt('Prompt: "a cat"')).toBe('a cat')
    expect(cleanPrompt('```\na cat\n```')).toBe('a cat')
  })
})
