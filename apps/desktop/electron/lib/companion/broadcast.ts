import { WebSocket } from 'ws'
import { publishChatEvent } from '../chat-event-bus'
import { BrowserWindow } from 'electron'
import type { CompanionEvent, SessionModeOverrides, SessionModeChangeEvent, SessionToolsOverrides, SessionToolsChangeEvent, SessionPrefsSnapshot, SessionPrefsChangeEvent, ReasoningPrefsMap, ReasoningPrefsChangeEvent, RotationChangeEvent, SourcesChangedEvent, FragmentsChangedEvent, FragmentsPermissionAskEvent, WorkerConfigSnapshot, WorkerConfigChangeEvent, AppPreferences, AppPreferencesChangeEvent, MessageQueueSnapshot, MessageQueueChangeEvent, UnreadChangeEvent } from '@shared/companion'
import type { ChatEvent, ChatMessage, RotationConfig } from '@shared/chat'
import type { RoutineEvent } from '@shared/routines'
import type { PipelineEvent } from '@shared/pipeline'
import type { LiveState } from '@shared/live'
import type { MemoryEvent } from '@shared/memory'
import { setGlobalMode } from '../permission/global-mode'
import { mediaBaseUrl, rewriteMediaPart, rewriteMessage, rewriteMessages } from './media-urls'
import { clients } from './clients'
import { wrap } from './wire'
import { fragmentEvents } from '../fragments/fragment-store'
import type { FragmentCapability } from '@shared/fragments'
import { hasUnresolvedPiece, resolvePart, resolvePieceIds } from '../companion-pieces'
import { onDocumentsChanged } from '../session-documents'
import { receivesMemoryEvents, receivesNotifications, receivesSyncEvents, receivesWorkEvents } from '../client-capabilities'

/** Everything the desktop pushes to connected companions: chat events, routine/pipeline/memory events, and the settings mirrors the renderer sends. */

/** Notifies both the authenticated companions and the desktop windows
 *  (the same 'chat:event' channel the renderer already listens to) — it keeps both
 *  sides in sync when a session/folder changes by either of them. */
/**
 * Propagates a session/folder change to every window and to the companions.
 * Exported because the maintenance tools (tools/sessions.ts) mutate
 * sessions through the main and need the renderer to follow.
 */
export function broadcastSessionEvent(event: ChatEvent) {
  forwardChatEvent(event)
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('chat:event', event)
    }
  }
}

// ─── Event Forwarding (Desktop → Companion) ──────────────────────────────────

/**
 * Hook on broadcastChatEvent: it relays every ChatEvent to
 * every authenticated companion.
 */
export function forwardChatEvent(event: ChatEvent): void {
  publishChatEvent(event)
  // The piece tools carry no id in their input or result: the main resolves it against the
  // registry (the phone cannot), which is async. Only events with such a part wait for it.
  const pending =
    event.type === 'message'
      ? hasUnresolvedPiece([event.message])
      : event.type === 'messages'
        ? hasUnresolvedPiece(event.messages)
        : event.type === 'part'
          ? hasUnresolvedPiece([{ parts: [event.part] } as ChatMessage])
          : false
  if (!pending) {
    sendChatEvent(event, event)
    return
  }
  const sessionId = (event as { sessionId: string }).sessionId
  void (async () => {
    let resolved: ChatEvent = event
    try {
      if (event.type === 'message') {
        resolved = { ...event, message: (await resolvePieceIds([event.message], sessionId))[0] }
      } else if (event.type === 'messages') {
        resolved = { ...event, messages: await resolvePieceIds(event.messages, sessionId) }
      } else if (event.type === 'part') {
        resolved = { ...event, part: await resolvePart(event.part, sessionId) }
      }
    } catch {
      // the card is a nicety: the raw event still goes out
    }
    sendChatEvent(event, resolved)
  })()
}

/** `raw` goes to a desktop peer untouched; the phones get `resolved` with its addresses signed. */
function sendChatEvent(raw: ChatEvent, resolved: ChatEvent): void {
  for (const client of clients) {
    if (!client.authenticated || client.ws.readyState !== WebSocket.OPEN) continue
    if (client.kind === 'desktop') {
      // Raw: the peer's main proxies orbit-* (see messages:get).
      client.ws.send(wrap({ type: 'chat:event', event: raw } as CompanionEvent))
      continue
    }
    const base = mediaBaseUrl(client)
    let out: ChatEvent = resolved
    if (resolved.type === 'message') {
      const rewritten = rewriteMessage(resolved.message, base)
      if (rewritten) out = { ...resolved, message: rewritten }
    } else if (resolved.type === 'messages') {
      const rewritten = rewriteMessages(resolved.messages, base)
      if (rewritten) out = { ...resolved, messages: rewritten }
    } else if (resolved.type === 'part') {
      const rewritten = rewriteMediaPart(resolved.part, base)
      if (rewritten) out = { ...resolved, part: rewritten }
    }
    client.ws.send(wrap({ type: 'chat:event', event: out } as CompanionEvent))
  }
}

/** Relays a RoutineEvent to every authenticated companion. */
export function forwardRoutineEvent(event: RoutineEvent): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesWorkEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'routines:event', event } as CompanionEvent))
  }
}

/** Memory changes, for the desktops that show the Memories page of this machine. */
export function forwardMemoryEvent(event: MemoryEvent): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesMemoryEvents(client)) continue
    if (client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'memory:event', event } as CompanionEvent))
  }
}

/**
 * A design canvas changed on this machine's disk, for the desktops that may be editing it. Same
 * audience as the Memories page (a full-control desktop, never the phone): the file itself is read
 * again through the pinned connection.
 */
export function forwardDesignChanged(change: { id: string; files?: string[] }): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesMemoryEvents(client)) continue
    if (client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'design:event', id: change.id, files: change.files } as unknown as CompanionEvent))
  }
}

/** Which artboards a machine has selected on a design canvas, for the desktops that may have it open. */
export function forwardDesignPresence(presence: { id: string; from: string; name: string; files: string[] }): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesMemoryEvents(client)) continue
    if (client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'design:presence', ...presence } as unknown as CompanionEvent))
  }
}

/** A motion composition changed on this machine's disk, for the desktops with a tab open on it. */
export function forwardMotionChanged(change: { id: string }): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesMemoryEvents(client)) continue
    if (client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'motion:event', id: change.id } as unknown as CompanionEvent))
  }
}

/** How far a render asked by a paired desktop is — the thin line of that desktop's tab header. */
export function forwardMotionProgress(progress: { id: string; frame: number; total: number }): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesMemoryEvents(client)) continue
    if (client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'motion:progress', ...progress } as unknown as CompanionEvent))
  }
}

/** A render run for a paired desktop ended: the result (a transfer to download) or why it failed. */
export function forwardMotionRenderDone(done: { id: string; ok: boolean; response?: unknown; error?: string }): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesMemoryEvents(client)) continue
    if (client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'motion:render-done', ...done } as unknown as CompanionEvent))
  }
}

/** Browser/computer live view: a small state push; the phone pulls the frame over HTTP. */
export function forwardLiveState(state: LiveState): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesWorkEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'live:event', state } as CompanionEvent))
  }
}

/** Relays a PipelineEvent to every authenticated companion. */
export function forwardPipelineEvent(event: PipelineEvent): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesWorkEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'pipeline:event', event } as CompanionEvent))
  }
}

/** Pushes the per-session model map (renderer → main) to every
 *  companion — it keeps the mobile on the SAME model per chat as the desktop. */
export function broadcastSessionModels(
  overrides: Record<string, { providerId: string; modelId: string }>,
): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'session:model-change', overrides } as unknown as CompanionEvent))
  }
}

/** Rotation state (list + choice per chat) pushed to the companions —
 *  without it the phone would open without the rotations created on the desktop. */
export function broadcastRotationConfig(config: RotationConfig): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'rotation:change', config } satisfies RotationChangeEvent))
  }
}

/** The set of sources changed (any scope): each phone refetches the list it has open.
 *  Debounced because adding one file notifies more than once. */
let sourcesTimer: ReturnType<typeof setTimeout> | null = null
export function broadcastSourcesChanged(): void {
  if (sourcesTimer) return
  sourcesTimer = setTimeout(() => {
    sourcesTimer = null
    for (const client of clients) {
      if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
      client.ws.send(wrap({ type: 'sources:changed' } satisfies SourcesChangedEvent))
    }
  }, 150)
}
onDocumentsChanged(broadcastSourcesChanged)

/** A fragment changed (written by the agent, renamed, pinned) or went away: each phone reads the list
 *  again, and the one that has it open reloads the page when the revision moved. */
export function broadcastFragmentsChanged(event: Omit<FragmentsChangedEvent, 'type'>): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'fragments:changed', ...event } satisfies FragmentsChangedEvent))
  }
}
fragmentEvents.on('updated', (event: { fragmentId: string; revision: number }) =>
  broadcastFragmentsChanged({ fragmentId: event.fragmentId, revision: event.revision }),
)
fragmentEvents.on('permission-ask', (event: { fragmentId: string; capability: FragmentCapability }) => {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'fragments:permission-ask', ...event } satisfies FragmentsPermissionAskEvent))
  }
})
fragmentEvents.on('removed', (event: { fragmentId: string }) =>
  broadcastFragmentsChanged({ fragmentId: event.fragmentId, removed: true }),
)

/** Same idea as broadcastSessionModels, for the modes active per chat
 *  (research, browser, plan, subagents, orchestration, vision, simple and
 *  brain) — without this the phone opens every chat on its own defaults. */
export function broadcastSessionModes(overrides: SessionModeOverrides): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'session:mode-change', overrides } satisfies SessionModeChangeEvent))
  }
}

/** Tools per chat (sessionId → subset of MCP servers) pushed to the companions —
 *  it keeps the same selection open on the phone as on the desktop. */
export function broadcastSessionTools(overrides: SessionToolsOverrides): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'session:tools-change', overrides } satisfies SessionToolsChangeEvent))
  }
}

/** Per-chat thinking and autonomy (sessionId → preference) pushed to the
 *  companions — without it the phone would open every chat on the device defaults. */
export function broadcastSessionPrefs(prefs: SessionPrefsSnapshot): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'session:prefs-change', prefs } satisfies SessionPrefsChangeEvent))
  }
}

/** Last queue pushed by the renderer — the phone's 'queue:get' on connecting. */
export let messageQueueCache: MessageQueueSnapshot = {}

/** Renderer message queue, pushed to the companions on every change. The
 *  attachments go without the content: the phone only shows that they exist, and a photo as
 *  a data URL would cross the network on every queue edit. */
export function broadcastMessageQueue(queues: MessageQueueSnapshot): void {
  const leve: MessageQueueSnapshot = {}
  for (const [sessionId, items] of Object.entries(queues)) {
    leve[sessionId] = items.map((m) =>
      m.files?.length ? { ...m, files: m.files.map((f) => ({ ...f, url: '' })) } : m,
    )
  }
  messageQueueCache = leve
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'queue:change', queues: leve } satisfies MessageQueueChangeEvent))
  }
}

/** Last set of unread chats the renderer pushed (what 'sessions:unread' answers). */
let unreadCache: string[] = []

/** Chats with news nobody has read, pushed to the paired DESKTOPS on every change so
 *  the other machine shows the same bullet and clears it when the chat is seen here. The
 *  phone has no such mark, so it is not sent. */
export function broadcastUnread(ids: string[]): void {
  const same = ids.length === unreadCache.length && ids.every((id, i) => id === unreadCache[i])
  unreadCache = ids
  if (same) return
  for (const client of clients) {
    if (!client.authenticated || client.kind !== 'desktop' || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'unread:change', ids } satisfies UnreadChangeEvent))
  }
}

export function getUnread(): string[] {
  return unreadCache
}

/** Thinking per model (toggle + variant) pushed to the companions — without it
 *  the mobile opens every chat with its own default thinking. */
export function broadcastReasoningPrefs(prefs: ReasoningPrefsMap): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'reasoning:change', prefs } satisfies ReasoningPrefsChangeEvent))
  }
}

/** Configuration of the delegated modes (subagent/orchestration workers and
 *  vision) — global, not per chat. */
export function broadcastWorkerConfig(config: WorkerConfigSnapshot): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'worker-config:change', config } satisfies WorkerConfigChangeEvent))
  }
}

/** Snapshot of the app preferences, pushed by the renderer. The cache here
 *  serves the 'prefs:get' of whoever connects after the last change. */
export let appPreferences: AppPreferences | null = null

export function getAppPreferences(): AppPreferences | null {
  return appPreferences
}

/** Preferences changed on the desktop → mirrors them on every companion. */
export function broadcastAppPreferences(prefs: AppPreferences): void {
  appPreferences = prefs
  // Turns in progress that follow the selector read from here on every tool.
  setGlobalMode(prefs.permissionMode)
  const payload = wrap({ type: 'prefs:change', prefs } satisfies AppPreferencesChangeEvent)
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(payload)
  }
}

/**
 * Notifies the companion about a pending permission/question.
 */
export function notifyCompanionAsk(
  sessionId: string,
  requestId: string,
  kind: 'permission' | 'question',
  title: string,
  questions?: unknown[],
): void {
  const notification: CompanionEvent = {
    type: 'notify:pending-ask',
    sessionId,
    requestId,
    kind,
    title,
    questions,
  }
  const payload = wrap(notification)
  for (const client of clients) {
    if (client.authenticated && receivesNotifications(client) && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(payload)
    }
  }
}

/**
 * Notifies the companion about a new assistant message.
 */
export function notifyCompanionMessage(
  sessionId: string,
  sessionTitle: string,
  messagePreview: string,
): void {
  const notification: CompanionEvent = {
    type: 'notify:new-message',
    sessionId,
    sessionTitle,
    messagePreview,
  }
  const payload = wrap(notification)
  for (const client of clients) {
    if (client.authenticated && receivesNotifications(client) && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(payload)
    }
  }
}

/** Last message queue the renderer pushed (what 'queue:get' answers). */
export function getMessageQueue(): MessageQueueSnapshot {
  return messageQueueCache
}
