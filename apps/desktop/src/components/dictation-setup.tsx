import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { CircleAlert, CircleCheck, Download, Loader2 } from "lucide-react"
import {
  VOICE_DEFAULTS,
  type VoiceDownloadProgress,
  type VoiceHardwareInfo,
  type VoiceModelInfo,
  type VoiceStatusSnapshot,
} from "@shared/voice"
import { Button } from "@/components/ui/button"
import { readTtsEngine, readTtsStatus } from "@/src/hooks/use-speak"
import { formatSizeMb, modelViews } from "@/src/lib/voice-models"
import { voiceApi } from "@/src/lib/voice-ipc"
import { useAppSettings } from "@/src/stores/app-settings"

type MicState = "granted" | "prompt" | "denied" | "unknown"

/** Microphone permission without asking for it: `unknown` when the platform cannot tell. */
function useMicPermission(): MicState {
  const [state, setState] = useState<MicState>("unknown")
  useEffect(() => {
    let alive = true
    let status: PermissionStatus | null = null
    const read = () => {
      if (alive && status) setState(status.state as MicState)
    }
    void navigator.permissions
      ?.query({ name: "microphone" as PermissionName })
      .then((result) => {
        status = result
        result.addEventListener("change", read)
        read()
      })
      .catch(() => undefined)
    return () => {
      alive = false
      status?.removeEventListener("change", read)
    }
  }, [])
  return state
}

interface SetupItem {
  /** Catalog id of the model to download. */
  id: string
  ready: boolean
  downloaded: boolean
  sizeMb: number | null
}

/**
 * First-use setup of the voice features, shown in a popover anchored on the microphone
 * (and, once dictation works but the reading voice is missing, on the call button).
 *
 * It is a checklist of what voice needs — microphone, speech model (dictation and calls) and
 * reading voice (calls) — and ONE button downloads whatever is missing. The speech model
 * recommended for this machine becomes the dictation model when it is ready: the same thing
 * Preferences → Voice does, in one step. Engines and models stay there ("More options").
 */
export function DictationSetup({ onDone, onMoreOptions }: { onDone: () => void; onMoreOptions: () => void }) {
  const { t } = useTranslation()
  const mic = useMicPermission()
  const ttsEngine = useAppSettings((s) => readTtsEngine((s.settings as unknown as { voice?: unknown }).voice))
  const [hardware, setHardware] = useState<VoiceHardwareInfo | null>(null)
  const [catalog, setCatalog] = useState<VoiceModelInfo[] | null>(null)
  const [status, setStatus] = useState<VoiceStatusSnapshot | null>(null)
  const [progress, setProgress] = useState<Record<string, VoiceDownloadProgress>>({})
  const [requested, setRequested] = useState<string[]>([])
  const [failed, setFailed] = useState<string | null>(null)
  const doneRef = useRef(false)

  const refresh = useCallback(async () => {
    try {
      const [report, list, state] = await Promise.all([voiceApi.hardware(), voiceApi.models(), voiceApi.status()])
      setHardware(report)
      setCatalog(Array.isArray(list) ? list : null)
      setStatus(state && typeof state === "object" ? state : null)
    } catch {
      setFailed(t("voice.stt.setup.failed"))
    }
  }, [t])

  useEffect(() => {
    void refresh()
  }, [refresh])
  useEffect(() => voiceApi.onStatusChanged(() => void refresh()), [refresh])

  useEffect(
    () =>
      voiceApi.onDownloadProgress((next) => {
        setProgress((current) => ({ ...current, [next.modelId]: next }))
        if (next.error) {
          setRequested((ids) => ids.filter((id) => id !== next.modelId))
          setFailed(next.error)
        }
      }),
    [],
  )

  const views = useMemo(() => modelViews(catalog), [catalog])
  const sttView = views.find((model) => model.id === hardware?.recommendedModel) ?? null
  const ttsView = views.find((model) => model.kind === "tts") ?? null

  const item = (view: typeof sttView, ready: boolean): SetupItem | null => {
    if (!view) return null
    const model = status?.models[view.id]
    return { id: view.id, ready, downloaded: model?.downloaded === true, sizeMb: view.sizeMb }
  }
  const stt = item(sttView, !!sttView && status?.models[sttView.id]?.installed === true)
  // Reading voice: ready through the provider route OR the local model (see `readTtsStatus`).
  const ttsStatus = readTtsStatus(status, ttsEngine)
  const tts = item(ttsView, ttsStatus.ready)
  const items = [stt, tts].filter((entry): entry is SetupItem => !!entry)

  // The speech model is usable: it becomes the dictation model — even if the reading voice is
  // still missing, dictation already works.
  const sttReady = stt?.ready === true
  useEffect(() => {
    if (!sttReady || !sttView || !hardware) return
    const current = useAppSettings.getState().settings.voice
    const saved = { ...VOICE_DEFAULTS.stt, ...current?.stt }
    if (saved.engine === hardware.recommendedEngine && saved.modelId === sttView.id) return
    useAppSettings.getState().update({
      voice: {
        ...VOICE_DEFAULTS,
        ...current,
        stt: { ...saved, engine: hardware.recommendedEngine, modelId: sttView.id },
      },
    })
  }, [sttReady, sttView, hardware])

  // Everything the checklist asks for is in place: the popover gets out of the way.
  const allReady = items.length > 0 && items.every((entry) => entry.ready)
  useEffect(() => {
    if (!allReady || doneRef.current) return
    doneRef.current = true
    onDone()
  }, [allReady, onDone])

  const missing = items.filter((entry) => !entry.ready)
  const start = () => {
    setFailed(null)
    const ids = missing.filter((entry) => !entry.downloaded).map((entry) => entry.id)
    setRequested(ids)
    setProgress({})
    for (const id of ids) {
      void voiceApi.download(id).catch(() => {
        setRequested((current) => current.filter((other) => other !== id))
        setFailed(t("voice.stt.setup.failed"))
      })
    }
  }
  const cancel = () => {
    for (const id of requested) void voiceApi.cancelDownload(id).catch(() => undefined)
    setRequested([])
    setProgress({})
  }

  const downloading = requested.some((id) => items.find((entry) => entry.id === id && !entry.downloaded))
  const preparing = items.some((entry) => entry.downloaded && !entry.ready)

  const row = (entry: SetupItem | null, label: string) => {
    const size = formatSizeMb(entry?.sizeMb ?? null)
    const live = entry ? progress[entry.id] : undefined
    const percent = live && live.total > 0 ? Math.min(100, Math.round((live.received / live.total) * 100)) : null
    const busy = !!entry && !entry.ready && (requested.includes(entry.id) || entry.downloaded)
    return (
      <li className="flex items-center gap-2">
        {entry?.ready ? (
          <CircleCheck className="size-4 shrink-0 text-emerald-500" />
        ) : busy ? (
          <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
        ) : (
          <Download className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="flex-1">
          {label}
          {size && !entry?.ready && <span className="text-muted-foreground"> · {size}</span>}
        </span>
        {busy && percent !== null && !entry?.downloaded && (
          <span className="text-muted-foreground tabular-nums">{percent}%</span>
        )}
      </li>
    )
  }

  const total = items.reduce((sum, entry) => sum + (progressOf(progress, entry.id)?.total ?? 0), 0)
  const received = items.reduce((sum, entry) => sum + (progressOf(progress, entry.id)?.received ?? 0), 0)
  const overall = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null

  return (
    <div className="flex flex-col gap-3 p-3 text-sm">
      <div>
        <p className="font-medium">{t("voice.stt.setup.title")}</p>
        <p className="text-xs text-muted-foreground">{t("voice.stt.setup.subtitle")}</p>
      </div>

      <ul className="flex flex-col gap-1.5 text-xs">
        <li className="flex items-center gap-2">
          {mic === "denied" ? (
            <CircleAlert className="size-4 shrink-0 text-destructive" />
          ) : (
            <CircleCheck
              className={mic === "granted" ? "size-4 shrink-0 text-emerald-500" : "size-4 shrink-0 text-muted-foreground"}
            />
          )}
          <span className={mic === "denied" ? "text-destructive" : undefined}>
            {t(`voice.stt.setup.mic.${mic === "unknown" ? "prompt" : mic}`)}
          </span>
        </li>
        {row(stt, t("voice.stt.setup.model"))}
        {row(tts, t("voice.stt.setup.tts"))}
      </ul>

      {downloading && (
        <div className="h-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={overall ?? undefined}>
          <div className="h-full bg-primary transition-[width]" style={{ width: `${overall ?? 8}%` }} />
        </div>
      )}
      {preparing && !downloading && <p className="text-xs text-muted-foreground">{t("voice.stt.setup.preparing")}</p>}
      {failed && <p className="text-xs text-destructive">{failed}</p>}

      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onMoreOptions}
          className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          {t("voice.stt.setup.more")}
        </button>
        <div className="flex gap-1.5">
          {downloading ? (
            <Button size="sm" variant="ghost" onClick={cancel}>
              {t("voice.stt.setup.cancel")}
            </Button>
          ) : (
            <>
              <Button size="sm" variant="ghost" onClick={onDone}>
                {t("voice.stt.setup.later")}
              </Button>
              <Button size="sm" onClick={start} disabled={missing.length === 0 || preparing}>
                {t("voice.stt.setup.start")}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function progressOf(progress: Record<string, VoiceDownloadProgress>, id: string): VoiceDownloadProgress | undefined {
  return progress[id]
}
