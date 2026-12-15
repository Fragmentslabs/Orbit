import { describe, expect, it, vi } from 'vitest'
import { MemoryTaskStore, RecordingNotifier, ScriptedShellRunner } from '../adapters/fakes'
import { MAX_RUNNING_PER_SESSION, DELIVERED_LINGER_MS } from '../domain/task'
import { BackgroundTaskService } from './task-service'

function setup() {
  const runner = new ScriptedShellRunner()
  const store = new MemoryTaskStore()
  const notifier = new RecordingNotifier<string>()
  let clock = 1_000
  let n = 0
  const timers: Array<() => void> = []
  const service = new BackgroundTaskService<string>({
    runners: [runner],
    store,
    notifier,
    now: () => clock,
    newId: () => `t${++n}`,
    later: (_ms, fn) => void timers.push(fn),
  })
  const shell = (command: string) => ({ kind: 'shell' as const, command, cwd: '/' })
  const request = (sessionId = 's1', title = 'Job') => ({ sessionId, title, label: 'cmd' })
  return { service, runner, store, notifier, shell, request, advance: (ms: number) => void (clock += ms), timers }
}

describe('BackgroundTaskService', () => {
  it('shows a running task right away and tells the agent when it ends', async () => {
    const t = setup()
    t.service.start(t.request(), t.shell('hold'), 'opener-1')
    expect(t.notifier.last('s1')).toMatchObject([{ id: 't1', state: 'running', title: 'Job' }])
    t.runner.release({ ok: true, text: 'built' })
    await vi.waitFor(() => expect(t.notifier.finishedTasks).toHaveLength(1))
    const [told] = t.notifier.finishedTasks
    expect(told.task).toMatchObject({ id: 't1', state: 'done' })
    expect(told.outcome).toEqual({ ok: true, text: 'built' })
    expect(told.opener).toBe('opener-1')
    await vi.waitFor(() => expect(t.service.list('s1')[0].state).toBe('done'))
  })

  it('hands over the tail of the output with the result', async () => {
    const t = setup()
    t.service.start(t.request(), t.shell('talk'))
    await vi.waitFor(() => expect(t.notifier.finishedTasks).toHaveLength(1))
    expect(t.notifier.finishedTasks[0].outcome.text).toContain('line 2')
  })

  it('records a failure with the reason, and a thrown error the same way', async () => {
    const t = setup()
    t.service.start(t.request(), t.shell('fail'))
    t.service.start(t.request('s1', 'Other'), t.shell('throw'))
    await vi.waitFor(() => expect(t.notifier.finishedTasks).toHaveLength(2))
    const states = t.service.list('s1')
    expect(states.map((s) => s.state)).toEqual(['failed', 'failed'])
    expect(states[0].error).toBe('it broke')
    expect(states[1].error).toBe('spawn failed')
  })

  it('runs several tasks of one conversation at once, and refuses past the limit', () => {
    const t = setup()
    for (let i = 0; i < MAX_RUNNING_PER_SESSION; i++) t.service.start(t.request('s1', `J${i}`), t.shell('hang'))
    expect(t.service.list('s1').filter((x) => x.state === 'running')).toHaveLength(MAX_RUNNING_PER_SESSION)
    expect(() => t.service.start(t.request('s1', 'one too many'), t.shell('hang'))).toThrow(/already has/)
    expect(() => t.service.start(t.request('s2', 'other chat'), t.shell('hang'))).not.toThrow()
  })

  it('cancels without telling the agent', async () => {
    const t = setup()
    const { id } = t.service.start(t.request(), t.shell('hang'))
    expect(t.service.cancel(id)).toBe(true)
    expect(t.notifier.last('s1')[0].state).toBe('cancelled')
    await new Promise((r) => setTimeout(r, 10))
    expect(t.notifier.finishedTasks).toHaveLength(0)
    expect(t.service.cancel(id)).toBe(false)
  })

  it('adopts a call that is already running, and cancel calls what stops it', async () => {
    const t = setup()
    let resolve!: (o: { ok: boolean; text: string }) => void
    const stop = vi.fn()
    const info = t.service.adopt(t.request('s1', 'Render'), new Promise((r) => (resolve = r)), stop, 'op')
    expect(info.kind).toBe('adopted')
    resolve({ ok: true, text: 'rendered' })
    await vi.waitFor(() => expect(t.notifier.finishedTasks).toHaveLength(1))
    const second = t.service.adopt(t.request(), new Promise(() => {}), stop)
    t.service.cancel(second.id)
    expect(stop).toHaveBeenCalledOnce()
  })

  it('keeps the chip of a delivered task for a moment, then drops it', async () => {
    const t = setup()
    t.service.start(t.request(), t.shell('ok'))
    await vi.waitFor(() => expect(t.notifier.finishedTasks).toHaveLength(1))
    await vi.waitFor(() => expect(t.service.list('s1')).toHaveLength(1))
    t.advance(DELIVERED_LINGER_MS + 5)
    expect(t.service.list('s1')).toHaveLength(0)
    expect(t.notifier.last('s1')).toHaveLength(0)
  })

  it('dismisses an ended task but not a running one', async () => {
    const t = setup()
    const running = t.service.start(t.request(), t.shell('hang'))
    expect(t.service.dismiss(running.id)).toBe(false)
    t.service.cancel(running.id)
    expect(t.service.dismiss(running.id)).toBe(true)
    expect(t.service.list('s1')).toHaveLength(0)
  })

  it('persists only the small state: no output, no result', async () => {
    const t = setup()
    t.service.start(t.request(), t.shell('talk'))
    await vi.waitFor(() => expect(t.notifier.finishedTasks).toHaveLength(1))
    await t.service.flush()
    const json = JSON.stringify(t.store.saved)
    expect(json).not.toContain('line 1')
    expect(t.store.saved[0]).toMatchObject({ id: 't1', sessionId: 's1', state: 'done' })
  })

  it('marks what was running when the app closed as interrupted, and never resumes it', async () => {
    const first = setup()
    first.service.start(first.request(), first.shell('hang'))
    await first.service.shutdown()
    // Closing does not record an outcome and does not tell the agent.
    expect(first.store.saved[0].state).toBe('running')
    expect(first.notifier.finishedTasks).toHaveLength(0)

    const second = setup()
    second.store.saved = first.store.saved
    expect(await second.service.recover()).toBe(1)
    expect(second.notifier.last('s1')[0]).toMatchObject({ id: 't1', state: 'interrupted' })
    expect(second.store.saved[0].state).toBe('interrupted')
    expect(second.service.dismiss('t1')).toBe(true)
  })
})
