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
  /** Width of the EXPANDED window — a collapsed bar lines up with where the card's left edge would be. */
  presetWidth?: number
}): Rect {
  const { area, width, height, anchor, preset, marginSide } = options
  const presetWidth = options.presetWidth ?? width
  let x: number
  let bottom: number
  if (anchor) {
    x = anchor.x
    bottom = anchor.bottom
  } else {
    x =
      preset === 'left'
        ? area.x + marginSide
        : preset === 'right'
          ? area.x + area.width - presetWidth - marginSide
          : area.x + (area.width - presetWidth) / 2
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
 * A saved anchor is only trusted while it still lands on a screen (a monitor may have
 * been unplugged); otherwise the window falls back to its preset instead of vanishing.
 */
export function validAnchor(anchor: unknown, areas: Rect[]): BarAnchor | null {
  if (!anchor || typeof anchor !== 'object') return null
  const { x, bottom } = anchor as Partial<BarAnchor>
  if (typeof x !== 'number' || typeof bottom !== 'number' || !Number.isFinite(x) || !Number.isFinite(bottom)) return null
  return areas.some((area) => inRect(area, x + 8, bottom - 8)) ? { x, bottom } : null
}
