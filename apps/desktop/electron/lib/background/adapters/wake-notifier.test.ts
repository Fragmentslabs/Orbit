import { describe, expect, it, vi } from 'vitest'
import { BACKGROUND_NOTE_MARKER, type ChatEvent, type SendMessageInput } from '@shared/chat'
import { describeNotifierContract } from '../contract/notifier.contract'
import type { TaskRecord } from '../domain/task'
import { WakeNotifier, wakeInput, wakeText, type WakeDeps } from './wake-notifier'

const t: WakeDeps['t'] = (key, vars) => `${key}${vars ? ` ${JSON.stringify(vars)}` : ''}`
const opener = { sessionId: 's1', text: 'draw', providerId: 'p', modelId: 'm', mode: 'chat', options: { plan: { x: 1 } }, files: [{}], language: 'Portuguese' } as unknown as SendMessageInput
const task = (extra: Partial<TaskRecord> = {}): TaskRecord => ({ id: 't1', sessionId: 's1', title: 'Render', kind: 'tool', label: 'motion_render', state: 'done', startedAt: 1, delivered: false, ...extra })

function make(over: Partial<WakeDeps> = {}) {
  const events: ChatEvent[] = []
  const sent: SendMessageInput[] = []
  const spoken: string[] = []
  const deps: WakeDeps = {
    publish: (e) => void events.push(e),
    isBusy: () => false,
    isOpen: async () => true,
    speak: (_s, text) => (spoken.push(text), false),
    send: async (i) => void sent.push(i),
    fallbackOpener: () => null,
    t,
    sleep: async () => {},
    ...over,
  }
  return { notifier: new WakeNotifier(deps), events, sent, spoken }
}

describeNotifierContract('wake', () => make({ isOpen: async () => false }).notifier)

describe('wakeText', () => {
  it('names the task, gives the result and points to the media when there is some', () => {
    const text = wakeText(task(), { ok: true, text: 'images: orbit-media://a.png' }, t)
    expect(text).toContain('background.finished {"title":"Render","id":"t1"}')
    expect(text).toContain('orbit-media://a.png')
    expect(text).toContain('background.showMedia')
    // The note for the model sits after the marker, so the chat can leave it out.
    expect(text.split(BACKGROUND_NOTE_MARKER)[0]).not.toContain('background.tellUser')
    expect(text.split(BACKGROUND_NOTE_MARKER)[1]).toContain('background.tellUser')
  })
  it('says a failure and falls back when there was no output', () => {
    const text = wakeText(task({ state: 'failed' }), { ok: false, text: '' }, t)
    expect(text).toContain('background.failed')
    expect(text).toContain('background.noResult')
  })
})

describe('wakeInput', () => {
  it('keeps the options of the turn that started the task and marks the origin', () => {
    const next = wakeInput(opener, 'done', task())
    expect(next).toMatchObject({
      text: 'done',
      messageOrigin: 'background',
      backgroundNotice: { title: 'Render', state: 'done' },
      providerId: 'p',
      language: 'Portuguese',
    })
    expect(next.files).toBeUndefined()
    expect(next.options.plan).toBeUndefined()
  })

  it('carries the failure and the duration of the task for the notice', () => {
    const next = wakeInput(opener, 'failed', task({ state: 'failed', startedAt: 1_000, endedAt: 4_500 }))
    expect(next.backgroundNotice).toEqual({ title: 'Render', state: 'failed', durationMs: 3_500 })
  })
})

describe('WakeNotifier', () => {
  it('publishes the list for the chip', () => {
    const { notifier, events } = make()
    notifier.changed('s1', [])
    expect(events).toEqual([{ type: 'background', sessionId: 's1', tasks: [] }])
  })

  it('starts a new turn of the conversation with the result', async () => {
    const { notifier, sent } = make()
    expect(await notifier.finished(task(), { ok: true, text: 'ok' }, opener)).toEqual({ delivered: true })
    expect(sent).toHaveLength(1)
    expect(sent[0].messageOrigin).toBe('background')
  })

  it('waits for the conversation to go idle instead of interrupting its turn', async () => {
    let busyFor = 3
    const { notifier, sent } = make({ isBusy: () => busyFor-- > 0 })
    await notifier.finished(task(), { ok: true, text: 'ok' }, opener)
    expect(sent).toHaveLength(1)
  })

  it('speaks on a call instead of starting a turn', async () => {
    const { notifier, sent, spoken } = make({ speak: (_s, text) => (spoken2.push(text), true) })
    const spoken2: string[] = []
    expect(await notifier.finished(task(), { ok: true, text: 'ok' }, opener)).toEqual({ delivered: true })
    expect(sent).toHaveLength(0)
    expect(spoken2).toHaveLength(1)
    expect(spoken).toHaveLength(0)
  })

  it('delivers two tasks that end together as two turns, in order', async () => {
    const order: string[] = []
    const gate: { open: () => void } = { open: () => {} }
    const first = new Promise<void>((r) => (gate.open = r))
    let calls = 0
    const { notifier } = make({ send: async (i) => { order.push(i.text); if (calls++ === 0) await first } })
    const a = notifier.finished(task({ id: 'a', title: 'A' }), { ok: true, text: 'one' }, opener)
    const b = notifier.finished(task({ id: 'b', title: 'B' }), { ok: true, text: 'two' }, opener)
    await vi.waitFor(() => expect(order).toHaveLength(1))
    await new Promise((r) => setTimeout(r, 10))
    expect(order).toHaveLength(1)
    gate.open()
    await Promise.all([a, b])
    expect(order[0]).toContain('one')
    expect(order[1]).toContain('two')
  })

  it('does not wake a conversation that was deleted or archived', async () => {
    const { notifier, sent } = make({ isOpen: async () => false })
    expect(await notifier.finished(task(), { ok: true, text: 'ok' }, opener)).toEqual({ delivered: false })
    expect(sent).toHaveLength(0)
  })

  it('uses the last turn the person started when the task kept no opener, and gives up with none', async () => {
    const withFallback = make({ fallbackOpener: () => opener })
    expect((await withFallback.notifier.finished(task(), { ok: true, text: 'ok' }, undefined)).delivered).toBe(true)
    const without = make()
    expect((await without.notifier.finished(task(), { ok: true, text: 'ok' }, undefined)).delivered).toBe(false)
  })

  it('never rejects when sending fails', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { notifier } = make({ send: async () => { throw new Error('no window') } })
    expect(await notifier.finished(task(), { ok: true, text: 'ok' }, opener)).toEqual({ delivered: false })
    spy.mockRestore()
  })
})
