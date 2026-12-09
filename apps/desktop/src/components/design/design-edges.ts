/**
 * Borders by side and rounded corners by corner — the pure part of the stroke and radius
 * controls of the properties panel.
 *
 * A border written by the agent is almost never "all four sides": `border-bottom: 1px solid #ddd`
 * is a divider, `border-left: 3px solid …` an accent. The computed `border-width`/`-style`/`-color`
 * of such an element are SHORTHANDS with a value per side (`0px 0px 1px`), so reading the first
 * token reads the top side and the panel shows "no border". Everything here works per side.
 */

export type Side = "top" | "right" | "bottom" | "left"
export type StrokePart = "width" | "style" | "color"
export type Corner = "tl" | "tr" | "br" | "bl"

export const SIDES: readonly Side[] = ["top", "right", "bottom", "left"]
export const CORNER_KEYS: readonly Corner[] = ["tl", "tr", "br", "bl"]

/** The longhand of a stroke part on a side (`border-bottom-width`). */
export const strokeProp = (side: Side, part: StrokePart): string => `border-${side}-${part}`

const CORNER_NAMES: Record<Corner, string> = {
  tl: "top-left",
  tr: "top-right",
  br: "bottom-right",
  bl: "bottom-left",
}

/** The longhand of a corner (`border-top-left-radius`). */
export const cornerProp = (corner: Corner): string => `border-${CORNER_NAMES[corner]}-radius`

/** Every property of the per-side and per-corner controls (what the bridge has to report). */
export const EDGE_PROPS: readonly string[] = [
  ...SIDES.flatMap((side) => (["width", "style", "color"] as const).map((part) => strokeProp(side, part))),
  ...CORNER_KEYS.map(cornerProp),
]

/** The sides that really draw something: a thickness and a style other than none/hidden. */
export function visibleSides(read: (side: Side, part: StrokePart) => string): Side[] {
  return SIDES.filter((side) => {
    const style = read(side, "style").trim()
    const width = parseFloat(read(side, "width"))
    return style !== "" && style !== "none" && style !== "hidden" && Number.isFinite(width) && width > 0
  })
}

/** The value the chosen ones have in common, or null when they differ (the "Mixed" state). */
export function sharedValue(values: string[]): string | null {
  if (values.length === 0) return null
  return values.every((v) => v === values[0]) ? values[0] : null
}

/**
 * The declarations that set one part of the stroke on the chosen sides. With the four sides it is
 * the shorthand (and the per-side values it would hide are cleared); with fewer, only those sides
 * are touched — the others keep whatever they have, from the file or from a class.
 */
export function strokeDeclarations(sides: readonly Side[], part: StrokePart, value: string): Record<string, string> {
  if (sides.length === SIDES.length) {
    return { [`border-${part}`]: value, ...Object.fromEntries(SIDES.map((side) => [strokeProp(side, part), ""])) }
  }
  return Object.fromEntries(sides.map((side) => [strokeProp(side, part), value]))
}

/**
 * Like {@link strokeDeclarations}, plus what makes the change visible: a side whose style is none
 * draws nothing whatever its thickness or color, so those sides become solid (and a style given
 * to a side with no thickness brings 1px along).
 */
export function visibleStrokeDeclarations(
  sides: readonly Side[],
  part: StrokePart,
  value: string,
  read: (side: Side, part: StrokePart) => string,
): Record<string, string> {
  const out = strokeDeclarations(sides, part, value)
  const none = (v: string) => v.trim() === "" || v.trim() === "none" || v.trim() === "hidden"
  if (part === "style") {
    if (none(value)) return out
    const bare = sides.filter((side) => !(parseFloat(read(side, "width")) > 0))
    return { ...out, ...strokeDeclarations(bare, "width", "1px") }
  }
  const hidden = sides.filter((side) => none(read(side, "style")))
  return { ...out, ...strokeDeclarations(hidden, "style", "solid") }
}

/**
 * The declarations that give a radius to the chosen corners. With the four corners it is the
 * shorthand; with fewer, the four longhands are written explicitly (the others keep what they
 * have in `current`) and the shorthand is cleared, so the chosen ones change and only them.
 */
export function radiusDeclarations(
  selected: readonly Corner[],
  value: string,
  current: Record<Corner, string>,
): Record<string, string> {
  if (selected.length === CORNER_KEYS.length) {
    return { "border-radius": value, ...Object.fromEntries(CORNER_KEYS.map((c) => [cornerProp(c), ""])) }
  }
  return {
    "border-radius": "",
    ...Object.fromEntries(CORNER_KEYS.map((c) => [cornerProp(c), selected.includes(c) ? value : current[c] || "0px"])),
  }
}
