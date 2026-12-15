import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react"
import { useTranslation } from "react-i18next"

/**
 * Before and after on top of each other: the divider is dragged (or moved with the arrow
 * keys) and shows the original on its left and the result on its right. Both pictures must
 * have the same proportions, which is what an edit or an enlargement keeps.
 */
export function ImageCompare({ before, after, ratio, alt }: { before: string; after: string; ratio: number; alt: string }) {
  const { t } = useTranslation()
  const [at, setAt] = useState(50)
  const box = useRef<HTMLDivElement>(null)

  const move = (clientX: number) => {
    const rect = box.current?.getBoundingClientRect()
    if (rect) setAt(Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100)))
  }
  const onDown = (e: ReactPointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    move(e.clientX)
  }

  return (
    <div
      ref={box}
      role="slider"
      tabIndex={0}
      aria-label={t("imageStudio.compare.slider")}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(at)}
      className="relative w-full shrink-0 cursor-ew-resize overflow-hidden bg-muted/40 select-none"
      style={{ aspectRatio: String(ratio), maxHeight: "64vh", touchAction: "none" }}
      onPointerDown={onDown}
      onPointerMove={(e) => e.buttons === 1 && move(e.clientX)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") setAt((v) => Math.max(0, v - 5))
        else if (e.key === "ArrowRight") setAt((v) => Math.min(100, v + 5))
      }}
    >
      <img src={after} alt={alt} draggable={false} className="absolute inset-0 size-full object-contain" />
      <img src={before} alt="" draggable={false} className="absolute inset-0 size-full object-contain" style={{ clipPath: `inset(0 ${100 - at}% 0 0)` }} />
      <div className="pointer-events-none absolute inset-y-0 w-px bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.4)]" style={{ left: `${at}%` }}>
        <span className="absolute top-1/2 left-1/2 flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-[10px] text-black shadow">⇆</span>
      </div>
      <span className="pointer-events-none absolute top-2 left-2 rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white">{t("imageStudio.compare.before")}</span>
      <span className="pointer-events-none absolute top-2 right-12 rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white">{t("imageStudio.compare.after")}</span>
    </div>
  )
}
