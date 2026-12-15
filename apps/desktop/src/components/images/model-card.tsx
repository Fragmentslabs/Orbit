import { useTranslation } from "react-i18next"
import { Check, Download, Loader2, Trash2, X } from "lucide-react"
import type { ImageModelInfo } from "@shared/image-gen"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { imageApi } from "@/src/lib/image-ipc"
import { formatBytes } from "@/src/lib/image-sizes"

/**
 * One model, as a card: what it is, how big, whether the machine can run it, and the action
 * that fits its state (download, cancel, remove). Used by the first-run setup and the manager.
 */
export function ModelCard({
  info,
  recommended,
  selected,
  onSelect,
}: {
  info: ImageModelInfo
  recommended?: boolean
  selected?: boolean
  onSelect?: () => void
}) {
  const { t } = useTranslation()
  const { spec } = info
  const downloading = info.state === "downloading"
  const installed = info.state === "installed"
  const percent = info.totalBytes > 0 ? Math.min(100, Math.floor((info.receivedBytes / info.totalBytes) * 100)) : 0

  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-xl border bg-card p-3 text-left",
        selected && "border-primary/60 ring-1 ring-primary/30",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-medium">{spec.name}</span>
            {recommended && (
              <span className="rounded bg-primary/15 px-1.5 py-px text-[10px] font-semibold uppercase text-primary">
                {t("imageStudio.recommended")}
              </span>
            )}
            {spec.origin === "custom" && (
              <span className="rounded bg-muted px-1.5 py-px text-[10px] uppercase text-muted-foreground">
                {t("imageStudio.custom")}
              </span>
            )}
          </div>
          <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{spec.description}</p>
        </div>
        {installed && <Check className="size-4 shrink-0 text-emerald-500" />}
      </div>

      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
        <span>{info.totalBytes > 0 ? formatBytes(info.totalBytes) : t("imageStudio.onDisk")}</span>
        <span>{t(`imageStudio.fit.${info.fit}`)}</span>
        <span>
          {spec.license.name}
          {spec.license.commercialUse === false ? ` · ${t("imageStudio.nonCommercial")}` : ""}
        </span>
      </div>

      {downloading && (
        <div className="space-y-1">
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
          </div>
          <span className="text-[11px] text-muted-foreground">
            {percent}% · {formatBytes(info.receivedBytes)} / {formatBytes(info.totalBytes)}
          </span>
        </div>
      )}
      {info.error && <p className="text-[11px] text-destructive">{info.error}</p>}

      <div className="flex items-center gap-1.5">
        {downloading ? (
          <Button size="sm" variant="outline" onClick={() => void imageApi.cancelDownload(spec.id)}>
            <X /> {t("imageStudio.cancel")}
          </Button>
        ) : installed ? (
          <>
            {onSelect && !selected && (
              <Button size="sm" variant="secondary" onClick={onSelect}>
                {t("imageStudio.use")}
              </Button>
            )}
            {selected && <span className="text-[11px] text-muted-foreground">{t("imageStudio.inUse")}</span>}
            {spec.origin !== "custom" && (
              <Button size="icon-sm" variant="ghost" title={t("imageStudio.remove")} onClick={() => void imageApi.removeModel(spec.id).then(() => undefined)}>
                <Trash2 />
              </Button>
            )}
          </>
        ) : (
          <Button size="sm" onClick={() => void imageApi.download(spec.id)}>
            {info.receivedBytes > 0 ? <Loader2 className="animate-spin" /> : <Download />}
            {info.receivedBytes > 0 ? t("imageStudio.resume") : t("imageStudio.download")}
          </Button>
        )}
      </div>
    </div>
  )
}
