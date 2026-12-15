import { describe, expect, it } from 'vitest'
import { buildGenerateArgs } from './sa3cpp'

const base = {
  variant: 'small-sfx' as const,
  modelsDir: '/models',
  prompt: 'rain on a window',
  durationSeconds: 5,
  steps: 8,
  seed: 42,
  outPath: '/tmp/out.wav',
}

describe('buildGenerateArgs', () => {
  it('builds the runtime command', () => {
    expect(buildGenerateArgs(base)).toEqual([
      '--model',
      'small-sfx',
      '--models-dir',
      '/models',
      '--prompt',
      'rain on a window',
      '--duration',
      '5',
      '--steps',
      '8',
      '--seed',
      '42',
      '--out',
      '/tmp/out.wav',
    ])
  })

  it('adds the guidance scale and the negative prompt together', () => {
    const args = buildGenerateArgs({ ...base, negativePrompt: 'no music', cfgScale: 4 })
    expect(args.slice(-4)).toEqual(['--cfg-scale', '4', '--negative-prompt', 'no music'])
  })

  it('defaults the guidance when only the negative prompt is given', () => {
    const args = buildGenerateArgs({ ...base, negativePrompt: 'no music' })
    expect(args.slice(-4)).toEqual(['--cfg-scale', '5', '--negative-prompt', 'no music'])
  })

  it('passes the guidance scale alone', () => {
    expect(buildGenerateArgs({ ...base, cfgScale: 3 }).slice(-2)).toEqual(['--cfg-scale', '3'])
  })
})
