import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/orbit-test' } }))

const { resolveCohereLanguage } = await import('./cohere')

describe('resolveCohereLanguage', () => {
  it('keeps a language the model supports, dropping the region', () => {
    expect(resolveCohereLanguage('en')).toBe('en')
    expect(resolveCohereLanguage('pt-BR')).toBe('pt')
  })

  it('leaves "auto", empty or unsupported languages to the model\'s own detection', () => {
    expect(resolveCohereLanguage('auto')).toBeUndefined()
    expect(resolveCohereLanguage('')).toBeUndefined()
    expect(resolveCohereLanguage(null)).toBeUndefined()
    expect(resolveCohereLanguage('ru')).toBeUndefined()
  })
})
