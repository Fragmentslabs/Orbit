import { useEffect, useState } from "react"
import type { FolderInitStatusResponse } from "@shared/companion"
import { modelSupportsVision, type ChatMessage, type FilePart, type SessionInfo } from "@shared/chat"
import { remoteSessionId } from "@shared/peers"
import { InitProjectCardView } from "@/src/components/init-project-card"
import { VisionHintView } from "@/src/components/vision-hint-card"
import { useEnvProviders } from "@/src/hooks/use-env-providers"
import { peersApi } from "@/src/lib/ipc"
import { remoteModeActive, remoteModel } from "@/src/lib/remote-composer-state"
import { EMPTY_SYNC } from "@/src/lib/remote-sync"
import { useInitStore } from "@/src/stores/init-store"
import { EMPTY_LIST, usePeersStore } from "@/src/stores/peers-store"
import { usePendingAttachmentsStore } from "@/src/stores/pending-attachments"
import { useRemoteSyncStore } from "@/src/stores/remote-sync-store"

/**
 * The cards the local chat keeps in the strip above the input, for a chat on another desktop:
 * the project-init offer (code) and the vision notice. Same cards, fed by that machine's mirrors.
 * (The compaction offer lives in the conversation, see remote-messages-source; the agent's
 * questions sit in this same strip already, so there is no off-screen shortcut to them.)
 */
export function RemoteChatCards({ peerId, sessionId, directory, kind }: {
  peerId: string
  /** Namespaced id of the open chat; none on the new-chat screen. */
  sessionId?: string
  /** The project folder the chat works in (code). */
  directory?: string
  kind: "chat" | "code"
}) {
  return (
    <>
      {kind === "code" && directory ? <RemoteInitCard peerId={peerId} sessionId={sessionId} directory={directory} /> : null}
      <RemoteVisionHint peerId={peerId} sessionId={sessionId} kind={kind} />
    </>
  )
}

function RemoteInitCard({ peerId, sessionId, directory }: { peerId: string; sessionId?: string; directory: string }) {
  const control = usePeersStore((s) => s.snapshot?.peers.find((p) => p.peerId === peerId)?.grants.control === true)
  const sessions = usePeersStore((s) => s.sessionsByPeer[peerId] ?? EMPTY_LIST) as SessionInfo[]
  const openSession = usePeersStore((s) => s.openSession)
  const key = `${peerId}:${directory}`
  const dismissed = useInitStore((s) => s.dismissed.includes(key))
  const dismiss = useInitStore((s) => s.dismiss)
  const [initialized, setInitialized] = useState<boolean | undefined>(undefined)
  const sync = useRemoteSyncStore((s) => s.byPeer[peerId])
  const raw = sessionId ? sessions.find((s) => s.id === sessionId)?.id : undefined

  useEffect(() => {
    setInitialized(undefined)
    if (!control) return
    let alive = true
    void peersApi
      .request<FolderInitStatusResponse>(peerId, { type: "folders:init-status", directory })
      .then((status) => alive && setInitialized(status.initialized && !status.running))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [peerId, directory, control])

  const hasPreviousChat = sessions.some((s) => s.id !== sessionId && s.directory === directory)
  if (!control || dismissed || hasPreviousChat || initialized !== false) return null

  const analyze = async () => {
    dismiss(key)
    const created = await peersApi.request<SessionInfo>(peerId, { type: "sessions:create", mode: "code" })
    if (!created?.id) return
    // The analysis chat keeps the model of the chat that shows the card.
    const model = raw ? remoteModel(sync ?? EMPTY_SYNC, raw.split(":").pop(), null) : null
    if (model) await peersApi.request(peerId, { type: "models:select", ...model, sessionId: created.id }).catch(() => {})
    const id = remoteSessionId(peerId, created.id)
    usePeersStore.setState((s) => ({ messages: { ...s.messages, [id]: s.messages[id] ?? [] } }))
    openSession(id)
    await usePeersStore.getState().send(id, "/init", { options: { initMode: true }, directory })
  }

  return (
    <div className="mx-auto w-full max-w-2xl pb-2">
      <InitProjectCardView onAnalyze={() => void analyze()} onLater={() => dismiss(key)} />
    </div>
  )
}

/** The image reaches a model that cannot see it and Vision mode is off — same condition as at home. */
function RemoteVisionHint({ peerId, sessionId, kind }: { peerId: string; sessionId?: string; kind: "chat" | "code" }) {
  const { catalog } = useEnvProviders()
  const sync = useRemoteSyncStore((s) => s.byPeer[peerId]) ?? EMPTY_SYNC
  const messages = usePeersStore((s) => (sessionId ? s.messages[sessionId] : undefined)) as ChatMessage[] | undefined
  const hasPendingImage = usePendingAttachmentsStore((s) => !!s.imagesByKey[sessionId ?? "draft"])
  const [dismissed, setDismissed] = useState(false)
  const raw = sessionId?.split(":").pop()
  const selected = remoteModel(sync, raw, null)
  const modelVision = selected ? modelSupportsVision(catalog[selected.providerId], selected.modelId) : true
  const visionOn = remoteModeActive(sync, kind, "vision", raw)
  const hasSentImage = !!messages?.some((m) => m.role === "user" && m.parts.some((p) => p.type === "file" && (p as FilePart).mime.startsWith("image/")))

  // A dismissed notice only counts for the current image: attaching a new one shows it again.
  useEffect(() => {
    if (hasPendingImage) setDismissed(false)
  }, [hasPendingImage])

  if (modelVision || visionOn || dismissed || !(hasPendingImage || hasSentImage)) return null
  // Turning Vision on needs a vision model set up on that machine; without one there is nothing to offer from here.
  const configured = !!sync.workerConfig.visionModel
  return (
    <VisionHintView
      onConfigure={
        configured && raw
          ? () => void peersApi.request(peerId, { type: "modes:select", mode: "vision", value: true, sessionId: raw }).catch(() => {})
          : undefined
      }
      onDismiss={() => setDismissed(true)}
    />
  )
}
