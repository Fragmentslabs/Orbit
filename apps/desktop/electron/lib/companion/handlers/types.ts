import type WebSocket from 'ws'
import type { CompanionRequest } from '@shared/companion'

/** What a domain handler gets for one request of an authenticated client. */
export interface RequestContext {
  ws: WebSocket
  requestId: string
  req: CompanionRequest
}

/**
 * One domain of the companion API (git, folders, routines…). It returns `true` when the request
 * was its own (it already answered, or threw — the caller turns a throw into an error response)
 * and `false` to let the next domain try.
 */
export type DomainHandler = (ctx: RequestContext) => Promise<boolean>
