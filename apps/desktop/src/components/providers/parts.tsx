import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import type { ProviderKind } from "./connected"

const KIND_STYLE: Record<ProviderKind, string> = {
  plan: "bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200",
  api: "bg-muted text-muted-foreground",
  local: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200",
}

/** The same colors as plain text, for a label that sits inside a line of text. */
export const KIND_TEXT: Record<ProviderKind, string> = {
  plan: "text-indigo-800 dark:text-indigo-200",
  api: "text-muted-foreground",
  local: "text-emerald-800 dark:text-emerald-200",
}

/** Says how a provider is paid for: Plan, API or Local. */
export function KindBadge({ kind }: { kind: ProviderKind }) {
  const { t } = useTranslation()
  return <span className={cn("rounded px-1.5 py-px text-[10px] font-medium", KIND_STYLE[kind])}>{t(`providers.kind.${kind}`)}</span>
}

export function StatusDot({ tone }: { tone: "ok" | "warn" }) {
  return <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", tone === "ok" ? "bg-emerald-600" : "bg-amber-600")} />
}
