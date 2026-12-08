/**
 * Alignment helpers of the canvas: while a frame moves or resizes, its edges (and center) snap
 * to the edges of the other frames and, with the grid on, to the grid lines — and the lines it
 * snapped to come back as guides, so the person sees WHAT it aligned with.
 */

export interface SnapBox {
  x: number
  y: number
  w: number
  h: number
}

/** A guide line, in canvas units: `axis` "x" is a vertical line at x = `at` spanning `from`…`to` in y. */
export interface SnapGuide {
  axis: "x" | "y"
  at: number
  from: number
  to: number
  /** Present on a spacing guide: the distance it measures (the line then has end ticks and a label). */
  gap?: number
}

export type SnapHandle = "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se"

export interface SnapOptions {
  /** How close (canvas units) an edge has to be to snap. */
  threshold: number
  /** Grid step in canvas units; omitted = no grid snapping. */
  grid?: number
}

const EPS = 0.5

/** The smallest correction that puts one of `values` on one of `targets` (or on the grid). */
function bestDelta(values: number[], targets: number[], { threshold, grid }: SnapOptions): number | null {
  let best: number | null = null
  const consider = (delta: number) => {
    if (Math.abs(delta) > threshold) return
    if (best === null || Math.abs(delta) < Math.abs(best)) best = delta
  }
  for (const value of values) {
    for (const target of targets) consider(target - value)
    if (grid && grid > 0) consider(Math.round(value / grid) * grid - value)
  }
  return best
}

type Axis = "x" | "y"
const pos = (b: SnapBox, a: Axis) => (a === "x" ? b.x : b.y)
const size = (b: SnapBox, a: Axis) => (a === "x" ? b.w : b.h)
const crossAxis = (a: Axis): Axis => (a === "x" ? "y" : "x")
/** The overlap of two boxes on an axis, as [start, end] — null when they do not overlap. */
function overlap(a: SnapBox, b: SnapBox, axis: Axis): [number, number] | null {
  const start = Math.max(pos(a, axis), pos(b, axis))
  const end = Math.min(pos(a, axis) + size(a, axis), pos(b, axis) + size(b, axis))
  return end > start ? [start, end] : null
}

/** Every gap between two of the other frames along `axis` (a before b, side by side). */
function gapsOf(others: SnapBox[], axis: Axis): { gap: number; a: SnapBox; b: SnapBox }[] {
  const out: { gap: number; a: SnapBox; b: SnapBox }[] = []
  const cross = crossAxis(axis)
  for (const a of others) {
    for (const b of others) {
      if (a === b) continue
      const gap = pos(b, axis) - (pos(a, axis) + size(a, axis))
      if (gap > EPS && overlap(a, b, cross)) out.push({ gap, a, b })
    }
  }
  return out
}

/** A measuring line between `a` and `b` (a before b along `axis`). */
function gapGuide(a: SnapBox, b: SnapBox, axis: Axis, gap: number): SnapGuide | null {
  const span = overlap(a, b, crossAxis(axis))
  if (!span) return null
  // Axis "x" gaps are measured by a HORIZONTAL line (axis "y" in the guide's own terms).
  return { axis: crossAxis(axis), at: (span[0] + span[1]) / 2, from: pos(a, axis) + size(a, axis), to: pos(b, axis), gap }
}

/**
 * The spacing snap: a moving edge position that repeats a gap already present between two other
 * frames. `edge` is "start" (the box's near side) or "end" (its far side); returns the delta to
 * apply and the guides (the reference gaps and the new one).
 */
function gapSnap(
  box: SnapBox,
  others: SnapBox[],
  axis: Axis,
  edge: "start" | "end" | "both",
  { threshold }: SnapOptions,
): { delta: number; guides: SnapGuide[] } | null {
  const gaps = gapsOf(others, axis)
  if (gaps.length === 0) return null
  const cross = crossAxis(axis)
  let best: { delta: number; gap: number; neighbour: SnapBox; after: boolean } | null = null
  for (const neighbour of others) {
    if (!overlap(box, neighbour, cross)) continue
    for (const { gap } of gaps) {
      // `box` after the neighbour: its near edge sits one gap past the neighbour's far side.
      if (edge !== "end") {
        const delta = pos(neighbour, axis) + size(neighbour, axis) + gap - pos(box, axis)
        if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, gap, neighbour, after: true }
      }
      // `box` before the neighbour: its far edge sits one gap before the neighbour's near side.
      if (edge !== "start") {
        const delta = pos(neighbour, axis) - gap - (pos(box, axis) + size(box, axis))
        if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, gap, neighbour, after: false }
      }
    }
  }
  if (!best) return null
  const placed: SnapBox = axis === "x" ? { ...box, x: box.x + (edge === "end" ? 0 : best.delta), w: edge === "both" ? box.w : box.w + (edge === "end" ? best.delta : 0) } : { ...box, y: box.y + (edge === "end" ? 0 : best.delta), h: edge === "both" ? box.h : box.h + (edge === "end" ? best.delta : 0) }
  const guides: SnapGuide[] = []
  for (const { gap, a, b } of gaps) {
    if (Math.abs(gap - best.gap) < EPS && guides.length < 8) {
      const g = gapGuide(a, b, axis, gap)
      if (g) guides.push(g)
    }
  }
  const fresh = best.after ? gapGuide(best.neighbour, placed, axis, best.gap) : gapGuide(placed, best.neighbour, axis, best.gap)
  if (fresh) guides.push(fresh)
  return { delta: best.delta, guides }
}

const xs = (b: SnapBox) => [b.x, b.x + b.w / 2, b.x + b.w]
const ys = (b: SnapBox) => [b.y, b.y + b.h / 2, b.y + b.h]

/** Guides for every edge of `box` that now lines up with an edge of another frame. */
function guidesFor(box: SnapBox, others: SnapBox[], edgesX: number[], edgesY: number[]): SnapGuide[] {
  const out: SnapGuide[] = []
  for (const other of others) {
    for (const value of edgesX) {
      for (const target of xs(other)) {
        if (Math.abs(value - target) < EPS) {
          out.push({ axis: "x", at: target, from: Math.min(box.y, other.y), to: Math.max(box.y + box.h, other.y + other.h) })
        }
      }
    }
    for (const value of edgesY) {
      for (const target of ys(other)) {
        if (Math.abs(value - target) < EPS) {
          out.push({ axis: "y", at: target, from: Math.min(box.x, other.x), to: Math.max(box.x + box.w, other.x + other.w) })
        }
      }
    }
  }
  return out
}

/** Snaps a moving frame: its left/center/right and top/middle/bottom against the others. */
export function snapMove(box: SnapBox, others: SnapBox[], options: SnapOptions): { x: number; y: number; guides: SnapGuide[] } {
  let dx = bestDelta(xs(box), others.flatMap(xs), options) ?? 0
  let dy = bestDelta(ys(box), others.flatMap(ys), options) ?? 0
  const spacing: SnapGuide[] = []
  // Equal spacing wins over an edge only when it is closer (an exact edge match stays put).
  const gx = gapSnap(box, others, "x", "both", options)
  if (gx && Math.abs(gx.delta) < Math.abs(dx || Infinity) - EPS) {
    dx = gx.delta
    spacing.push(...gx.guides)
  }
  const gy = gapSnap({ ...box, x: box.x + dx }, others, "y", "both", options)
  if (gy && Math.abs(gy.delta) < Math.abs(dy || Infinity) - EPS) {
    dy = gy.delta
    spacing.push(...gy.guides)
  }
  const next = { ...box, x: box.x + dx, y: box.y + dy }
  return { x: next.x, y: next.y, guides: [...guidesFor(next, others, xs(next), ys(next)), ...spacing] }
}

/**
 * Snaps a resizing frame: only the edges the handle is dragging move, so only they snap
 * (the opposite edges stay where they were).
 */
export function snapResize(box: SnapBox, handle: SnapHandle, others: SnapBox[], options: SnapOptions): { box: SnapBox; guides: SnapGuide[] } {
  let { x, y, w, h } = box
  if (handle.includes("e")) {
    const d = bestDelta([x + w], others.flatMap(xs), options) ?? 0
    w += d
  }
  if (handle.includes("w")) {
    const d = bestDelta([x], others.flatMap(xs), options) ?? 0
    x += d
    w -= d
  }
  if (handle.includes("s")) {
    const d = bestDelta([y + h], others.flatMap(ys), options) ?? 0
    h += d
  }
  if (handle.includes("n")) {
    const d = bestDelta([y], others.flatMap(ys), options) ?? 0
    y += d
    h -= d
  }
  const spacing: SnapGuide[] = []
  const tryGap = (axis: Axis, edge: "start" | "end") => {
    const current = { x, y, w, h }
    const g = gapSnap(current, others, axis, edge, options)
    if (!g) return
    if (axis === "x") {
      if (edge === "end") w += g.delta
      else {
        x += g.delta
        w -= g.delta
      }
    } else if (edge === "end") h += g.delta
    else {
      y += g.delta
      h -= g.delta
    }
    spacing.push(...g.guides)
  }
  if (handle.includes("e")) tryGap("x", "end")
  if (handle.includes("w")) tryGap("x", "start")
  if (handle.includes("s")) tryGap("y", "end")
  if (handle.includes("n")) tryGap("y", "start")
  const next = { x, y, w, h }
  const edgesX = [handle.includes("e") ? x + w : null, handle.includes("w") ? x : null].filter((v): v is number => v !== null)
  const edgesY = [handle.includes("s") ? y + h : null, handle.includes("n") ? y : null].filter((v): v is number => v !== null)
  return { box: next, guides: [...guidesFor(next, others, edgesX, edgesY), ...spacing] }
}
