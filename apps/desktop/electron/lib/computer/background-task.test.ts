import { describe, expect, it, vi } from 'vitest'
import { cancelTasksOf, delegate, hasRunningTask, runningTaskOf } from './background-task'

/** A piece of work the test finishes by hand. */
function manual() {
  let resolve!: (report: string) => void
  let reject!: (err: Error) => void
  const promise = new Promise<string>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** A wait that never ends on its own: the test decides when "time is up". */
function timer() {
  let fire!: () => void
  const sleep = () => new Promise<'timeout'>((resolve) => (fire = () => resolve('timeout')))
  return { sleep, fire: () => fire() }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('delegate', () => {
  it('answers in the same turn when the work ends within the wait', async () => {
    const work = manual()
    const onFinish = vi.fn()
    const clock = timer()
    const pending = delegate({ sessionId: 's1', goal: 'g', run: () => work.promise, onFinish, waitMs: 8000, sleep: clock.sleep })
    work.resolve('did it')
    const result = await pending
    expect(result.kind).toBe('finished')
    expect(result.task.report).toBe('did it')
    await tick()
    // The caller already has the report: no second message must be sent for it.
    expect(onFinish).not.toHaveBeenCalled()
    expect(hasRunningTask('s1')).toBe(false)
  })

  it('lets go after the wait and reports through onFinish when the work ends', async () => {
    const work = manual()
    const onFinish = vi.fn()
    const clock = timer()
    const pending = delegate({ sessionId: 's2', goal: 'g', run: () => work.promise, onFinish, waitMs: 8000, sleep: clock.sleep })
    clock.fire()
    const result = await pending
    expect(result.kind).toBe('running')
    expect(runningTaskOf('s2')?.id).toBe(result.task.id)
    expect(onFinish).not.toHaveBeenCalled()
    work.resolve('report')
    await tick()
    expect(onFinish).toHaveBeenCalledTimes(1)
    expect(onFinish.mock.calls[0][0]).toMatchObject({ state: 'done', report: 'report' })
    expect(hasRunningTask('s2')).toBe(false)
  })

  it('reports a failure instead of losing it', async () => {
    const work = manual()
    const onFinish = vi.fn()
    const clock = timer()
    const pending = delegate({ sessionId: 's3', goal: 'g', run: () => work.promise, onFinish, waitMs: 8000, sleep: clock.sleep })
    clock.fire()
    await pending
    work.reject(new Error('the app closed'))
    await tick()
    expect(onFinish.mock.calls[0][0]).toMatchObject({ state: 'failed', report: 'the app closed' })
  })

  it('does not start a second task while one is running in the conversation', async () => {
    const work = manual()
    const clock = timer()
    const first = delegate({ sessionId: 's4', goal: 'first', run: () => work.promise, waitMs: 8000, sleep: clock.sleep })
    clock.fire()
    await first
    const run = vi.fn(async () => 'x')
    const second = await delegate({ sessionId: 's4', goal: 'second', run, waitMs: 8000 })
    expect(second.kind).toBe('busy')
    expect(second.task.goal).toBe('first')
    expect(run).not.toHaveBeenCalled()
    work.resolve('ok')
    await tick()
  })

  it('keeps conversations apart', async () => {
    const a = manual()
    const clock = timer()
    const first = delegate({ sessionId: 'a', goal: 'g', run: () => a.promise, waitMs: 1, sleep: clock.sleep })
    clock.fire()
    await first
    const other = await delegate({ sessionId: 'b', goal: 'g', run: async () => 'fine', waitMs: 50 })
    expect(other.kind).toBe('finished')
    a.resolve('ok')
    await tick()
  })

  it('cancelling aborts the work and stays quiet', async () => {
    const onFinish = vi.fn()
    const clock = timer()
    let seen: AbortSignal | undefined
    const pending = delegate({
      sessionId: 's5',
      goal: 'g',
      run: (signal) => {
        seen = signal
        return new Promise<string>((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
      },
      onFinish,
      waitMs: 8000,
      sleep: clock.sleep,
    })
    clock.fire()
    const result = await pending
    expect(cancelTasksOf('s5')).toBe(true)
    await tick()
    expect(seen?.aborted).toBe(true)
    expect(result.task.state).toBe('cancelled')
    // The person stopped it: nothing is announced.
    expect(onFinish).not.toHaveBeenCalled()
    expect(hasRunningTask('s5')).toBe(false)
    expect(cancelTasksOf('s5')).toBe(false)
  })
})
