import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { isRuntimeProviderId, isRuntimeUsable, runtimeProviderId } from "@shared/agent-runtimes"
import { useProviderStore } from "@/src/stores/provider-store"
import { isLocalEndpoint } from "@/src/lib/provider-endpoint"

/** How a provider is paid for: a plan you already have, an API key, or a server on your computer. */
export type ProviderKind = "plan" | "api" | "local"

export interface ConnectedProvider {
  /** The id in the catalog: `cli:claude-code`, `openai`, `custom:ollama`. */
  id: string
  kind: ProviderKind
  name: string
  /** One line under the name: the models, the endpoint. */
  summary: string
  /** `warn` when it is set up but cannot answer now (a local server that is off, no model). */
  tone: "ok" | "warn"
  /** Only for a custom endpoint: the runtime ids are not editable. */
  custom: boolean
}

/** Everything the person has connected, plans first. One list, so the home and the detail agree. */
export function useConnectedProviders(): ConnectedProvider[] {
  const { t } = useTranslation()
  const catalog = useProviderStore((s) => s.catalog)
  const connected = useProviderStore((s) => s.connectedProviders)
  const customProviders = useProviderStore((s) => s.customProviders)
  const runtimes = useProviderStore((s) => s.runtimes)

  return useMemo(() => {
    const items: ConnectedProvider[] = []
    for (const status of runtimes.filter(isRuntimeUsable)) {
      const count = status.models.length
      items.push({
        id: runtimeProviderId(status.id),
        kind: "plan",
        name: status.label,
        summary: t("providers.home.models", { count }),
        tone: "ok",
        custom: false,
      })
    }
    const customIds = new Set(customProviders.map((p) => p.id))
    for (const id of connected) {
      if (isRuntimeProviderId(id) || customIds.has(id) || !catalog[id]) continue
      items.push({
        id,
        kind: "api",
        name: catalog[id].name,
        summary: t("providers.home.models", { count: Object.keys(catalog[id].models).length }),
        tone: "ok",
        custom: false,
      })
    }
    for (const provider of customProviders) {
      const count = Object.keys(provider.models).length
      const local = isLocalEndpoint(provider.api)
      items.push({
        id: provider.id,
        kind: local ? "local" : "api",
        name: provider.name,
        summary: [provider.api, count > 0 ? t("providers.home.models", { count }) : t("providers.local.noModels")].filter(Boolean).join(" · "),
        tone: count > 0 ? "ok" : "warn",
        custom: true,
      })
    }
    return items
  }, [catalog, connected, customProviders, runtimes, t])
}
