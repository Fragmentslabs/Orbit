import { describe, expect, it } from 'vitest'
import { parseAcpModels } from './models'

describe('parseAcpModels', () => {
  it('reads the model option of a session (OpenCode)', () => {
    const state = parseAcpModels({}, { configOptions: [{ id: 'model', category: 'model', currentValue: 'a', options: [{ value: 'a', name: 'A' }] }] })
    expect(state).toEqual({ current: 'a', models: [{ id: 'a', name: 'A' }] })
  })

  it('reads the models state of a session (Gemini, Codex)', () => {
    const state = parseAcpModels({}, { models: { currentModelId: 'g', availableModels: [{ modelId: 'g', name: 'Gemini' }, { modelId: 'h' }] } })
    expect(state?.models).toEqual([
      { id: 'g', name: 'Gemini' },
      { id: 'h', name: 'h' },
    ])
  })

  it('reads the models that Grok says on initialize, before any sign-in, with their context window', () => {
    const state = parseAcpModels(
      { _meta: { modelState: { currentModelId: 'grok-4.6', availableModels: [{ modelId: 'grok-4.6', name: 'Grok 4.6', _meta: { totalContextTokens: 500000 } }] } } },
      {},
    )
    expect(state).toEqual({ current: 'grok-4.6', models: [{ id: 'grok-4.6', name: 'Grok 4.6', contextWindow: 500000 }] })
  })

  it('returns null when the agent says no model', () => {
    expect(parseAcpModels({}, {})).toBeNull()
  })
})
