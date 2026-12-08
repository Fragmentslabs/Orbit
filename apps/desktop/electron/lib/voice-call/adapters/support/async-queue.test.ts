import { describe, expect, it, vi } from 'vitest'
import { AsyncQueue } from './async-queue'

describe('AsyncQueue', () => {
  it('delivers buffered values in order, then ends', async () => {
    const q = new AsyncQueue<number>()
    q.push(1)
    q.push(2)
    q.end()
    const got: number[] = []
    for await (const v of q) got.push(v)
    expect(got).toEqual([1, 2])
  })

  it('wakes a waiting consumer', async () => {
    const q = new AsyncQueue<string>()
    const pending = q[Symbol.asyncIterator]().next()
    q.push('a')
    expect(await pending).toEqual({ value: 'a', done: false })
  })

  it('delivers buffered values before a failure, then rejects', async () => {
    const q = new AsyncQueue<number>()
    q.push(1)
    q.fail(new Error('boom'))
    const it = q[Symbol.asyncIterator]()
    expect((await it.next()).value).toBe(1)
    await expect(it.next()).rejects.toThrow('boom')
  })

  it('rejects a consumer that was already waiting', async () => {
    const q = new AsyncQueue<number>()
    const pending = q[Symbol.asyncIterator]().next()
    q.fail(new Error('late'))
    await expect(pending).rejects.toThrow('late')
  })

  it('runs onStop when the consumer leaves early, and drops later pushes', async () => {
    const onStop = vi.fn()
    const q = new AsyncQueue<number>(onStop)
    q.push(1)
    for await (const _ of q) break
    expect(onStop).toHaveBeenCalledTimes(1)
    q.push(2)
    expect((await q[Symbol.asyncIterator]().next()).done).toBe(true)
  })

  it('does not call onStop when the producer already ended', async () => {
    const onStop = vi.fn()
    const q = new AsyncQueue<number>(onStop)
    q.push(1)
    q.end()
    for await (const _ of q) break
    expect(onStop).not.toHaveBeenCalled()
  })

  it('discard drops the buffer and ends a waiting consumer without error', async () => {
    const q = new AsyncQueue<number>()
    q.push(1)
    q.discard()
    expect((await q[Symbol.asyncIterator]().next()).done).toBe(true)
    const waiting = new AsyncQueue<number>()
    const pending = waiting[Symbol.asyncIterator]().next()
    waiting.discard()
    expect((await pending).done).toBe(true)
  })
})
