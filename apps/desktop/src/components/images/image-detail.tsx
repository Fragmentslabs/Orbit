import { useState } from "react"
import { useTranslation } from "react-i18next"
import { AtSign, Check, Columns2, Copy, Download, Heart, Image as ImageIcon, ImagePlus, Maximize2, Pencil, Redo2, TextCursorInput, Trash2, X } from "lucide-react"
import type { ImageRecord } from "@shared/image-gen"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { imageApi } from "@/src/lib/image-ipc"
import { useImageStore } from "@/src/stores/image-store"
import { ImageCompare } from "./image-compare"
import { ImageZoom } from "./image-zoom"
import { forgetImageUrl, useImageUrl } from "./use-image-url"

const TITLE_MAX = 90
const PROMPT_MAX = 320

/** `text` cut at `max` characters with an ellipsis (on a word when there is one near the end). */
function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim()
  if (flat.length <= max) return flat
  const cut = flat.slice(0, max)
  const space = cut.lastIndexOf(" ")
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** Copies on click and shows a check for a moment. */
function CopyIcon({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      className="shrink-0 text-muted-foreground"
      title={label}
      aria-label={label}
      onClick={() => {
        void navigator.clipboard.writeText(text)
        setDone(true)
        window.setTimeout(() => setDone(false), 1500)
      }}
    >
      {done ? <Check /> : <Copy />}
    </Button>
  )
}

/** A picture this one was made from: opens it, or brings it to the composer and cites it there. */
function ReferenceThumb({
  record,
  position,
  label,
  onOpen,
  onMention,
}: {
  record: ImageRecord
  position: number
  label: string
  onOpen: () => void
  onMention: () => void
}) {
  const { t } = useTranslation()
  const url = useImageUrl(record.id)
  return (
    <div className="group relative w-16 shrink-0">
      <button type="button" onClick={onOpen} className="block aspect-square w-full overflow-hidden rounded-md border bg-muted/40" title={t("imageStudio.detail.openReference")}>
        {url && <img src={url} alt="" className="size-full object-cover" />}
      </button>
      <span className="mt-0.5 block truncate text-center text-[10px] text-muted-foreground">{label}</span>
      <Button
        size="icon-xs"
        variant="secondary"
        className="absolute top-1 right-1 size-5 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
        title={t("imageStudio.detail.mentionReference", { n: position })}
        aria-label={t("imageStudio.detail.mentionReference", { n: position })}
        onClick={onMention}
      >
        <AtSign />
      </Button>
    </div>
  )
}

/**
 * One image, large, with what made it and what can be done to it. Every action that changes
 * the picture (enlarge) makes a NEW image linked to this one: the original stays.
 */
export function ImageDetail({
  record,
  onClose,
  onRecreate,
  onUsePrompt,
  onOpen,
  onEdit,
  onUseAsReference,
  onMention,
}: {
  record: ImageRecord | null
  onClose: () => void
  /** Makes the same picture again: same model, size, settings and pictures, a new seed. */
  onRecreate: (record: ImageRecord) => void
  /** Pastes the prompt in the composer and touches nothing else there. */
  onUsePrompt: (record: ImageRecord) => void
  onOpen: (id: string) => void
  /** Opens the editor on this image. */
  onEdit: (record: ImageRecord) => void
  /** Puts this image in the composer as a reference. */
  onUseAsReference: (record: ImageRecord) => void
  /** Brings a picture this one was made from to the composer and cites it (`@n`) in the prompt. */
  onMention: (id: string) => void
}) {
  const { t } = useTranslation()
  const url = useImageUrl(record?.id ?? null)
  const parentUrl = useImageUrl(record?.parentId ?? null)
  const history = useImageStore((s) => s.history)
  const models = useImageStore((s) => s.models)
  const load = useImageStore((s) => s.load)
  const [zooming, setZooming] = useState(false)
  const [comparing, setComparing] = useState(false)

  if (!record) return null
  const model = models.find((m) => m.spec.id === record.modelId)
  const parent = record.parentId ? history.find((r) => r.id === record.parentId) : undefined
  // Pictures this one came from, in the order the composer would number them: the edited one first.
  const sources = [record.parentId, ...(record.referenceIds ?? [])].flatMap((id) => (id ? (history.find((r) => r.id === id) ?? []) : []))

  const save = () => {
    if (!url) return
    const link = document.createElement("a")
    link.href = url
    link.download = `orbit-${record.id}.png`
    link.click()
  }

  const meta: string[] = [
    model?.spec.name ?? record.modelId,
    `${record.width} × ${record.height}`,
    `${(record.durationMs / 1000).toFixed(1)} s`,
  ]
  if (record.steps !== undefined) meta.push(t("imageStudio.detail.stepsValue", { count: record.steps }))
  if (record.seed !== undefined) meta.push(`${t("imageStudio.detail.seed")} ${record.seed}`)

  // The picture sets the width of the dialog (so it fills it) up to what fits the screen, and
  // everything about it goes underneath.
  const ratio = record.width / record.height
  // Before/after needs two pictures of the same shape: an edit and an enlargement keep it,
  // an expansion does not.
  const canCompare = !!parent && !!parentUrl && !!url && (record.origin === "edited" || record.origin === "upscaled") && Math.abs(parent.width / parent.height / ratio - 1) < 0.01

  const title = record.userPrompt ?? record.prompt
  const canRecreate = record.origin === "generated" || record.origin === "edited"

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[94vh] max-w-[94vw] flex-col gap-0 overflow-hidden p-0 sm:max-w-[94vw]"
        style={{ width: `min(94vw, max(30rem, calc(64vh * ${ratio.toFixed(4)})))` }}
      >
        <DialogClose render={<Button variant="secondary" size="icon-sm" className="absolute top-2 right-2 z-10 rounded-full bg-background/70 backdrop-blur" />}>
          <X />
          <span className="sr-only">{t("imageStudio.close")}</span>
        </DialogClose>
        <DialogTitle className="sr-only">{t("imageStudio.detail.title")}</DialogTitle>

        <div className="relative shrink-0">
          {comparing && canCompare ? (
            <ImageCompare before={parentUrl} after={url} ratio={ratio} alt={record.prompt} />
          ) : url ? (
            <button type="button" onClick={() => setZooming(true)} className="block w-full cursor-zoom-in" title={t("imageStudio.zoom.open")}>
              <img src={url} alt={record.prompt} width={record.width} height={record.height} className="block max-h-[64vh] w-full bg-muted/40 object-contain" />
            </button>
          ) : (
            <div className="flex w-full items-center justify-center bg-muted/40" style={{ aspectRatio: `${record.width} / ${record.height}`, maxHeight: "64vh" }}>
              <ImageIcon className="size-8 text-muted-foreground" />
            </div>
          )}
          <span className="absolute bottom-2 left-2 flex gap-1">
            {canCompare && (
              <Button size="xs" variant="secondary" className="bg-background/70 backdrop-blur" onClick={() => setComparing((v) => !v)} aria-pressed={comparing}>
                <Columns2 /> {t("imageStudio.compare.toggle")}
              </Button>
            )}
            {url && !comparing && (
              <Button size="icon-xs" variant="secondary" className="bg-background/70 backdrop-blur" onClick={() => setZooming(true)} aria-label={t("imageStudio.zoom.open")} title={t("imageStudio.zoom.open")}>
                <Maximize2 />
              </Button>
            )}
          </span>
        </div>

        <div className="flex min-h-0 flex-col gap-2.5 overflow-y-auto p-3">
          <div className="flex items-start gap-1">
            <h3 className="min-w-0 flex-1 text-sm leading-snug font-medium break-words" title={title}>
              {clip(title, TITLE_MAX)}
            </h3>
            <CopyIcon text={title} label={t("imageStudio.detail.copyTitle")} />
          </div>

          <div className="flex items-start gap-1">
            <p className="min-w-0 flex-1 text-[12px] leading-snug break-words text-muted-foreground" title={record.prompt}>
              {clip(record.prompt, PROMPT_MAX)}
            </p>
            <CopyIcon text={record.prompt} label={t("imageStudio.detail.copyPrompt")} />
          </div>

          <p className="text-[11px] text-muted-foreground">{meta.join("  ·  ")}</p>

          {sources.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-muted-foreground">{t("imageStudio.detail.references")}</span>
              <div className="flex flex-wrap gap-2">
                {sources.map((source, index) => (
                  <ReferenceThumb
                    key={source.id}
                    record={source}
                    position={index + 1}
                    label={index === 0 && source.id === record.parentId ? t("imageStudio.detail.originalShort") : `#${index + 1}`}
                    onOpen={() => onOpen(source.id)}
                    onMention={() => onMention(source.id)}
                  />
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            {canRecreate && (
              <Button size="sm" onClick={() => onRecreate(record)}>
                <Redo2 /> {t("imageStudio.detail.recreate")}
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={() => onUsePrompt(record)}>
              <TextCursorInput /> {t("imageStudio.detail.usePrompt")}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => onEdit(record)}>
              <Pencil /> {t("imageStudio.detail.edit")}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => onUseAsReference(record)}>
              <ImagePlus /> {t("imageStudio.detail.useAsReference")}
            </Button>

            <span className="ml-auto flex items-center gap-1">
              <Button size="icon-sm" variant="ghost" title={t("imageStudio.detail.save")} aria-label={t("imageStudio.detail.save")} onClick={save} disabled={!url}>
                <Download />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                title={record.favorite ? t("imageStudio.detail.unfavorite") : t("imageStudio.detail.favorite")}
                aria-label={record.favorite ? t("imageStudio.detail.unfavorite") : t("imageStudio.detail.favorite")}
                onClick={() => void imageApi.favorite(record.id, !record.favorite).then(load)}
              >
                <Heart className={record.favorite ? "fill-current text-rose-500" : undefined} />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                className="text-destructive"
                title={t("imageStudio.detail.delete")}
                aria-label={t("imageStudio.detail.delete")}
                onClick={() => {
                  void imageApi.remove(record.id).then(() => {
                    forgetImageUrl(record.id)
                    onClose()
                    return load()
                  })
                }}
              >
                <Trash2 />
              </Button>
            </span>
          </div>
        </div>
      </DialogContent>
      {zooming && url && <ImageZoom src={url} alt={record.prompt} onClose={() => setZooming(false)} />}
    </Dialog>
  )
}
