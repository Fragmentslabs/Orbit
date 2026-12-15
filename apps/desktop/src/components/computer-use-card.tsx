import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { ChevronDown, MonitorIcon, SquareIcon, X } from "lucide-react"
import type { ComputerActivity } from "@shared/computer"
import { computerStopShortcut } from "@shared/computer"
import { cn } from "@/lib/utils"
import { Hint } from "@/components/ui/hint"
import { Truncate } from "@/components/ui/truncated-text"
import { ComputerShotImage } from "@/src/components/computer-thumb"
import { computerApi, windowApi } from "@/src/lib/ipc"
import { useSessionStore } from "@/src/stores/session-store"
import { ensureComputerShotCollector, useComputerShotsStore } from "@/src/stores/computer-shots-store"

/**
 * The computer-control card in the conversation: what the agent is looking at, right where the
 * turn that started it ended. While the control lasts it follows the newest screenshot, shows the
 * last action and the time, and has Stop; when it ends it stays as the record of the run — the
 * filmstrip of what the agent saw — until it is dismissed. The images live in memory only
 * (see computer-shots-store), so a reload leaves the card without them.
 *
 * Same family as the background-tasks card: rounded-xl, sidebar border and surface.
 */

const activity = new Map<string, ComputerActivity>()
const listeners = new Set<() => void>()
let subscribed = false

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (!subscribed && typeof window !== "undefined" && window.ipcRenderer) {
    subscribed = true
    const notify = () => listeners.forEach((l) => l())
    // After a renderer reload, the main process may still be controlling.
    void computerApi.activity().then((list) => {
      for (const item of list) activity.set(item.sessionId, item)
      notify()
    })
    computerApi.onEvent((event) => {
      if (event.type === "active") activity.set(event.activity.sessionId, event.activity)
      else if (event.type === "idle") activity.delete(event.sessionId)
      notify()
    })
  }
  return () => listeners.delete(listener)
}

/** The control activity of this conversation, ticking once a second while it lasts (the clock). */
export function useComputerActivity(sessionId: string | undefined): ComputerActivity | undefined {
  const [, setTick] = useState(0)
  useEffect(() => subscribe(() => setTick((v) => v + 1)), [])
  const entry = sessionId ? activity.get(sessionId) : undefined
  useEffect(() => {
    if (!entry) return
    const timer = setInterval(() => setTick((v) => v + 1), 1_000)
    return () => clearInterval(timer)
  }, [entry])
  return entry
}

/** mm:ss — or just seconds under a minute. */
export function formatControlElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`
}

/** Computer Use tools that act on the screen (the ones that ask for approval per app). */
const ACTING_TOOLS = new Set(["cu_computer", "cu_batch"])

/** A request for approval to act in an app, pending in this conversation. */
function usePendingApproval(sessionId: string | undefined): boolean {
  return useSessionStore((state) =>
    sessionId
      ? !!state.pendingAsks[sessionId]?.some((ask) => ask.kind === "permission" && ask.claim && ACTING_TOOLS.has(ask.claim.tool))
      : false,
  )
}

export function ComputerUseCard({ sessionId }: { sessionId?: string }) {
  const { t } = useTranslation()
  const entry = useComputerActivity(sessionId)
  const run = useComputerShotsStore((state) => (sessionId ? state.runs[sessionId] : undefined))
  const approval = usePendingApproval(entry ? sessionId : undefined)
  const [expanded, setExpanded] = useState(true)
  // null follows the newest screenshot; a number is the one the person picked in the strip.
  const [picked, setPicked] = useState<number | null>(null)

  useEffect(() => {
    ensureComputerShotCollector()
  }, [])
  // A new run starts following again.
  useEffect(() => setPicked(null), [run?.startedAt])

  const shots = run?.shots ?? []
  if (!sessionId || (!entry && shots.length === 0)) return null

  const live = !!entry
  const index = picked !== null && picked < shots.length ? picked : shots.length - 1
  const current = shots[index]
  const app = current?.app ?? entry?.app ?? ""
  const lastAction = entry?.lastAction ?? null

  return (
    <section
      aria-label={t("computer.card.title")}
      data-testid="computer-use-card"
      className="rounded-xl border border-sidebar-border bg-sidebar/50 text-xs"
    >
      <div className="flex items-center gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left transition-colors hover:text-foreground"
        >
          <ChevronDown className={cn("size-3 shrink-0 text-muted-foreground transition-transform", !expanded && "-rotate-90")} />
          {live ? (
            <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary ring-4 ring-primary/15" />
          ) : (
            <MonitorIcon className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="shrink-0 font-medium text-foreground">{t("computer.card.title")}</span>
          {app && (
            <Truncate text={lastAction ?? app}>
              <span className="min-w-0 truncate text-muted-foreground">{lastAction ? `${app} · ${lastAction}` : app}</span>
            </Truncate>
          )}
        </button>
        {entry && <span className="shrink-0 font-mono tabular-nums text-[10px] text-muted-foreground">{formatControlElapsed(Date.now() - entry.startedAt)}</span>}
        {live ? (
          <Hint label={t("computer.chip.stopTitle", { shortcut: computerStopShortcut(windowApi.platform) })}>
            <button
              type="button"
              onClick={() => void computerApi.stop(sessionId)}
              aria-label={t("computer.chip.stop")}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground transition-colors hover:bg-primary/85"
            >
              <SquareIcon className="size-2.5 fill-current" />
              {t("computer.chip.stop")}
            </button>
          </Hint>
        ) : (
          <Hint label={t("computer.card.dismiss")}>
            <button
              type="button"
              onClick={() => useComputerShotsStore.getState().dismiss(sessionId)}
              aria-label={t("computer.card.dismiss")}
              className="flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground/50 transition-colors hover:bg-sidebar-accent hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          </Hint>
        )}
      </div>

      {expanded && (
        <div className="flex flex-col gap-2 border-t border-sidebar-border p-2.5">
          {approval && <p className="rounded-md bg-primary/10 px-2 py-1.5 text-foreground">{t("computer.thumb.awaiting", { app })}</p>}
          {current ? (
            <ComputerShotImage shot={current} />
          ) : (
            <p className="rounded-md border border-dashed px-3 py-6 text-center text-muted-foreground">{t("computer.thumb.noShot")}</p>
          )}
          {shots.length > 1 && (
            <ul className="flex gap-1.5 overflow-x-auto pb-0.5" aria-label={t("computer.card.strip")}>
              {shots.map((shot, i) => (
                <li key={shot.at} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => setPicked(i === shots.length - 1 ? null : i)}
                    aria-label={t("computer.card.shotN", { n: i + 1 })}
                    aria-current={i === index}
                    className={cn("block w-16 overflow-hidden rounded-md border transition-opacity", i === index ? "border-primary" : "opacity-70 hover:opacity-100")}
                  >
                    <img src={shot.dataUrl} alt="" draggable={false} className="block aspect-video w-full object-cover" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {live && (
            <button
              type="button"
              onClick={() => void computerApi.focusApp(sessionId)}
              className="inline-flex h-7 items-center justify-center rounded-md border bg-background text-[11px] transition-colors hover:bg-muted"
            >
              {t("computer.thumb.focus", { app })}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
