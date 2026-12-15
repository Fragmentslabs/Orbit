import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { Check, Download, Heart, Image as ImageIcon, ImagePlus, Layers, LayoutGrid, Loader2, Maximize2, MoreHorizontal, type LucideIcon, Pencil, Redo2, Sparkles, SquareCheck, TextCursorInput, Trash2, TriangleAlert, X } from "lucide-react"
import type { ImageAspect, ImageRecord } from "@shared/image-gen"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/alert-dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { IMAGE_STYLES, pickSteps, stepOptions } from "@/src/lib/image-edit"
import { fileToPngBase64 } from "@/src/lib/image-file"
import { imageApi, imageErrorMessage } from "@/src/lib/image-ipc"
import { machineNotice } from "@/src/lib/image-machine"
import { estimateSeconds, sizeChoices, sizeForAspect } from "@/src/lib/image-sizes"
import { submitImages } from "@/src/lib/image-submit"
import { useImageWriter } from "@/src/lib/use-image-writer"
import { useImageStore, type ActiveJob } from "@/src/stores/image-store"
import { Composer } from "./composer"
import { ImageDetail } from "./image-detail"
import { ImageEditor } from "./image-editor"
import { ModelCard } from "./model-card"
import { ModelsDialog } from "./models-dialog"
import { forgetImageUrl, useImageUrl } from "./use-image-url"

type Filter = "all" | "favorites" | "generated" | "upscaled"

/** First-run recommendation: the generator that balances quality and a 16 GB machine. */
const RECOMMENDED_ID = "flux2-klein-4b-q4"
const NOTICE_KEY = "orbit-image-machine-notice"

/**
 * The Images page: a gallery of everything generated, a composer at the bottom, and the model
 * manager. The page never knows which engine or model runs; it talks to the `image:*` channels
 * and shows what the model list says.
 */
export function ImagesView() {
  const { t } = useTranslation()
  const { models, history, jobs, error, loaded, generatorId, attached, styleId, roles, referenceStrength, promptStrength, variety, stepsByModel } = useImageStore()
  const { load, subscribe, setGenerator, dismissError, attach, detach, setImprove, setStyle, setWriter, setRole, setReferenceStrength, setPromptStrength, setVariety, setSteps } =
    useImageStore.getState()
  const improver = useImageWriter()
  const [filter, setFilter] = useState<Filter>("all")
  const [search, setSearch] = useState("")
  const [openId, setOpenId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [managing, setManaging] = useState(false)
  const [improving, setImproving] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [pendingDelete, setPendingDelete] = useState<string[] | null>(null)

  const [prompt, setPrompt] = useState("")
  const [noticeHidden, setNoticeHidden] = useState(() => localStorage.getItem(NOTICE_KEY))
  const [negative, setNegative] = useState("")
  const [aspect, setAspect] = useState<ImageAspect>("1:1")
  const [longSide, setLongSide] = useState<number | null>(null)
  const [count, setCount] = useState(1)

  useEffect(() => {
    void load()
    return subscribe()
  }, [load, subscribe])

  const generators = models.filter((m) => m.spec.kind === "generator")
  const installed = generators.filter((m) => m.state === "installed")
  const current = generators.find((m) => m.spec.id === generatorId)
  const choices = current ? sizeChoices(current.spec) : []
  const side = longSide && choices.includes(longSide) ? longSide : (choices[0] ?? 512)
  const size = current?.spec.generator ? sizeForAspect(aspect, side, current.spec.generator.sizeMultiple) : null
  const seconds = current ? estimateSeconds(history, current.spec.id, side) : null
  const editTraits = current?.spec.generator?.edit
  const items = attached.flatMap((id) => history.find((r) => r.id === id) ?? [])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return history.filter((r) => {
      // Pictures the person brought in are references and bases for edits, not results.
      if (r.origin === "imported") return false
      if (filter === "favorites" && !r.favorite) return false
      if (filter === "generated" && r.origin !== "generated") return false
      if (filter === "upscaled" && r.origin !== "upscaled") return false
      return !q || r.prompt.toLowerCase().includes(q)
    })
  }, [history, filter, search])

  const open = history.find((r) => r.id === openId) ?? null
  const selecting = selected.length > 0
  /** Pictures brought in as references never count: an empty gallery stays empty. */
  const hasResults = history.some((r) => r.origin !== "imported")

  const toggle = (id: string) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))

  // Escape leaves the selection (when nothing else is open over it).
  useEffect(() => {
    if (selected.length === 0) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pendingDelete && !openId && !editingId) setSelected([])
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [selected.length, pendingDelete, openId, editingId])

  const removeMany = async (ids: string[]) => {
    try {
      for (const id of ids) {
        await imageApi.remove(id)
        forgetImageUrl(id)
      }
    } catch (err) {
      useImageStore.getState().fail(imageErrorMessage(err))
    }
    setSelected((cur) => cur.filter((id) => !ids.includes(id)))
    await load()
  }

  const saveImage = (record: ImageRecord, url: string | null) => {
    if (!url) return
    const link = document.createElement("a")
    link.href = url
    link.download = `orbit-${record.id}.png`
    link.click()
  }

  const blocker =
    items.length > 0 && current && !editTraits
      ? t("imageStudio.cannotEdit", { model: current.spec.name })
      : items.length > 1 && editTraits && items.length > editTraits.references
        ? t("imageStudio.tooManyPictures", { max: editTraits.references })
        : null

  const generate = async () => {
    if (!current || current.state !== "installed" || !prompt.trim() || blocker) return
    setImproving(improver.on)
    try {
      await submitImages({
        model: current,
        prompt,
        negative,
        size: size ?? undefined,
        count,
        mode: items.length > 0 ? "edit" : "generate",
        edit: items.length > 0 ? { imageId: items[0].id, referenceIds: items.slice(1).map((r) => r.id) } : undefined,
        style: IMAGE_STYLES.find((s) => s.id === styleId),
        writer: improver.on ? improver.writer : null,
        roles: items.map((r) => roles[r.id] ?? "reference"),
        reference: referenceStrength,
        promptStrength,
        variety,
        steps: current?.spec.generator ? pickSteps(stepsByModel[current.spec.id], current.spec.generator.defaults.steps) : undefined,
      })
    } finally {
      setImproving(false)
    }
  }

  const addFiles = async (files: File[]) => {
    const max = editTraits?.references ?? 1
    try {
      for (const file of files) {
        const record = await imageApi.import({ png: await fileToPngBase64(file), name: file.name })
        await load()
        attach(record.id, max)
      }
    } catch (err) {
      useImageStore.getState().fail(imageErrorMessage(err))
    }
  }

  /** Pastes the prompt in the composer; the model, size, pictures and settings stay as they are. */
  const pastePrompt = (record: ImageRecord) => {
    setPrompt(record.prompt)
    setOpenId(null)
  }

  /**
   * Makes the picture again exactly as it was made: same model, the prompt that was sent, size,
   * steps, guidance and pictures (a new seed, or it would be the same picture). The composer
   * is not touched. An edit is redone on the whole picture: its selection is not kept.
   */
  const recreate = async (record: ImageRecord) => {
    const model = generators.find((m) => m.spec.id === record.modelId)
    if (!model || model.state !== "installed") {
      useImageStore.getState().fail(t("imageStudio.recreateNoModel", { model: model?.spec.name ?? record.modelId }))
      return
    }
    try {
      const { jobId } = await imageApi.generate({
        modelId: record.modelId,
        prompt: record.prompt,
        userPrompt: record.userPrompt,
        negativePrompt: record.negativePrompt,
        width: record.parentId ? undefined : record.width,
        height: record.parentId ? undefined : record.height,
        steps: record.steps,
        guidance: record.guidance,
        edit: record.parentId ? { imageId: record.parentId, referenceIds: record.referenceIds, strength: record.strength } : undefined,
      })
      useImageStore.getState().startJob(jobId, "generate", record.userPrompt ?? record.prompt)
      setOpenId(null)
    } catch (err) {
      useImageStore.getState().fail(imageErrorMessage(err))
    }
  }

  /** Brings a picture to the composer and cites it in the prompt by its number. */
  const mention = (id: string) => {
    attach(id, editTraits?.references ?? 1)
    const index = useImageStore.getState().attached.indexOf(id)
    if (index < 0) return
    setPrompt((p) => `${p}${p && !/\s$/.test(p) ? " " : ""}@${index + 1} `)
    setOpenId(null)
  }

  const filters: Array<[Filter, string, LucideIcon]> = [
    ["all", t("imageStudio.filters.all"), LayoutGrid],
    ["favorites", t("imageStudio.filters.favorites"), Heart],
    ["generated", t("imageStudio.filters.generated"), Sparkles],
    ["upscaled", t("imageStudio.filters.upscaled"), Maximize2],
  ]
  const needsSetup = loaded && installed.length === 0
  const notice = loaded ? machineNotice(window.platform, generators.find((m) => m.spec.id === RECOMMENDED_ID)?.fit) : null

  return (
    <div className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">
      {selecting && (
        <div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-4 pb-2 pt-4">
          <Button size="icon-sm" variant="ghost" onClick={() => setSelected([])} aria-label={t("imageStudio.selection.clear")} title={t("imageStudio.selection.clear")}>
            <X />
          </Button>
          <span className="text-sm font-medium">{t("imageStudio.selection.count", { count: selected.length })}</span>
          <Button size="sm" variant="ghost" onClick={() => setSelected(visible.map((r) => r.id))} disabled={selected.length === visible.length}>
            {t("imageStudio.selection.all")}
          </Button>
          <Button size="sm" variant="destructive" className="ml-auto" onClick={() => setPendingDelete(selected)}>
            <Trash2 /> {t("imageStudio.selection.delete")}
          </Button>
        </div>
      )}
      {!selecting && (
        <div className="flex flex-wrap items-center gap-2 border-b px-4 pb-2 pt-4">
          {hasResults ? (
            <>
              <div className="flex gap-1">
                {filters.map(([value, label, Icon]) => (
                  <Button key={value} size="sm" variant={filter === value ? "secondary" : "ghost"} onClick={() => setFilter(value)}>
                    <Icon /> {label}
                  </Button>
                ))}
              </div>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("imageStudio.search")}
                className="h-7 min-w-32 flex-1 rounded-md border bg-background px-2 text-xs"
              />
            </>
          ) : (
            <span className="flex-1" />
          )}
          <Button size="sm" variant="ghost" onClick={() => setManaging(true)}>
            <Layers /> {t("imageStudio.models")}
          </Button>
        </div>
      )}

      {notice && noticeHidden !== notice && (
        <div className="mx-4 mt-3 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
          <span className="flex-1">{t(`imageStudio.machine.${notice}`)}</span>
          <button
            type="button"
            onClick={() => {
              localStorage.setItem(NOTICE_KEY, notice)
              setNoticeHidden(notice)
            }}
            aria-label={t("imageStudio.dismiss")}
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="mx-4 mt-3 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs">
          <span className="flex-1 whitespace-pre-wrap">{error}</span>
          <button type="button" onClick={dismissError} aria-label={t("imageStudio.dismiss")}>
            <X className="size-3.5" />
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4">
        {needsSetup ? (
          <div className="mx-auto flex max-w-2xl flex-col gap-4 pt-8">
            <div className="text-center">
              <Sparkles className="mx-auto mb-2 size-6 text-primary" />
              <h2 className="text-base font-semibold">{t("imageStudio.setup.title")}</h2>
              <p className="mt-1 text-xs text-muted-foreground">{t("imageStudio.setup.body")}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {generators
                .filter((m) => m.spec.id === RECOMMENDED_ID || m.spec.id === "z-image-turbo-q4" || m.state === "downloading")
                .map((info) => (
                  <ModelCard key={info.spec.id} info={info} recommended={info.spec.id === RECOMMENDED_ID} />
                ))}
            </div>
            <p className="text-center text-xs text-muted-foreground">{t("imageStudio.setup.canWrite")}</p>
          </div>
        ) : visible.length === 0 && jobs.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-muted-foreground">
            <ImageIcon className="size-8" />
            <p className="text-sm">{hasResults ? t("imageStudio.noMatch") : t("imageStudio.empty")}</p>
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
            {jobs.map((job) => (
              <JobCard key={job.jobId} job={job} />
            ))}
            {visible.map((record) => (
              <ImageTile
                key={record.id}
                record={record}
                modelName={models.find((m) => m.spec.id === record.modelId)?.spec.name ?? record.modelId}
                selected={selected.includes(record.id)}
                selecting={selecting}
                onToggle={() => toggle(record.id)}
                onOpen={() => setOpenId(record.id)}
                onRecreate={() => void recreate(record)}
                onUsePrompt={() => pastePrompt(record)}
                onEdit={() => setEditingId(record.id)}
                onReference={() => attach(record.id, editTraits?.references ?? 1)}
                onFavorite={() => void imageApi.favorite(record.id, !record.favorite).then(load)}
                onSave={(url) => saveImage(record, url)}
                onDelete={() => setPendingDelete([record.id])}
              />
            ))}
          </div>
        )}
      </div>

      <Composer
        generators={generators}
        generatorId={generatorId}
        onGenerator={setGenerator}
        prompt={prompt}
        onPrompt={setPrompt}
        negative={negative}
        onNegative={setNegative}
        showNegative={Boolean(current?.spec.generator?.negativePrompt)}
        aspect={aspect}
        onAspect={setAspect}
        sizes={choices}
        side={side}
        onSide={setLongSide}
        count={count}
        onCount={setCount}
        styleId={styleId}
        onStyle={setStyle}
        improve={{ on: improver.on, onChange: setImprove, writerName: improver.name, chosen: improver.chosen, onChoose: setWriter }}
        advanced={{
          variety,
          onVariety: setVariety,
          promptStrength: (current?.spec.generator?.defaults.guidance ?? 1) > 1 ? promptStrength : null,
          onPromptStrength: setPromptStrength,
          referenceStrength,
          onReferenceStrength: setReferenceStrength,
          steps: {
            options: stepOptions(current?.spec.generator?.defaults.steps ?? 4),
            value: pickSteps(current ? stepsByModel[current.spec.id] : undefined, current?.spec.generator?.defaults.steps ?? 4),
            modelDefault: current?.spec.generator?.defaults.steps ?? 4,
            onChange: (steps: number) => current && setSteps(current.spec.id, steps),
          },
        }}
        attachments={{
          items,
          max: editTraits?.references ?? 1,
          roles: editTraits?.mode === "instruct" && editTraits.references > 1 ? roles : null,
          onRole: setRole,
          onMention: (index) => setPrompt((p) => `${p}${p && !/\s$/.test(p) ? " " : ""}@${index + 1} `),
          onAdd: (files) => void addFiles(files),
          onRemove: detach,
        }}
        blocker={blocker}
        canSubmit={Boolean(prompt.trim()) && current?.state === "installed" && !blocker && !improving}
        busy={improving}
        improving={improving}
        estimate={seconds}
        onSubmit={() => void generate()}
        onManage={() => setManaging(true)}
        recommendedId={RECOMMENDED_ID}
      />

      <ModelsDialog open={managing} onOpenChange={setManaging} />
      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(next) => !next && setPendingDelete(null)}
        title={t("imageStudio.selection.confirmTitle", { count: pendingDelete?.length ?? 0 })}
        description={t("imageStudio.selection.confirmBody")}
        confirmLabel={t("imageStudio.detail.delete")}
        cancelLabel={t("imageStudio.cancel")}
        destructive
        onConfirm={() => pendingDelete && void removeMany(pendingDelete)}
      />
      <ImageDetail
        record={open}
        onClose={() => setOpenId(null)}
        onRecreate={(record) => void recreate(record)}
        onUsePrompt={pastePrompt}
        onMention={mention}
        onOpen={setOpenId}
        onEdit={(record) => {
          setOpenId(null)
          setEditingId(record.id)
        }}
        onUseAsReference={(record) => {
          attach(record.id, editTraits?.references ?? 1)
          setOpenId(null)
        }}
      />
      {editingId && <ImageEditor recordId={editingId} onClose={() => setEditingId(null)} onManage={() => setManaging(true)} />}
    </div>
  )
}

function ImageTile({
  record,
  modelName,
  selected,
  selecting,
  onToggle,
  onOpen,
  onRecreate,
  onUsePrompt,
  onEdit,
  onReference,
  onFavorite,
  onSave,
  onDelete,
}: {
  record: ImageRecord
  /** Shown under the title when the pointer is over the card. */
  modelName: string
  selected: boolean
  /** At least one picture is selected: a click picks instead of opening. */
  selecting: boolean
  onToggle: () => void
  onOpen: () => void
  onRecreate: () => void
  onUsePrompt: () => void
  onEdit: () => void
  onReference: () => void
  onFavorite: () => void
  onSave: (url: string | null) => void
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const url = useImageUrl(record.id)
  const reveal = "opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
  return (
    <div className={cn("group relative aspect-square overflow-hidden rounded-xl border bg-muted/40", selected && "ring-2 ring-primary")}>
      <button type="button" onClick={selecting ? onToggle : onOpen} className="absolute inset-0 text-left" title={record.prompt}>
        {url ? (
          <img
            src={url}
            alt={record.prompt}
            loading="lazy"
            className={cn("size-full object-cover transition-transform group-hover:scale-[1.02]", selected && "scale-[0.94] rounded-lg")}
          />
        ) : (
          <div className="size-full animate-pulse" />
        )}
        <div className="absolute inset-x-0 bottom-0 flex flex-col gap-0.5 bg-gradient-to-t from-black/80 via-black/50 to-transparent p-2 pt-6 pr-7 text-white opacity-0 transition-opacity group-hover:opacity-100">
          <span className="truncate text-[11px] font-medium">{record.userPrompt ?? record.prompt}</span>
          <span className="truncate text-[10px] text-white/70">{modelName}</span>
        </div>
      </button>

      <button
        type="button"
        onClick={onToggle}
        aria-pressed={selected}
        aria-label={t("imageStudio.selection.pick")}
        title={t("imageStudio.selection.pick")}
        className={cn(
          "absolute left-1.5 top-1.5 flex size-5 items-center justify-center rounded-full border-2 border-white/90 bg-black/30 text-primary-foreground shadow transition-opacity",
          selected ? "border-primary bg-primary opacity-100" : selecting ? "opacity-100" : reveal,
        )}
      >
        {selected && <Check className="size-3" strokeWidth={3} />}
      </button>

      {record.origin !== "generated" && (
        <span className="pointer-events-none absolute left-8 top-1.5 rounded bg-black/60 px-1 py-px text-[10px] text-white">
          {t(`imageStudio.origin.${record.origin}`)}
        </span>
      )}

      {record.favorite && <Heart className="pointer-events-none absolute bottom-1.5 right-1.5 size-3.5 fill-rose-500 text-rose-500 drop-shadow" />}

      {!selecting && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="secondary"
                className={cn("absolute right-1.5 top-1.5 rounded-full bg-background/80 backdrop-blur aria-expanded:opacity-100", reveal)}
                aria-label={t("imageStudio.tile.menu")}
                title={t("imageStudio.tile.menu")}
              />
            }
          >
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {(record.origin === "generated" || record.origin === "edited") && (
              <DropdownMenuItem onClick={onRecreate}>
                <Redo2 /> {t("imageStudio.detail.recreate")}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={onUsePrompt}>
              <TextCursorInput /> {t("imageStudio.detail.usePrompt")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onEdit}>
              <Pencil /> {t("imageStudio.detail.edit")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onReference}>
              <ImagePlus /> {t("imageStudio.detail.useAsReference")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onFavorite}>
              <Heart className={record.favorite ? "fill-current" : undefined} />
              {record.favorite ? t("imageStudio.detail.unfavorite") : t("imageStudio.detail.favorite")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onSave(url)} disabled={!url}>
              <Download /> {t("imageStudio.detail.save")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onToggle}>
              <SquareCheck /> {t("imageStudio.tile.select")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              <Trash2 /> {t("imageStudio.detail.delete")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}

function JobCard({ job }: { job: ActiveJob }) {
  const { t } = useTranslation()
  const percent = job.total ? Math.floor(((job.completed ?? 0) / job.total) * 100) : null
  const label =
    job.stage === "queued"
      ? t("imageStudio.job.queued")
      : job.stage === "sampling" && job.total
        ? t("imageStudio.job.sampling", { done: job.completed ?? 0, total: job.total })
        : job.stage === "decoding"
          ? t("imageStudio.job.decoding")
          : job.stage === "upscaling"
            ? t("imageStudio.job.upscaling")
            : t("imageStudio.job.loading")
  return (
    <div className="relative flex aspect-square flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border border-dashed bg-muted/30 p-3 text-center">
      <Loader2 className="size-5 animate-spin text-muted-foreground" />
      <span className="text-xs">{label}</span>
      <span className="line-clamp-2 text-[10px] text-muted-foreground">{job.prompt}</span>
      {percent !== null && (
        <div className="absolute inset-x-0 bottom-0 h-1 bg-muted">
          <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
        </div>
      )}
      <Button size="xs" variant="ghost" onClick={() => void imageApi.cancel(job.jobId)}>
        {t("imageStudio.cancel")}
      </Button>
    </div>
  )
}
