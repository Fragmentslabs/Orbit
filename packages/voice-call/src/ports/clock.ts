/** Opaque handle returned by `Clock.setTimeout`. */
export type TimerHandle = unknown

/**
 * Time source of a call. Everything time-dependent (silence windows, merge windows, latency
 * metrics) goes through it so tests can drive the call with a fake clock instead of real waiting.
 */
export interface Clock {
  /** Milliseconds on a monotonic clock. Only differences are meaningful. */
  now(): number
  setTimeout(callback: () => void, delayMs: number): TimerHandle
  clearTimeout(handle: TimerHandle): void
}

export const systemClock: Clock = {
  now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}
