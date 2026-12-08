/** The pairing handshake, the response envelope and the wire message. */

import type { CompanionEvent, CompanionRequest } from './protocol'

/** PIN generated on the desktop for pairing (6 digits). */
export type PairingPin = string

/** Reason for rejection at authentication. */
export type AuthRejectReason = 'invalid_pin' | 'already_paired' | 'rate_limited'

export interface AuthRequest {
  type: 'auth'
  /** Pairing PIN — required only on the first pairing. */
  pin?: PairingPin
  /** Persistent device token, issued in the auth:ok of the first
   *  pairing. It allows reconnecting without a PIN (which expires in 5 min). */
  token?: string
  deviceName?: string
}

export interface AuthOkResponse {
  type: 'auth:ok'
  deviceName: string
  serverVersion: string
  /** Persistent token of the device — the app keeps it and uses it on the next
   *  connections instead of the PIN. */
  deviceToken?: string
}

export interface AuthErrorResponse {
  type: 'auth:error'
  reason: AuthRejectReason
}

export interface ApiResponse {
  type: 'api:response'
  /** Request ID (to correlate request ↔ response) */
  requestId: string
  ok: boolean
  data?: unknown
  error?: string
}

/** Message wrapped in the WebSocket (all messages go through this envelope). */
export interface WsMessage {
  /** Unique ID of the message (for request/response matching). */
  id: string
  /** Payload: request from the client or response/event from the server. */
  payload: CompanionRequest | CompanionEvent
}

let _msgId = 0


/**
 * `error` of `messages:send` when the session is still running on the desktop.
 * A new send in a running session ABORTS the current turn (that is how the
 * engine switches turns), so the desktop refuses and the app gives the message back to the
 * queue until the session becomes free.
 */
export const SESSION_BUSY_ERROR = 'session_busy'

export function newMessageId(): string {
  return `msg_${Date.now().toString(36)}_${(++_msgId).toString(36)}`
}
