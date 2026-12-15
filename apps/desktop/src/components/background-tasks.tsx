"use client"

import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { CheckIcon, ChevronDown, ClockIcon, TerminalIcon, WrenchIcon, X, XCircleIcon } from "lucide-react"
import type { BackgroundTaskInfo } from "@shared/chat"
import { cn } from "@/lib/utils"
import { Hint } from "@/components/ui/hint"
import { Truncate } from "@/components/ui/truncated-text"

/** mm:ss, or h:mm:ss past an hour. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const seconds = String(total % 60).padStart(2, "0")
  const minutes = Math.floor(total / 60)
  if (minutes < 60) return `${minutes}:${seconds}`
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${seconds}`
}

/**
 * What runs outside the turn in this conversation: a shell command or a tool call the agent moved to
 * the background (or that outlived the time limit). The card is the same shape as the orchestra's
 * strip — a header with the count, one row per task — so both read as the same family. A running
 * task has a pulsing bullet and a cancel button; an ended one says how it ended and can be dismissed.
 */
export function BackgroundTasks({
  tasks,
  onCancel,
  onDismiss,
}: {
  tasks: BackgroundTaskInfo[]
  onCancel: (id: string) => void
  onDismiss: (id: string) => void
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(true)
  const runningCount = tasks.filter((task) => task.state === "running").length
  const now = useTicker(runningCount > 0)

  if (tasks.length === 0) return null

  return (
    <div className="rounded-xl border border-sidebar-border bg-sidebar/50 text-xs" data-testid="background-tasks">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left transition-colors hover:bg-sidebar-accent/30"
      >
        <ChevronDown className={cn("size-3 shrink-0 text-muted-foreground transition-transform", !expanded && "-rotate-90")} />
        {runningCount > 0 ? (
          <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary ring-4 ring-primary/15" />
        ) : (
          <ClockIcon className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 truncate font-medium text-foreground">
          {runningCount > 0 ? t("background.running", { count: runningCount }) : t("background.title")}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-sidebar-border px-1 pb-1.5 pt-1">
          {tasks.map((task) => (
            <TaskRow key={task.id} task={task} now={now} onCancel={onCancel} onDismiss={onDismiss} />
          ))}
        </div>
      )}
    </div>
  )
}

function TaskRow({
  task,
  now,
  onCancel,
  onDismiss,
}: {
  task: BackgroundTaskInfo
  now: number
  onCancel: (id: string) => void
  onDismiss: (id: string) => void
}) {
  const { t } = useTranslation()
  const running = task.state === "running"
  const KindIcon = task.kind === "shell" ? TerminalIcon : WrenchIcon
  const elapsed = formatElapsed((task.endedAt ?? now) - task.startedAt)
  const hint = task.state === "failed" && task.error ? task.error : task.label

  return (
    <div className="flex items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-sidebar-accent/40">
      <KindIcon className={cn("size-3.5 shrink-0", task.state === "failed" ? "text-destructive" : "text-muted-foreground")} />
      <Hint label={hint} injectName={false}>
        <span className="flex min-w-0 flex-1 items-baseline gap-2">
          <Truncate text={task.title}>
            <span className={cn("truncate font-medium", !running && "text-muted-foreground")}>{task.title}</span>
          </Truncate>
          <span className={cn("shrink-0 text-[10px]", task.state === "failed" ? "text-destructive" : "text-muted-foreground")}>
            {t(`background.state.${task.state}`)}
          </span>
        </span>
      </Hint>
      <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">{elapsed}</span>
      {task.state === "done" && <CheckIcon className="size-3.5 shrink-0 text-emerald-500" />}
      {task.state === "failed" && <XCircleIcon className="size-3.5 shrink-0 text-destructive" />}
      <Hint label={running ? t("background.cancel") : t("background.dismiss")}>
        <button
          type="button"
          onClick={() => (running ? onCancel(task.id) : onDismiss(task.id))}
          aria-label={running ? t("background.cancel") : t("background.dismiss")}
          className="flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground/50 transition-colors hover:bg-sidebar-accent hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      </Hint>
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
