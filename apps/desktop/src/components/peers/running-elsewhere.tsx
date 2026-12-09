import { Loader2, MessageSquare } from "lucide-react"
import { useTranslation } from "react-i18next"
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar"
import { useWorkspace } from "@/lib/workspace-context"
import { EMPTY_LIST, usePeersStore } from "@/src/stores/peers-store"

/**
 * Chats running on other desktops (a spinner) or finished with news nobody has read (a yellow
 * bullet, shared by both machines), as ordinary chat rows at the top of the
 * recents list, with a badge naming the machine. From this computer a click shows the chat
 * without leaving it (the environment stays); from another desktop it switches to that machine. `skipPeerId` hides the machine already on screen
 * (its own list already shows those chats).
 */
export function RunningElsewhere({ skipPeerId, onOpen }: { skipPeerId?: string; onOpen?: () => void }) {
  const { t } = useTranslation()
  const { setView } = useWorkspace()
  const running = usePeersStore((s) => s.snapshot?.running ?? EMPTY_LIST)
  const activeByPeer = usePeersStore((s) => s.activeByPeer)
  const env = usePeersStore((s) => s.env)
  const openSession = usePeersStore((s) => s.openSession)
  const peekSession = usePeersStore((s) => s.peekSession)
  const peek = usePeersStore((s) => s.peek)
  const items = running.filter((item) => item.peerId !== skipPeerId)
  if (items.length === 0) return null

  return (
    <>
      {items.map((item) => (
        <SidebarMenuItem key={item.sessionId}>
          <SidebarMenuButton
            isActive={env === "local" ? peek === item.sessionId : env === item.peerId && activeByPeer[item.peerId] === item.sessionId}
            onClick={() => {
              // From this computer the chat is only LOOKED AT: the environment does not move to that machine.
              if (env === "local") {
                peekSession(item.sessionId)
                setView("chat")
              }
              else openSession(item.sessionId)
              onOpen?.()
            }}
            className="text-xs"
          >
            <MessageSquare className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{item.title || "…"}</span>
            <span
              className="shrink-0 rounded border border-primary/40 bg-primary/10 px-1.5 py-px text-[10px] font-medium text-primary"
              title={item.waiting ? t("peers.running.waiting") : undefined}
            >
              {item.peerName}
            </span>
            {item.running ? (
              <Loader2 className="size-3 shrink-0 animate-spin text-primary" aria-hidden />
            ) : (
              // Finished and nobody read it yet, on either machine: seeing it on one of them clears it on both.
              <span className="size-2 shrink-0 rounded-full bg-amber-400" title={t("peers.remote.unread")} />
            )}
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </>
  )
}
