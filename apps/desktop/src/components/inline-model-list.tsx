import { useMemo, useState } from "react"
import { BrainIcon, Check } from "lucide-react"
import { ModalityIcons } from "@/src/components/ai/modality-icons"
import { KindBadge } from "@/src/components/providers/parts"
import { providerPaymentKind } from "@/src/lib/provider-endpoint"
import { useProviderStore } from "@/src/stores/provider-store"
import type { CatalogModel } from "@shared/chat"
import { cn } from "@/lib/utils"

const MAX_PER_PROVIDER = 12

/**
 * A model list that opens INSIDE its container (no dialog, no floating layer): used where a
 * dialog would be cut or would close its own popover — the shortcut panel and the quick settings.
 */
export function InlineModelList({
  value,
  onChange,
  nullLabel,
  searchLabel,
  className,
}: {
  value: { providerId: string; modelId: string } | null
  onChange: (model: { providerId: string; modelId: string } | null) => void
  /** Label of the "no choice" row (follows the default); hidden while searching. */
  nullLabel?: string
  searchLabel: string
  className?: string
}) {
  const catalog = useProviderStore((s) => s.catalog)
  const connected = useProviderStore((s) => s.connectedProviders)
  const saved = value
  const [query, setQuery] = useState("")

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return connected
      .filter((id) => catalog[id])
      .map((id) => ({
        provider: catalog[id],
        models: Object.values(catalog[id].models)
          .filter((model) => !needle || `${model.name} ${model.id}`.toLowerCase().includes(needle))
          .sort((a, b) => (b.release_date ?? "").localeCompare(a.release_date ?? ""))
          .slice(0, MAX_PER_PROVIDER),
      }))
      .filter((group) => group.models.length > 0)
  }, [catalog, connected, query])

  const choose = onChange

  const row = (active: boolean, label: string, onClick: () => void, key: string, model?: CatalogModel) => (
    <button
      key={key}
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[12px] hover:bg-muted",
        active ? "text-foreground" : "text-muted-foreground",
      )}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {model && <ModalityIcons modalities={model.modalities?.input} className="size-3 shrink-0 text-muted-foreground" />}
      {model?.reasoning && <BrainIcon className="size-3 shrink-0 text-muted-foreground" />}
      {active && <Check className="size-3.5 shrink-0 text-primary" />}
    </button>
  )

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={searchLabel}
        className="mb-1 h-7 w-full rounded-md bg-muted/60 px-2 text-[12px] outline-none placeholder:text-muted-foreground"
      />
      <div className="max-h-48 overflow-y-auto">
        {!query && nullLabel && row(saved === null, nullLabel, () => choose(null), "none")}
        {groups.map(({ provider, models }) => {
          const kind = providerPaymentKind(provider)
          return (
            <div key={provider.id}>
              <p className="flex items-center gap-1.5 px-2 pt-1.5 text-[10px] uppercase tracking-wide text-muted-foreground/70">
                {provider.name}
                {kind && (
                  <span className="normal-case tracking-normal">
                    <KindBadge kind={kind} />
                  </span>
                )}
              </p>
              {models.map((model) =>
                row(
                  saved?.providerId === provider.id && saved.modelId === model.id,
                  model.name ?? model.id,
                  () => choose({ providerId: provider.id, modelId: model.id }),
                  `${provider.id}:${model.id}`,
                  model,
                ),
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
