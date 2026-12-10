/** Chats: list, search, read, send, create, rename, pin, archive, move, delete, fork and revert. */

import type { AskItem, FilePart, OrchestrationPlan, PlanReview, SendMessageOptions, SessionMode, WorkerModelConfig } from '../chat'

export interface ListSessionsRequest {
  type: 'sessions:list'
}

export interface SearchSessionsRequest {
  type: 'sessions:search'
  query: string
}

/**
 * Session state that does not come with the messages: orchestration plan, plan
 * review and pending requests (permission/question). The phone knew the three of
 * them only from the live events, so reopening the conversation — or pairing
 * after the card had already been emitted — made the cards vanish even with the
 * request still pending.
 */
export interface GetSessionStateRequest {
  type: 'session:state'
  sessionId: string
}

/** Pending request as the desktop persists it: AskItem + batch grouping. */
export type PendingAskState = AskItem & { batchId?: string }

export interface SessionStateResponse {
  planReview?: PlanReview
  plan?: OrchestrationPlan
  /** Authoritative list of the session's pending requests (empty = none). */
  pendingAsks?: PendingAskState[]
}

/**
 * Sessions with an engine running on the desktop (chat, loop, orchestration).
 * The phone knew that only from the live status events: connecting in the middle
 * of a run showed the conversation stopped, and reconnecting after it finished
 * left the spinner stuck. Mirrors the 'chat:running' IPC the renderer uses after
 * a reload.
 */
export interface GetRunningSessionsRequest {
  type: 'sessions:running'
}

/** Summarizes the chat's history now (the compaction card's "compact here"). */
export interface CompactSessionRequest {
  type: 'session:compact'
  sessionId: string
}

/**
 * Opens a NEW chat that continues this one from a brief the agent writes (the compaction card's
 * "continue in a new chat"). Answers the new chat, or null when no brief could be made (the
 * chat is running, or it has no model yet).
 */
export interface ContinueSessionRequest {
  type: 'session:continue'
  sessionId: string
}

/**
 * Chats finished with something the person has not read yet, on THIS desktop. The unread
 * state lives in its renderer; a paired desktop reads it here and follows `unread:change`.
 */
export interface GetUnreadSessionsRequest {
  type: 'sessions:unread'
}

/** The chat was seen on another desktop: this one clears its own unread mark too. */
export interface MarkSessionReadRequest {
  type: 'sessions:mark-read'
  sessionId: string
}

/** The set of unread chats changed (whole list, like `queue:change`). */
export interface UnreadChangeEvent {
  type: 'unread:change'
  ids: string[]
}

export interface GetMessagesRequest {
  type: 'messages:get'
  sessionId: string
  limit?: number
  /** Number of most recent messages already loaded; used for paging upwards. */
  offset?: number
}

export interface SendMessageRequest {
  type: 'messages:send'
  sessionId: string
  text: string
  providerId?: string
  modelId?: string
  /** Input modes (search, browser, thinking, simple, brain…). */
  options?: SendMessageOptions
  /** Files attached to the user's message */
  files?: FilePart[]
  /** Workers' model (subagents/orchestration), configured in the app. */
  workerModel?: WorkerModelConfig
  /** Delegated vision model (Vision mode), configured in the app. */
  visionModel?: WorkerModelConfig
  /** Main folder (code mode) — persists in the session when sending. */
  directory?: string
  /** Additional folders (code mode). */
  extraDirectories?: string[]
  /** Loop mode configuration. Same shape as the engine's SendMessageInput —
   *  without it the desktop fell back to the default, ignoring what was configured in the app. */
  loopConfig?: { maxIterations: number }
}

export interface CreateSessionRequest {
  type: 'sessions:create'
  mode: SessionMode
  title?: string
  /**
   * The agent the new chat runs with: a built-in craft (`fragment`, `motion`, `design`) or an agent
   * of the person (`agent:<id>`). Absent = the general setup. A profile the host does not know is
   * ignored, so the chat is created with the general setup instead of failing.
   */
  profile?: string
}

export interface AbortRequest {
  type: 'chat:abort'
  sessionId: string
}

export interface ApproveAskRequest {
  type: 'ask:reply'
  requestId: string
  value: unknown
}

export interface GetStatusRequest {
  type: 'status:get'
}

export interface RenameSessionRequest {
  type: 'sessions:rename'
  sessionId: string
  title: string
}

export interface PinSessionRequest {
  type: 'sessions:pin'
  sessionId: string
  pinned: boolean
}

export interface ArchiveSessionRequest {
  type: 'sessions:archive'
  sessionId: string
  archived: boolean
}

export interface DeleteSessionRequest {
  type: 'sessions:delete'
  sessionId: string
}

export interface ForkSessionRequest {
  type: 'sessions:fork'
  sessionId: string
  messageId?: string
}

export interface MoveSessionToFolderRequest {
  type: 'sessions:move-folder'
  sessionId: string
  folderId: string | null
}

/** Points the chat at another working folder (a worktree): the next message already runs there. */
export interface SetSessionDirectoryRequest {
  type: 'sessions:set-directory'
  sessionId: string
  directory: string
  /** The attached folders, replaced as a whole when given (absent = they stay as they are). */
  extraDirectories?: string[]
}

export interface RevertSessionRequest {
  type: 'sessions:revert'
  sessionId: string
  messageId: string
}

export interface UnrevertSessionRequest {
  type: 'sessions:unrevert'
  sessionId: string
}

/** Also reverts the files of uncertain author of the active revert. */
export interface RevertUncertainSessionRequest {
  type: 'sessions:revertUncertain'
  sessionId: string
}
