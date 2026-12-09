import { describe, expect, it } from 'vitest'
import type { SendMessageInput } from '@shared/chat'
import { taskWakeText, wakeInput } from './task-wake'

const opener: SendMessageInput = {
  sessionId: 's1',
  text: 'traduz a nota',
  providerId: 'p',
  modelId: 'm',
  mode: 'chat',
  options: { overlay: true, voiceCall: true, plan: true, permissionMode: 'ask' },
  files: [{ type: 'file', name: 'a.png' } as never],
  retryOf: 'old',
  language: 'Portuguese',
}

describe('wake of a finished computer task', () => {
  it('says what the task was and carries its report', () => {
    const text = taskWakeText({ goal: 'Escrever a tradução abaixo da nota', state: 'done', report: 'Digitei o texto em inglês.' })
    expect(text).toContain('Escrever a tradução abaixo da nota')
    expect(text).toContain('Digitei o texto em inglês.')
  })

  it('tells a failure apart from a success', () => {
    const done = taskWakeText({ goal: 'g', state: 'done', report: 'r' })
    const failed = taskWakeText({ goal: 'g', state: 'failed', report: 'the app closed' })
    expect(failed).not.toBe(done)
    expect(failed).toContain('the app closed')
  })

  it('cuts a huge report', () => {
    const text = taskWakeText({ goal: 'g', state: 'done', report: 'x'.repeat(9000) })
    expect(text.length).toBeLessThan(3400)
  })

  it('does not hand over an empty report as nothing', () => {
    expect(taskWakeText({ goal: 'g', state: 'done', report: '  ' })).toContain('no report')
  })

  it('the new turn keeps the overlay and call options but drops what belonged to the first turn', () => {
    const next = wakeInput(opener, 'report')
    expect(next).toMatchObject({ sessionId: 's1', text: 'report', messageOrigin: 'computer', providerId: 'p', modelId: 'm', language: 'Portuguese' })
    expect(next.options).toMatchObject({ overlay: true, voiceCall: true, permissionMode: 'ask' })
    expect(next.options.plan).toBeUndefined()
    expect(next.files).toBeUndefined()
    expect(next.retryOf).toBeUndefined()
  })
})
