/**
 * Bridges a producer that pushes values (a callback, an event bus) to a consumer that pulls them
 * with `for await`. Single consumer.
 *
 * It buffers without a bound: producers here are bounded by the work they represent (the
 * sentences of one answer), and the callbacks that feed it cannot be paused anyway. What it does
 * guarantee is clean shutdown: when the consumer stops early (`break`, `return()`), `onStop` runs
 * so the producer can be cancelled, and later pushes are dropped.
 */
export class AsyncQueue<T> implements AsyncIterable<T> {
  private readonly items: T[] = []
  private waiting: ((result: IteratorResult<T>) => void) | null = null
  private rejectWaiting: ((error: unknown) => void) | null = null
  private ended = false
  private stopped = false
  private failure: { error: unknown } | null = null

  constructor(private readonly onStop?: () => void) {}

  /** Adds a value. Ignored once the queue ended or the consumer left. */
  push(value: T): void {
    if (this.ended || this.stopped) return
    if (this.waiting) {
      const resolve = this.waiting
      this.waiting = this.rejectWaiting = null
      resolve({ value, done: false })
      return
    }
    this.items.push(value)
  }

  /** No more values: the consumer drains what is buffered, then finishes. */
  end(): void {
    if (this.ended) return
    this.ended = true
    this.flushWaiter()
  }

  /** Like `end`, but the consumer receives `error` after the buffered values. */
  fail(error: unknown): void {
    if (this.ended) return
    this.failure = { error }
    this.ended = true
    this.flushWaiter()
  }

  /** Ends the queue at once and drops what is buffered (the consumer sees the end, no error). */
  discard(): void {
    this.items.length = 0
    this.failure = null
    this.ended = true
    this.flushWaiter()
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => this.next(),
      return: async () => {
        this.stop()
        return { value: undefined, done: true }
      },
    }
  }

  private next(): Promise<IteratorResult<T>> {
    if (this.items.length > 0) return Promise.resolve({ value: this.items.shift() as T, done: false })
    if (this.ended || this.stopped) return this.finished()
    return new Promise((resolve, reject) => {
      this.waiting = resolve
      this.rejectWaiting = reject
    })
  }

  private finished(): Promise<IteratorResult<T>> {
    if (this.failure && !this.stopped) {
      const { error } = this.failure
      this.failure = null
      return Promise.reject(error)
    }
    return Promise.resolve({ value: undefined, done: true })
  }

  private flushWaiter(): void {
    if (!this.waiting || this.items.length > 0) return
    const resolve = this.waiting
    const reject = this.rejectWaiting
    this.waiting = this.rejectWaiting = null
    if (this.failure) {
      const { error } = this.failure
      this.failure = null
      reject?.(error)
    } else resolve({ value: undefined, done: true })
  }

  private stop(): void {
    if (this.stopped) return
    this.stopped = true
    this.items.length = 0
    this.flushWaiter()
    if (!this.ended) {
      this.ended = true
      this.onStop?.()
    }
  }
}
