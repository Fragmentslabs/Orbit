import { describe, expect, it } from 'vitest'
import { generatorSpec, pinnedUrl, upscalerSpec } from '../contract/fixtures'
import { makePng } from '../adapters/fake/fakes'
import { ImageEngineError, toEngineError } from './errors'
import { pngSize, resolveGeneration, sizeForAspect, snapToMultiple } from './generation'
import { assessFit, downloadBytes, specProblems } from './model-rules'

describe('resolveGeneration', () => {
  const spec = generatorSpec()

  it('fills every default from the model, so the same request means a good image for any model', () => {
    const resolved = resolveGeneration(spec, { modelId: spec.id, prompt: '  a cat  ' }, () => 0.5)
    expect(resolved).toMatchObject({ prompt: 'a cat', width: 512, height: 512, steps: 4, guidance: 1, sampler: 'euler_a' })
    expect(resolved.seed).toBe(Math.floor(0.5 * (2 ** 31 - 1)))

    const classic = generatorSpec({
      generator: { ...spec.generator!, defaults: { steps: 20, guidance: 7, sampler: 'euler_a' }, negativePrompt: true },
    })
    const other = resolveGeneration(classic, { modelId: classic.id, prompt: 'a cat', negativePrompt: ' blurry ' })
    expect(other).toMatchObject({ steps: 20, guidance: 7, negativePrompt: 'blurry' })
  })

  it('drops the negative prompt for models that do not use one', () => {
    const resolved = resolveGeneration(spec, { modelId: spec.id, prompt: 'a cat', negativePrompt: 'blurry' })
    expect(resolved.negativePrompt).toBe('')
  })

  it('snaps sizes to the model multiple and refuses what is above its maximum', () => {
    expect(resolveGeneration(spec, { modelId: spec.id, prompt: 'x', width: 500, height: 700 })).toMatchObject({ width: 512, height: 704 })
    expect(() => resolveGeneration(spec, { modelId: spec.id, prompt: 'x', width: 2048 })).toThrow(/maximum/)
  })

  it('refuses an empty prompt, a bad number of steps and a seed out of range', () => {
    expect(() => resolveGeneration(spec, { modelId: spec.id, prompt: '   ' })).toThrow(/empty/)
    expect(() => resolveGeneration(spec, { modelId: spec.id, prompt: 'x', steps: 0 })).toThrow(/steps/)
    expect(() => resolveGeneration(spec, { modelId: spec.id, prompt: 'x', guidance: -1 })).toThrow(/guidance/)
    expect(() => resolveGeneration(spec, { modelId: spec.id, prompt: 'x', seed: -3 })).toThrow(/seed/)
  })

  it('refuses a model that is not a generator', () => {
    const up = upscalerSpec()
    expect(() => resolveGeneration(up, { modelId: up.id, prompt: 'x' })).toThrow(ImageEngineError)
  })
})

describe('sizes', () => {
  it('snaps to the nearest multiple, never below one multiple', () => {
    expect(snapToMultiple(500, 64)).toBe(512)
    expect(snapToMultiple(10, 64)).toBe(64)
  })

  it('keeps the longest side at the model size for each aspect ratio', () => {
    expect(sizeForAspect('1:1', 512, 64)).toEqual({ width: 512, height: 512 })
    expect(sizeForAspect('16:9', 1024, 16)).toEqual({ width: 1024, height: 576 })
    expect(sizeForAspect('9:16', 1024, 16)).toEqual({ width: 576, height: 1024 })
    expect(sizeForAspect('3:4', 512, 64)).toEqual({ width: 384, height: 512 })
  })

  it('reads the size of a PNG from its header and rejects anything else', () => {
    expect(pngSize(makePng(640, 480))).toEqual({ width: 640, height: 480 })
    expect(() => pngSize(new Uint8Array(40))).toThrow(/PNG/)
  })
})

describe('specProblems', () => {
  it('accepts a well-formed generator and upscaler', () => {
    expect(specProblems(generatorSpec())).toEqual([])
    expect(specProblems(upscalerSpec())).toEqual([])
  })

  it('reports a bad id, a path in a file name, a branch URL and a missing hash', () => {
    const bad = generatorSpec({
      id: 'Bad Id',
      files: [
        { role: 'checkpoint', name: '../escape.gguf', url: 'https://huggingface.co/o/r/resolve/main/x.gguf', bytes: 5_000_000 },
      ],
    })
    const text = specProblems(bad).join('\n')
    expect(text).toMatch(/id must match/)
    expect(text).toMatch(/plain file name/)
    expect(text).toMatch(/commit-pinned/)
    expect(text).toMatch(/sha256 is required/)
  })

  it('requires the right files and traits per kind', () => {
    expect(specProblems(generatorSpec({ generator: undefined })).join()).toMatch(/generator` traits/)
    expect(specProblems(generatorSpec({ files: [{ role: 'vae', name: 'v.safetensors', url: pinnedUrl('v'), bytes: 100 }] })).join()).toMatch(
      /"checkpoint" or a "diffusion"/,
    )
    expect(specProblems(upscalerSpec({ upscaler: undefined })).join()).toMatch(/upscaler` traits/)
    expect(specProblems(upscalerSpec({ upscaler: { scale: 1 } })).join()).toMatch(/scale/)
  })

  it('lets a file the user already has be used in place, without a url', () => {
    const local = generatorSpec({ files: [{ role: 'checkpoint', name: 'mine.gguf', localPath: '/Users/me/models/mine.gguf', bytes: 0 }] })
    expect(specProblems(local)).toEqual([])
    expect(downloadBytes(local)).toBe(0)
    const relative = generatorSpec({ files: [{ role: 'checkpoint', name: 'mine.gguf', localPath: 'models/mine.gguf', bytes: 0 }] })
    expect(specProblems(relative).join()).toMatch(/absolute/)
  })

  it('accepts a GitHub release asset only with its hash (the mutable-origin exception)', () => {
    const asset = upscalerSpec({
      files: [{ role: 'upscale', name: 'x.pth', url: 'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/x.pth', bytes: 5_000_000, sha256: 'cd'.repeat(32) }],
    })
    expect(specProblems(asset)).toEqual([])
  })
})

describe('assessFit', () => {
  it('compares the memory the model needs with what is left after the system', () => {
    const light = generatorSpec({ requirements: { ramGb: 4 } })
    const medium = generatorSpec({ requirements: { ramGb: 9 } })
    const heavy = generatorSpec({ requirements: { ramGb: 28 } })
    expect(assessFit(light, 16)).toBe('comfortable')
    expect(assessFit(medium, 16)).toBe('tight')
    expect(assessFit(heavy, 16)).toBe('too-heavy')
    expect(assessFit(heavy, 64)).toBe('comfortable')
  })
})

describe('toEngineError', () => {
  it('turns an abort into `cancelled` and keeps engine errors as they are', () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' })
    expect(toEngineError(abort).code).toBe('cancelled')
    const own = new ImageEngineError('engine-failed', 'boom')
    expect(toEngineError(own)).toBe(own)
    expect(toEngineError(new Error('x'), 'download-failed').code).toBe('download-failed')
  })
})
