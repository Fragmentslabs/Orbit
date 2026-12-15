import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import {
  AudioLines,
  Hand,
  Cpu,
  Download,
  Gauge,
  Languages,
  Mic,
  RefreshCw,
  Sparkles,
  Timer,
  TriangleAlert,
} from "lucide-react"
import {
  VOICE_CALL_SILENCE_OPTIONS,
  VOICE_INTERRUPT_SENSITIVITIES,
  VOICE_DEFAULTS,
  type VoiceEngineId,
  type VoiceHardwareInfo,
  type VoiceModelInfo,
  type VoiceSettings,
  type VoiceSttMemory,
  type VoiceStatusSnapshot,
  type VoiceTtsEngine,
  MAGPIE_MODEL_ID,
  MAGPIE_VOICES,
  OMNIVOICE_MODEL_ID,
  OMNIVOICE_VOICES,
  type VoiceLocalTtsModel,
} from "@shared/voice"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select"
import { ModelField } from "@/src/components/model-field"
import { noiseSuppressors } from "@/src/lib/realtime-call/noise/providers"
import { NOISE_SUPPRESSOR_OFF } from "@/src/lib/realtime-call/noise/registry"
import { PolishThinkingMenu } from "@/src/components/polish-thinking-menu"
import { SettingCard, SettingRow, SettingSelect, SettingSwitch, SettingsPage, SettingsSection } from "@/src/components/settings-row"
import { VoicePreviewButton } from "@/src/components/voice-preview-button"
import { VoiceModelPicker, useVoiceModelActions } from "@/src/components/voice-model-picker"
import {
  enginePhase,
  type EnginePhase,
  type VoiceModelRow,
} from "@/src/components/voice-models-section"
import { useAudioInputs } from "@/src/hooks/use-audio-inputs"
import { useAppSettings } from "@/src/stores/app-settings"
import { formatSizeMb, modelViews } from "@/src/lib/voice-models"
import { voiceApi } from "@/src/lib/voice-ipc"
import { Truncate } from "@/components/ui/truncated-text"

/**
 * Preferences → Voice: TTS (read answers aloud), STT (dictate) and the
 * management of the downloaded models, with the recommendation for this machine.
 *
 * The preferences are the `voice` block of AppSettings, which the renderer keeps and
 * persists — read with the `@shared/voice` defaults as a safety net
 * for an old version saved in localStorage.
 *
 * House rule: the badge (Badge) and the text right below come from the SAME state
 * (see `enginePhase`). A badge saying "not downloaded" with text saying "the package
 * is on disk" is the defect this screen cannot repeat.
 */

/** Transcription engines offered; Cohere Transcribe is the default, then Parakeet. */
const ENGINE_ORDER = (engine: string): number => (engine === "cohere" ? 0 : engine === "parakeet" ? 1 : 2)

/** Id of the "configured provider" row in the speech model list (it is not a catalog model). */
const PROVIDER_ROW_ID = "provider"

/** TTS voices: F1–F5 female, M1–M5 male (Supertonic 3). */
const VOICE_IDS = ["F1", "F2", "F3", "F4", "F5", "M1", "M2", "M3", "M4", "M5"] as const

/** Reading languages: `auto` follows the language of each answer; the others
 *  force the accent; `na` leaves the voice without a language (agnostic). */
const TTS_LANGS = ["auto", "pt", "en", "es", "fr", "de", "it", "na"] as const

/** Dictation languages ("auto" lets the engine detect it). */
const STT_LANGS = ["auto", "pt", "en", "es", "fr", "de", "it", "ja", "zh"] as const

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const

/** Inference threads offered — the ceiling is the same as the shared core's. */
const THREAD_STEPS = [1, 2, 3, 4, 6, 8, 12, 16] as const

/** Main process catalog in the screen rows: the `modelViews` view plus the
 *  languages, which the metadata shows as secondary text. */
function catalogRows(catalog: VoiceModelInfo[] | null): VoiceModelRow[] {
  const byId = new Map((Array.isArray(catalog) ? catalog : []).map((model) => [model.id, model]))
  return modelViews(catalog).map((view) => ({ ...view, langs: byId.get(view.id)?.langs ?? [] }))
}

function useVoicePrefs(): { voice: VoiceSettings; updateVoice: (next: Partial<VoiceSettings>) => void } {
  const voice = useAppSettings((s) => s.settings.voice)
  const update = useAppSettings((s) => s.update)
  const safe: VoiceSettings = useMemo(
    () => ({
      tts: { ...VOICE_DEFAULTS.tts, ...(voice?.tts ?? {}) },
      stt: { ...VOICE_DEFAULTS.stt, ...(voice?.stt ?? {}) },
      call: { ...VOICE_DEFAULTS.call, ...(voice?.call ?? {}) },
    }),
    [voice],
  )
  // Merges with what is already saved: whoever touches `tts`/`stt` does not erase the
  // `call` block (nor the other way around).
  const updateVoice = useCallback(
    (next: Partial<VoiceSettings>) => update({ voice: { ...safe, ...next } }),
    [update, safe],
  )
  return { voice: safe, updateVoice }
}

function threadOptions(cpus: number | undefined): string[] {
  const max = Math.max(1, Math.min(16, Math.round(cpus ?? 8)))
  const values: number[] = THREAD_STEPS.filter((n) => n <= max)
  if (!values.includes(max)) values.push(max)
  return values.map(String)
}

function formatSpeed(speed: number): string {
  return `${speed}×`
}

interface CompactOption {
  value: string
  label: string
  /** Full text (the truncated catalog label) for the `title`. */
  title?: string
  /** It appears in the list but cannot be chosen (model not downloaded yet). */
  disabled?: boolean
  /** Discreet complement after the label, only in the list ("not downloaded · 488 MB"). */
  hint?: string
}

/**
 * FIXED width Select inside the panel row — the trigger's `w-fit` is
 * overridden with `w-44!` and the label cuts with an ellipsis. The labels of the voice
 * catalog are whole sentences ("Whisper large-v3-turbo (whisper.cpp) —
 * 574 MB, …"): without the cut, the control stretches and pushes the grid row (the
 * same layout defect for "parakeet-tdt-0.6b-v3"). The full text stays
 * in the `title`; the size and the languages, in the secondary row below.
 */
function CompactSelect({
  value,
  options,
  onChange,
  label,
}: {
  value: string
  options: CompactOption[]
  onChange: (value: string) => void
  label: string
}) {
  const selected = options.find((option) => option.value === value)
  return (
    <Select value={value} onValueChange={(next) => next && onChange(next)}>
      <SelectTrigger
        className="w-44! gap-1.5"
        aria-label={label}
        title={selected?.title ?? selected?.label ?? label}
      >
        <Truncate text={selected?.label ?? value}>
          <span className="min-w-0 flex-1 truncate text-left">{selected?.label ?? value}</span>
        </Truncate>
      </SelectTrigger>
      <SelectContent className="w-64!">
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value}
            disabled={option.disabled}
            title={option.title ?? option.label}
          >
            {option.label}
            {option.hint && <span className="text-muted-foreground">{option.hint}</span>}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Badge of the engine state — the three states come from `EnginePhase`. */
function phaseBadgeVariant(phase: EnginePhase): "secondary" | "outline" {
  return phase === "ready" ? "secondary" : "outline"
}

export function VoicePanel() {
  const { t } = useTranslation()
  const { voice, updateVoice } = useVoicePrefs()
  const dictationPolish = useAppSettings((s) => s.settings.dictationPolish === true)
  const dictationPolishModel = useAppSettings((s) => s.settings.dictationPolishModel ?? null)
  const update = useAppSettings((s) => s.update)
  const { tts, stt, call } = voice
  const [hardware, setHardware] = useState<VoiceHardwareInfo | null>(null)
  const [catalog, setCatalog] = useState<VoiceModelInfo[] | null>(null)
  const [status, setStatus] = useState<VoiceStatusSnapshot | null>(null)
  const [loadError, setLoadError] = useState(false)
  const micInputs = useAudioInputs()

  const models = useMemo(() => catalogRows(catalog), [catalog])

  const refresh = useCallback(async () => {
    try {
      const [report, list, state] = await Promise.all([voiceApi.hardware(), voiceApi.models(), voiceApi.status()])
      setHardware(report)
      setCatalog(Array.isArray(list) ? list : null)
      setStatus(state && typeof state === "object" ? state : null)
      setLoadError(false)
    } catch {
      // Channel not registered (old main process, dev) or invalid response: the panel
      // shows a readable error and keeps going with what it already has — never an empty screen.
      setLoadError(true)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // The main process warns on every state change (download, package extraction, VAD,
  // removal, failure) and the screen re-queries. Without this subscription the "Prepare now"
  // seemed to have no function: the extraction ran in the main process and the badge stayed in
  // "Preparing…" forever, even after the model was ready.
  useEffect(() => voiceApi.onStatusChanged(() => void refresh()), [refresh])

  /** `null` = we do not know (status unavailable, or the id out of the snapshot) —
   *  which is NOT the same as "not downloaded": without knowing, the screen states nothing. */
  const downloadedOf = useCallback(
    (modelId: string | null): boolean | null => {
      if (!modelId || !status) return null
      const installed = status.models[modelId]?.installed
      return typeof installed === "boolean" ? installed : null
    },
    [status],
  )

  // ONE list with every transcription model, whatever the engine: choosing a model also chooses
  // its engine. Cohere Transcribe leads (the default), then Parakeet, then the whisper sizes.
  const sttModels = useMemo(
    () =>
      models
        .filter((model) => model.kind === "stt")
        .sort((a, b) => ENGINE_ORDER(a.engine) - ENGINE_ORDER(b.engine)),
    [models],
  )
  const engineModels = useMemo(() => sttModels.filter((model) => model.engine === stt.engine), [sttModels, stt.engine])
  const selectedModel = sttModels.find((model) => model.id === stt.modelId) ?? null
  const engineInfo = status?.engines.find((info) => info.engine === stt.engine) ?? null

  // The engine state in ONE place: the badge and the text below are a consequence of it.
  const engineDownloaded = engineModels.some((model) => downloadedOf(model.id) === true)
  const sttPhase = engineInfo ? enginePhase(engineInfo, engineDownloaded) : null
  const engineBadgeKey =
    sttPhase === "ready"
      ? "voice.settings.stt.engineInstalled"
      : sttPhase === "preparing"
        ? "voice.settings.stt.enginePreparing"
        : engineInfo?.available === false && engineDownloaded
          ? "voice.settings.stt.engineUnavailable"
          : "voice.settings.stt.engineMissing"

  // Model "in use": the chosen one; with no choice, the one the ENGINE ITSELF uses in
  // "Automatic" (`autoModelId` — it knows what is on disk) and, with a main process
  // that does not publish that yet, the recommendation or the first one already downloaded.
  const autoModelId = engineInfo?.autoModelId ?? hardware?.recommendedModel ?? null
  const inUseModel =
    selectedModel ??
    (autoModelId ? engineModels.find((model) => model.id === autoModelId) ?? null : null) ??
    engineModels.find((model) => downloadedOf(model.id) === true) ??
    null
  const inUseDownloaded = downloadedOf(inUseModel?.id ?? null)
  const engineModelId = selectedModel?.id ?? engineModels[0]?.id ?? null

  // Chosen microphone that is not plugged in now: it stays in the list (and
  // selected) with the notice, instead of the selector showing an empty value.
  const micMissing = !!stt.micDeviceId && !micInputs.some((input) => input.deviceId === stt.micDeviceId)
  const micOptions: CompactOption[] = [
    { value: "", label: t("voice.settings.stt.micDefault") },
    ...micInputs.map((input, index) => ({
      value: input.deviceId,
      label: input.label || t("voice.settings.stt.micUnnamed", { n: index + 1 }),
    })),
    ...(micMissing ? [{ value: stt.micDeviceId as string, label: t("voice.settings.stt.micMissing") }] : []),
  ]
  // The local speech models (Supertonic, and Magpie as the optional, more natural voice): the one
  // chosen in the preferences is the one the status below talks about.
  const ttsLocalModels = models.filter((model) => model.kind === "tts")
  const ttsModel = ttsLocalModels.find((model) => model.id === tts.localModel) ?? ttsLocalModels[0] ?? null
  const ttsIsMagpie = ttsModel?.id === MAGPIE_MODEL_ID
  // TEMPORARY (internal testing): OmniVoice, with its two fixed voices.
  const ttsIsOmnivoice = ttsModel?.id === OMNIVOICE_MODEL_ID
  // The warning below distinguishes "bytes on disk but engine not ready" from "not downloaded":
  // it must read the downloader fact, not `installed` (which requires the Magpie preparation).
  const ttsModelStatus = ttsModel && status ? status.models[ttsModel.id] : undefined
  const ttsDownloaded = typeof ttsModelStatus?.downloaded === "boolean" ? ttsModelStatus.downloaded : null
  const localTtsReady = ttsIsMagpie
    ? status?.magpieReady === true
    : ttsIsOmnivoice
      ? status?.omnivoiceReady === true
      : status?.ttsReady === true
  const ttsPhase: EnginePhase = localTtsReady ? "ready" : ttsDownloaded ? "preparing" : "missing"

  // Audio priority: the MODEL route (provider) and the LOCAL engine are the
  // two halves of the state. "Voice model" speaks through the provider when the route
  // exists; without it the pipeline falls back to the local one, and the text below says exactly
  // that — no "ready" badge that does not correspond to who is going to speak.
  const modelTts = status?.modelTts
  const modelRouteReady = modelTts?.available === true
  const ttsViaModel = tts.engine === "model" && modelRouteReady
  const ttsUsable = ttsViaModel || localTtsReady
  const ttsPhaseNow: EnginePhase = ttsUsable ? "ready" : ttsPhase

  // Speech model list: the configured provider (nothing to download) and the local model.
  const providerRow: VoiceModelRow = {
    id: PROVIDER_ROW_ID,
    label: t("voice.settings.tts.providerOption"),
    engine: "model",
    kind: "tts",
    sizeMb: null,
    langs: [],
    builtIn: true,
    note: t("voice.settings.tts.providerNote"),
  }
  const ttsRows: VoiceModelRow[] = [...(modelRouteReady ? [providerRow] : []), ...ttsLocalModels]
  // Few providers can speak: the provider row only shows up when one really can (otherwise the
  // local model is the only choice and what speaks).
  const ttsValue = modelRouteReady && (tts.engine === "model" || !ttsModel) ? PROVIDER_ROW_ID : (ttsModel?.id ?? PROVIDER_ROW_ID)

  // One instance for the dropdowns: they hear the same events.
  const modelActions = useVoiceModelActions({
    onChanged: refresh,
    // A model downloaded from the dropdown becomes the chosen one — read when the download
    // ends, because the preference may have changed while it ran (another engine).
    onDownloaded: (modelId) => {
      const current = useAppSettings.getState().settings.voice
      const model = models.find((row) => row.id === modelId)
      if (!current || !model) return
      // A speech model downloaded from the list becomes the one that speaks.
      if (model.kind === "tts") {
        updateVoice({ tts: { ...current.tts, engine: "local", localModel: modelId as VoiceLocalTtsModel }, stt: current.stt })
        return
      }
      updateVoice({ tts: current.tts, stt: { ...current.stt, engine: model.engine as VoiceEngineId, modelId } })
    },
    // Deleting the chosen model puts the choice back on "Automatic" instead of pointing at nothing.
    onRemoved: (modelId) => {
      const current = useAppSettings.getState().settings.voice
      if (!current) return
      // The local speech model is gone: back to the provider route instead of pointing at nothing.
      if (models.find((row) => row.id === modelId)?.kind === "tts") {
        // Magpie removed: the reading goes back to Supertonic (the default local voice).
        if ((modelId === MAGPIE_MODEL_ID || modelId === OMNIVOICE_MODEL_ID) && current.tts.localModel === modelId) {
          updateVoice({ tts: { ...current.tts, localModel: "supertonic-3" }, stt: current.stt })
          return
        }
        if (current.tts.engine === "local") updateVoice({ tts: { ...current.tts, engine: "model" }, stt: current.stt })
        return
      }
      if (current.stt.modelId !== modelId) return
      updateVoice({ tts: current.tts, stt: { ...current.stt, modelId: null } })
    },
  })

  const startDownload = (modelId: string | null) => {
    if (!modelId) return
    void voiceApi.download(modelId).catch(() => undefined)
  }

  return (
    <SettingsPage>
      {/* Unreadable state (missing channel, old main process, invalid response): a
          card with the reason and the try again button — never an empty screen. */}
      {loadError && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3">
          <p className="flex items-center gap-1.5 text-xs font-medium text-destructive">
            <TriangleAlert className="size-3.5 shrink-0" />
            {t("voice.settings.status.errorTitle")}
          </p>
          <p className="mt-1 text-[11px] leading-tight text-muted-foreground">
            {t("voice.settings.status.loadError")}
          </p>
          <Button size="sm" variant="outline" className="mt-2 gap-1" onClick={() => void refresh()}>
            <RefreshCw className="size-3" />
            {t("voice.settings.status.retry")}
          </Button>
        </div>
      )}

      {/* ── Transcription: your voice into text ───────────────────────────── */}
      <SettingsSection title={t("voice.settings.sections.stt")} description={t("voice.settings.sections.sttHint")}>
        <SettingRow
          icon={Download}
          title={t("voice.settings.stt.modelTitle")}
          description={t("voice.settings.stt.modelHint")}
        >
          {sttModels.length === 0 ? (
            <span className="text-[11px] text-muted-foreground">{t("voice.settings.stt.modelNone")}</span>
          ) : (
            <VoiceModelPicker
              label={t("voice.settings.stt.modelTitle")}
              models={sttModels}
              status={status}
              value={inUseModel?.id ?? null}
              recommendedId={hardware?.recommendedModel ?? null}
              onSelect={(modelId) => {
                // The model decides the engine: a whisper model runs on whisper, Cohere on Cohere.
                const model = sttModels.find((row) => row.id === modelId)
                if (!model) return
                updateVoice({ tts, stt: { ...stt, engine: model.engine as VoiceEngineId, modelId } })
              }}
              actions={modelActions}
            />
          )}
        </SettingRow>

        {/* Only what needs action: the engine is still preparing (extraction + VAD), or the chosen
            model is not on disk. The picker already shows which one is in use. */}
        {status && engineInfo && sttPhase && sttPhase !== "ready" && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-[11px] text-muted-foreground">
            <Badge variant={phaseBadgeVariant(sttPhase)} className="shrink-0 text-[10px]">
              {t(engineBadgeKey)}
            </Badge>
            <span className="min-w-0 flex-1">
              {sttPhase === "preparing"
                ? t("voice.settings.stt.prepareHint")
                : engineInfo.reason && t("voice.settings.stt.engineReason", { reason: engineInfo.reason })}
            </span>
            {sttPhase === "preparing" && (
              <Button
                size="sm"
                variant="outline"
                className="shrink-0 gap-1"
                disabled={!engineModelId}
                onClick={() => startDownload(engineModelId)}
              >
                <Timer className="size-3" />
                {t("voice.settings.stt.prepareNow")}
              </Button>
            )}
          </div>
        )}
        {status && inUseModel && inUseDownloaded === false && (
          <div className="flex items-center gap-2 px-1 text-[11px] text-muted-foreground">
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              <TriangleAlert className="size-3 shrink-0" />
              {t("voice.settings.stt.modelNotDownloaded")}
            </span>
            <Button size="sm" className="shrink-0 gap-1" onClick={() => startDownload(inUseModel.id)}>
              <Download className="size-3" />
              {t("voice.settings.stt.downloadNow", {
                size: formatSizeMb(inUseModel.sizeMb) ?? t("voice.settings.models.sizeUnknown"),
              })}
            </Button>
          </div>
        )}

        <SettingRow
          icon={Languages}
          title={t("voice.settings.stt.langTitle")}
          description={t("voice.settings.stt.langHint")}
        >
          <SettingSelect<string>
            value={stt.language}
            onChange={(language) => updateVoice({ tts, stt: { ...stt, language } })}
            options={STT_LANGS.map((code) => ({ value: code, label: t(`voice.settings.languages.${code}`) }))}
          />
        </SettingRow>

        <SettingRow
          icon={Mic}
          title={t("voice.settings.stt.micTitle")}
          description={t("voice.settings.stt.micHint")}
        >
          <CompactSelect
            label={t("voice.settings.stt.micTitle")}
            value={stt.micDeviceId ?? ""}
            onChange={(micDeviceId) => updateVoice({ tts, stt: { ...stt, micDeviceId: micDeviceId || null } })}
            options={micOptions}
          />
        </SettingRow>

        <SettingRow
          icon={AudioLines}
          title={t("voice.settings.stt.liveTitle")}
          description={t("voice.settings.stt.liveHint")}
        >
          <SettingSwitch
            checked={stt.live}
            onChange={(live) => updateVoice({ tts, stt: { ...stt, live } })}
            label={t("voice.settings.stt.liveTitle")}
          />
        </SettingRow>

        <SettingCard
          icon={Sparkles}
          title={t("voice.settings.stt.polishTitle")}
          description={t("voice.settings.stt.polishHint")}
          trailing={
            <SettingSwitch
              checked={dictationPolish}
              onChange={(next) => update({ dictationPolish: next })}
              label={t("voice.settings.stt.polishTitle")}
            />
          }
        >
          {dictationPolish && (
            <>
              <ModelField
                label={t("voice.settings.stt.polishModel")}
                value={dictationPolishModel}
                nullLabel={t("voice.settings.stt.polishModelNone")}
                onChange={(next) => update({ dictationPolishModel: next, dictationPolishReasoning: null })}
                action={<PolishThinkingMenu />}
              />
              <p className="mt-1 text-[11px] leading-tight text-muted-foreground">{t("voice.settings.stt.polishModelHint")}</p>
            </>
          )}
        </SettingCard>

        <SettingRow
          icon={Cpu}
          title={t("voice.settings.stt.memoryTitle")}
          description={t("voice.settings.stt.memoryHint")}
        >
          <SettingSelect<string>
            value={stt.memory}
            onChange={(memory) => {
              updateVoice({ tts, stt: { ...stt, memory: memory as VoiceSttMemory } })
              // "Only when used" gives the RAM back right away instead of on the idle cycle.
              if (memory === "ondemand") void voiceApi.sttRelease()
            }}
            options={[
              { value: "auto", label: t("voice.settings.stt.memoryAuto") },
              { value: "keep", label: t("voice.settings.stt.memoryKeep") },
              { value: "ondemand", label: t("voice.settings.stt.memoryOnDemand") },
            ]}
          />
        </SettingRow>

        <SettingRow
          icon={Gauge}
          title={t("voice.settings.stt.threadsTitle")}
          description={t("voice.settings.stt.threadsHint")}
        >
          <SettingSelect<string>
            value={String(stt.threads)}
            onChange={(next) => updateVoice({ tts, stt: { ...stt, threads: Number(next) } })}
            options={threadOptions(hardware?.cpus).map((value) => ({ value, label: value }))}
          />
        </SettingRow>
      </SettingsSection>

      {/* ── Speech: the answers aloud and the call ────────────────────────── */}
      <SettingsSection title={t("voice.settings.sections.tts")} description={t("voice.settings.sections.ttsHint")}>
        <SettingRow
          icon={Download}
          title={t("voice.settings.tts.modelTitle")}
          description={t("voice.settings.tts.modelHint")}
        >
          <VoiceModelPicker
            label={t("voice.settings.tts.modelTitle")}
            models={ttsRows}
            status={status}
            value={ttsValue}
            onSelect={(modelId) =>
              updateVoice({
                tts:
                  modelId === PROVIDER_ROW_ID
                    ? { ...tts, engine: "model" as VoiceTtsEngine }
                    : { ...tts, engine: "local" as VoiceTtsEngine, localModel: modelId as VoiceLocalTtsModel },
                stt,
              })
            }
            actions={modelActions}
          />
        </SettingRow>

        {/* Only the problem: nothing can speak yet (the picker already says which one is chosen). */}
        {status && ttsPhaseNow !== "ready" && (
          <p className="flex items-center gap-1.5 px-1 text-[11px] text-muted-foreground">
            <TriangleAlert className="size-3 shrink-0" />
            {t(
              ttsPhaseNow === "preparing" ? "voice.settings.tts.downloadedNotReady" : "voice.settings.tts.notReady",
            )}
          </p>
        )}

        <SettingRow
          icon={AudioLines}
          title={t("voice.settings.tts.voiceTitle")}
          description={
            ttsIsMagpie
              ? t("voice.settings.tts.voiceHintMagpie")
              : ttsIsOmnivoice
                ? t("voice.settings.tts.voiceHintOmnivoice")
                : t("voice.settings.tts.voiceHint")
          }
        >
          <div className="flex items-center gap-1.5">
            {ttsIsMagpie ? (
              <SettingSelect<string>
                value={tts.magpieVoice}
                onChange={(next) => updateVoice({ tts: { ...tts, magpieVoice: next as typeof tts.magpieVoice }, stt })}
                options={MAGPIE_VOICES.map((name) => ({ value: name, label: name }))}
              />
            ) : ttsIsOmnivoice ? (
              <SettingSelect<string>
                value={tts.omnivoiceVoice}
                onChange={(next) => updateVoice({ tts: { ...tts, omnivoiceVoice: next as typeof tts.omnivoiceVoice }, stt })}
                options={OMNIVOICE_VOICES.map((id) => ({ value: id, label: t(`voice.settings.tts.omnivoiceVoice.${id}`) }))}
              />
            ) : (
              <SettingSelect<string>
                value={tts.voice}
                onChange={(next) => updateVoice({ tts: { ...tts, voice: next }, stt })}
                options={VOICE_IDS.map((id) => ({ value: id, label: t(`voice.settings.tts.voice${id}`) }))}
              />
            )}
            {/* Listen before choosing: the sample comes out through the same path as the reading. */}
            <VoicePreviewButton
              voice={ttsIsMagpie ? tts.magpieVoice : ttsIsOmnivoice ? tts.omnivoiceVoice : tts.voice}
              lang={tts.lang}
              speed={tts.speed}
              engine={tts.engine}
            />
          </div>
        </SettingRow>

        <SettingRow
          icon={Languages}
          title={t("voice.settings.tts.langTitle")}
          description={t("voice.settings.tts.langHint")}
        >
          <SettingSelect<string>
            value={tts.lang}
            onChange={(next) => updateVoice({ tts: { ...tts, lang: next }, stt })}
            options={TTS_LANGS.map((code) => ({ value: code, label: t(`voice.settings.languages.${code}`) }))}
          />
        </SettingRow>

        <SettingRow
          icon={Gauge}
          title={t("voice.settings.tts.speedTitle")}
          description={(ttsIsMagpie || ttsIsOmnivoice) && !ttsViaModel ? t("voice.settings.tts.speedHintMagpie") : t("voice.settings.tts.speedHint")}
        >
          <SettingSelect<string>
            value={String(tts.speed)}
            onChange={(next) => updateVoice({ tts: { ...tts, speed: Number(next) }, stt })}
            options={SPEED_OPTIONS.map((speed) => ({ value: String(speed), label: formatSpeed(speed) }))}
          />
        </SettingRow>

        {/* Voice call: the same section, as it is the same voice talking back. */}
        <p className="px-1 pt-2 text-[11px] font-medium text-muted-foreground">{t("voice.settings.sections.call")}</p>

        <SettingRow
          icon={Timer}
          title={t("voice.settings.call.silenceTitle")}
          description={t("voice.settings.call.silenceHint")}
        >
          <SettingSelect<string>
            value={String(call.silenceMs)}
            onChange={(next) => updateVoice({ call: { ...call, silenceMs: Number(next) } })}
            options={VOICE_CALL_SILENCE_OPTIONS.map((ms) => ({
              value: String(ms),
              label: t("voice.settings.call.silenceValue", { seconds: (ms / 1000).toLocaleString() }),
            }))}
          />
        </SettingRow>

        <SettingRow
          icon={AudioLines}
          title={t("voice.settings.call.realtimeTitle")}
          description={t("voice.settings.call.realtimeHint")}
        >
          <SettingSwitch
            checked={call.engine === "realtime"}
            onChange={(on) => updateVoice({ call: { ...call, engine: on ? "realtime" : "classic" } })}
            label={t("voice.settings.call.realtimeTitle")}
          />
        </SettingRow>

        {call.engine === "realtime" && (
          <>
            <SettingRow
              icon={Hand}
              title={t("voice.settings.call.bargeInTitle")}
              description={t("voice.settings.call.bargeInHint")}
            >
              <SettingSwitch
                checked={call.bargeIn}
                onChange={(bargeIn) => updateVoice({ call: { ...call, bargeIn } })}
                label={t("voice.settings.call.bargeInTitle")}
              />
            </SettingRow>
            {call.bargeIn && (
              <SettingRow
                icon={Hand}
                title={t("voice.settings.call.sensitivityTitle")}
                description={t("voice.settings.call.sensitivityHint")}
              >
                <SettingSelect
                  value={call.interruptSensitivity ?? "normal"}
                  options={VOICE_INTERRUPT_SENSITIVITIES.map((value) => ({
                    value,
                    label: t(`voice.settings.call.sensitivity.${value}`),
                  }))}
                  onChange={(interruptSensitivity) => updateVoice({ call: { ...call, interruptSensitivity } })}
                />
              </SettingRow>
            )}
            <SettingRow
              icon={AudioLines}
              title={t("voice.settings.call.noiseTitle")}
              description={t("voice.settings.call.noiseHint")}
            >
              <SettingSelect
                value={call.noiseSuppressor ?? NOISE_SUPPRESSOR_OFF}
                options={noiseSuppressors.options().map(({ id }) => ({ value: id, label: t(`voice.settings.call.noise.${id}`) }))}
                onChange={(noiseSuppressor) => updateVoice({ call: { ...call, noiseSuppressor } })}
              />
            </SettingRow>
            <SettingRow
              icon={Timer}
              title={t("voice.settings.call.smartTurnTitle")}
              description={t("voice.settings.call.smartTurnHint")}
            >
              <SettingSwitch
                checked={call.smartTurn}
                onChange={(smartTurn) => updateVoice({ call: { ...call, smartTurn } })}
                label={t("voice.settings.call.smartTurnTitle")}
              />
            </SettingRow>
          </>
        )}
      </SettingsSection>
    </SettingsPage>
  )
}
