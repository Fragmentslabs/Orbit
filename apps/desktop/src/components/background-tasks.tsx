"use client"

import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { X } from "lucide-react"
import type { BackgroundTaskInfo } from "@shared/chat"
import { Hint } from "@/components/ui/hint"

/** mm:ss, or h:mm:ss past an hour. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const seconds = String(total % 60).padStart(2, "0")
  const minutes = Math.floor(total / 60)
  if (minutes < 60) return `${minutes}:${seconds}`
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${seconds}`
}

/**
 * What is still running outside the turn in this conversation: one quiet line per running task,
 * inside the chat flow, only while it runs. When the task ends the line is gone — the outcome
 * arrives as a notice message — and there is no strip above the input.
 */
export function RunningBackgroundTasks({
  tasks,
  onCancel,
}: {
  tasks: BackgroundTaskInfo[]
  onCancel: (id: string) => void
}) {
  const { t } = useTranslation()
  const running = tasks.filter((task) => task.state === "running")
  const now = useTicker(running.length > 0)

  if (running.length === 0) return null

  return (
    <div className="flex flex-col gap-1.5" data-testid="background-tasks">
      {running.map((task) => (
        <div key={task.id} className="flex w-fit max-w-full items-center gap-2 text-xs leading-none text-muted-foreground">
          <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary ring-4 ring-primary/15" />
          <Hint label={task.label === task.title ? "" : task.label} injectName={false}>
            <span className="min-w-0 truncate font-medium text-foreground/80">{task.title}</span>
          </Hint>
          <span className="shrink-0 text-[11px] tabular-nums opacity-75">{formatElapsed(now - task.startedAt)}</span>
          <Hint label={t("background.cancel")}>
            <button
              type="button"
              onClick={() => onCancel(task.id)}
              aria-label={t("background.cancel")}
              className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground/50 transition-colors hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          </Hint>
        </div>
      ))}
    </div>
  )
}

/** The current time, refreshed every second while `active` — what keeps the elapsed time moving. */
function useTicker(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const interval = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(interval)
  }, [active])
  return now
}
