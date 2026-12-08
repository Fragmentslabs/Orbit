import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { VOICE_DEFAULTS, type VoiceSettings } from "@shared/voice"
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select"
import { ChevronDown, Settings2 } from "lucide-react"
import { ModelField } from "@/src/components/model-field"
import { PolishThinkingMenu } from "@/src/components/polish-thinking-menu"
import { holdPopoverOpen } from "@/src/lib/popover-lock"
import { useProviderStore } from "@/src/stores/provider-store"
import { cn } from "@/lib/utils"
import { SettingSwitch } from "@/src/components/settings-row"
import { Truncate } from "@/components/ui/truncated-text"
import { useAudioInputs } from "@/src/hooks/use-audio-inputs"
import { useAppSettings } from "@/src/stores/app-settings"

/** Dictation languages ("auto" lets the engine detect it) — the same list as Preferences. */
const STT_LANGS = ["auto", "pt", "en", "es", "fr", "de", "it", "ja", "zh"] as const

/** Writes a dictation preference without touching the rest of the `voice` block. */
function patchStt(patch: Partial<VoiceSettings["stt"]>) {
  const { settings, update } = useAppSettings.getState()
  const current = settings.voice
  update({ voice: { ...VOICE_DEFAULTS, ...current, stt: { ...VOICE_DEFAULTS.stt, ...current?.stt, ...patch } } })
}

/** Same, for the call block. */
function patchCall(patch: Partial<VoiceSettings["call"]>) {
  const { settings, update } = useAppSettings.getState()
  const current = settings.voice
  update({ voice: { ...VOICE_DEFAULTS, ...current, call: { ...VOICE_DEFAULTS.call, ...current?.call, ...patch } } })
}

function QuickSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: Array<{ value: string; label: string }>
  onChange: (value: string) => void
}) {
  const shown = options.find((option) => option.value === value)?.label ?? value
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Select value={value} onValueChange={(next) => onChange(next ?? "")}>
        <SelectTrigger className="w-full! gap-1.5" aria-label={label} title={shown}>
          <Truncate text={shown}>
            <span className="min-w-0 flex-1 truncate text-left">{shown}</span>
          </Truncate>
        </SelectTrigger>
        <SelectContent className="w-72!">
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value} title={option.label}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/**
 * Quick voice settings, opened by right-clicking the microphone or the call button: the language
 * and the input microphone — what changes from one dictation or call to the next, and shared by
 * both — and a switch below them: refine the dictation, or the realtime engine on the call. The
 * model and the rest stay in Preferences ("More options").
 */
export function DictationQuickSettings({
  onMoreOptions,
  variant = "dictation",
}: {
  onMoreOptions: () => void
  variant?: "dictation" | "call"
}) {
  const { t } = useTranslation()
  // Select the stored object itself (a fresh object per render would loop the store hook).
  const savedStt = useAppSettings((s) => s.settings.voice?.stt)
  const stt = useMemo(() => ({ ...VOICE_DEFAULTS.stt, ...savedStt }), [savedStt])
  const savedCall = useAppSettings((s) => s.settings.voice?.call)
  const realtime = savedCall?.engine === "realtime"
  const polish = useAppSettings((s) => s.settings.dictationPolish === true)
  const polishModel = useAppSettings((s) => s.settings.dictationPolishModel ?? null)
  const catalog = useProviderStore((s) => s.catalog)
  // The refiner's model is chosen right here, in a list that opens inside the popover (a dialog
  // would count as an outside click and close the popover that owns it).
  const [pickingModel, setPickingModel] = useState(false)
  const polishName = polishModel
    ? (catalog[polishModel.providerId]?.models[polishModel.modelId]?.name ?? polishModel.modelId)
    : t("voice.settings.stt.polishModelNone")
  const micInputs = useAudioInputs()

  const micMissing = !!stt.micDeviceId && !micInputs.some((input) => input.deviceId === stt.micDeviceId)
  const micOptions = [
    { value: "", label: t("voice.settings.stt.micDefault") },
    ...micInputs.map((input, index) => ({
      value: input.deviceId,
      label: input.label || t("voice.settings.stt.micUnnamed", { n: index + 1 }),
    })),
    ...(micMissing ? [{ value: stt.micDeviceId as string, label: t("voice.settings.stt.micMissing") }] : []),
  ]

  return (
    <div className="flex flex-col gap-3 p-3 text-sm">
      <p className="font-medium">{t(variant === "call" ? "voice.call.quick.title" : "voice.stt.quick.title")}</p>

      <QuickSelect
        label={t("voice.settings.stt.langTitle")}
        value={stt.language}
        options={STT_LANGS.map((code) => ({ value: code, label: t(`voice.settings.languages.${code}`) }))}
        onChange={(language) => patchStt({ language })}
      />

      <QuickSelect
        label={t("voice.settings.stt.micTitle")}
        value={stt.micDeviceId ?? ""}
        options={micOptions}
        onChange={(micDeviceId) => patchStt({ micDeviceId: micDeviceId || null })}
      />

      {/* The switch of each flow, below the selects. */}
      <div className="flex items-center justify-between gap-3">
        {variant === "call" ? (
          <span className="text-xs text-muted-foreground">{t("voice.settings.call.realtimeTitle")}</span>
        ) : (
          <button
            type="button"
            onClick={() => setPickingModel((open) => !open)}
            aria-expanded={pickingModel}
            title={t("voice.stt.quick.polishConfigure")}
            className="flex min-w-0 items-center gap-1.5 text-left text-xs text-muted-foreground hover:text-foreground"
          >
            <span className="shrink-0">{t("voice.settings.stt.polishTitle")}</span>
            <Settings2 className="size-3 shrink-0" aria-hidden />
            <span className="min-w-0 truncate text-[11px] text-muted-foreground/70">{polishName}</span>
            <ChevronDown className={cn("size-3 shrink-0 transition-transform", pickingModel && "rotate-180")} aria-hidden />
          </button>
        )}
        {variant === "call" ? (
          <SettingSwitch
            checked={realtime}
            onChange={(on) => patchCall({ engine: on ? "realtime" : "classic" })}
            label={t("voice.settings.call.realtimeTitle")}
          />
        ) : (
          <SettingSwitch
            checked={polish}
            onChange={(next) => useAppSettings.getState().update({ dictationPolish: next })}
            label={t("voice.settings.stt.polishTitle")}
          />
        )}
      </div>

      {variant === "dictation" && pickingModel && (
        <ModelField
          label={t("voice.settings.stt.polishModel")}
          value={polishModel}
          nullLabel={t("voice.settings.stt.polishModelNone")}
          onOpenChange={holdPopoverOpen}
          onChange={(next) => useAppSettings.getState().update({ dictationPolishModel: next, dictationPolishReasoning: null })}
          action={<PolishThinkingMenu />}
        />
      )}

      <button
        type="button"
        onClick={onMoreOptions}
        className="w-fit text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
      >
        {t("voice.stt.setup.more")}
      </button>
    </div>
  )
}
