import { describe, expect, it, vi } from 'vitest'
import type { MediaEntry } from '@shared/media'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/orbit-test' } }))

const { stampUpdated } = await import('./media')

const entry = (patch: Partial<MediaEntry> = {}): MediaEntry => ({
  id: 'dsn_a.png',
  path: '/x/dsn_a.png',
  size: 10,
  createdAt: 1000,
  source: 'chat',
  kind: 'design',
  ...patch,
})

describe('stampUpdated', () => {
  it('leaves new records alone — creation is not an edit', () => {
    expect(stampUpdated([], [entry()], 5000)[0].updatedAt).toBeUndefined()
  })

  it('stamps a record whose content changed', () => {
    const [out] = stampUpdated([entry()], [entry({ size: 99 })], 5000)
    expect(out.updatedAt).toBe(5000)
  })

  it('does not stamp a record that did not change', () => {
    const [out] = stampUpdated([entry()], [entry()], 5000)
    expect(out.updatedAt).toBeUndefined()
  })

  it('ignores bookkeeping: a fork linking a session is not an edit', () => {
    const [out] = stampUpdated([entry()], [entry({ linkedSessionIds: ['s2'] })], 5000)
    expect(out.updatedAt).toBeUndefined()
  })

  it('only stamps the record that changed', () => {
    const a = entry({ id: 'a.png' })
    const b = entry({ id: 'b.png' })
    const out = stampUpdated([a, b], [a, { ...b, name: 'renamed' }], 5000)
    expect(out[0].updatedAt).toBeUndefined()
    expect(out[1].updatedAt).toBe(5000)
  })
})
