import type { ChatMessage, MessagePart } from '@shared/chat'
import {
  rewriteMediaPart as rewriteMediaPartOne,
  rewriteMessage as rewriteMessageMedia,
  rewriteMessages as rewriteMessagesMedia,
} from '../companion-media'
import { HTTP_PORT as COMPANION_HTTP_PORT } from '../companion-http'
import { createAssetToken } from '../companion-token'
import type { ConnectedClient } from './client'

// ─── Media URL Rewriting ─────────────────────────────────────────────────────
// The mobile app has no access to the orbit-media:// protocol (registered only in the
// Electron main process), so the image URLs are rewritten to
// http://<client-host>:3848/api/media/<id>?t=<signed token> on delivery —
// both in the history (messages:get) and in the streaming (chat:event). The URL is
// built with the host the client itself used to connect, which is the only
// address the phone can reach.

export function mediaBaseUrl(client: ConnectedClient): string {
  return `http://${client.mediaHost}:${COMPANION_HTTP_PORT}`
}

/** The rewriting lives in companion-media.ts (pure and tested); here only the
 *  token factory enters, which depends on the persisted secret. */
export const rewriteMessage = (msg: ChatMessage, base: string) =>
  rewriteMessageMedia(msg, base, createAssetToken)
export const rewriteMessages = (msgs: ChatMessage[], base: string) =>
  rewriteMessagesMedia(msgs, base, createAssetToken)
export const rewriteMediaPart = (part: MessagePart, base: string) =>
  rewriteMediaPartOne(part, base, createAssetToken)
