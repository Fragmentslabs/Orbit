import { memo, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Globe, KeyRound, Trash2, Check, Plus, RefreshCw, Server, Pencil, ChevronDown, Loader2 } from "lucide-react"
import type { CatalogProvider, ProviderProtocol } from "@shared/chat"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ModelSelectorLogo } from "@/src/components/ai/model-selector"
import { useProviderStore } from "@/src/stores/provider-store"
import { customProvidersApi } from "@/src/lib/ipc"
import { isLocalEndpoint } from "@/src/lib/provider-endpoint"
import { cn } from "@/lib/utils"
import { Hint } from "@/components/ui/hint"
import { Truncate } from "@/components/ui/truncated-text"

export function useKeepFocusWhileEditing(active: boolean, containerRef: React.RefObject<HTMLDivElement>) {
  useEffect(() => {
    if (!active) return
    const input = containerRef.current?.querySelector("input")
    if (!input) return

    let lastPointerDown = 0
    const onPointerDown = () => {
      lastPointerDown = performance.now()
    }
    /** A real focus target (field, button, link, something with tabindex) is
     *  legitimate navigation — Tab, click on another field. What the field recovers
     *  is the focus that "disappeared": `body`, a `div` of the dialog, nothing. */
    const isMeaningfulTarget = (node: Element | null) =>
      !!node &&
      node !== document.body &&
      node.matches("input, textarea, select, button, a[href], [tabindex], [contenteditable=true]")

    /** Gives the focus back, if it really escaped: a user click and a focus that went
     *  to another field are legitimate movements and are not fought. */
    const reclaim = () => {
      if (performance.now() - lastPointerDown < 400) return
      if (!input.isConnected || document.activeElement === input) return
      if (isMeaningfulTarget(document.activeElement)) return
      console.warn("[providers] the key field lost focus on its own; restoring it", document.activeElement)
      input.focus()
    }
    // The focus going to the void arrives as `blur` — and is not always accompanied
    // by `focusout` (the `blur` warns first); both enter, deduplicated,
    // because the same movement generates both events.
    let lastFocusOut = 0
    const onFocusOut = () => {
      if (performance.now() - lastFocusOut < 50) return
      lastFocusOut = performance.now()
      reclaim()
      // The theft may arrive late (rAF/timer of whoever took the focus): it checks
      // again afterwards, still respecting the user click.
      requestAnimationFrame(reclaim)
      setTimeout(reclaim, 150)
    }

    // Explicit initial focus instead of the native `autoFocus`: that way it runs
    // after the commit (the same effect reinstalls the ownership of the field when the
    // row remounts with the field open).
    input.focus()
    input.addEventListener("blur", onFocusOut)
    input.addEventListener("focusout", onFocusOut)
    window.addEventListener("pointerdown", onPointerDown, true)
    // Window coming back to the focus with the field open: if the document focus is not
    // in any field, the user typing here would not write into anything.
    window.addEventListener("focus", reclaim)
    return () => {
      input.removeEventListener("blur", onFocusOut)
      input.removeEventListener("focusout", onFocusOut)
      window.removeEventListener("pointerdown", onPointerDown, true)
      window.removeEventListener("focus", reclaim)
    }
  }, [active, containerRef])
}

export const ProviderRow = memo(function ProviderRow({
  providerId,
  editing,
  draft,
  onEdit,
  onDraftChange,
}: {
  providerId: string
  /** Key field open in this row */
  editing: boolean
  /** Text already typed in this row (the state lives in ProvidersTab — see there) */
  draft: string
  /* Callbacks take the id (instead of being closed over it) to stay
     stable: with stable props, the `memo` avoids re-rendering the other
     dozens of rows of the list on every key typed. */
  onEdit: (providerId: string, editing: boolean) => void
  onDraftChange: (providerId: string, value: string) => void
}) {
  const { t } = useTranslation()
  const provider = useProviderStore((s) => s.catalog[providerId])
  const connected = useProviderStore((s) => s.connectedProviders.includes(providerId))
  const setApiKey = useProviderStore((s) => s.setApiKey)
  const removeApiKey = useProviderStore((s) => s.removeApiKey)

  const [saving, setSaving] = useState(false)
  const keyFieldRef = useRef<HTMLDivElement>(null)
  const openField = editing && !connected
  useKeepFocusWhileEditing(openField, keyFieldRef)

  if (!provider) return null

  const save = async () => {
    if (!draft.trim()) return
    setSaving(true)
    await setApiKey(providerId, draft.trim())
    setSaving(false)
    onEdit(providerId, false)
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3">
      <div className="flex items-center gap-2">
        <ModelSelectorLogo provider={providerId} className="size-4" />
        <Truncate text={provider.name}>
          <span className="flex-1 truncate text-sm font-medium">{provider.name}</span>
        </Truncate>
        {connected && (
          <Badge variant="secondary" className="gap-1 text-[10px]">
            <Check className="size-3" />
            {t("providers.connected")}
          </Badge>
        )}
        {connected ? (
          <Hint label={t("providers.removeKey")}>
            <Button
              size="icon-sm"
              variant="ghost"

              onClick={() => void removeApiKey(providerId)}
            >
              <Trash2 className="size-3.5" />
            </Button>
          </Hint>
        ) : (
          !editing && (
            <Button variant="outline" className="gap-1" onClick={() => onEdit(providerId, true)}>
              <KeyRound className="size-3.5" />
              {t("providers.addKey")}
            </Button>
          )
        )}
      </div>
      {openField && (
        <div ref={keyFieldRef} className="flex gap-2">
          <Input
            type="password"
            value={draft}
            placeholder={t("providers.apiKeyPlaceholder", { name: provider.name })}
            onChange={(e) => onDraftChange(providerId, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void save()
              if (e.key === "Escape") onEdit(providerId, false)
            }}
          />
          <Button disabled={!draft.trim() || saving} onClick={() => void save()}>
            {t("common.save")}
          </Button>
        </div>
      )}
    </div>
  )
})

/** Model being edited in the dialog (the enabled one is UI-only state, it does not go to disk). */
interface ModelDraft {
  id: string
  name?: string
  contextWindow?: number
  maxTokens?: number
  reasoning?: boolean
  enabled: boolean
}

type KeyMode = "key" | "env" | "none"

function modelsFromProvider(provider: CatalogProvider | undefined): ModelDraft[] {
  if (!provider) return []
  return Object.values(provider.models).map((model) => ({
    id: model.id,
    name: model.name,
    contextWindow: model.limit?.context,
    maxTokens: model.limit?.output,
    reasoning: model.reasoning,
    enabled: true,
  }))
}

/** It needs to match the main process defaultEnvName (custom-providers.ts). */
function defaultEnvName(providerId: string): string {
  const slug = providerId.replace(/^custom:/, "").toUpperCase().replace(/[^A-Z0-9_]/g, "_")
  return `CUSTOM_${slug}_KEY`
}

function keyModeOf(provider: CatalogProvider | undefined): KeyMode {
  const env = provider?.env[0]
  if (!env) return "none"
  return env === defaultEnvName(provider.id) ? "key" : "env"
}

function slugify(value: string): string {
  const slug = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
  return slug || "provedor"
}

/**
 * Known local servers. The click only fills the URL and waives the key:
 * the form stays editable, and "Fetch models" keeps being the step that
 * confirms the server is up and which models it has. The first two
 * URLs are the same as the seeds (`custom-providers.ts`), so the card created by
 * hand and the detected one point to the same place.
 */
export const LOCAL_PRESETS = [
  { id: "ollama", name: "Ollama", baseURL: "http://127.0.0.1:11434/v1" },
  { id: "lmstudio", name: "LM Studio", baseURL: "http://127.0.0.1:1234/v1" },
  { id: "vllm", name: "vLLM", baseURL: "http://localhost:8000/v1" },
  { id: "llamacpp", name: "llama.cpp", baseURL: "http://localhost:8080/v1" },
] as const

export function CustomProviderCard({
  provider,
  onEdit,
  onRemove,
}: {
  provider: CatalogProvider
  onEdit: () => void
  onRemove: () => void
}) {
  const { t } = useTranslation()
  const refreshProviderModels = useProviderStore((s) => s.refreshProviderModels)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState("")

  const count = Object.keys(provider.models).length
  // `env` with a name and `hasKey` false = it waits for a key that does not exist yet.
  const missingKey = provider.env.length > 0 && provider.hasKey === false
  const local = isLocalEndpoint(provider.api)

  const refresh = async () => {
    setRefreshing(true)
    setError("")
    try {
      await refreshProviderModels(provider.id)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3">
      <div className="flex items-center gap-2">
        <span
          className="shrink-0"
          title={local ? t("providers.local.groupLocal") : t("providers.local.groupRemote")}
        >
          {local ? (
            <Server className="size-4 text-muted-foreground" />
          ) : (
            <Globe className="size-4 text-muted-foreground" />
          )}
        </span>
        <Truncate text={provider.name}>
          <span className="flex-1 truncate text-sm font-medium">{provider.name}</span>
        </Truncate>
        {count === 0 ? (
          <Badge variant="outline" className="gap-1 text-[10px] text-muted-foreground">
            {t("providers.local.noModels")}
          </Badge>
        ) : (
          <Badge variant="secondary" className="gap-1 text-[10px]">
            {t("providers.local.models", { count })}
          </Badge>
        )}
        {missingKey && (
          <Badge variant="outline" className="gap-1 text-[10px] text-destructive">
            <KeyRound className="size-3" />
            {t("providers.local.noKey")}
          </Badge>
        )}
        <Hint label={t("providers.local.refresh")}>
          <Button
            size="icon-sm"
            variant="ghost"

            disabled={refreshing || !provider.api}
            onClick={() => void refresh()}
          >
            <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
          </Button>
        </Hint>
        <Hint label={t("providers.local.edit")}>
          <Button size="icon-sm" variant="ghost"  onClick={onEdit}>
            <Pencil className="size-3.5" />
          </Button>
        </Hint>
        <Hint label={t("providers.local.remove")}>
          <Button size="icon-sm" variant="ghost"  onClick={onRemove}>
            <Trash2 className="size-3.5" />
          </Button>
        </Hint>
      </div>
      {provider.api && (
        <Truncate>
            <p className="truncate text-[11px] text-muted-foreground">
            {provider.api}
            {provider.protocol && provider.protocol !== "openai-completions" && (
              <span className="ml-2 text-muted-foreground/70">
                {provider.protocol === "anthropic-messages"
                  ? t("providers.dialog.protocolAnthropic")
                  : t("providers.dialog.protocolResponses")}
              </span>
            )}
          </p>
        </Truncate>
      )}
      {error && <p className="text-[11px] text-destructive">{error}</p>}
    </div>
  )
}

export function CustomProviderDialog({
  open,
  onOpenChange,
  editProvider,
  initialName = "",
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editProvider?: CatalogProvider
  /** Name suggested on creating (it comes from the cloud search, e.g. what was typed). */
  initialName?: string
}) {
  const { t } = useTranslation()
  const addCustomProvider = useProviderStore((s) => s.addCustomProvider)
  const updateCustomProvider = useProviderStore((s) => s.updateCustomProvider)

  const isEdit = !!editProvider

  const [name, setName] = useState("")
  const [baseURL, setBaseURL] = useState("")
  const [keyMode, setKeyMode] = useState<KeyMode>("key")
  const [apiKey, setApiKey] = useState("")
  const [keyEnv, setKeyEnv] = useState("")
  const [protocol, setProtocol] = useState<ProviderProtocol>("openai-completions")
  const [maxTokensField, setMaxTokensField] = useState<"max_tokens" | "max_completion_tokens">("max_tokens")
  const [thinking, setThinking] = useState<"auto" | "deepseek" | "none">("auto")
  const [models, setModels] = useState<ModelDraft[]>([])
  const [manualId, setManualId] = useState("")
  const [discovering, setDiscovering] = useState(false)
  const [discoverError, setDiscoverError] = useState("")
  const [advanced, setAdvanced] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (!open) return
    const provider = editProvider
    setName(provider?.name ?? initialName)
    setBaseURL(provider?.api ?? "")
    setKeyMode(keyModeOf(provider))
    setApiKey("")
    setKeyEnv(provider && keyModeOf(provider) === "env" ? (provider.env[0] ?? "") : "")
    setProtocol(provider?.protocol ?? "openai-completions")
    setMaxTokensField(provider?.compat?.maxTokensField ?? "max_tokens")
    setThinking(provider?.compat?.thinkingFormat ?? "auto")
    setModels(modelsFromProvider(provider))
    setManualId("")
    setDiscovering(false)
    setDiscoverError("")
    setAdvanced(provider?.protocol !== undefined || provider?.compat !== undefined)
    setError("")
  }, [open, editProvider, initialName])

  const enabledModels = models.filter((model) => model.enabled)
  const keyRequired =
    keyMode === "key" &&
    !apiKey.trim() &&
    !(isEdit && editProvider?.hasKey && keyModeOf(editProvider) === "key")
  const envRequired = keyMode === "env" && !keyEnv.trim()
  const canSave =
    !!name.trim() && !!baseURL.trim() && enabledModels.length > 0 && !keyRequired && !envRequired && !saving

  const toggleModel = (id: string) =>
    setModels((current) =>
      current.map((model) => (model.id === id ? { ...model, enabled: !model.enabled } : model)),
    )

  const addManual = () => {
    const id = manualId.trim()
    if (!id) return
    setModels((current) =>
      current.some((model) => model.id === id)
        ? current
        : [...current, { id, enabled: true }],
    )
    setManualId("")
  }

  /** Fills the registration from a known local server. */
  const applyPreset = (preset: (typeof LOCAL_PRESETS)[number]) => {
    setBaseURL(preset.baseURL)
    // A local server does not ask for a key: without this "save" stays blocked
    // waiting for a credential that does not exist.
    setKeyMode("none")
    setProtocol("openai-completions")
    if (!name.trim()) setName(preset.name)
  }

  /**
   * Queries the server's /models and marks everything as available. It runs without
   * writing anything: the registration is only written on "save" (the partial result does not
   * become a ghost provider).
   */
  const handleDiscover = async () => {
    if (!baseURL.trim()) return
    setDiscovering(true)
    setDiscoverError("")
    try {
      const found = await customProvidersApi.discover({
        baseURL: baseURL.trim(),
        ...(keyMode === "key" && apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        protocol,
        // When editing the provider may already have the key saved: without this
        // "fetch models" would take a 401 even with the credential recorded.
        ...(editProvider ? { providerId: editProvider.id } : {}),
      })
      setModels((current) => {
        const byId = new Map(current.map((model) => [model.id, model]))
        const next: ModelDraft[] = found.map((item) => {
          const existing = byId.get(item.id)
          return existing
            ? {
                ...existing,
                name: item.name ?? existing.name,
                contextWindow: item.contextWindow ?? existing.contextWindow,
                maxTokens: item.maxTokens ?? existing.maxTokens,
              }
            : {
                id: item.id,
                name: item.name,
                contextWindow: item.contextWindow,
                maxTokens: item.maxTokens,
                enabled: true,
              }
        })
        // Keeps what was added by hand and did not appear in the listing.
        for (const model of current) {
          if (!next.some((item) => item.id === model.id)) next.push(model)
        }
        return next
      })
    } catch (err) {
      setDiscoverError((err as Error).message)
    } finally {
      setDiscovering(false)
    }
  }

  const handleSave = async () => {
    if (!canSave) return
    setSaving(true)
    setError("")
    const payloadModels = enabledModels.map(({ id, name, contextWindow, maxTokens, reasoning }) => ({
      id,
      ...(name ? { name } : {}),
      ...(contextWindow ? { contextWindow } : {}),
      ...(maxTokens ? { maxTokens } : {}),
      ...(reasoning !== undefined ? { reasoning } : {}),
    }))
    const compat = {
      ...(maxTokensField === "max_completion_tokens" ? { maxTokensField } : {}),
      ...(thinking !== "auto" ? { thinkingFormat: thinking } : {}),
    }
    const authPayload = {
      ...(keyMode === "env" ? { keyEnv: keyEnv.trim() } : {}),
      ...(keyMode === "key" && apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
    }
    try {
      if (isEdit && editProvider) {
        await updateCustomProvider(editProvider.id, {
          name: name.trim(),
          baseURL: baseURL.trim(),
          protocol,
          compat,
          models: payloadModels,
          ...authPayload,
          ...(keyMode === "none" ? { keyEnv: null } : {}),
        })
      } else {
        await addCustomProvider({
          id: slugify(name),
          name: name.trim(),
          baseURL: baseURL.trim(),
          protocol,
          compat,
          models: payloadModels,
          ...authPayload,
        })
      }
      onOpenChange(false)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-sm">{isEdit ? t("providers.dialog.editTitle") : t("providers.dialog.addTitle")}</DialogTitle>
          <DialogDescription className="text-xs">
            {t("providers.dialog.description")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto pr-1">
          {!isEdit && (
            <div className="flex flex-col gap-1">
              <label className="text-xs text-muted-foreground">{t("providers.dialog.presets")}</label>
              <div className="flex flex-wrap gap-1">
                {LOCAL_PRESETS.map((preset) => (
                  <Button
                    key={preset.id}
                   
                    variant={baseURL.trim() === preset.baseURL ? "secondary" : "outline"}
                    onClick={() => applyPreset(preset)}
                  >
                    {preset.name}
                  </Button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-1">
            <label className="text-xs text-muted-foreground">{t("providers.dialog.name")}</label>
            <Input value={name} placeholder={t("providers.dialog.namePlaceholder")} onChange={(e) => setName(e.target.value)} />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-xs text-muted-foreground">{t("providers.dialog.baseUrl")}</label>
            <Input value={baseURL} placeholder={t("providers.dialog.baseUrlPlaceholder")} onChange={(e) => setBaseURL(e.target.value)} />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-xs text-muted-foreground">{t("providers.dialog.auth")}</label>
            <select
              value={keyMode}
              onChange={(e) => setKeyMode(e.target.value as KeyMode)}
              className="h-8 w-full rounded-md border bg-transparent px-2 text-xs outline-none focus-visible:border-ring"
            >
              <option value="key" className="bg-popover text-popover-foreground">{t("providers.dialog.authKey")}</option>
              <option value="env" className="bg-popover text-popover-foreground">{t("providers.dialog.authEnv")}</option>
              <option value="none" className="bg-popover text-popover-foreground">{t("providers.dialog.authNone")}</option>
            </select>
          </div>

          {keyMode === "key" && (
            <div className="flex flex-col gap-1">
              <Input
                type="password"
                value={apiKey}
                placeholder={isEdit ? t("providers.dialog.apiKeyPlaceholder") : t("providers.dialog.apiKey")}
                onChange={(e) => setApiKey(e.target.value)}
              />
              <p className="text-[11px] text-muted-foreground">{t("providers.dialog.keyHint")}</p>
            </div>
          )}

          {keyMode === "env" && (
            <Input
              value={keyEnv}
              placeholder={t("providers.dialog.envNamePlaceholder")}
              onChange={(e) => setKeyEnv(e.target.value)}
            />
          )}

          <div className="flex flex-col gap-1.5 border-t pt-3">
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium">{t("providers.dialog.models")}</label>
              <span className="text-[11px] text-muted-foreground">
                {t("providers.dialog.modelsSelected", { count: enabledModels.length })}
              </span>
              <div className="flex-1" />
              <Button
               
                variant="outline"
                className="h-7 gap-1 text-xs"
                disabled={!baseURL.trim() || discovering}
                onClick={() => void handleDiscover()}
              >
                {discovering ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
                {discovering ? t("providers.dialog.discovering") : t("providers.dialog.discover")}
              </Button>
            </div>

            {models.length > 0 && (
              <div className="flex flex-col rounded-md border">
                {models.map((model) => (
                  <button
                    key={model.id}
                    type="button"
                    onClick={() => toggleModel(model.id)}
                    className="flex items-center gap-2 px-2 py-1.5 text-left hover:bg-muted/40"
                  >
                    <span
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center rounded border",
                        model.enabled && "border-primary bg-primary text-primary-foreground",
                      )}
                    >
                      {model.enabled && <Check className="size-3" />}
                    </span>
                    
                      <Truncate>
                          <span className="flex-1 truncate text-xs">{model.name ?? model.id}</span>
                      </Truncate>
                    {model.contextWindow ? (
                      <span className="text-[10px] text-muted-foreground">
                        {Math.round(model.contextWindow / 1024)}k ctx
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            )}

            {models.length === 0 && !discoverError && (
              <p className="text-[11px] text-muted-foreground">{t("providers.dialog.discoverHint")}</p>
            )}
            {models.length > 0 && enabledModels.length === 0 && (
              <p className="text-[11px] text-muted-foreground">{t("providers.dialog.modelsEmpty")}</p>
            )}
            {discoverError && (
              <p className="text-[11px] text-destructive">
                {t("providers.dialog.discoverError", { error: discoverError })}
              </p>
            )}

            <div className="flex gap-1.5">
              <Input
                value={manualId}
                placeholder={t("providers.dialog.manualPlaceholder")}
                className="h-7 text-xs"
                onChange={(e) => setManualId(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    addManual()
                  }
                }}
              />
              <Button
               
                variant="outline"
                className="h-7 gap-1 text-xs"
                disabled={!manualId.trim()}
                onClick={addManual}
              >
                <Plus className="size-3" />
                {t("providers.dialog.manualAdd")}
              </Button>
            </div>
          </div>

          <div className="border-t pt-2">
            <button
              type="button"
              className="flex w-full items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setAdvanced((value) => !value)}
            >
              <ChevronDown className={cn("size-3 transition-transform", advanced && "rotate-180")} />
              {t("providers.dialog.advanced")}
            </button>

            {advanced && (
              <div className="mt-2 flex flex-col gap-2">
                <div className="flex flex-col gap-1">
                  <label className="text-xs text-muted-foreground">{t("providers.dialog.protocol")}</label>
                  <select
                    value={protocol}
                    onChange={(e) => setProtocol(e.target.value as ProviderProtocol)}
                    className="h-8 w-full rounded-md border bg-transparent px-2 text-xs outline-none focus-visible:border-ring"
                  >
                    <option value="openai-completions" className="bg-popover text-popover-foreground">{t("providers.dialog.protocolOpenai")}</option>
                    <option value="openai-responses" className="bg-popover text-popover-foreground">{t("providers.dialog.protocolResponses")}</option>
                    <option value="anthropic-messages" className="bg-popover text-popover-foreground">{t("providers.dialog.protocolAnthropic")}</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-xs text-muted-foreground">{t("providers.dialog.maxTokensField")}</label>
                  <select
                    value={maxTokensField}
                    onChange={(e) => setMaxTokensField(e.target.value as "max_tokens" | "max_completion_tokens")}
                    className="h-8 w-full rounded-md border bg-transparent px-2 text-xs outline-none focus-visible:border-ring"
                  >
                    <option value="max_tokens" className="bg-popover text-popover-foreground">{t("providers.dialog.maxTokensDefault")}</option>
                    <option value="max_completion_tokens" className="bg-popover text-popover-foreground">{t("providers.dialog.maxTokensCompletion")}</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-xs text-muted-foreground">{t("providers.dialog.thinking")}</label>
                  <select
                    value={thinking}
                    onChange={(e) => setThinking(e.target.value as "auto" | "deepseek" | "none")}
                    className="h-8 w-full rounded-md border bg-transparent px-2 text-xs outline-none focus-visible:border-ring"
                  >
                    <option value="auto" className="bg-popover text-popover-foreground">{t("providers.dialog.thinkingAuto")}</option>
                    <option value="deepseek" className="bg-popover text-popover-foreground">{t("providers.dialog.thinkingDeepseek")}</option>
                    <option value="none" className="bg-popover text-popover-foreground">{t("providers.dialog.thinkingNone")}</option>
                  </select>
                </div>

                <p className="text-[11px] text-muted-foreground">{t("providers.dialog.protocolHint")}</p>
              </div>
            )}
          </div>

          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button disabled={!canSave} onClick={() => void handleSave()}>
            {saving ? <Loader2 className="size-3.5 animate-spin" /> : isEdit ? t("common.save") : t("providers.dialog.add")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
