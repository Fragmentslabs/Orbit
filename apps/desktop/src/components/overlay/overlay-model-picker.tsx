import { useTranslation } from "react-i18next"
import { ChevronDown } from "lucide-react"
import { InlineModelList } from "@/src/components/inline-model-list"
import { useAppSettings } from "@/src/stores/app-settings"
import { useReasoningPrefs } from "@/src/stores/reasoning-prefs"
import { useProviderStore } from "@/src/stores/provider-store"
import { cn } from "@/lib/utils"

/**
 * The model of the shortcut panel. The panel lives in a small transparent window, so a dialog or
 * a floating list would be cut by its edge: the list opens INSIDE the card, which grows with it.
 * "Chat model" (null) follows whatever the main window has selected.
 */
export function useOverlayModel() {
  const saved = useAppSettings((s) => s.settings.overlay.model)
  const selected = useProviderStore((s) => s.selectedModel)
  return { saved, effective: saved ?? selected }
}

export function OverlayModelChip({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { t } = useTranslation()
  const catalog = useProviderStore((s) => s.catalog)
  const { effective } = useOverlayModel()
  const name = effective
    ? (catalog[effective.providerId]?.models[effective.modelId]?.name ?? effective.modelId)
    : t("overlay.model.none")
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-label={t("overlay.model.title")}
      title={name}
      className="flex h-7 max-w-[7.5rem] shrink-0 items-center gap-1 rounded-full px-2 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      <span className="truncate">{name}</span>
      <ChevronDown className={cn("size-3 shrink-0 transition-transform", open && "rotate-180")} />
    </button>
  )
}

/**
 * Thinking level of the panel's model, as chips (a dropdown would be cut by the window). It writes
 * the per-model default the chat reads when the overlay chat has no choice of its own.
 */
function OverlayThinking() {
  const { t } = useTranslation()
  const { effective } = useOverlayModel()
  const model = useProviderStore((s) =>
    effective ? s.catalog[effective.providerId]?.models[effective.modelId] : undefined,
  )
  const { enabled, variantId, update } = useReasoningPrefs(effective?.providerId, effective?.modelId)
  if (!model?.reasoning) return null
  const variants = model.variants ?? []
  const options = variants.length > 0 ? variants.map((v) => ({ id: v.id, label: t(`reasoning.variants.${v.id}`, { defaultValue: v.label ?? v.id }) })) : [{ id: "on", label: t("reasoning.variants.thinking") }]
  const current = enabled ? (variantId ?? "on") : "off"
  const choices = [...(model.reasoningAlwaysOn ? [] : [{ id: "off", label: t("reasoning.off") }]), ...options]
  return (
    <div className="flex flex-wrap items-center gap-1 px-2 pb-1">
      <span className="mr-1 text-[10px] uppercase tracking-wide text-muted-foreground/70">{t("preferences.thinkingLevel")}</span>
      {choices.map((choice) => (
        <button
          key={choice.id}
          type="button"
          onClick={() =>
            update(choice.id === "off" ? { enabled: false, variantId } : { enabled: true, variantId: choice.id === "on" ? undefined : choice.id })
          }
          className={cn(
            "rounded-full px-2 py-0.5 text-[11px] transition-colors",
            current === choice.id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground",
          )}
        >
          {choice.label}
        </button>
      ))}
    </div>
  )
}

export function OverlayModelList({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation()
  // Highlights what is in use: the saved choice or, without one, the app's selected model.
  const { effective } = useOverlayModel()
  return (
    <div className="border-t border-border/70 pt-2">
      <OverlayThinking />
    <InlineModelList
      className="px-2 pb-2"
      value={effective}
      searchLabel={t("overlay.model.search")}
      onChange={(model) => {
        const { settings, update } = useAppSettings.getState()
        update({ overlay: { ...settings.overlay, model } })
        onDone()
      }}
    />
    </div>
  )
}
