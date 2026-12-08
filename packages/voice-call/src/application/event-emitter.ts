import type { CallEvent } from '../domain/events'
import type { Unsubscribe } from '../ports/stt'

/** Minimal synchronous event bus for call events. A throwing listener never breaks the call. */
export class CallEventEmitter {
  private readonly listeners = new Set<(event: CallEvent) => void>()

  subscribe(listener: (event: CallEvent) => void): Unsubscribe {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  emit(event: CallEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event)
      } catch {
        // A faulty subscriber must not stop the call.
      }
    }
  }
}
