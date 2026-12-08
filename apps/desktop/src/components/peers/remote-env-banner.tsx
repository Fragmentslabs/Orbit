import { useTranslation } from "react-i18next"
import { Laptop, Network, WifiOff } from "lucide-react"
import { cn } from "@/lib/utils"
import { usePeersStore } from "@/src/stores/peers-store"

/**
 * A strip above the screens while another desktop is the environment: everything under it —
 * chats, folders, routines, memories — is that machine's, and what is sent runs there. It says
 * which machine, what this one may do on it and whether the link is up, with a way back.
 */
export function RemoteEnvBanner() {
  const { t } = useTranslation()
  const env = usePeersStore((s) => s.env)
  const peer = usePeersStore((s) => s.snapshot?.peers.find((p) => p.peerId === s.env))
  const setEnv = usePeersStore((s) => s.setEnv)
  if (env === "local" || !peer) return null
  const level = peer.grants.control ? "control" : peer.grants.send ? "canSend" : "viewOnly"

  return (
    <div
      role="status"
      className={cn(
        "flex h-7 shrink-0 items-center gap-2 border-b px-3 text-[11px]",
        peer.online ? "border-primary/25 bg-primary/10 text-foreground" : "border-amber-500/30 bg-amber-500/10 text-muted-foreground",
      )}
    >
      {peer.online ? <Network className="size-3.5 shrink-0 text-primary" /> : <WifiOff className="size-3.5 shrink-0" />}
      <span className="min-w-0 flex-1 truncate">
        {t("peers.env.banner", { name: peer.name })}
        <span className="text-muted-foreground"> · {peer.online ? t(`peers.env.level_${level}`) : t("peers.env.offline", { name: peer.name })}</span>
      </span>
      <button
        type="button"
        onClick={() => setEnv("local")}
        className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-medium hover:bg-foreground/10"
      >
        <Laptop className="size-3" />
        {t("peers.env.backToLocal")}
      </button>
    </div>
  )
}
