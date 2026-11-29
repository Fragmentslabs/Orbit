import { KindBadge } from "@/src/components/providers/parts"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import type { RuntimeUsage, RuntimeUsageWindow } from "@shared/agent-runtimes"

/** Window names the CLIs use; any other name is shown as the CLI wrote it. */
const WINDOW_KEYS: Record<string, string> = {
  five_hour: "fiveHour",
  seven_day: "sevenDay",
  seven_day_opus: "sevenDayOpus",
  seven_day_sonnet: "sevenDaySonnet",
  monthly: "monthly",
}

function resetIn(resetsAt: number, now: number): string {
  const minutes = Math.max(0, Math.round((resetsAt - now) / 60_000))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours} h ${minutes % 60 > 0 ? `${minutes % 60} min` : ""}`.trim()
  return `${Math.round(hours / 24)} d`
}

function Row({ window }: { window: RuntimeUsageWindow }) {
  const { t } = useTranslation()
  const key = WINDOW_KEYS[window.id]
  const name = key ? t(`usage.plan.windows.${key}`) : window.id.replace(/_/g, " ")
  const percent = window.usedPercent === undefined ? undefined : Math.min(Math.round(window.usedPercent), 100)
  const high = window.rejected || (percent ?? 0) >= 85
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-3">
        <span>{name}</span>
        <span className={cn("tabular-nums", high && "text-destructive")}>
          {window.rejected ? t("usage.plan.used") : percent === undefined ? "–" : `${percent}%`}
        </span>
      </div>
      {percent !== undefined && (
        <div className="h-1 w-full overflow-hidden rounded-full bg-muted-foreground/20">
          <div className={cn("h-full rounded-full", high ? "bg-destructive" : "bg-primary")} style={{ width: `${window.rejected ? 100 : percent}%` }} />
        </div>
      )}
      {window.resetsAt !== undefined && (
        <p className="text-[10px] text-muted-foreground/60">{t("usage.plan.resets", { time: resetIn(window.resetsAt, Date.now()) })}</p>
      )}
    </div>
  )
}

/** The plan limits that an agent CLI reported, in the context meter's tooltip. */
export function PlanLimits({ label, usage }: { label: string; usage?: RuntimeUsage }) {
  const { t } = useTranslation()
  const windows = usage?.windows ?? []
  // A CLI that cannot say its limits (or has not yet) shows no block at all: an empty one says nothing.
  if (windows.length === 0) return null
  const plan = usage?.plan ? ` · ${usage.plan.charAt(0).toUpperCase()}${usage.plan.slice(1)}` : ""
  return (
    <div className="space-y-2 border-t border-border pt-2">
      <div className="flex items-center justify-between">
        <span className="font-medium">{t("usage.plan.title", { name: label })}{plan}</span>
        <KindBadge kind="plan" />
      </div>
      {windows.map((w) => (
        <Row key={w.id} window={w} />
      ))}
    </div>
  )
}
