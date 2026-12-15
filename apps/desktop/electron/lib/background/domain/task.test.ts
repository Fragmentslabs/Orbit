import { describe, expect, it } from 'vitest'
import { DELIVERED_LINGER_MS, ENDED_RETENTION_MS, OutputBuffer, canRunInBackground, prune, type TaskRecord } from './task'

const record = (extra: Partial<TaskRecord>): TaskRecord => ({
  id: 'a', sessionId: 's', title: 't', kind: 'shell', label: 'l', state: 'done', startedAt: 0, endedAt: 0, delivered: true, ...extra,
})

describe('canRunInBackground', () => {
  it('refuses tools tied to the turn and the families that drive the live screen', () => {
    for (const name of ['question', 'subagent', 'computer_task', 'bash', 'background_run', 'cu_computer', 'panel_click', 'browser_open']) {
      expect(canRunInBackground(name), name).toBe(false)
    }
  })
  it('accepts every other tool', () => {
    for (const name of ['motion_render', 'image_generate', 'audio_generate', 'web_fetch']) expect(canRunInBackground(name), name).toBe(true)
  })
})

describe('OutputBuffer', () => {
  it('keeps only the last characters, so a chatty command cannot grow memory', () => {
    const buffer = new OutputBuffer(10)
    for (let i = 0; i < 100; i++) buffer.append('0123456789')
    buffer.append('END')
    expect(buffer.tail(100)).toHaveLength(10)
    expect(buffer.tail(100).endsWith('END')).toBe(true)
    expect(buffer.tail(3)).toBe('END')
  })
})

describe('prune', () => {
  it('keeps what runs, whatever its age', () => {
    expect(prune([record({ state: 'running', endedAt: undefined })], 10 * ENDED_RETENTION_MS)).toHaveLength(1)
  })
  it('drops a delivered task once its chip has lingered', () => {
    expect(prune([record({})], DELIVERED_LINGER_MS - 1)).toHaveLength(1)
    expect(prune([record({})], DELIVERED_LINGER_MS + 1)).toHaveLength(0)
  })
  it('keeps an undelivered outcome and an interrupted task until retention runs out', () => {
    expect(prune([record({ delivered: false })], ENDED_RETENTION_MS - 1)).toHaveLength(1)
    expect(prune([record({ delivered: false })], ENDED_RETENTION_MS + 1)).toHaveLength(0)
    expect(prune([record({ state: 'interrupted' })], ENDED_RETENTION_MS - 1)).toHaveLength(1)
    expect(prune([record({ state: 'interrupted' })], ENDED_RETENTION_MS + 1)).toHaveLength(0)
  })
})
