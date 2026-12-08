import { describe, expect, it, vi } from 'vitest'
import type { Catalog, CatalogModel } from '@shared/chat'

vi.mock('electron', () => ({ app: { getPath: () => '.' } }))
vi.mock('../app-settings', () => ({ getAppSettings: () => ({ auxModel: null }) }))
vi.mock('../auth', () => ({ listCredentialProviders: async () => [] }))
vi.mock('../catalog', () => ({ getMergedCatalog: async () => ({}) }))
vi.mock('../providers', () => ({ resolveModel: async () => ({}) }))

const { pickCheapestModel } = await import('./polish-model')

function model(input: number, output: number, extra: Partial<CatalogModel> = {}): CatalogModel {
  return {
    id: 'm',
    name: 'm',
    reasoning: false,
    tool_call: true,
    attachment: false,
    limit: { context: 128_000, output: 4096 },
    cost: { input, output },
    ...extra,
  } as CatalogModel
}

describe('pickCheapestModel', () => {
  const catalog = {
    a: { id: 'a', name: 'A', env: [], models: { big: model(5, 15), small: model(0.1, 0.4), think: model(0.01, 0.01, { reasoning: true }) } },
    b: { id: 'b', name: 'B', env: [], models: { tiny: model(0.05, 0.2) } },
  } as unknown as Catalog

  it('picks the cheapest non-reasoning model among connected providers', () => {
    expect(pickCheapestModel(catalog, new Set(['a', 'b']))).toEqual({ providerId: 'b', modelId: 'tiny' })
    expect(pickCheapestModel(catalog, new Set(['a']))).toEqual({ providerId: 'a', modelId: 'small' })
  })

  it('returns null when nothing is connected', () => {
    expect(pickCheapestModel(catalog, new Set())).toBeNull()
  })

  it('never picks an embedding, speech or image model', () => {
    const odd = {
      a: { id: 'a', name: 'A', env: [], models: { 'gemini-embedding-2': model(0, 0), 'whisper-large': model(0, 0), chat: model(1, 2) } },
    } as unknown as Catalog
    expect(pickCheapestModel(odd, new Set(['a']))).toEqual({ providerId: 'a', modelId: 'chat' })
  })
})
