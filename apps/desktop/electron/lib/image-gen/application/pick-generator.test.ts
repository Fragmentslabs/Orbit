import { describe, expect, it } from 'vitest'
import type { ImageModelInfo } from '@shared/image-gen'
import { generatorSpec } from '../contract/fixtures'
import { pickGenerator } from './pick-generator'

function info(id: string, state: ImageModelInfo['state'], references?: number): ImageModelInfo {
  const spec = generatorSpec({ id })
  if (references) spec.generator!.edit = { mode: 'instruct', references }
  return { spec, state, receivedBytes: 0, totalBytes: 0, fit: 'comfortable' } as ImageModelInfo
}

describe('pickGenerator', () => {
  const models = [info('plain', 'installed'), info('klein', 'installed', 4), info('turbo', 'installed', 1), info('missing', 'not-installed', 4)]

  it('prefers the model used last for a plain request', () => {
    expect(pickGenerator(models, ['turbo', 'plain'], { references: 0 })?.spec.id).toBe('turbo')
    expect(pickGenerator(models, [], { references: 0 })?.spec.id).toBe('plain')
  })

  it('ignores a recent model that is no longer installed', () => {
    expect(pickGenerator(models, ['missing', 'klein'], { references: 0 })?.spec.id).toBe('klein')
  })

  it('takes the model that accepts the most pictures when pictures are given', () => {
    expect(pickGenerator(models, ['plain'], { references: 2 })?.spec.id).toBe('klein')
  })

  it('answers null when nothing can do it', () => {
    expect(pickGenerator([info('plain', 'installed')], [], { references: 1 })).toBeNull()
    expect(pickGenerator([info('missing', 'not-installed')], [], { references: 0 })).toBeNull()
  })
})
