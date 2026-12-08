import type { Clock, TimerHandle } from '../ports/clock'

/** How many microtask turns are let through after each step so async code can settle. */
const MICROTASK_TURNS = 100

interface Timer {
  readonly id: number
  readonly at: number
  readonly callback: () => void
}

/** A clock that only moves when told to. `advance` runs due timers in order and lets promises settle. */
export class FakeClock implements Clock {
  private time = 0
  private sequence = 0
  private readonly timers = new Map<number, Timer>()

  now(): number {
    return this.time
  }

  setTimeout(callback: () => void, delayMs: number): TimerHandle {
    const id = ++this.sequence
    this.timers.set(id, { id, at: this.time + Math.max(0, delayMs), callback })
    return id
  }

  clearTimeout(handle: TimerHandle): void {
    this.timers.delete(handle as number)
  }

  get pendingTimers(): number {
    return this.timers.size
  }

  /** Moves time forward by `ms`, firing every timer that falls due on the way. */
  async advance(ms: number): Promise<void> {
    const target = this.time + ms
    for (;;) {
      await this.flush()
      const next = this.nextDue(target)
      if (!next) break
      this.time = next.at
      this.timers.delete(next.id)
      next.callback()
    }
    this.time = target
    await this.flush()
  }

  /** Lets pending promise callbacks run without moving time. */
  async flush(): Promise<void> {
    for (let i = 0; i < MICROTASK_TURNS; i++) await Promise.resolve()
  }

  private nextDue(limit: number): Timer | null {
    let best: Timer | null = null
    for (const timer of this.timers.values()) {
      if (timer.at > limit) continue
      if (!best || timer.at < best.at || (timer.at === best.at && timer.id < best.id)) best = timer
    }
    return best
  }
}

/** Resolves after `ms` on `clock`, or as soon as `signal` aborts. */
export function sleep(clock: Clock, ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const onAbort = (): void => {
      clock.clearTimeout(handle)
      resolve()
    }
    const handle = clock.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
