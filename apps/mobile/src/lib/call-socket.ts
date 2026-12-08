/**
 * What the streaming call needs from the companion socket, beyond `send`/`subscribe`: a
 * fire-and-forget write (audio frames must not create a tracked, timing-out request each) and the
 * socket's unsent byte count. `CompanionWebSocket.notify` / `.bufferedAmount` provide them; an
 * older client package without them makes `callSocketOf` return null and the app keeps using the
 * old call.
 */
import type { ApiResponse, CompanionEvent, CompanionRequest } from '@orbit/shared'
import { useConnectionStore } from '~/stores/connection-store'

export interface CallSocket {
  request(req: CompanionRequest): Promise<ApiResponse>
  notify(req: CompanionRequest): boolean
  bufferedAmount(): number
  subscribe(type: string, handler: (event: CompanionEvent) => void): () => void
  onDisconnect(handler: () => void): () => void
}

interface MaybeNotifying {
  notify?: (req: CompanionRequest) => boolean
  bufferedAmount?: () => number
}

export function callSocketOf(client: ReturnType<typeof useConnectionStore.getState>['wsClient']): CallSocket | null {
  const extra = client as unknown as MaybeNotifying
  if (typeof extra.notify !== 'function') return null
  return {
    request: (req) => client.send(req),
    notify: (req) => extra.notify!(req),
    bufferedAmount: () => extra.bufferedAmount?.() ?? 0,
    subscribe: (type, handler) => client.subscribe(type, handler),
    onDisconnect: (handler) =>
      client.onStateChange((state) => {
        if (state.status !== 'connected') handler()
      }),
  }
}

/** True when this build can run the streaming call. */
export function realtimeCallSupported(): boolean {
  return callSocketOf(useConnectionStore.getState().wsClient) !== null
}
