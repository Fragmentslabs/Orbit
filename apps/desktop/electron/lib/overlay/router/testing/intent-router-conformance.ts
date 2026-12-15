import { describe, expect, it } from 'vitest'
import { MODEL_INTENTS } from '../domain/intents'
import type { IntentRouter } from '../ports/intent-router'

/**
 * What every `IntentRouter` adapter has to satisfy, whatever it runs on. Call it from the adapter's
 * test with a factory; `confident` is a sentence the adapter is expected to decide and `nonsense` one
 * it should not act on.
 */
export function describeIntentRouterConformance(
  name: string,
  create: () => Promise<IntentRouter> | IntentRouter,
  samples: { confident: string; nonsense: string },
): void {
  describe(`IntentRouter conformance: ${name}`, () => {
    it('answers with a known intent and a confidence in 0..1', async () => {
      const router = await create()
      const result = await router.route({ utterance: samples.confident })
      expect(MODEL_INTENTS).toContain(result.intent)
      expect(result.confidence).toBeGreaterThanOrEqual(0)
      expect(result.confidence).toBeLessThanOrEqual(1)
      expect(result.abstain).toBe(false)
      await router.dispose()
    })

    it('abstains on an empty sentence', async () => {
      const router = await create()
      const result = await router.route({ utterance: '   ' })
      expect(result.abstain).toBe(true)
      await router.dispose()
    })

    it('does not decide something it cannot read', async () => {
      const router = await create()
      const result = await router.route({ utterance: samples.nonsense })
      expect(result.abstain).toBe(true)
      await router.dispose()
    })

    it('is deterministic for the same sentence', async () => {
      const router = await create()
      const a = await router.route({ utterance: samples.confident })
      const b = await router.route({ utterance: samples.confident })
      expect(b).toEqual(a)
      await router.dispose()
    })

    it('can be disposed twice and used again afterwards', async () => {
      const router = await create()
      await router.dispose()
      await router.dispose()
      const result = await router.route({ utterance: samples.confident })
      expect(result.abstain).toBe(false)
      await router.dispose()
    })
  })
}
