import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { ArrowLeft, ArrowUpFromLine, Eraser, Expand, Loader2, Paintbrush, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import { EXPAND_TARGETS, IMAGE_STYLES, paddingFor, type ExpandTarget } from "@/src/lib/image-edit"
import { imageApi, imageErrorMessage } from "@/src/lib/image-ipc"
import { submitImages } from "@/src/lib/image-submit"
import { useImageStore } from "@/src/stores/image-store"
import { useImageWriter } from "@/src/lib/use-image-writer"
import { Composer } from "./composer"
import { useImageUrl } from "./use-image-url"

/** Longest side of the selection canvas: enough to paint with, light enough to export fast. */
const MASK_SIDE = 1024
const BRUSH_MIN = 8
const BRUSH_MAX = 140

type Tool = "select" | "expand" | "enlarge"

function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [ref, size] as const
}

function Thumb({ id, active, onClick }: { id: string; active: boolean; onClick: () => void }) {
  const url = useImageUrl(id)
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("size-9 shrink-0 overflow-hidden rounded-md border bg-muted", active ? "border-primary ring-2 ring-primary/40" : "opacity-70 hover:opacity-100")}
    >
      {url && <img src={url} alt="" className="size-full object-cover" />}
    </button>
  )
}

/**
 * Edit one picture the way you would ask for it: mark what to change (or grow the canvas),
 * say what you want, and a new version appears. Every version stays: the strip on top walks
 * back through them. The mask never leaves this component as anything but a PNG.
 */
export function ImageEditor({ recordId, onClose, onManage }: { recordId: string; onClose: () => void; onManage: () => void }) {
  const { t } = useTranslation()
  const { models, history, jobs, generatorId, upscalerId, styleId } = useImageStore()
  const { setImprove, setStyle, setGenerator, setWriter, setUpscaler, startJob, fail } = useImageStore.getState()
  const improver = useImageWriter()

  const [currentId, setCurrentId] = useState(recordId)
  const [tool, setTool] = useState<Tool>("select")
  const [erase, setErase] = useState(false)
  const [brush, setBrush] = useState(48)
  const [marked, setMarked] = useState(false)
  const [target, setTarget] = useState<ExpandTarget | null>(null)
  const [prompt, setPrompt] = useState("")
  const [count, setCount] = useState(1)
  const [improving, setImproving] = useState(false)
  const submittedAt = useRef(0)

  const record = history.find((r) => r.id === currentId)
  const url = useImageUrl(currentId)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const last = useRef<{ x: number; y: number } | null>(null)
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null)
  const [stageRef, stage] = useElementSize<HTMLDivElement>()

  const editors = models.filter((m) => m.spec.kind === "generator" && m.spec.generator?.edit)
  const model = editors.find((m) => m.spec.id === generatorId && m.state === "installed") ?? editors.find((m) => m.state === "installed")
  const allUpscalers = models.filter((m) => m.spec.kind === "upscaler")
  const upscalers = allUpscalers.filter((m) => m.state === "installed")
  const upscaler = upscalers.find((m) => m.spec.id === upscalerId) ?? upscalers[0]
  const pad = record && tool === "expand" && target ? paddingFor(record.width, record.height, target) : null

  // When a version made from this one arrives, move on to it.
  useEffect(() => {
    const child = history.find((r) => r.parentId === currentId && (r.origin === "edited" || r.origin === "upscaled") && r.createdAt >= submittedAt.current - 1000)
    if (child && submittedAt.current) {
      submittedAt.current = 0
      setCurrentId(child.id)
      setPrompt("")
      setMarked(false)
      setTarget(null)
    }
  }, [history, currentId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose()
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  const versions = useMemo(() => {
    const chain: string[] = []
    let node = history.find((r) => r.id === currentId)
    while (node) {
      chain.unshift(node.id)
      node = node.parentId ? history.find((r) => r.id === node!.parentId) : undefined
    }
    const children = history.filter((r) => r.parentId === currentId && (r.origin === "edited" || r.origin === "upscaled")).map((r) => r.id)
    return [...chain, ...children]
  }, [history, currentId])

  // Geometry: the picture (or the grown canvas) fitted in the stage.
  const total = record
    ? { width: record.width + (pad?.left ?? 0) + (pad?.right ?? 0), height: record.height + (pad?.top ?? 0) + (pad?.bottom ?? 0) }
    : { width: 1, height: 1 }
  const scale = Math.min(Math.max(0, stage.width - 48) / total.width, Math.max(0, stage.height - 120) / total.height, 2)
  const shown = { width: total.width * scale, height: total.height * scale }
  const maskScale = record ? Math.min(1, MASK_SIDE / Math.max(record.width, record.height)) : 1

  const paint = useCallback(
    (from: { x: number; y: number }, to: { x: number; y: number }) => {
      const canvas = canvasRef.current
      const context = canvas?.getContext("2d")
      if (!canvas || !context) return
      const ratio = canvas.width / canvas.getBoundingClientRect().width
      context.globalCompositeOperation = erase ? "destination-out" : "source-over"
      context.strokeStyle = "#ff3c3c"
      context.fillStyle = "#ff3c3c"
      context.lineWidth = brush * ratio
      context.lineCap = "round"
      context.lineJoin = "round"
      context.beginPath()
      context.moveTo(from.x * ratio, from.y * ratio)
      context.lineTo(to.x * ratio, to.y * ratio)
      context.stroke()
    },
    [brush, erase],
  )

  const local = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  const clearMarks = () => {
    const canvas = canvasRef.current
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height)
    setMarked(false)
  }

  /** The selection as a black-and-white PNG (white = change), or null when nothing is marked. */
  const exportMask = (): string | null => {
    const canvas = canvasRef.current
    if (!canvas || !marked) return null
    const out = document.createElement("canvas")
    out.width = canvas.width
    out.height = canvas.height
    const context = out.getContext("2d")!
    context.drawImage(canvas, 0, 0)
    const data = context.getImageData(0, 0, out.width, out.height)
    let any = false
    for (let i = 0; i < data.data.length; i += 4) {
      const on = data.data[i + 3] > 127
      any ||= on
      data.data[i] = data.data[i + 1] = data.data[i + 2] = on ? 255 : 0
      data.data[i + 3] = 255
    }
    if (!any) return null
    context.putImageData(data, 0, 0)
    return out.toDataURL("image/png").split(",")[1]
  }

  const working = jobs.length > 0 || improving
  const canSubmit = Boolean(model) && Boolean(record) && !improving && (tool === "expand" ? Boolean(pad) : Boolean(prompt.trim()))

  const submit = async () => {
    if (!model || !record || !canSubmit) return
    const mask = tool === "select" ? exportMask() : null
    setImproving(improver.on)
    submittedAt.current = Date.now()
    try {
      const ids = await submitImages({
        model,
        prompt,
        count,
        mode: pad ? "expand" : "edit",
        edit: { imageId: record.id, mask: mask ?? undefined, expand: pad ?? undefined },
        style: IMAGE_STYLES.find((s) => s.id === styleId),
        writer: improver.on ? improver.writer : null,
      })
      if (ids.length === 0) submittedAt.current = 0
    } finally {
      setImproving(false)
    }
  }

  /** Enlarges the picture in view with the chosen upscaler; the result is a new version. */
  const enlarge = async () => {
    if (!upscaler || !record || working) return
    submittedAt.current = Date.now()
    try {
      const { jobId } = await imageApi.upscale({ modelId: upscaler.spec.id, imageId: record.id })
      startJob(jobId, "upscale", record.prompt)
    } catch (err) {
      submittedAt.current = 0
      fail(imageErrorMessage(err))
    }
  }
  const factor = upscaler?.spec.upscaler?.scale ?? 4

  const job = jobs[0]
  const jobLabel = !job
    ? ""
    : job.stage === "queued"
      ? t("imageStudio.job.queued")
      : job.stage === "sampling" && job.total
        ? t("imageStudio.job.sampling", { done: job.completed ?? 0, total: job.total })
        : job.stage === "decoding"
          ? t("imageStudio.job.decoding")
          : job.stage === "upscaling"
            ? t("imageStudio.job.upscaling")
            : t("imageStudio.job.loading")

  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-background">
      <div className="flex items-center gap-3 border-b px-3 py-2">
        <Button size="sm" variant="ghost" onClick={onClose}>
          <ArrowLeft /> {t("imageStudio.editor.back")}
        </Button>
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto" aria-label={t("imageStudio.editor.versions")}>
          {versions.map((id) => (
            <Thumb key={id} id={id} active={id === currentId} onClick={() => setCurrentId(id)} />
          ))}
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="flex w-14 shrink-0 flex-col items-center gap-1 border-r py-3">
          <Button size="icon" variant={tool === "select" ? "secondary" : "ghost"} onClick={() => setTool("select")} title={t("imageStudio.editor.select")} aria-label={t("imageStudio.editor.select")}>
            <Paintbrush />
          </Button>
          <Button size="icon" variant={tool === "expand" ? "secondary" : "ghost"} onClick={() => setTool("expand")} title={t("imageStudio.editor.expand")} aria-label={t("imageStudio.editor.expand")}>
            <Expand />
          </Button>
          <Button size="icon" variant={tool === "enlarge" ? "secondary" : "ghost"} onClick={() => setTool("enlarge")} title={t("imageStudio.editor.enlarge")} aria-label={t("imageStudio.editor.enlarge")}>
            <ArrowUpFromLine />
          </Button>
        </div>

        <div ref={stageRef} className="relative flex min-w-0 flex-1 items-center justify-center overflow-hidden">
          {record && url && stage.width > 0 && (
            <div
              className={cn("relative", pad && "bg-[repeating-linear-gradient(45deg,transparent,transparent_6px,rgba(127,127,127,0.18)_6px,rgba(127,127,127,0.18)_12px)] outline-dashed outline-1 outline-primary/60")}
              style={{ width: shown.width, height: shown.height }}
            >
              <img
                src={url}
                alt={record.prompt}
                draggable={false}
                className="absolute select-none"
                style={{ left: (pad?.left ?? 0) * scale, top: (pad?.top ?? 0) * scale, width: record.width * scale, height: record.height * scale }}
              />
              {tool === "select" && (
                <canvas
                  key={currentId}
                  ref={canvasRef}
                  width={Math.round(record.width * maskScale)}
                  height={Math.round(record.height * maskScale)}
                  className="absolute inset-0 size-full touch-none opacity-55"
                  style={{ cursor: "none" }}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId)
                    drawing.current = true
                    const point = local(e)
                    last.current = point
                    paint(point, point)
                    if (!erase) setMarked(true)
                  }}
                  onPointerMove={(e) => {
                    const point = local(e)
                    setCursor(point)
                    if (drawing.current && last.current) {
                      paint(last.current, point)
                      last.current = point
                    }
                  }}
                  onPointerUp={() => {
                    drawing.current = false
                    last.current = null
                  }}
                  onPointerLeave={() => setCursor(null)}
                />
              )}
              {tool === "select" && cursor && (
                <div
                  className="pointer-events-none absolute rounded-full border-2 border-white/90 mix-blend-difference"
                  style={{ left: cursor.x - brush / 2, top: cursor.y - brush / 2, width: brush, height: brush }}
                />
              )}
            </div>
          )}

          {working && (
            <div className="absolute inset-x-0 top-3 mx-auto flex w-fit items-center gap-2 rounded-full border bg-card/95 px-3 py-1.5 text-xs shadow">
              <Loader2 className="size-3.5 animate-spin" />
              {improving ? t("imageStudio.improving") : jobLabel}
              {job && (
                <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => void imageApi.cancel(job.jobId)}>
                  {t("imageStudio.cancel")}
                </button>
              )}
            </div>
          )}

          <div className="absolute inset-x-0 bottom-3 mx-auto flex w-fit max-w-[95%] flex-wrap items-center justify-center gap-2 rounded-full border bg-card/95 px-3 py-1.5 text-xs shadow">
            {tool === "select" ? (
              <>
                <Button size="icon-sm" variant={erase ? "ghost" : "secondary"} onClick={() => setErase(false)} title={t("imageStudio.editor.brush")} aria-label={t("imageStudio.editor.brush")}>
                  <Paintbrush />
                </Button>
                <Button size="icon-sm" variant={erase ? "secondary" : "ghost"} onClick={() => setErase(true)} title={t("imageStudio.editor.eraser")} aria-label={t("imageStudio.editor.eraser")}>
                  <Eraser />
                </Button>
                <input
                  type="range"
                  min={BRUSH_MIN}
                  max={BRUSH_MAX}
                  value={brush}
                  onChange={(e) => setBrush(Number(e.target.value))}
                  className="w-24"
                  aria-label={t("imageStudio.editor.brushSize")}
                />
                <Button size="icon-sm" variant="ghost" disabled={!marked} onClick={clearMarks} title={t("imageStudio.editor.clear")} aria-label={t("imageStudio.editor.clear")}>
                  <Trash2 />
                </Button>
                <span className="hidden text-muted-foreground md:inline">{marked ? t("imageStudio.editor.selectionOn") : t("imageStudio.editor.selectionHint")}</span>
              </>
            ) : tool === "enlarge" ? (
              <span className="text-muted-foreground">{t("imageStudio.editor.enlargeHint")}</span>
            ) : (
              <>
                {EXPAND_TARGETS.map((value) => (
                  <Button key={value} size="xs" variant={target === value ? "secondary" : "ghost"} onClick={() => setTarget(target === value ? null : value)}>
                    {value === "around-25" ? t("imageStudio.editor.around25") : value === "around-50" ? t("imageStudio.editor.around50") : value}
                  </Button>
                ))}
                <span className="hidden text-muted-foreground md:inline">{t("imageStudio.editor.expandHint")}</span>
              </>
            )}
          </div>
        </div>
      </div>

      {tool === "enlarge" ? (
        <div className="flex flex-wrap items-center justify-center gap-3 border-t p-3 text-sm">
          {upscaler ? (
            <>
              <Select value={upscaler.spec.id} onValueChange={(v) => v && setUpscaler(v)}>
                <SelectTrigger size="sm" className="h-8 max-w-56 text-xs" aria-label={t("imageStudio.upscalers")}>
                  <SelectValue>{upscaler.spec.name}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {allUpscalers.map((m) => (
                    <SelectItem key={m.spec.id} value={m.spec.id} disabled={m.state !== "installed"}>
                      {m.spec.name}
                      {m.state !== "installed" && ` · ${t("imageStudio.notInstalled")}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {record && (
                <span className="text-xs text-muted-foreground">
                  {t("imageStudio.editor.enlargeTo", { from: `${record.width} × ${record.height}`, to: `${record.width * factor} × ${record.height * factor}` })}
                </span>
              )}
              <Button onClick={() => void enlarge()} disabled={working || !record}>
                {working ? <Loader2 className="animate-spin" /> : <ArrowUpFromLine />} {t("imageStudio.detail.enlargeRun", { scale: factor })}
              </Button>
            </>
          ) : (
            <>
              <span className="text-muted-foreground">{t("imageStudio.detail.noUpscaler")}</span>
              <Button size="sm" variant="outline" onClick={onManage}>
                {t("imageStudio.editor.openModels")}
              </Button>
            </>
          )}
        </div>
      ) : model ? (
        <Composer
          variant="edit"
          generators={editors}
          generatorId={model.spec.id}
          onGenerator={setGenerator}
          prompt={prompt}
          onPrompt={setPrompt}
          placeholder={tool === "expand" ? t("imageStudio.editor.placeholderExpand") : t("imageStudio.editor.placeholder")}
          negative=""
          onNegative={() => undefined}
          showNegative={false}
          aspect="1:1"
          onAspect={() => undefined}
          sizes={[]}
          side={0}
          onSide={() => undefined}
          count={count}
          onCount={setCount}
          styleId={styleId}
          onStyle={setStyle}
          improve={{ on: improver.on, onChange: setImprove, writerName: improver.name, chosen: improver.chosen, onChoose: setWriter }}
          canSubmit={canSubmit}
          busy={working}
          improving={improving}
          estimate={null}
          onSubmit={() => void submit()}
          onManage={onManage}
        />
      ) : (
        <div className="flex items-center justify-center gap-3 border-t p-4 text-sm text-muted-foreground">
          {t("imageStudio.editor.noEditModel")}
          <Button size="sm" variant="outline" onClick={onManage}>
            {t("imageStudio.editor.openModels")}
          </Button>
        </div>
      )}
    </div>
  )
}
