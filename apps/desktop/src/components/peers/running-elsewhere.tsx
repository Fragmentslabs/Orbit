import { MessageSquare } from "lucide-react"
import { useTranslation } from "react-i18next"
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar"
import { EMPTY_LIST, usePeersStore } from "@/src/stores/peers-store"

/**
 * Chats running on other desktops, as ordinary chat rows at the top of the
 * recents list, with a badge naming the machine. A click switches to that
 * machine and opens the chat. `skipPeerId` hides the machine already on screen
 * (its own list already shows those chats).
 */
export function RunningElsewhere({ skipPeerId, onOpen }: { skipPeerId?: string; onOpen?: () => void }) {
  const { t } = useTranslation()
  const running = usePeersStore((s) => s.snapshot?.running ?? EMPTY_LIST)
  const activeByPeer = usePeersStore((s) => s.activeByPeer)
  const env = usePeersStore((s) => s.env)
  const openSession = usePeersStore((s) => s.openSession)
  const items = running.filter((item) => item.peerId !== skipPeerId)
  if (items.length === 0) return null

  return (
    <>
      {items.map((item) => (
        <SidebarMenuItem key={item.sessionId}>
          <SidebarMenuButton
            isActive={env === item.peerId && activeByPeer[item.peerId] === item.sessionId}
            onClick={() => {
              openSession(item.sessionId)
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
            <span className="relative flex size-2 shrink-0" aria-hidden>
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60" />
              <span className="relative inline-flex size-2 rounded-full bg-primary" />
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </>
  )
}
