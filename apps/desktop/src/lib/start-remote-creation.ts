import type { SessionMode } from "@shared/chat"
import { useDraftInput } from "@/src/stores/draft-input"
import { useRemotePendingProfile } from "@/src/stores/remote-pending-profile"
import { usePeersStore } from "@/src/stores/peers-store"
import { CREATION_AGENT, type CreationKind } from "@/src/lib/start-creation"

/** The agent the next new chat of the other desktop is born with (cleared once it is used). */
export const takePendingRemoteProfile = (): string | null => {
  const profile = useRemotePendingProfile.getState().profile
  useRemotePendingProfile.getState().set(null)
  return profile
}

/**
 * `startCreation` for a paired desktop: its new-chat screen opens with the ready-made message in
 * the composer (nothing is sent), and the chat is created over there with the piece's agent when
 * the person sends it.
 */
export function startRemoteCreation(peerId: string, _mode: SessionMode, kind: CreationKind, text: string): void {
  usePeersStore.getState().goHome(peerId)
  useRemotePendingProfile.getState().set(CREATION_AGENT[kind] ?? null)
  useDraftInput.getState().setDraft(null, text, undefined, { fields: true, template: kind })
}
