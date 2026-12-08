import { useState } from "react"
import { useTranslation } from "react-i18next"
import { ArrowLeft, Brain, Eye, Loader2, Pencil, RefreshCw, Trash2, Wrench } from "lucide-react"
import { runtimeIdOf } from "@shared/agent-runtimes"
import type { CatalogModel, CatalogProvider } from "@shared/chat"
import { Button } from "@/components/ui/button"
import { PlanLimits } from "@/src/components/plan-limits"
import { useProviderStore } from "@/src/stores/provider-store"
import { formatTokens } from "@/src/lib/format"
import { cn } from "@/lib/utils"
import { type ConnectedProvider } from "./connected"
import { KindBadge, StatusDot } from "./parts"
import { ProviderIcon } from "./provider-icon"

/**
 * One connected provider: its models with what each can do (images, reasoning, tools), the reasoning
 * levels it offers and its context window. A plan also shows how much of it is used.
 */

function Capability({ icon: Icon, label }: { icon: typeof Eye; label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
      <Icon className="size-3" aria-hidden="true" />
      {label}
    </span>
  )
}

function price(model: CatalogModel): string | null {
  const input = model.cost?.input
  const output = model.cost?.output
  if (!input && !output) return null
  return `$${input ?? 0} / $${output ?? 0}`
}

function ModelRow({ model, plan }: { model: CatalogModel; plan: boolean }) {
  const { t } = useTranslation()
  const vision = model.attachment || model.modalities?.input?.includes("image")
  const levels = model.variants?.map((v) => v.label) ?? []
  const context = model.limit?.context
  const cost = plan ? null : price(model)
  return (
    <li className="flex flex-col gap-1.5 border-b px-3 py-2.5 last:border-b-0">
      <div className="flex items-center gap-2">
        <span className="flex-1 truncate text-sm font-medium">{model.name}</span>
        {context ? <span className="text-xs tabular-nums text-muted-foreground">{t("providers.detail.context", { size: formatTokens(context) })}</span> : null}
        {cost ? (
          <span className="text-xs tabular-nums text-muted-foreground" title={t("providers.detail.priceHint")}>
            {cost}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {vision && <Capability icon={Eye} label={t("providers.detail.images")} />}
        {model.reasoning && <Capability icon={Brain} label={t("providers.detail.reasoning")} />}
        {model.tool_call && <Capability icon={Wrench} label={t("providers.detail.tools")} />}
        {levels.length > 0 && (
          <span className="ml-1 text-[11px] text-muted-foreground">
            {t("providers.detail.levels")}: {levels.join(" · ")}
          </span>
        )}
      </div>
    </li>
  )
}

export function ProviderDetail({
  item,
  onBack,
  onEdit,
}: {
  item: ConnectedProvider
  onBack: () => void
  onEdit: (provider: CatalogProvider) => void
}) {
  const { t } = useTranslation()
  const provider = useProviderStore((s) => s.catalog[item.id])
  const runtimeId = runtimeIdOf(item.id)
  const runtime = useProviderStore((s) => (runtimeId ? s.runtimes.find((r) => r.id === runtimeId) : undefined))
  const removeApiKey = useProviderStore((s) => s.removeApiKey)
  const removeCustomProvider = useProviderStore((s) => s.removeCustomProvider)
  const refreshProviderModels = useProviderStore((s) => s.refreshProviderModels)
  const refreshRuntimes = useProviderStore((s) => s.refreshRuntimes)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError("")
    try {
      await action()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const models = Object.values(provider?.models ?? {})
  const plan = item.kind === "plan"

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto pb-6 pr-1">
      <button type="button" onClick={onBack} className="inline-flex w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" aria-hidden="true" />
        {t("providers.title")}
      </button>

      <div className="flex items-center gap-3">
        <ProviderIcon id={item.id} className="size-10" />
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <span className="truncate">{item.name}</span>
            <KindBadge kind={item.kind} />
          </h2>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs">
            <StatusDot tone={item.tone} />
            <span className={item.tone === "ok" ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}>
              {item.tone === "ok" ? t("providers.home.ready") : t("providers.home.attention")}
            </span>
            <span className="truncate text-muted-foreground">· {item.summary}</span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {plan && (
            <Button variant="outline" className="gap-1" disabled={busy} onClick={() => void run(() => refreshRuntimes(true))}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
              {t("providers.detail.check")}
            </Button>
          )}
          {item.custom && provider && (
            <>
              <Button variant="outline" className="gap-1" disabled={busy || !provider.api} onClick={() => void run(() => refreshProviderModels(item.id))}>
                <RefreshCw className={cn("size-3.5", busy && "animate-spin")} />
                {t("providers.local.refresh")}
              </Button>
              <Button variant="outline" className="gap-1" onClick={() => onEdit(provider)}>
                <Pencil className="size-3.5" />
                {t("providers.local.edit")}
              </Button>
              <Button
                variant="outline"
                className="gap-1 text-destructive"
                onClick={() =>
                  void run(async () => {
                    await removeCustomProvider(item.id.replace(/^custom:/, ""))
                    onBack()
                  })
                }
              >
                <Trash2 className="size-3.5" />
                {t("providers.local.remove")}
              </Button>
            </>
          )}
          {item.kind === "api" && !item.custom && (
            <Button
              variant="outline"
              className="gap-1 text-destructive"
              onClick={() =>
                void run(async () => {
                  await removeApiKey(item.id)
                  onBack()
                })
              }
            >
              <Trash2 className="size-3.5" />
              {t("providers.removeKey")}
            </Button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}

      {plan && runtime && (runtime.usage?.windows.length ?? 0) > 0 && (
        <div className="rounded-lg border p-3 text-xs">
          <PlanLimits label={runtime.label} usage={runtime.usage} />
        </div>
      )}

      <section className="flex flex-col gap-2" aria-labelledby="provider-models">
        <h3 id="provider-models" className="text-xs font-medium text-muted-foreground">
          {t("providers.detail.models", { count: models.length })}
        </h3>
        {models.length > 0 ? (
          <ul className="rounded-lg border">
            {models.map((model) => (
              <ModelRow key={model.id} model={model} plan={plan} />
            ))}
          </ul>
        ) : (
          <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">{t("providers.local.noModels")}</p>
        )}
        {plan && <p className="text-[11px] text-muted-foreground">{t("providers.detail.planNote")}</p>}
      </section>

      {plan && runtime && (
        <details className="border-t pt-3 text-xs">
          <summary className="cursor-pointer font-medium text-muted-foreground">{t("providers.detail.technical")}</summary>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-muted-foreground">
            {runtime.nativeTools && (
              <>
                <dt>{t("providers.detail.nativeTools.label")}</dt>
                <dd>{t(`providers.detail.nativeTools.${runtime.nativeTools}`)}</dd>
              </>
            )}
            <dt>{t("providers.detail.version")}</dt>
            <dd className="tabular-nums">{runtime.version}</dd>
            <dt>{t("providers.detail.path")}</dt>
            <dd className="break-all">{runtime.path}</dd>
          </dl>
        </details>
      )}
    </div>
  )
}
