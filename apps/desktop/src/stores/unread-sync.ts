import { unreadApi } from "@/src/lib/ipc"
import { useSessionStore } from "@/src/stores/session-store"

/**
 * The chats with unread news, shared with the paired desktops. The renderer owns the mark
 * (`unreadCounts`); it pushes the ids to main on every change, so another desktop shows the
 * same bullet, and clears a chat when the other desktop says it was seen there. Reading it
 * on either machine therefore clears it on both.
 */

export function unreadIds(counts: Record<string, number>): string[] {
  return Object.keys(counts)
    .filter((id) => counts[id] > 0)
    .sort()
}

if (typeof window !== "undefined" && window.ipcRenderer) {
  // After a reload main's copy has to be filled again, or a peer that connects sees nothing unread.
  unreadApi.sync(unreadIds(useSessionStore.getState().unreadCounts))
  useSessionStore.subscribe((state, prev) => {
    if (state.unreadCounts !== prev.unreadCounts) unreadApi.sync(unreadIds(state.unreadCounts))
  })
  unreadApi.onMarkRead((sessionId) => useSessionStore.getState().clearUnread([sessionId]))
}
