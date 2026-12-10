import { useCallback, useMemo } from "react"
import { parseMessageReply, type ChatMessage, type FilePart, type SessionInfo, type SessionRevert, type UnrevertResult } from "@shared/chat"
import { parseRemoteSessionId, remoteSessionId } from "@shared/peers"
import { visibleMessageText } from "@/src/lib/message-utils"
import { peersApi } from "@/src/lib/ipc"
import { useDraftInput } from "@/src/stores/draft-input"
import { useMessageReply } from "@/src/stores/message-reply"
import { usePeersStore } from "@/src/stores/peers-store"
import { useSessionStore } from "@/src/stores/session-store"

/** The id the paired desktop knows a chat by (the namespaced one loses its `peer:<id>:` prefix). */
export function remoteIdOf(id: string): string {
  return parseRemoteSessionId(id)?.sessionId ?? id
}

/** Any companion request to a paired desktop (needs its `control` grant). */
export function useRemoteRequest(peerId: string) {
  return useCallback(
    <T,>(payload: { type: string; [key: string]: unknown }) => peersApi.request<T>(peerId, payload),
    [peerId],
  )
}

export interface RemoteSessionActions {
  /** The paired desktop gave full control and is reachable: the actions below will be accepted. */
  canAct: boolean
  request: ReturnType<typeof useRemoteRequest>
  togglePin: () => void
  toggleArchive: () => void
  rename: (title: string) => void
  remove: () => void
}

/**
 * Pin, archive, rename and delete a chat that lives on another desktop. The sidebar rows and
 * the chat header both go through here, so the request shapes exist once.
 */
export function useRemoteSessionActions(peerId: string, session: SessionInfo | undefined): RemoteSessionActions {
  const request = useRemoteRequest(peerId)
  const canAct = usePeersStore((s) => {
    const peer = s.snapshot?.peers.find((p) => p.peerId === peerId)
    return peer?.grants.control === true && !!peer.online
  })
  const id = session?.id
  const pinned = !!session?.pinned
  const archived = !!session?.archived
  return useMemo(
    () => ({
      canAct,
      request,
      togglePin: () => id && void request({ type: "sessions:pin", sessionId: remoteIdOf(id), pinned: !pinned }),
      toggleArchive: () => id && void request({ type: "sessions:archive", sessionId: remoteIdOf(id), archived: !archived }),
      rename: (title: string) => id && void request({ type: "sessions:rename", sessionId: remoteIdOf(id), title }),
      remove: () => id && void request({ type: "sessions:delete", sessionId: remoteIdOf(id) }),
    }),
    [canAct, request, id, pinned, archived],
  )
}

// ─── Fork and revert ─────────────────────────────────────────────────────────
// Not hooks: the revert action sits on a message and the bar above the composer, and both
// only need the namespaced chat id, which already says which desktop to ask.

function peerOf(id: string): { peerId: string; sessionId: string } {
  const parsed = parseRemoteSessionId(id)
  if (!parsed) throw new Error("not a remote chat")
  return parsed
}

function patchRemoteSession(id: string, patch: Partial<SessionInfo>) {
  const { peerId } = peerOf(id)
  usePeersStore.setState((s) => ({
    sessionsByPeer: {
      ...s.sessionsByPeer,
      [peerId]: (s.sessionsByPeer[peerId] ?? []).map((x) => (x.id === id ? { ...x, ...patch } : x)),
    },
  }))
}

/** Forks a chat of the paired desktop (up to `messageId`, when given) and opens the copy. */
export async function forkRemoteSession(id: string, messageId?: string): Promise<SessionInfo | null> {
  const { peerId, sessionId } = peerOf(id)
  const fork = await peersApi.request<SessionInfo>(peerId, {
    type: "sessions:fork",
    sessionId,
    ...(messageId ? { messageId } : {}),
  })
  if (!fork?.id) return null
  const namespaced = { ...fork, id: remoteSessionId(peerId, fork.id) }
  usePeersStore.setState((s) => {
    const list = s.sessionsByPeer[peerId] ?? []
    return {
      sessionsByPeer: {
        ...s.sessionsByPeer,
        [peerId]: list.some((x) => x.id === namespaced.id) ? list : [namespaced, ...list],
      },
    }
  })
  usePeersStore.getState().openSession(namespaced.id)
  return namespaced
}

interface RemoteRevertResponse {
  revert: SessionRevert
  messages: ChatMessage[]
}

/** Reverts the chat up to a user message over there, and hands that message back to the input. */
export async function revertRemoteSession(id: string, messageId: string): Promise<void> {
  const { peerId, sessionId } = peerOf(id)
  const res = await peersApi.request<RemoteRevertResponse>(peerId, { type: "sessions:revert", sessionId, messageId })
  if (!res?.revert) return
  usePeersStore.setState((s) => ({ messages: { ...s.messages, [id]: res.messages ?? s.messages[id] ?? [] } }))
  patchRemoteSession(id, { revert: res.revert })
  useSessionStore.setState({ revertNotice: null })
  const prompt = res.revert.discardedMessages?.find((m) => m.role === "user")
  if (prompt) {
    const files = prompt.parts.filter((p): p is FilePart => p.type === "file")
    const { reply, body } = parseMessageReply(visibleMessageText(prompt))
    if (reply) useMessageReply.getState().setReply(id, reply)
    useDraftInput.getState().setDraft(id, body, files)
  }
}

interface RemoteUnrevertResponse {
  messages: ChatMessage[]
  result: UnrevertResult
}

export async function unrevertRemoteSession(id: string): Promise<void> {
  const { peerId, sessionId } = peerOf(id)
  const res = await peersApi.request<RemoteUnrevertResponse>(peerId, { type: "sessions:unrevert", sessionId })
  if (!res?.result?.done) return
  usePeersStore.setState((s) => ({ messages: { ...s.messages, [id]: res.messages ?? s.messages[id] ?? [] } }))
  patchRemoteSession(id, { revert: undefined })
  const { result } = res
  const kept = (result.files?.conflicts.length ?? 0) + (result.media?.conflicts ?? 0)
  if (kept > 0 || result.files?.error) {
    useSessionStore.setState({
      revertNotice: { sessionId: id, files: result.files?.conflicts ?? [], filesError: result.files?.error, media: result.media },
    })
  }
}

export async function revertRemoteUncertain(id: string): Promise<void> {
  const { peerId, sessionId } = peerOf(id)
  const res = await peersApi.request<{ revert: SessionRevert }>(peerId, { type: "sessions:revertUncertain", sessionId })
  if (res?.revert) patchRemoteSession(id, { revert: res.revert })
}

/**
 * Puts a chat of the paired desktop in a sidebar place (drag and drop): folder, pinned and
 * archived change together. The screen follows at once; the machine confirms through its own
 * session events, which put the real state back if a request fails.
 */
export function placeRemoteSession(
  peerId: string,
  id: string,
  place: { folderId?: string | null; pinned?: boolean; archived?: boolean },
): void {
  patchRemoteSession(id, place)
  const sessionId = remoteIdOf(id)
  // One after the other: each request rewrites the same chat file over there.
  const steps: { type: string; [key: string]: unknown }[] = []
  if (place.folderId !== undefined) steps.push({ type: "sessions:move-folder", sessionId, folderId: place.folderId })
  if (place.pinned !== undefined) steps.push({ type: "sessions:pin", sessionId, pinned: place.pinned })
  if (place.archived !== undefined) steps.push({ type: "sessions:archive", sessionId, archived: place.archived })
  void steps
    .reduce<Promise<unknown>>((chain, step) => chain.then(() => peersApi.request(peerId, step)), Promise.resolve())
    .catch(() => {})
}
