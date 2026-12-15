import { describe, expect, it } from 'vitest'
import type { TaskRecord } from '../domain/task'
import type { TaskStore } from '../ports/store'

/** What ANY store has to do: hold the records exactly as they were saved, and nothing else. */
export function describeStoreContract(name: string, make: () => TaskStore | Promise<TaskStore>): void {
  const record = (id: string, extra: Partial<TaskRecord> = {}): TaskRecord => ({
    id,
    sessionId: 's1',
    title: `Task ${id}`,
    kind: 'shell',
    label: 'sleep 1',
    state: 'running',
    startedAt: 1_000,
    delivered: false,
    ...extra,
  })

  describe(`TaskStore contract: ${name}`, () => {
    it('is empty before anything was saved', async () => {
      expect(await (await make()).load()).toEqual([])
    })

    it('returns what was saved, field for field', async () => {
      const store = await make()
      const records = [record('a'), record('b', { state: 'failed', error: 'boom', endedAt: 2_000, delivered: true })]
      await store.save(records)
      expect(await store.load()).toEqual(records)
    })

    it('replaces the previous content on every save', async () => {
      const store = await make()
      await store.save([record('a'), record('b')])
      await store.save([record('c')])
      expect((await store.load()).map((r) => r.id)).toEqual(['c'])
      await store.save([])
      expect(await store.load()).toEqual([])
    })
  })
}
