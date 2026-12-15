import { describeIntentRouterConformance } from '../testing/intent-router-conformance'
import { describe, expect, it } from 'vitest'
import { RulesIntentRouter } from './rules-router'
import { CascadeIntentRouter } from './cascade-router'
import { FakeIntentRouter } from '../testing/fakes'

describeIntentRouterConformance('rules', () => new RulesIntentRouter(), { confident: 'abre o figma', nonsense: 'qual a capital da França' })

describe('RulesIntentRouter', () => {
  const rules = new RulesIntentRouter()
  it.each([
    ['abre o Figma', 'open_application'],
    ['open Visual Studio Code', 'open_application'],
    ['abaixa o volume', 'system_volume'],
    ['coloca o volume em 40', 'system_volume'],
    ['mute the sound', 'system_volume'],
  ])('labels %s as %s', async (utterance, intent) => {
    expect((await rules.route({ utterance })).intent).toBe(intent)
  })

  it.each(['quanto é 2 + 3', 'abre o figma e cria um frame', 'abre o google.com', 'me explica o que é um buraco negro', 'toca uma música'])(
    'abstains on %s',
    async (utterance) => {
      expect((await rules.route({ utterance })).abstain).toBe(true)
    },
  )
})

describeIntentRouterConformance('fake', () => new FakeIntentRouter({ 'abre o figma': { intent: 'open_application', confidence: 0.97 } }, { intent: 'unknown', confidence: 0.2 }), {
  confident: 'abre o figma',
  nonsense: 'blá blá',
})

describe('CascadeIntentRouter', () => {
  it('asks the next router only when the first abstains', async () => {
    const first = new FakeIntentRouter({ a: { intent: 'system_volume', confidence: 0.99 } }, { intent: 'unknown', confidence: 0.1 })
    const second = new FakeIntentRouter({ b: { intent: 'open_application', confidence: 0.99 } }, { intent: 'unknown', confidence: 0.1 })
    const cascade = new CascadeIntentRouter([first, second])
    expect((await cascade.route({ utterance: 'a' })).intent).toBe('system_volume')
    expect(second.calls).toEqual([])
    expect((await cascade.route({ utterance: 'b' })).intent).toBe('open_application')
    expect(second.calls).toEqual(['b'])
    expect((await cascade.route({ utterance: 'c' })).abstain).toBe(true)
    await cascade.dispose()
    expect(first.disposed + second.disposed).toBe(2)
  })
})
