/** Events and notices the desktop pushes that are not tied to one domain. */

import type { MemoryEvent } from '../memory'
import type { PipelineEvent } from '../pipeline'
import type { RoutineEvent } from '../routines'

/** Chat event relayed from the desktop (mirrors of ChatEvent). */
export interface ChatEventMessage {
  type: 'chat:event'
  event: unknown // ChatEvent from shared/chat.ts
}

/** Routine event relayed from the desktop (mirrors of the RoutineEvent). */
export interface RoutineEventMessage {
  type: 'routines:event'
  event: RoutineEvent
}

/** Memory event relayed to a desktop paired with full control (the phone does not need it). */
export interface MemoryEventMessage {
  type: 'memory:event'
  event: MemoryEvent
}

/** Pipeline event relayed from the desktop (mirrors of the PipelineEvent):
 *  tasks finishing, phases advancing, progress/thinking/tools live. */
export interface PipelineEventMessage {
  type: 'pipeline:event'
  event: PipelineEvent
}

/** Notification of a new pending permission/question. */
export interface PendingAskNotification {
  type: 'notify:pending-ask'
  sessionId: string
  requestId: string
  kind: 'permission' | 'question'
  /**
   * Text of the request (claim or first question). Empty when the item does not bring its own
   * text — in that case the mobile app applies its translated fallback,
   * which is the language of the phone (the desktop translates its own, see lib/i18n.ts).
   */
  title: string
  questions?: unknown[]
}

/** Notification of a new assistant message. */
export interface NewMessageNotification {
  type: 'notify:new-message'
  sessionId: string
  sessionTitle: string
  messagePreview: string
}

/** Desktop status (online, active sessions, etc). */
export interface StatusUpdate {
  type: 'status:update'
  online: boolean
  activeSessions: number
  pendingAsks: number
  uptime: number
}
