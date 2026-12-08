import type { ChatEvent } from '@shared/chat'

/**
 * In-process tap on the stream of chat events.
 *
 * Every `ChatEvent` the main process emits goes through `forwardChatEvent` (companion-server.ts),
 * which publishes it here. Modules that live next to the chat engine and need to follow a turn
 * (the voice call's agent adapter, for instance) subscribe instead of reaching into the engine.
 * Listeners run synchronously, in subscription order, and an error in one never reaches the
 * emitter or the other listeners.
 */
export type ChatEventListener = (event: ChatEvent) => void

const listeners = new Set<ChatEventListener>()

/** Subscribes to every chat event. Returns the function that unsubscribes. */
export function subscribeChatEvents(listener: ChatEventListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Hands one event to the subscribers. Called by the emission funnel only. */
export function publishChatEvent(event: ChatEvent): void {
  for (const listener of [...listeners]) {
    try {
      listener(event)
    } catch (err) {
      console.warn('[chat-event-bus] a listener threw:', err)
    }
  }
}
