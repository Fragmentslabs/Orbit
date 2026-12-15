import { describe, expect, it } from 'vitest'
import { specProblems } from '../domain/model-rules'
import { BUILTIN_MODELS } from './builtin-models'

describe('built-in image models', () => {
  it('every entry follows the model rules (pinned commit, exact size, sha256, traits)', () => {
    const problems = BUILTIN_MODELS.flatMap(specProblems)
    expect(problems).toEqual([])
  })

  it('ids are unique and there is at least one generator and one upscaler', () => {
    const ids = BUILTIN_MODELS.map((m) => m.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(BUILTIN_MODELS.some((m) => m.kind === 'generator')).toBe(true)
    expect(BUILTIN_MODELS.some((m) => m.kind === 'upscaler')).toBe(true)
  })

  it('declares a licence for each model; Apache-licensed ones are the commercial-safe ones', () => {
    for (const model of BUILTIN_MODELS) {
      expect(model.license.name).toBeTruthy()
      expect(['boolean', 'string']).toContain(typeof model.license.commercialUse)
    }
    // The models the product recommends must be usable commercially.
    for (const id of ['flux2-klein-4b-q4', 'z-image-turbo-q4']) {
      expect(BUILTIN_MODELS.find((m) => m.id === id)?.license.commercialUse).toBe(true)
    }
    // A research or community licence is never shown as commercial-safe on a guess.
    for (const id of ['krea-2-turbo-q4']) {
      expect(BUILTIN_MODELS.find((m) => m.id === id)?.license.commercialUse).not.toBe(true)
    }
  })

  it('declares ERNIE-Image Turbo as text to image only, sharing the FLUX.2 VAE with Klein', () => {
    const ernie = BUILTIN_MODELS.find((m) => m.id === 'ernie-image-turbo-q4')
    expect(ernie?.generator?.edit).toBeUndefined()
    expect(ernie?.generator?.defaults.steps).toBe(6)
    const vae = (id: string) => BUILTIN_MODELS.find((m) => m.id === id)?.files.find((f) => f.role === 'vae')
    expect(vae('ernie-image-turbo-q4')?.sha256).toBe(vae('flux2-klein-4b-q4')?.sha256)
  })

  it('starts Krea 2 Turbo at the 512 px draft size, so smaller sizes are offered too', () => {
    const krea = BUILTIN_MODELS.find((m) => m.id === 'krea-2-turbo-q4')
    expect(krea?.generator?.nativeSize).toBe(512)
    expect(krea?.generator?.maxSize).toBe(1024)
  })

  it('runs FLUX.2 Klein with its text encoder read from disk on demand (measured: 4.9 -> 3.1 GB, same picture)', () => {
    expect(BUILTIN_MODELS.find((m) => m.id === 'flux2-klein-4b-q4')?.engineArgs).toEqual(['--params-backend', 'te=disk'])
  })
})
