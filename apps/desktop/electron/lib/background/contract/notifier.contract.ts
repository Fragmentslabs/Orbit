import { describe, expect, it } from 'vitest'
import type { TaskRecord } from '../domain/task'
import type { TaskNotifier } from '../ports/notifier'

/**
 * What ANY notifier has to do: take the chip's updates without throwing, and answer `finished` with
 * a verdict instead of an error — even when there is nobody to tell.
 */
export function describeNotifierContract(name: string, make: () => TaskNotifier | Promise<TaskNotifier>): void {
  const task: TaskRecord = {
    id: 't1',
    sessionId: 'no-such-session',
    title: 'Render',
    kind: 'tool',
    label: 'motion_render',
    state: 'done',
    startedAt: 1,
    endedAt: 2,
    delivered: false,
  }

  describe(`TaskNotifier contract: ${name}`, () => {
    it('accepts a list for a conversation, empty or not', async () => {
      const notifier = await make()
      expect(() => notifier.changed('s1', [])).not.toThrow()
      expect(() => notifier.changed('s1', [{ ...task }])).not.toThrow()
    })

    it('answers finished with a verdict and never rejects', async () => {
      const notifier = await make()
      const verdict = await notifier.finished(task, { ok: true, text: 'result' }, undefined)
      expect(typeof verdict.delivered).toBe('boolean')
    })
  })
}
