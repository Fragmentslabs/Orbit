import { useEffect, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { Check, CircleCheck, Download, Layers, Loader2, Trash2, X } from "lucide-react"
import type { ImageModelInfo } from "@shared/image-gen"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { imageApi, imageErrorMessage } from "@/src/lib/image-ipc"
import { formatBytes } from "@/src/lib/image-sizes"
import { useImageStore } from "@/src/stores/image-store"

/** Removing asks for a second click for this long before it goes through. */
const CONFIRM_MS = 3000

/** The state and the actions of ONE model: installed (check + remove), downloading (progress + cancel) or missing (download). */
function ModelActions({ info }: { info: ImageModelInfo }) {
  const { t } = useTranslation()
  const [confirming, setConfirming] = useState(false)
  const [working, setWorking] = useState(false)
  const id = info.spec.id

  useEffect(() => {
    if (!confirming) return
    const timer = setTimeout(() => setConfirming(false), CONFIRM_MS)
    return () => clearTimeout(timer)
  }, [confirming])

  const run = async (action: () => Promise<unknown>) => {
    setWorking(true)
    try {
      await action()
    } catch (err) {
      useImageStore.getState().fail(imageErrorMessage(err))
    } finally {
      setWorking(false)
      await useImageStore.getState().load()
    }
  }

  if (info.state === "downloading") {
    const percent = info.totalBytes > 0 ? Math.min(100, Math.floor((info.receivedBytes / info.totalBytes) * 100)) : 0
    return (
      <span className="flex shrink-0 items-center gap-1.5">
        <span className="text-[11px] tabular-nums text-muted-foreground">{percent}%</span>
        <Button size="icon-sm" variant="ghost" title={t("imageStudio.cancel")} aria-label={t("imageStudio.cancel")} onClick={() => void imageApi.cancelDownload(id)}>
          <X className="size-3.5" />
        </Button>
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
  if (info.state === "installed") {
    return (
      <span className="flex shrink-0 items-center gap-0.5">
        <span className="flex size-6 items-center justify-center" title={t("imageStudio.installed")}>
          <CircleCheck className="size-3.5 text-emerald-500" />
        </span>
        {info.spec.origin === "custom" ? null : confirming ? (
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            onClick={() => {
              setConfirming(false)
              void run(() => imageApi.removeModel(id))
            }}
          >
            {t("imageStudio.removeConfirm")}
          </Button>
        ) : (
          <Button size="icon-sm" variant="ghost" title={t("imageStudio.remove")} aria-label={t("imageStudio.remove")} onClick={() => setConfirming(true)}>
            <Trash2 className="size-3.5" />
          </Button>
        )}
      </span>
    )
  }
  return (
    <Button size="sm" variant="outline" className="shrink-0 gap-1" onClick={() => void run(() => imageApi.download(id))}>
      <Download className="size-3" />
      {info.totalBytes > 0 ? formatBytes(info.totalBytes) : t("imageStudio.download")}
    </Button>
  )
}

/**
 * Dropdown to choose the image model, in the shape of the voice model picker: each row carries
 * its own state and actions. Only a model on disk can be chosen; the others offer the download.
 */
export function ImageModelPicker({
  models,
  value,
  recommendedId,
  onSelect,
  onManage,
  trigger,
}: {
  models: ImageModelInfo[]
  value: string | null
  recommendedId?: string
  onSelect: (id: string) => void
  /** Opens the full manager (upscalers, custom models). */
  onManage?: () => void
  /** What the button shows; it is given the chosen model. */
  trigger: (selected: ImageModelInfo | undefined) => ReactNode
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const selected = models.find((m) => m.spec.id === value)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button variant="ghost" size="sm" className="h-6 max-w-52 gap-1 px-2 text-xs font-normal" aria-label={t("imageStudio.model")} />
        }
      >
        {trigger(selected)}
      </PopoverTrigger>
      <PopoverContent align="start" side="top" sideOffset={6} className="w-[24rem]">
        <ul role="listbox" aria-label={t("imageStudio.model")} className="flex max-h-80 flex-col gap-0.5 overflow-y-auto p-1">
          {models.map((info) => {
            const installed = info.state === "installed"
            const isSelected = info.spec.id === value
            const meta = [installed && info.totalBytes > 0 ? formatBytes(info.totalBytes) : null, t(`imageStudio.fit.${info.fit}`)]
              .filter(Boolean)
              .join(" · ")
            return (
              <li
                key={info.spec.id}
                role="option"
                aria-selected={isSelected}
                className="flex items-center gap-1 rounded-md pr-1 transition-colors hover:bg-muted/60"
              >
                <button
                  type="button"
                  disabled={!installed}
                  onClick={() => {
                    onSelect(info.spec.id)
                    setOpen(false)
                  }}
                  title={info.spec.description}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs disabled:cursor-default"
                >
                  <Check className={cn("size-3.5 shrink-0", isSelected ? "opacity-100" : "opacity-0")} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className={cn("truncate font-medium", !installed && "text-muted-foreground")}>{info.spec.name}</span>
                      {info.spec.id === recommendedId && (
                        <span className="shrink-0 rounded bg-primary/15 px-1.5 py-px text-[10px] font-semibold uppercase text-primary">
                          {t("imageStudio.recommended")}
                        </span>
                      )}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">{meta}</span>
                  </span>
                </button>
                <ModelActions info={info} />
              </li>
            )
          })}
        </ul>
        {onManage && (
          <div className="border-t p-1">
            <Button
              variant="ghost"
              className="w-full justify-start gap-2 text-xs"
              onClick={() => {
                setOpen(false)
                onManage()
              }}
            >
              <Layers className="size-3.5" />
              {t("imageStudio.manageModels")}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
