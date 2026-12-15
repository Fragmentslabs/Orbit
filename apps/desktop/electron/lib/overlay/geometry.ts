/**
 * Where the overlay window goes. Pure geometry (no Electron), so the placement rules
 * — presets, a remembered drag position, multi-monitor clamping — are unit-tested.
 */

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Remembered position of the bar after a drag: the window's left edge and BOTTOM edge in
 * screen coordinates. The bottom is what stays put while the card grows upwards.
 */
export interface BarAnchor {
  x: number
  bottom: number
}

export type Preset = 'left' | 'center' | 'right'

export function inRect(area: Rect, x: number, y: number): boolean {
  return x >= area.x && x <= area.x + area.width && y >= area.y && y <= area.y + area.height
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Bounds of the window for a size, inside `area` (the work area of the chosen monitor). */
export function placeWindow(options: {
  area: Rect
  width: number
  height: number
  anchor: BarAnchor | null
  preset: Preset
  marginSide: number
}): Rect {
  const { area, width, height, anchor, preset, marginSide } = options
  let x: number
  let bottom: number
  if (anchor) {
    x = anchor.x
    bottom = anchor.bottom
  } else {
    // The panel hugs the side it was preset to: the card and the collapsed bar share the
    // same corner (left, center or right), each with its own width.
    x =
      preset === 'left'
        ? area.x + marginSide
        : preset === 'right'
          ? area.x + area.width - width - marginSide
          : area.x + (area.width - width) / 2
    bottom = area.y + area.height
  }
  return {
    x: Math.round(clamp(x, area.x, Math.max(area.x, area.x + area.width - width))),
    y: Math.round(clamp(bottom - height, area.y, Math.max(area.y, area.y + area.height - height))),
    width,
    height,
  }
}

/** The anchor after dragging `dx`/`dy` pixels from where the drag started. */
export function movedAnchor(start: Rect, dx: number, dy: number): BarAnchor {
  return { x: start.x + dx, bottom: start.y + start.height + dy }
}

/**
 * Where the bar rests after a drag ends. Dropped while collapsed, it keeps the bar's left
 * edge. Dropped while expanded, it follows the side the card ended on: the card is wider
 * than the bar, so its middle decides — on the right half the bar goes to the card's right
 * edge (a card dragged to the right corner folds to the right corner, never mid-screen).
 */
export function anchorAfterDrag(bounds: Rect, area: Rect, barWidth: number): BarAnchor {
  const bottom = bounds.y + bounds.height
  if (bounds.width <= barWidth) return { x: bounds.x, bottom }
  const rightHalf = bounds.x + bounds.width / 2 > area.x + area.width / 2
  return { x: rightHalf ? bounds.x + bounds.width - barWidth : bounds.x, bottom }
}

/**
 * Reads a saved anchor in the coordinates of the COLLAPSED bar. Files written before the
 * fold rule stored the left edge of the expanded card even when it had been dragged to the
 * right side; those fold to the right edge instead of stopping mid-screen.
 */
export function settleAnchor(anchor: BarAnchor | null, areas: Rect[], cardWidth: number, barWidth: number): BarAnchor | null {
  if (!anchor) return null
  const area = areas.find((candidate) => inRect(candidate, anchor.x + 8, anchor.bottom - 8))
  if (!area) return anchor
  if (anchor.x + cardWidth >= area.x + area.width - 1) return { x: area.x + area.width - barWidth, bottom: anchor.bottom }
  return anchor
}

/**
 * A saved anchor is only trusted while it still lands on a screen (a monitor may have
 * been unplugged); otherwise the window falls back to its preset instead of vanishing.
 */
export function validAnchor(anchor: unknown, areas: Rect[]): BarAnchor | null {
  if (!anchor || typeof anchor !== 'object') return null
  const { x, bottom } = anchor as Partial<BarAnchor>
  if (typeof x !== 'number' || typeof bottom !== 'number' || !Number.isFinite(x) || !Number.isFinite(bottom)) return null
  return areas.some((area) => inRect(area, x + 8, bottom - 8)) ? { x, bottom } : null
}
