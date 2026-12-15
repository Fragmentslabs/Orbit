import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { AlignHorizontalJustifyCenter, BrainCircuit, Contrast, Calculator, Command, Cpu, PanelBottom, Sparkles, Eye, Monitor, Search, Shield, Volume2, Zap } from "lucide-react"
import { modelSupportsVision, type PermissionMode } from "@shared/chat"
import { OVERLAY_OPACITY_MIN, type OverlayOpenMode, type OverlayPosition, type OverlaySettings } from "@shared/overlay"
import { Button } from "@/components/ui/button"
import { ModelField } from "@/src/components/model-field"
import { SettingNotice, SettingRow, SettingSegment, SettingSelect, SettingSwitch, SettingsPage, SettingsSection } from "@/src/components/settings-row"
import { overlayApi } from "@/src/lib/ipc"
import { useAppSettings } from "@/src/stores/app-settings"
import { useProviderStore } from "@/src/stores/provider-store"
import { useSettingsUi } from "@/src/stores/settings-ui"
import { cn } from "@/lib/utils"
import { Truncate } from "@/components/ui/truncated-text"

/**
 * Preferences → Overlay: the global shortcut (⇧⌘space), the panel model with the
 * thinking level, the vision mode and the prerequisites of what the panel uses.
 *
 * The rule of the screen is the same as the feature's: everything the agent needs to ACT
 * appears here with a state (on/off) and the path to turn it on. What
 * is turned off it says it cannot do — it never invents.
 */
export function OverlayPanel() {
  const { t } = useTranslation()
  const overlay = useAppSettings((s) => s.settings.overlay)
  const voice = useAppSettings((s) => s.settings.voice)
  const computer = useAppSettings((s) => s.settings.computer)
  const update = useAppSettings((s) => s.update)
  const catalog = useProviderStore((s) => s.catalog)
  const selectedModel = useProviderStore((s) => s.selectedModel)
  const visionModel = useProviderStore((s) => s.visionModel)
  const setVisionModel = useProviderStore((s) => s.setVisionModel)
  const openSettings = useSettingsUi((s) => s.openSettings)
  const [status, setStatus] = useState<{ shortcut: string; ok: boolean; error?: string } | null>(null)
  const [routerModel, setRouterModel] = useState<Awaited<ReturnType<typeof overlayApi.routerModel>> | null>(null)
  const [routerDownload, setRouterDownload] = useState<"idle" | "busy" | "error">("idle")

  useEffect(() => {
    void overlayApi.routerModel().then(setRouterModel)
  }, [routerDownload])

  useEffect(() => {
    let live = true
    const refresh = () => {
      void overlayApi.status().then((next) => {
        if (live) setStatus(next)
      })
    }
    refresh()
    // The shortcut may belong to another Orbit instance (or come back to this one): the
    // notice follows it while the screen is open.
    const timer = overlay.enabled ? setInterval(refresh, 4000) : null
    return () => {
      live = false
      if (timer) clearInterval(timer)
    }
  }, [overlay.enabled])

  const set = (patch: Partial<OverlaySettings>) => update({ overlay: { ...overlay, ...patch } })
  const callReady = voice.tts.enabled && voice.stt.enabled
  const opacity = Math.round(overlay.opacity * 100)

  // Effective model of the panel: the one chosen here or the conversation's.
  const model = overlay.model ?? selectedModel
  const canSee = model ? modelSupportsVision(catalog[model.providerId], model.modelId) : false
  const visionReady = overlay.vision && !!visionModel
  const screenReady = visionReady || canSee
  const visionName = visionModel
    ? (catalog[visionModel.providerId]?.models[visionModel.modelId]?.name ?? visionModel.modelId)
    : null

  const visionDescription = !overlay.vision
    ? t("overlaySettings.vision.off")
    : visionModel
      ? t("overlaySettings.vision.description")
      : t("overlaySettings.vision.needsModel")

  // Vision on: it needs a vision model, or a panel model that sees. Vision off: only a model that
  // sees can still look at the screen, and then it is worth saying so.
  const prerequisites: Array<{ key: string; ok: boolean; label: string; detail: string; onConfigure?: () => void }> = []
  if (overlay.vision || canSee) {
    prerequisites.push({
      key: "screen",
      ok: screenReady,
      label: t("overlaySettings.prerequisites.screen"),
      detail: visionReady
        ? `${t("overlaySettings.prerequisites.screenVision")}${visionName ? ` · ${visionName}` : ""}`
        : canSee
          ? t("overlaySettings.prerequisites.screenModel")
          : t("overlaySettings.prerequisites.needsVisionModel"),
    })
  }
  if (overlay.modes.computer) {
    prerequisites.push({
      key: "computer",
      ok: computer.enabled,
      label: t("overlaySettings.prerequisites.computer"),
      detail: computer.enabled ? t("overlaySettings.prerequisites.on") : t("overlaySettings.prerequisites.needsComputer"),
      onConfigure: () => openSettings("computer"),
    })
  }
  // The panel opens speaking: that needs reading aloud and dictation (otherwise it falls back to text).
  if (overlay.openInCall) {
    prerequisites.push(
      {
        key: "speech",
        ok: voice.tts.enabled,
        label: t("overlaySettings.prerequisites.speech"),
        detail: voice.tts.enabled ? t("overlaySettings.prerequisites.on") : t("overlaySettings.prerequisites.off"),
        onConfigure: () => openSettings("voice"),
      },
      {
        key: "dictation",
        ok: voice.stt.enabled,
        label: t("overlaySettings.prerequisites.dictation"),
        detail: voice.stt.enabled ? t("overlaySettings.prerequisites.on") : t("overlaySettings.prerequisites.off"),
        onConfigure: () => openSettings("voice"),
      },
    )
  }

  return (
    <SettingsPage>
      {status && !status.ok && overlay.enabled && (
        <SettingNotice tone="warning">
          {status.error === "otherInstance"
            ? t("overlaySettings.shortcutOtherInstance")
            : t("overlaySettings.shortcutConflict")}
        </SettingNotice>
      )}

      <SettingsSection title={t("settings.sections.shortcut")}>
      <SettingRow
        icon={Command}
        title={t("overlaySettings.shortcut.title")}
        description={t("overlaySettings.shortcut.description")}
      >
        <Button size="sm" variant="outline" onClick={() => void overlayApi.open()}>
          {t("overlaySettings.openNow")}
        </Button>
        <SettingSwitch
          checked={overlay.enabled}
          onChange={(enabled) => set({ enabled })}
          label={t("overlaySettings.shortcut.title")}
        />
      </SettingRow>

      <SettingRow
        icon={Volume2}
        title={t("overlaySettings.openMode.title")}
        description={callReady ? t("overlaySettings.openMode.description") : t("overlaySettings.openMode.needsVoice")}
      >
        <SettingSelect<OverlayOpenMode>
          value={callReady && overlay.openInCall ? "call" : "text"}
          disabled={!callReady}
          onChange={(mode) => set({ openInCall: mode === "call" })}
          options={[
            { value: "text", label: t("overlaySettings.openMode.text") },
            { value: "call", label: t("overlaySettings.openMode.call") },
          ]}
        />
      </SettingRow>

      <SettingRow
        icon={AlignHorizontalJustifyCenter}
        title={t("overlaySettings.position.title")}
        description={t("overlaySettings.position.description")}
      >
        <SettingSegment<OverlayPosition>
          value={overlay.position}
          onChange={(position) => set({ position })}
          options={[
            { value: "left", label: t("overlaySettings.position.left") },
            { value: "center", label: t("overlaySettings.position.center") },
            { value: "right", label: t("overlaySettings.position.right") },
          ]}
        />
      </SettingRow>

      <SettingRow icon={PanelBottom} title={t("overlaySettings.collapsible.title")} description={t("overlaySettings.collapsible.description")}>
        <SettingSwitch
          checked={overlay.collapsible}
          onChange={(collapsible) => set({ collapsible })}
          label={t("overlaySettings.collapsible.title")}
        />
      </SettingRow>
      </SettingsSection>

      <SettingsSection title={t("overlaySettings.quick.title")} description={t("overlaySettings.quick.description")}>
        <SettingRow icon={Calculator} title={t("overlaySettings.quick.math.title")} description={t("overlaySettings.quick.math.description")}>
          <SettingSwitch
            checked={overlay.quick.math}
            onChange={(math) => set({ quick: { ...overlay.quick, math } })}
            label={t("overlaySettings.quick.math.title")}
          />
        </SettingRow>
        <SettingRow icon={Sparkles} title={t("overlaySettings.quick.chips.title")} description={t("overlaySettings.quick.chips.description")}>
          <SettingSwitch
            checked={overlay.quick.chips}
            onChange={(chips) => set({ quick: { ...overlay.quick, chips } })}
            label={t("overlaySettings.quick.chips.title")}
          />
        </SettingRow>
        <SettingRow icon={Zap} title={t("overlaySettings.router.title")} description={t("overlaySettings.router.description")}>
          <SettingSwitch
            checked={overlay.router}
            onChange={(router) => set({ router })}
            label={t("overlaySettings.router.title")}
          />
        </SettingRow>
        {routerModel && routerModel.source !== "missing" && (
          <SettingRow
            icon={Cpu}
            title={t("overlaySettings.router.model.title")}
            description={t(`overlaySettings.router.model.${routerModel.source}`, {
              size: Math.round(routerModel.bytes / 1_000_000),
              dir: routerModel.dir,
            })}
          />
        )}
        {routerModel && routerModel.source === "missing" && (
          <SettingNotice tone={overlay.router ? "warning" : "info"}>
            <p className="font-medium">{t("overlaySettings.router.missing.title")}</p>
            <p>
              {routerModel.hosted
                ? t("overlaySettings.router.consent", { size: Math.round(routerModel.downloadBytes / 1_000_000) })
                : t("overlaySettings.router.missing.unavailable")}
            </p>
            {routerModel.hosted && (
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                disabled={routerDownload === "busy"}
                onClick={() => {
                  setRouterDownload("busy")
                  void overlayApi.routerModelDownload().then((r) => setRouterDownload(r.ok ? "idle" : "error"))
                }}
              >
                {routerDownload === "busy" ? t("overlaySettings.router.downloading") : t("overlaySettings.router.download")}
              </Button>
            )}
            {routerDownload === "error" && <span className="ml-2 text-destructive">{t("overlaySettings.router.downloadFailed")}</span>}
          </SettingNotice>
        )}
      </SettingsSection>

      <SettingsSection title={t("overlaySettings.modes.title")} description={t("overlaySettings.modes.description")}>
        {(
          [
            { key: "web", icon: Search },
            { key: "memory", icon: BrainCircuit },
          ] as const
        ).map(({ key, icon }) => (
          <SettingRow key={key} icon={icon} title={t(`overlaySettings.modes.${key}.title`)} description={t(`overlaySettings.modes.${key}.description`)}>
            <SettingSwitch
              checked={overlay.modes[key]}
              onChange={(value) => set({ modes: { ...overlay.modes, [key]: value } })}
              label={t(`overlaySettings.modes.${key}.title`)}
            />
          </SettingRow>
        ))}

      <SettingRow icon={Eye} title={t("overlaySettings.vision.title")} description={visionDescription}>
        <SettingSwitch
          checked={overlay.vision}
          onChange={(vision) => set({ vision })}
          label={t("overlaySettings.vision.title")}
        />
      </SettingRow>

      {/* Only models that can see: choosing a blind one here would be choosing nothing. */}
        <ModelField
          icon={Eye}
          stacked
          description={t("overlaySettings.vision.modelHint")}
          label={t("overlaySettings.vision.model")}
          value={visionModel}
          // Choosing a model turns the mode on (same convention as the vision
          // dialog of the chat); clearing does not force it off.
          onChange={(next) => {
            setVisionModel(next)
            if (next) set({ vision: true })
          }}
          nullLabel={t("overlaySettings.vision.none")}
          filter={(provider, candidate) => modelSupportsVision(provider, candidate.id)}
        />

        <SettingRow icon={Monitor} title={t("overlaySettings.modes.computer.title")} description={t("overlaySettings.modes.computer.description")}>
          <SettingSwitch
            checked={overlay.modes.computer}
            onChange={(value) => set({ modes: { ...overlay.modes, computer: value } })}
            label={t("overlaySettings.modes.computer.title")}
          />
        </SettingRow>
      </SettingsSection>

      <SettingsSection title={t("overlaySettings.permission.title")} description={t("overlaySettings.permission.hint")}>
        <SettingRow icon={Shield} title={t("overlaySettings.permission.label")} description={t(`overlaySettings.permission.${overlay.permission}Description`)}>
          <SettingSegment<PermissionMode>
            value={overlay.permission}
            onChange={(permission) => set({ permission })}
            options={[
              { value: "ask", label: t("permissions.ask") },
              { value: "approve", label: t("permissions.approve") },
              { value: "full", label: t("permissions.full") },
            ]}
          />
        </SettingRow>
      </SettingsSection>

      <SettingsSection title={t("settings.sections.look")}>
      <SettingRow
        icon={Contrast}
        title={t("overlaySettings.opacity.title")}
        description={t("overlaySettings.opacity.description")}
      >
        <input
            type="range"
            min={Math.round(OVERLAY_OPACITY_MIN * 100)}
            max={100}
            step={5}
            value={opacity}
            aria-label={t("overlaySettings.opacity.title")}
            onChange={(event) => set({ opacity: Number(event.target.value) / 100 })}
            style={{
              "--range-fill": `${((opacity - Math.round(OVERLAY_OPACITY_MIN * 100)) / (100 - Math.round(OVERLAY_OPACITY_MIN * 100))) * 100}%`,
            } as React.CSSProperties}
            className="w-36 cursor-pointer"
          />
          <span className="w-9 text-right text-xs tabular-nums text-muted-foreground">{opacity}%</span>
      </SettingRow>
      </SettingsSection>

      {/* Prerequisites follow the modes that are ON: each row is something one of them needs,
          with its state and the path to turn it on. Nothing shows for a mode that is off. */}
      {prerequisites.length > 0 && (
        <SettingsSection title={t("overlaySettings.prerequisites.title")} description={t("overlaySettings.prerequisites.hint")}>
          <ul className="flex flex-col rounded-lg border border-border px-3 py-1.5">
            {prerequisites.map((item) => (
              <Capability key={item.key} ok={item.ok} label={item.label} detail={item.detail} onConfigure={item.onConfigure} />
            ))}
          </ul>
        </SettingsSection>
      )}
    </SettingsPage>
  )
}

/** A capability of the panel: state, detail and, when it lives in another tab, the shortcut. */
function Capability({
  ok,
  label,
  detail,
  onConfigure,
}: {
  ok: boolean
  label: string
  detail: string
  onConfigure?: () => void
}) {
  const { t } = useTranslation()
  return (
    <li className="flex items-center gap-2 py-1">
      <span
        aria-hidden
        className={cn("size-1.5 shrink-0 rounded-full", ok ? "bg-emerald-500" : "bg-muted-foreground/40")}
      />
      <span className="text-xs">{label}</span>
      <Truncate text={detail}>
        <span className="truncate text-[11px] text-muted-foreground">{detail}</span>
      </Truncate>
      {onConfigure && (
        <button
          type="button"
          onClick={onConfigure}
          className="ml-auto shrink-0 text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          {t("overlaySettings.prerequisites.open")}
        </button>
      )}
    </li>
  )
}
