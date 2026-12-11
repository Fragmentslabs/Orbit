/** A resize handle: a corner ("nw") or an edge ("n"). */
type Handle = string

/** Which modifiers change how a resize handle grows the box. */
export interface ResizeModifiers {
  /** Keep the proportions: both dimensions grow together. */
  proportional: boolean
  /** Grow on both sides of the centre: the opposite edge moves the same distance the other way. */
  center: boolean
}

/**
 * The size a resize drag gives a box, from the pointer's travel in box units.
 *
 * An edge handle only changes one dimension unless `proportional` asks the other to follow; a
 * corner changes both. `center` doubles the travel, because the box grows on both sides.
 */
export function resizeBox(
  origin: { w: number; h: number },
  handle: Handle,
  dx: number,
  dy: number,
  { proportional, center }: ResizeModifiers,
): { w: number; h: number } {
  const horizontal = handle.includes("e") || handle.includes("w")
  const vertical = handle.includes("n") || handle.includes("s")
  const factor = center ? 2 : 1
  let w = horizontal ? origin.w + (handle.includes("w") ? -dx : dx) * factor : origin.w
  let h = vertical ? origin.h + (handle.includes("n") ? -dy : dy) * factor : origin.h
  if (proportional && origin.w > 0 && origin.h > 0) {
    if (horizontal && vertical) {
      // The corner follows the axis the pointer travelled further along.
      const scale = Math.max(w / origin.w, h / origin.h)
      w = origin.w * scale
      h = origin.h * scale
    } else if (horizontal) {
      h = (w * origin.h) / origin.w
    } else {
      w = (h * origin.w) / origin.h
    }
  }
  return { w, h }
}
