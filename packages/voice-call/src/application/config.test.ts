import { describe, expect, it } from 'vitest'
import { defaultCallConfig, resolveCallConfig } from './config'

describe('resolveCallConfig', () => {
  it('returns the defaults without overrides', () => {
    expect(resolveCallConfig()).toEqual(defaultCallConfig())
  })

  it('merges partial sections over the defaults', () => {
    const config = resolveCallConfig({ language: 'pt', endpointing: { minSilenceMs: 500 }, speech: { prefetch: 3 } })
    expect(config.language).toBe('pt')
    expect(config.endpointing.minSilenceMs).toBe(500)
    expect(config.endpointing.maxSilenceMs).toBe(defaultCallConfig().endpointing.maxSilenceMs)
    expect(config.speech).toEqual({ maxChunkChars: 160, prefetch: 3 })
    expect(config.interruption).toEqual(defaultCallConfig().interruption)
  })
})
