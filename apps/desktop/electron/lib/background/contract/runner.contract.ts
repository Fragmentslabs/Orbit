import { describe, expect, it } from 'vitest'
import type { TaskOutcome } from '../domain/task'
import type { RunContext, TaskRunner } from '../ports/runner'

/**
 * What ANY runner has to do, whatever it runs. Each adapter's test file calls this with its own
 * factory and with specs that make it succeed, fail, and hang until cancelled.
 */
export interface RunnerHarness<Spec> {
  runner: TaskRunner & { run(spec: never, context: RunContext): Promise<TaskOutcome> }
  succeeds: Spec
  fails: Spec
  /** Never ends on its own. */
  hangs: Spec
  dispose?: () => Promise<void> | void
}

function context(signal: AbortSignal, chunks: string[] = []): RunContext {
  return { sessionId: 's1', signal, report: (chunk) => void chunks.push(chunk) }
}

export function describeRunnerContract<Spec>(name: string, make: () => RunnerHarness<Spec> | Promise<RunnerHarness<Spec>>): void {
  describe(`TaskRunner contract: ${name}`, () => {
    const run = async (h: RunnerHarness<Spec>, spec: Spec, ctx: RunContext) => (h.runner.run as (s: Spec, c: RunContext) => Promise<TaskOutcome>)(spec, ctx)

    it('reports success as ok', async () => {
      const h = await make()
      try {
        const outcome = await run(h, h.succeeds, context(new AbortController().signal))
        expect(outcome.ok).toBe(true)
        expect(typeof outcome.text).toBe('string')
      } finally {
        await h.dispose?.()
      }
    })

    it('reports a failure as not ok, or by rejecting — never as success', async () => {
      const h = await make()
      try {
        const outcome = await run(h, h.fails, context(new AbortController().signal)).catch(() => ({ ok: false, text: 'rejected' }))
        expect(outcome.ok).toBe(false)
      } finally {
        await h.dispose?.()
      }
    })

    it('settles soon after its signal fires, so a cancelled task does not leak', async () => {
      const h = await make()
      try {
        const controller = new AbortController()
        const pending = run(h, h.hangs, context(controller.signal)).catch(() => ({ ok: false, text: 'rejected' }))
        setTimeout(() => controller.abort(), 20)
        const settled = await Promise.race([pending.then(() => 'settled'), new Promise((r) => setTimeout(() => r('hung'), 8_000))])
        expect(settled).toBe('settled')
      } finally {
        await h.dispose?.()
      }
    })
  })
}
