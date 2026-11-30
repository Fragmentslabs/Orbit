import { useCallback, useMemo, useState, type ReactNode, type RefObject } from "react"
import { useTranslation } from "react-i18next"
import { ArrowLeft, Plus, RefreshCw, Wifi, WifiOff, X } from "lucide-react"
import { runtimeProviderId } from "@shared/agent-runtimes"
import type { CatalogProvider } from "@shared/chat"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/ui/hint"
import { RuntimeRow } from "@/src/components/runtime-row"
import { useProviderStore } from "@/src/stores/provider-store"
import { customProvidersApi, type DetectResult } from "@/src/lib/ipc"
import { isLocalEndpoint } from "@/src/lib/provider-endpoint"
import { cn } from "@/lib/utils"
import { CustomProviderCard, ProviderRow } from "./provider-parts"

/** The providers people look for first. The rest is one search away. */
const POPULAR_API = ["anthropic", "openai", "google", "openrouter", "groq", "deepseek", "mistral", "xai", "togetherai", "fireworks-ai"]

function Frame({ title, description, onBack, children }: { title: string; description: string; onBack: () => void; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto pb-6 pr-1">
      <button type="button" onClick={onBack} className="inline-flex w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" aria-hidden="true" />
        {t("providers.title")}
      </button>
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  )
}

const searchClass =
  "h-8 w-full min-w-0 rounded-md border border-input bg-input/20 px-2.5 py-0.5 text-sm transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 dark:bg-input/30"

/** A plan you already pay for: one row per agent CLI, with the one action that moves it forward. */
export function PlanScreen({ onBack, onOpenModels }: { onBack: () => void; onOpenModels: (providerId: string) => void }) {
  const { t } = useTranslation()
  const runtimes = useProviderStore((s) => s.runtimes)
  return (
    <Frame title={t("providers.add.plan.title")} description={t("providers.add.plan.description")} onBack={onBack}>
      <div className="flex flex-col gap-2">
        {runtimes.map((status) => (
          <RuntimeRow key={status.id} status={status} onOpen={() => onOpenModels(runtimeProviderId(status.id))} />
        ))}
        {runtimes.length === 0 && <p className="py-2 text-center text-xs text-muted-foreground">{t("providers.runtime.none")}</p>}
      </div>
    </Frame>
  )
}

/** An API key: the most used providers first, any other by search. */
export function ApiScreen({
  onBack,
  onAddOwn,
  searchInputRef,
}: {
  onBack: () => void
  onAddOwn: (name: string) => void
  searchInputRef?: RefObject<HTMLInputElement>
}) {
  const { t } = useTranslation()
  const catalog = useProviderStore((s) => s.catalog)
  const customProviders = useProviderStore((s) => s.customProviders)
  const [query, setQuery] = useState("")
  /**
   * Which row has the key field open and what has been typed in it. It lives here, not in the row:
   * the list re-renders when the catalog or the connections change, and a row that remounted would
   * take the open field and the typed text with it. Only one row is edited at a time.
   */
  const [editingId, setEditingId] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})

  const setEditing = useCallback((providerId: string, editing: boolean) => {
    setEditingId(editing ? providerId : null)
    if (!editing) {
      setDrafts((current) => {
        if (!(providerId in current)) return current
        const next = { ...current }
        delete next[providerId]
        return next
      })
    }
  }, [])
  const setDraft = useCallback((providerId: string, value: string) => setDrafts((current) => ({ ...current, [providerId]: value })), [])

  const all = useMemo(() => {
    const custom = new Set(customProviders.map((p) => p.id))
    return Object.keys(catalog).filter((id) => !custom.has(id) && !id.startsWith("cli:"))
  }, [catalog, customProviders])

  const q = query.trim().toLowerCase()
  const shown = useMemo(() => {
    if (q) return all.filter((id) => id.toLowerCase().includes(q) || catalog[id].name.toLowerCase().includes(q)).sort((a, b) => a.localeCompare(b))
    return POPULAR_API.filter((id) => id in catalog)
  }, [all, catalog, q])

  return (
    <Frame title={t("providers.add.api.title")} description={t("providers.add.api.description")} onBack={onBack}>
      <input
        ref={searchInputRef}
        value={query}
        placeholder={t("providers.add.api.search", { count: all.length })}
        onChange={(e) => setQuery(e.target.value)}
        className={searchClass}
      />
      <div className="flex flex-col gap-2">
        {!q && <p className="text-xs font-medium text-muted-foreground">{t("providers.add.api.popular")}</p>}
        {shown.map((id) => (
          <ProviderRow key={id} providerId={id} editing={editingId === id} draft={drafts[id] ?? ""} onEdit={setEditing} onDraftChange={setDraft} />
        ))}
        {shown.length === 0 && <p className="py-2 text-center text-xs text-muted-foreground">{t("providers.cloud.none")}</p>}
      </div>
      <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed p-3">
        <p className="text-xs text-muted-foreground">{t("providers.add.api.notListed")}</p>
        <Button variant="outline" className="h-7 shrink-0 gap-1 text-xs" onClick={() => onAddOwn(q)}>
          <Plus className="size-3" />
          {t("providers.cloud.addOwn")}
        </Button>
      </div>
    </Frame>
  )
}

/** A server on this computer: detect the usual ones, or register one by hand. */
export function LocalScreen({
  onBack,
  onAddOwn,
  onEdit,
}: {
  onBack: () => void
  onAddOwn: () => void
  onEdit: (provider: CatalogProvider) => void
}) {
  const { t } = useTranslation()
  const customProviders = useProviderStore((s) => s.customProviders)
  const refreshCustomProviders = useProviderStore((s) => s.refreshCustomProviders)
  const removeCustomProvider = useProviderStore((s) => s.removeCustomProvider)
  const [detecting, setDetecting] = useState(false)
  const [results, setResults] = useState<DetectResult[] | null>(null)
  const local = customProviders.filter((p) => isLocalEndpoint(p.api))

  const detect = async () => {
    setDetecting(true)
    try {
      const found = await customProvidersApi.detect()
      setResults(found)
      // The main process adopts the models it found: reload so the cards and the picker show them.
      if (found.some((r) => r.detected && r.models.length > 0)) await refreshCustomProviders()
    } finally {
      setDetecting(false)
    }
  }

  return (
    <Frame title={t("providers.add.local.title")} description={t("providers.add.local.description")} onBack={onBack}>
      <div className="flex items-center gap-2">
        <Button variant="outline" className="gap-1.5" disabled={detecting} onClick={() => void detect()}>
          <RefreshCw className={cn("size-3.5", detecting && "animate-spin")} />
          {t("providers.local.detect")}
        </Button>
        <Button variant="outline" className="gap-1.5" onClick={onAddOwn}>
          <Plus className="size-3.5" />
          {t("providers.local.add")}
        </Button>
      </div>

      {results && results.length > 0 && (
        <div className="flex flex-col gap-1.5 rounded-lg border bg-muted/20 p-2">
          {results.map((r) => (
            <div key={r.providerId} className="flex items-center gap-2 text-xs">
              {r.detected ? (
                <Badge variant="secondary" className="gap-1 text-[10px]">
                  <Wifi className="size-2.5" />
                  {t("providers.detect.online")}
                </Badge>
              ) : (
                <Badge variant="outline" className="gap-1 text-[10px] text-muted-foreground">
                  <WifiOff className="size-2.5" />
                  {t("providers.detect.offline")}
                </Badge>
              )}
              <span className="font-medium">{r.name}</span>
              {r.detected && r.models.length > 0 && (
                <span className="text-muted-foreground">({t("providers.detect.models", { count: r.models.length })})</span>
              )}
              <span className="text-muted-foreground">{r.baseURL}</span>
              <Hint label={t("common.dismiss")}>
                <button type="button" className="ml-auto text-muted-foreground hover:text-foreground" onClick={() => setResults(null)}>
                  <X className="size-3" />
                </button>
              </Hint>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-2">
        {local.map((provider) => (
          <CustomProviderCard
            key={provider.id}
            provider={provider}
            onEdit={() => onEdit(provider)}
            onRemove={() => void removeCustomProvider(provider.id.replace(/^custom:/, ""))}
          />
        ))}
        {local.length === 0 && <p className="py-2 text-center text-xs text-muted-foreground">{t("providers.local.none")}</p>}
      </div>
    </Frame>
  )
}
