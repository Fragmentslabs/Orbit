import crypto from 'node:crypto'
import { WebSocket } from 'ws'
import type { ApiResponse, CompanionEvent, WsMessage } from '@shared/companion'

/** The wire format of the companion socket: every payload travels in an envelope with an id. */
export function wrap(payload: CompanionEvent): string {
  return JSON.stringify({ id: crypto.randomUUID(), payload } satisfies WsMessage)
}

export function send(ws: WebSocket, payload: CompanionEvent): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(wrap(payload))
  }
}

export function sendResponse(ws: WebSocket, requestId: string, ok: boolean, data?: unknown, error?: string): void {
  send(ws, { type: 'api:response', requestId, ok, data, error } satisfies ApiResponse)
}
