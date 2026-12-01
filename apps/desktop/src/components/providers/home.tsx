import { useTranslation } from "react-i18next"
import { ChevronRight, KeyRound, Server, Terminal } from "lucide-react"
import { cn } from "@/lib/utils"
import type { ConnectedProvider, ProviderKind } from "./connected"
import { KindBadge, StatusDot } from "./parts"
import { ProviderIcon } from "./provider-icon"

/** The three ways to connect: each opens its own screen, with its own settings. */
export type AddPath = "plan" | "api" | "local"

const PATH_ICON: Record<AddPath, typeof Terminal> = { plan: Terminal, api: KeyRound, local: Server }
const PATH_TONE: Record<AddPath, string> = {
  plan: "bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200",
  api: "bg-muted text-muted-foreground",
  local: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200",
}
const PATHS: AddPath[] = ["plan", "api", "local"]

function PathIcon({ path, size }: { path: AddPath; size: "sm" | "lg" }) {
  const Icon = PATH_ICON[path]
  return (
    <span aria-hidden="true" className={cn("flex shrink-0 items-center justify-center rounded-lg", PATH_TONE[path], size === "lg" ? "size-11" : "size-8")}>
      <Icon className={size === "lg" ? "size-5" : "size-4"} />
    </span>
  )
}

/** First connection: no list, three clear choices. */
export function FirstRun({ onChoose }: { onChoose: (path: AddPath) => void }) {
  const { t } = useTranslation()
  return (
    <div className="mx-auto flex h-full max-w-md flex-col items-stretch justify-center gap-5 overflow-y-auto py-4">
      <div className="text-center">
        <h2 className="text-lg font-semibold tracking-tight">{t("providers.firstRun.title")}</h2>
        <p className="mt-1.5 text-sm text-muted-foreground">{t("providers.firstRun.description")}</p>
      </div>
      <div className="flex flex-col gap-2.5">
        {PATHS.map((path) => (
          <button
            key={path}
            type="button"
            onClick={() => onChoose(path)}
            className={cn(
              "flex items-center gap-4 rounded-xl border p-4 text-left transition-colors hover:bg-muted/50",
              path === "plan" && "border-indigo-300/70 bg-indigo-50/60 hover:bg-indigo-50 dark:border-indigo-400/30 dark:bg-indigo-500/10",
            )}
          >
            <PathIcon path={path} size="lg" />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-semibold">{t(`providers.firstRun.${path}.title`)}</span>
              <span className="text-xs leading-relaxed text-muted-foreground">{t(`providers.firstRun.${path}.description`)}</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
  )
}

function ConnectedRow({ item, onOpen }: { item: ConnectedProvider; onOpen: () => void }) {
  const { t } = useTranslation()
  return (
    <li className="border-b last:border-b-0">
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-muted/40">
        <ProviderIcon id={item.id} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-2 text-sm font-medium">
            <span className="truncate">{item.name}</span>
            <KindBadge kind={item.kind as ProviderKind} />
          </span>
          <span className="truncate text-xs text-muted-foreground">{item.summary}</span>
        </span>
        <span className={cn("flex items-center gap-1.5 text-xs font-medium", item.tone === "ok" ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400")}>
          <StatusDot tone={item.tone} />
          {item.tone === "ok" ? t("providers.home.ready") : t("providers.home.attention")}
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </li>
  )
}

/** What is connected, then the three ways to add more. */
export function Home({
  connected,
  onOpen,
  onAdd,
}: {
  connected: ConnectedProvider[]
  onOpen: (id: string) => void
  onAdd: (path: AddPath) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto pb-6 pr-1">
      <div>
        <h2 className="text-sm font-semibold">{t("providers.title")}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("providers.home.description")}</p>
      </div>

      <section className="flex flex-col gap-2" aria-labelledby="providers-connected">
        <h3 id="providers-connected" className="text-xs font-medium text-muted-foreground">
          {t("providers.home.connected", { count: connected.length })}
        </h3>
        <ul className="rounded-xl border">
          {connected.map((item) => (
            <ConnectedRow key={item.id} item={item} onOpen={() => onOpen(item.id)} />
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-2" aria-labelledby="providers-add">
        <h3 id="providers-add" className="text-xs font-medium text-muted-foreground">
          {t("providers.home.add")}
        </h3>
        <div className="grid grid-cols-3 gap-2.5">
          {PATHS.map((path) => (
            <button
              key={path}
              type="button"
              onClick={() => onAdd(path)}
              className="flex flex-col items-start gap-2 rounded-xl border p-3.5 text-left transition-colors hover:bg-muted/50"
            >
              <PathIcon path={path} size="sm" />
              <span className="text-sm font-semibold">{t(`providers.home.${path}.title`)}</span>
              <span className="text-xs leading-relaxed text-muted-foreground">{t(`providers.home.${path}.description`)}</span>
              <span className="mt-auto pt-1 text-xs font-medium text-primary">{t(`providers.home.${path}.action`)} →</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}
