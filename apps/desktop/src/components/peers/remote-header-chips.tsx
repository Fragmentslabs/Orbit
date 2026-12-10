import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { Check, ChevronDown, GlobeIcon, MonitorIcon, SquareIcon } from "lucide-react"
import type { ToolPart } from "@shared/chat"
import { specialistProfileOf, type SessionInfo } from "@shared/chat"
import type { CompanionAgent } from "@shared/companion"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Shimmer } from "@/src/components/ai/shimmer"
import { AGENT_ICON_COMPONENTS, agentView, type AgentChoice } from "@/src/components/agent-meta"
import { peersApi } from "@/src/lib/ipc"
import { isRemoteRunning, usePeersStore } from "@/src/stores/peers-store"
import { useRemotePendingProfile } from "@/src/stores/remote-pending-profile"

const BUILTIN: AgentChoice[] = ["general", "fragment", "motion", "design"]
const agentsByPeer = new Map<string, CompanionAgent[]>()

/** The agents saved on that machine (a chat there runs with one of them, not with this computer's). */
function useRemoteAgents(peerId: string): CompanionAgent[] {
  const [agents, setAgents] = useState<CompanionAgent[]>(agentsByPeer.get(peerId) ?? [])
  useEffect(() => {
    let alive = true
    void peersApi
      .request<CompanionAgent[]>(peerId, { type: "agents:list" })
      .then((list) => {
        if (!Array.isArray(list)) return
        agentsByPeer.set(peerId, list)
        if (alive) setAgents(list)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [peerId])
  return agents
}

/** Name, icon and colour of an agent of that machine, saved or built in. */
function useRemoteAgentView(agents: CompanionAgent[]) {
  const { t } = useTranslation()
  return (profile: string) => {
    const saved = agents.find((a) => a.id === profile)
    if (saved) return { icon: AGENT_ICON_COMPONENTS[saved.icon], name: saved.name, description: saved.whenToUse, color: "text-sky-500" }
    return agentView(profile as AgentChoice, [], t)
  }
}

/**
 * The agent of the header, for a chat on another desktop: the picker of the new-chat screen (the
 * choice rides on `sessions:create`) and, in an open chat, the badge of the agent it runs with.
 */
export function RemoteAgentSelector({ peerId, session }: { peerId: string; session?: SessionInfo }) {
  const agents = useRemoteAgents(peerId)
  const view = useRemoteAgentView(agents)
  const pending = useRemotePendingProfile((s) => s.profile)
  const setPending = useRemotePendingProfile((s) => s.set)

  if (session) {
    const profile = specialistProfileOf(session)
    const v = profile ? view(profile) : null
    if (!profile || !v) return null
    const Icon = v.icon
    return (
      <span className="flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
        <Icon className={cn("size-3", v.color)} />
        {v.name}
      </span>
    )
  }

  const value = pending && view(pending) ? pending : "general"
  const current = view(value)!
  const CurrentIcon = current.icon
  const choices = [...BUILTIN, ...agents.map((a) => a.id)]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="h-7 max-w-48 shrink-0 gap-1.5 rounded-full px-2 text-xs" />}>
        <CurrentIcon className={cn("size-3.5 shrink-0", current.color)} />
        <span className="truncate">{current.name}</span>
        <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {choices.map((choice) => {
          const v = view(choice)
          if (!v) return null
          const Icon = v.icon
          return (
            <DropdownMenuItem key={choice} onClick={() => setPending(choice === "general" ? null : choice)}>
              <Icon className={cn("size-4", v.color)} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">{v.name}</div>
                {v.description ? <div className="truncate text-xs text-muted-foreground">{v.description}</div> : null}
              </div>
              {value === choice && <Check className="size-3.5" />}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The tool the turn is running right now, if it is one of `prefix`'s. */
function useRunningTool(sessionId: string | undefined, prefix: string): ToolPart | undefined {
  const messages = usePeersStore((s) => (sessionId ? s.messages[sessionId] : undefined))
  const running = usePeersStore((s) => (sessionId ? isRemoteRunning(s.statuses[sessionId]) : false))
  return useMemo(() => {
    if (!running || !messages?.length) return undefined
    const last = messages[messages.length - 1]
    if (last.role !== "assistant") return undefined
    for (let i = last.parts.length - 1; i >= 0; i--) {
      const part = last.parts[i]
      if (part.type !== "tool") continue
      return part.state === "running" && part.tool.startsWith(prefix) ? part : undefined
    }
    return undefined
  }, [messages, running, prefix])
}

/**
 * The "testing…" and "controlling the computer" chips of the header, for a chat on another
 * desktop. That machine's browser and screen are not here to open, so they say what the agent is
 * doing (read from the tool it runs) and, for the computer, offer Stop — which ends the turn there.
 */
export function RemoteActivityChips({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation()
  const browser = useRunningTool(sessionId, "browser_")
  const computer = useRunningTool(sessionId, "cu_")
  const abort = usePeersStore((s) => s.abort)
  const url = typeof browser?.input?.url === "string" ? browser.input.url : ""
  const app = typeof computer?.input?.app === "string" ? computer.input.app : (computer?.title ?? "")
  return (
    <>
      {browser ? (
        <span
          title={[t("chat.browser.testing"), url].filter(Boolean).join(" — ")}
          className="inline-flex max-w-48 shrink-0 items-center gap-1.5 self-center rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground"
        >
          <GlobeIcon className="size-3.5 shrink-0" />
          <Shimmer className="hidden truncate @lg:inline-block">{t("chat.browser.testing")}</Shimmer>
        </span>
      ) : null}
      {computer ? (
        <div className="inline-flex max-w-full items-center gap-1.5 self-center rounded-full border border-primary/60 bg-primary/10 py-0.5 pl-2 pr-0.5 text-[11px] font-medium text-foreground shadow-sm">
          <MonitorIcon className="size-3.5 shrink-0 text-primary-foreground dark:text-primary" />
          <Shimmer className="hidden max-w-40 truncate @lg:inline-block">{t("computer.chip.controlling", { app })}</Shimmer>
          <button
            type="button"
            aria-label={t("computer.chip.stop")}
            onClick={() => void abort(sessionId)}
            className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-primary-foreground transition-colors hover:bg-primary/85"
          >
            <SquareIcon className="size-2.5 fill-current" />
            {t("computer.chip.stop")}
          </button>
        </div>
      ) : null}
    </>
  )
}
