import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react"
import { useTranslation } from "react-i18next"
import { Minus, Plus, Scan, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog"

const MIN = 1
const MAX = 8

/**
 * The picture filling the window, with zoom: wheel (around the cursor), the buttons, the
 * keys + / - / 0, and a double click; once zoomed it is dragged to move around. It is a
 * dialog of its own so closing it (Esc) leaves the detail dialog underneath open.
 */
export function ImageZoom({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const { t } = useTranslation()
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 })
  const stage = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; from: { x: number; y: number } } | null>(null)

  /** Zooms to `scale`, keeping the point (cx, cy) — relative to the stage centre — where it is. */
  const zoomTo = useCallback((scale: number, cx = 0, cy = 0) => {
    setView((v) => {
      const next = Math.min(MAX, Math.max(MIN, scale))
      if (next === MIN) return { scale: MIN, x: 0, y: 0 }
      const k = next / v.scale
      return { scale: next, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k }
    })
  }, [])

  useEffect(() => {
    const el = stage.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const box = el.getBoundingClientRect()
      const cx = e.clientX - box.left - box.width / 2
      const cy = e.clientY - box.top - box.height / 2
      setView((v) => {
        const next = Math.min(MAX, Math.max(MIN, v.scale * Math.exp(-e.deltaY * 0.0015)))
        if (next === MIN) return { scale: MIN, x: 0, y: 0 }
        const k = next / v.scale
        return { scale: next, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k }
      })
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "+" || e.key === "=") zoomTo(view.scale * 1.5)
      else if (e.key === "-") zoomTo(view.scale / 1.5)
      else if (e.key === "0") zoomTo(1)
      else return
      e.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [view.scale, zoomTo])

  const onPointerDown = (e: ReactPointerEvent) => {
    if (view.scale === 1) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, from: { x: view.x, y: view.y } }
  }
  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current
    if (d) setView((v) => ({ ...v, x: d.from.x + e.clientX - d.x, y: d.from.y + e.clientY - d.y }))
  }
  const onDoubleClick = (e: React.MouseEvent) => {
    const box = e.currentTarget.getBoundingClientRect()
    if (view.scale > 1) zoomTo(1)
    else zoomTo(3, e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="h-[96vh] w-[96vw] max-w-[96vw] gap-0 overflow-hidden border-0 bg-black/90 p-0 sm:max-w-[96vw]"
      >
        <DialogTitle className="sr-only">{t("imageStudio.zoom.title")}</DialogTitle>
        <div
          ref={stage}
          className="relative flex size-full items-center justify-center overflow-hidden select-none"
          style={{ cursor: view.scale > 1 ? (drag.current ? "grabbing" : "grab") : "zoom-in", touchAction: "none" }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={() => (drag.current = null)}
          onDoubleClick={onDoubleClick}
        >
          <img
            src={src}
            alt={alt}
            draggable={false}
            className="max-h-full max-w-full object-contain"
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`, transition: drag.current ? "none" : "transform 80ms ease-out" }}
          />
        </div>
        <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-background/80 p-1 backdrop-blur">
          <Button size="icon-sm" variant="ghost" onClick={() => zoomTo(view.scale / 1.5)} disabled={view.scale <= MIN} aria-label={t("imageStudio.zoom.out")} title={t("imageStudio.zoom.out")}>
            <Minus />
          </Button>
          <button type="button" className="w-12 text-center text-xs tabular-nums" onClick={() => zoomTo(1)} title={t("imageStudio.zoom.reset")}>
            {Math.round(view.scale * 100)}%
          </button>
          <Button size="icon-sm" variant="ghost" onClick={() => zoomTo(view.scale * 1.5)} disabled={view.scale >= MAX} aria-label={t("imageStudio.zoom.in")} title={t("imageStudio.zoom.in")}>
            <Plus />
          </Button>
          <Button size="icon-sm" variant="ghost" onClick={() => zoomTo(1)} disabled={view.scale === 1} aria-label={t("imageStudio.zoom.reset")} title={t("imageStudio.zoom.reset")}>
            <Scan />
          </Button>
        </div>
        <DialogClose render={<Button variant="secondary" size="icon-sm" className="absolute top-3 right-3 rounded-full bg-background/70 backdrop-blur" />}>
          <X />
          <span className="sr-only">{t("imageStudio.close")}</span>
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
}
