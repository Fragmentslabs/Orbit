import type WebSocket from 'ws'
import type { AppPreferences, CompanionRequest, MessageQueueSnapshot } from '@shared/companion'
import type { ChatEvent } from '@shared/chat'
import type { ConnectedClient } from '../client'

/** Live state of the server that handlers read or call, passed in so handlers never import the server. */
export interface CompanionDeps {
  /** Tells every window and every companion that a chat or a folder changed. */
  broadcastSessionEvent(event: ChatEvent): void
  /** Streams a chat event to the phones (and desktops) that may see it. */
  forwardChatEvent(event: ChatEvent): void
  /** Last message queue the renderer pushed. */
  messageQueue(): MessageQueueSnapshot
  /** Last app preferences the renderer pushed. */
  appPreferences(): AppPreferences | null
}

/** What a domain handler gets for one request of an authenticated client. */
export interface RequestContext {
  client: ConnectedClient
  ws: WebSocket
  requestId: string
  req: CompanionRequest
  deps: CompanionDeps
}

/**
 * One domain of the companion API (git, folders, routines…). It returns `true` when the request
 * was its own (it already answered, or threw — the caller turns a throw into an error response)
 * and `false` to let the next domain try.
 */
export type DomainHandler = (ctx: RequestContext) => Promise<boolean>
