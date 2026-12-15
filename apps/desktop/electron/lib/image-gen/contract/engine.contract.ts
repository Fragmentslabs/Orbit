import type { ImageModelSpec } from '@shared/image-gen'
import { describe, expect, it } from 'vitest'
import { pngSize, resolveGeneration } from '../domain/generation'
import { makePng } from '../adapters/fake/fakes'
import type { EngineProgress, ImageGeneratorPort, ImageUpscalerPort, ModelFilePaths } from '../ports/engine'

/**
 * What ANY adapter of the engine ports has to do. Each adapter's test file calls these with its
 * own factory, so a new runtime is accepted only when it behaves like the others: it returns a
 * PNG, reports progress, stops when asked, and can be released and reused.
 *
 * A factory may return a `dispose` to clean what it started (servers, temporary folders).
 */

export interface GeneratorHarness {
  adapter: ImageGeneratorPort
  model: ImageModelSpec
  paths: ModelFilePaths
  dispose?: () => Promise<void> | void
}

export interface UpscalerHarness {
  adapter: ImageUpscalerPort
  model: ImageModelSpec
  paths: ModelFilePaths
  /** A PNG to enlarge, with its size. */
  source: { png: Uint8Array; width: number; height: number }
  dispose?: () => Promise<void> | void
}

export function describeGeneratorContract(name: string, create: () => Promise<GeneratorHarness> | GeneratorHarness): void {
  describe(`ImageGeneratorPort contract: ${name}`, () => {
    async function withHarness<T>(run: (h: GeneratorHarness) => Promise<T>): Promise<T> {
      const harness = await create()
      try {
        return await run(harness)
      } finally {
        await harness.adapter.release()
        await harness.dispose?.()
      }
    }

    it('returns a PNG with the requested size and reports sampling progress', () =>
      withHarness(async ({ adapter, model, paths }) => {
        const generation = resolveGeneration(model, { modelId: model.id, prompt: 'a cat', width: 128, height: 192, steps: 3, seed: 7 })
        const events: EngineProgress[] = []
        const image = await adapter.generate({
          model,
          paths,
          generation,
          signal: new AbortController().signal,
          onProgress: (progress) => events.push(progress),
        })
        expect(pngSize(image.png)).toEqual({ width: generation.width, height: generation.height })
        expect(events.some((event) => event.stage === 'sampling')).toBe(true)
        const last = [...events].reverse().find((event) => event.stage === 'sampling' && event.total)
        if (last) expect(last.completed).toBeLessThanOrEqual(last.total as number)
      }))

    it('rejects with `cancelled` when the signal is already aborted', () =>
      withHarness(async ({ adapter, model, paths }) => {
        const controller = new AbortController()
        controller.abort()
        const generation = resolveGeneration(model, { modelId: model.id, prompt: 'a cat', steps: 2 })
        await expect(
          adapter.generate({ model, paths, generation, signal: controller.signal, onProgress: () => {} }),
        ).rejects.toMatchObject({ code: 'cancelled' })
      }))

    it('rejects with `cancelled` when aborted in the middle of a run', () =>
      withHarness(async ({ adapter, model, paths }) => {
        const controller = new AbortController()
        const generation = resolveGeneration(model, { modelId: model.id, prompt: 'a cat', steps: 50 })
        const running = adapter.generate({
          model,
          paths,
          generation,
          signal: controller.signal,
          onProgress: (progress) => {
            if (progress.stage === 'sampling') controller.abort()
          },
        })
        await expect(running).rejects.toMatchObject({ code: 'cancelled' })
      }))

    it('can be released at any time and used again afterwards', () =>
      withHarness(async ({ adapter, model, paths }) => {
        await adapter.release()
        await adapter.release()
        const generation = resolveGeneration(model, { modelId: model.id, prompt: 'a cat', steps: 1 })
        const first = await adapter.generate({ model, paths, generation, signal: new AbortController().signal, onProgress: () => {} })
        await adapter.release()
        const second = await adapter.generate({ model, paths, generation, signal: new AbortController().signal, onProgress: () => {} })
        expect(pngSize(first.png)).toEqual(pngSize(second.png))
      }))
  })
}

export function describeUpscalerContract(name: string, create: () => Promise<UpscalerHarness> | UpscalerHarness): void {
  describe(`ImageUpscalerPort contract: ${name}`, () => {
    async function withHarness<T>(run: (h: UpscalerHarness) => Promise<T>): Promise<T> {
      const harness = await create()
      try {
        return await run(harness)
      } finally {
        await harness.adapter.release()
        await harness.dispose?.()
      }
    }

    it('returns a PNG `scale` times bigger than the source', () =>
      withHarness(async ({ adapter, model, paths, source }) => {
        const scale = model.upscaler?.scale ?? 1
        const image = await adapter.upscale({ model, paths, png: source.png, signal: new AbortController().signal, onProgress: () => {} })
        expect(pngSize(image.png)).toEqual({ width: source.width * scale, height: source.height * scale })
      }))

    it('rejects with `cancelled` when the signal is already aborted', () =>
      withHarness(async ({ adapter, model, paths, source }) => {
        const controller = new AbortController()
        controller.abort()
        await expect(
          adapter.upscale({ model, paths, png: source.png, signal: controller.signal, onProgress: () => {} }),
        ).rejects.toMatchObject({ code: 'cancelled' })
      }))

    it('can be released at any time and used again afterwards', () =>
      withHarness(async ({ adapter, model, paths, source }) => {
        await adapter.release()
        await adapter.upscale({ model, paths, png: source.png, signal: new AbortController().signal, onProgress: () => {} })
        await adapter.release()
        await adapter.upscale({ model, paths, png: source.png, signal: new AbortController().signal, onProgress: () => {} })
      }))
  })
}

/** A small PNG for upscaler harnesses. */
export function sourcePng(width = 16, height = 8): { png: Uint8Array; width: number; height: number } {
  return { png: makePng(width, height), width, height }
}
