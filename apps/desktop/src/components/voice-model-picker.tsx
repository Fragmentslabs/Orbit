import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Check, ChevronDown, CircleCheck, Download, Loader2, Trash2, TriangleAlert, X } from "lucide-react"
import type { VoiceDownloadProgress, VoiceStatusSnapshot } from "@shared/voice"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/ui/hint"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Truncate } from "@/components/ui/truncated-text"
import { shortModelName, type VoiceModelRow } from "@/src/components/voice-models-section"
import { voiceApi } from "@/src/lib/voice-ipc"
import { formatSizeMb } from "@/src/lib/voice-models"
import { cn } from "@/lib/utils"

/**
 * Model management for the voice tab: a custom dropdown to CHOOSE the model where each row
 * also carries its own state and actions — a check when it is on disk, a download button when
 * it is not (with the progress while it runs) and a delete button.
 *
 * The download itself belongs to the main process; what runs here is the progress it emits
 * in `voice:download-progress`.
 */

/** Delete asks for a second click for this long before it goes through. */
const CONFIRM_MS = 3000

export interface VoiceModelActions {
  progress: Record<string, VoiceDownloadProgress>
  /** Action in flight before the first progress event arrives. */
  busy: Record<string, boolean>
  start: (modelId: string) => void
  cancel: (modelId: string) => void
  remove: (modelId: string) => void
}

/**
 * Download / cancel / delete state shared by every model control of the screen, so the
 * dropdown and the single-model rows hear the same events.
 */
export function useVoiceModelActions({
  onChanged,
  onDownloaded,
  onRemoved,
}: {
  /** Reloads catalog and status (a download ended, a model was removed). */
  onChanged: () => void
  /** A download started FROM HERE ended well. */
  onDownloaded?: (modelId: string) => void
  onRemoved?: (modelId: string) => void
}): VoiceModelActions {
  const [progress, setProgress] = useState<Record<string, VoiceDownloadProgress>>({})
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const startedHere = useRef(new Set<string>())
  const onDownloadedRef = useRef(onDownloaded)
  onDownloadedRef.current = onDownloaded
  const onRemovedRef = useRef(onRemoved)
  onRemovedRef.current = onRemoved

  useEffect(
    () =>
      voiceApi.onDownloadProgress((event) => {
        setProgress((current) => ({ ...current, [event.modelId]: event }))
        setBusy((current) => (current[event.modelId] ? { ...current, [event.modelId]: false } : current))
        if (event.done) {
          if (startedHere.current.delete(event.modelId) && !event.error) onDownloadedRef.current?.(event.modelId)
          onChanged()
        }
      }),
    [onChanged],
  )

  const drop = useCallback((modelId: string) => {
    setProgress((current) => {
      if (!(modelId in current)) return current
      const next = { ...current }
      delete next[modelId]
      return next
    })
  }, [])

  const start = useCallback(
    (modelId: string) => {
      startedHere.current.add(modelId)
      setBusy((current) => ({ ...current, [modelId]: true }))
      drop(modelId)
      void voiceApi
        .download(modelId)
        .then((result) => {
          // `started: false` = nothing to download (already on disk): no progress event will
          // ever turn the spinner off.
          if (!(result as { started?: boolean } | undefined)?.started) {
            startedHere.current.delete(modelId)
            setBusy((current) => ({ ...current, [modelId]: false }))
          }
        })
        .catch(() => setBusy((current) => ({ ...current, [modelId]: false })))
    },
    [drop],
  )

  const cancel = useCallback(
    (modelId: string) => {
      startedHere.current.delete(modelId)
      drop(modelId)
      setBusy((current) => ({ ...current, [modelId]: false }))
      void voiceApi.cancelDownload(modelId).catch(() => undefined)
    },
    [drop],
  )

  const remove = useCallback(
    (modelId: string) => {
      setBusy((current) => ({ ...current, [modelId]: true }))
      drop(modelId)
      void voiceApi
        .removeModel(modelId)
        .then(() => {
          onRemovedRef.current?.(modelId)
          onChanged()
        })
        .catch(() => undefined)
        .finally(() => setBusy((current) => ({ ...current, [modelId]: false })))
    },
    [drop, onChanged],
  )

  return { progress, busy, start, cancel, remove }
}

function percentOf(progress: VoiceDownloadProgress): number {
  if (!progress.total || progress.total <= 0) return 0
  return Math.min(100, Math.max(0, Math.round((progress.received / progress.total) * 100)))
}

/** Bytes of the model are on disk, from the engine status snapshot. */
export function isModelDownloaded(status: VoiceStatusSnapshot | null, modelId: string): boolean | null {
  const model = status?.models[modelId]
  if (!model) return null
  return model.downloaded ?? model.installed ?? null
}

/**
 * The state and the actions of ONE model: downloaded (check + delete), downloading (progress
 * + cancel), working (spinner) or missing (download with the size).
 */
export function VoiceModelActionsView({
  model,
  downloaded,
  actions,
}: {
  model: VoiceModelRow
  downloaded: boolean
  actions: VoiceModelActions
}) {
  const { t } = useTranslation()
  const [confirming, setConfirming] = useState(false)
  const event = actions.progress[model.id]
  const downloading = !!event && !event.done && !event.error
  const working = downloading || !!actions.busy[model.id]

  useEffect(() => {
    if (!confirming) return
    const timer = setTimeout(() => setConfirming(false), CONFIRM_MS)
    return () => clearTimeout(timer)
  }, [confirming])

  if (downloading) {
    return (
      <span className="flex shrink-0 items-center gap-1.5">
        <span className="text-[11px] text-muted-foreground tabular-nums">{percentOf(event)}%</span>
        <Hint label={t("voice.settings.models.cancel")}>
          <Button size="icon-sm" variant="ghost" onClick={() => actions.cancel(model.id)}>
            <X className="size-3.5" />
          </Button>
        </Hint>
      </span>
    )
  }
  if (working) {
    return (
      <span className="flex size-6 shrink-0 items-center justify-center">
        <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
      </span>
    )
  }
  if (downloaded) {
    return (
      <span className="flex shrink-0 items-center gap-0.5">
        <Hint label={t("voice.settings.models.installed")}>
          <span className="flex size-6 items-center justify-center">
            <CircleCheck className="size-3.5 text-emerald-500" />
          </span>
        </Hint>
        {confirming ? (
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            onClick={() => {
              setConfirming(false)
              actions.remove(model.id)
            }}
          >
            {t("voice.settings.models.removeConfirm")}
          </Button>
        ) : (
          <Hint label={t("voice.settings.models.remove")}>
            <Button size="icon-sm" variant="ghost" onClick={() => setConfirming(true)}>
              <Trash2 className="size-3.5" />
            </Button>
          </Hint>
        )}
      </span>
    )
  }
  const size = formatSizeMb(model.sizeMb)
  return (
    <Button
      size="sm"
      variant="outline"
      className="shrink-0 gap-1"
      aria-label={t("voice.settings.models.download")}
      onClick={() => actions.start(model.id)}
    >
      <Download className="size-3" />
      {size ?? t("voice.settings.models.download")}
    </Button>
  )
}

/**
 * Dropdown to choose a model. `autoLabel` adds the "Automatic" row (value `null`), which is
 * what the engine resolves by itself. Only a model on disk can be chosen: the others offer
 * the download, and the one that finishes downloading is chosen by the caller (`onDownloaded`).
 */
export function VoiceModelPicker({
  models,
  status,
  value,
  autoLabel,
  recommendedId,
  onSelect,
  actions,
  label,
}: {
  models: VoiceModelRow[]
  status: VoiceStatusSnapshot | null
  value: string | null
  autoLabel?: string
  /** Model that gets the "Recommended" badge. */
  recommendedId?: string | null
  onSelect: (modelId: string | null) => void
  actions: VoiceModelActions
  label: string
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const selected = value ? (models.find((model) => model.id === value) ?? null) : null
  const selectedMissing = !!selected && !selected.builtIn && isModelDownloaded(status, selected.id) === false
  const triggerText = selected ? shortModelName(selected.label, selected.id) : (autoLabel ?? label)

  const choose = (modelId: string | null) => {
    onSelect(modelId)
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button variant="outline" aria-label={label} className="w-44! justify-between gap-1.5 font-normal">
            <Truncate text={triggerText}>
              <span className="min-w-0 flex-1 truncate text-left">{triggerText}</span>
            </Truncate>
            {selectedMissing && <TriangleAlert className="size-3 shrink-0 text-amber-500" />}
            <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
          </Button>
        }
      />
      <PopoverContent align="end" sideOffset={6} className="w-[22rem]">
        <ul role="listbox" aria-label={label} className="flex max-h-80 flex-col gap-0.5 overflow-y-auto p-1">
          {autoLabel !== undefined && (
            <li role="option" aria-selected={value === null}>
              <button
                type="button"
                onClick={() => choose(null)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-muted"
              >
                <Check className={cn("size-3.5 shrink-0", value === null ? "opacity-100" : "opacity-0")} />
                <span className="flex-1 font-medium">{autoLabel}</span>
              </button>
            </li>
          )}
          {models.map((model) => {
            const known = model.builtIn ? true : isModelDownloaded(status, model.id)
            const downloaded = known === true
            const selectable = known !== false
            const isSelected = value === model.id
            const meta =
              model.note ??
              [formatSizeMb(model.sizeMb) ?? t("voice.settings.models.sizeUnknown"), model.langs.join(", ")]
                .filter((part) => !!part)
                .join(" · ")
            return (
              <li
                key={model.id}
                role="option"
                aria-selected={isSelected}
                className="flex items-center gap-1 rounded-md pr-1 transition-colors hover:bg-muted/60"
              >
                <button
                  type="button"
                  // Only what is on disk can be chosen; the download button sits on the right.
                  disabled={!selectable}
                  onClick={() => choose(model.id)}
                  title={model.label}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs disabled:cursor-default"
                >
                  <Check className={cn("size-3.5 shrink-0", isSelected ? "opacity-100" : "opacity-0")} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className={cn("truncate font-medium", !selectable && "text-muted-foreground")}>
                        {shortModelName(model.label, model.id)}
                      </span>
                      {model.id === recommendedId && (
                        <Badge variant="secondary" className="shrink-0 text-[10px]">
                          {t("voice.settings.models.recommended")}
                        </Badge>
                      )}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">{meta}</span>
                  </span>
                </button>
                {!model.builtIn && <VoiceModelActionsView model={model} downloaded={downloaded} actions={actions} />}
              </li>
            )
          })}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
