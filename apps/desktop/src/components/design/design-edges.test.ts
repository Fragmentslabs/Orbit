import { describe, expect, it } from "vitest"
import {
  CORNER_KEYS,
  EDGE_PROPS,
  SIDES,
  radiusDeclarations,
  sharedValue,
  strokeDeclarations,
  visibleSides,
  visibleStrokeDeclarations,
  type Corner,
  type Side,
  type StrokePart,
} from "./design-edges"

const reader =
  (values: Partial<Record<Side, Partial<Record<StrokePart, string>>>>) =>
  (side: Side, part: StrokePart) =>
    values[side]?.[part] ?? (part === "width" ? "0px" : part === "style" ? "none" : "rgb(0, 0, 0)")

describe("visibleSides", () => {
  it("finds a border that is only on one side (the shorthand would read the top)", () => {
    expect(visibleSides(reader({ bottom: { width: "1px", style: "solid" } }))).toEqual(["bottom"])
  })

  it("ignores a thickness with no style and a style with no thickness", () => {
    expect(visibleSides(reader({ top: { width: "2px", style: "none" }, left: { width: "0px", style: "solid" } }))).toEqual([])
  })

  it("lists every side when all of them draw", () => {
    const all = Object.fromEntries(SIDES.map((s) => [s, { width: "1px", style: "solid" }]))
    expect(visibleSides(reader(all))).toEqual([...SIDES])
  })
})

describe("strokeDeclarations", () => {
  it("the four sides use the shorthand and clear the per-side values", () => {
    const out = strokeDeclarations(SIDES, "width", "2px")
    expect(out["border-width"]).toBe("2px")
    expect(out["border-top-width"]).toBe("")
    expect(Object.keys(out)).toHaveLength(5)
  })

  it("fewer sides touch only those", () => {
    expect(strokeDeclarations(["bottom", "left"], "color", "#f00")).toEqual({ "border-bottom-color": "#f00", "border-left-color": "#f00" })
  })
})

describe("visibleStrokeDeclarations", () => {
  it("a thickness on a side with no style makes that side solid", () => {
    const out = visibleStrokeDeclarations(["bottom"], "width", "1px", reader({}))
    expect(out).toEqual({ "border-bottom-width": "1px", "border-bottom-style": "solid" })
  })

  it("does not touch the style of a side that already has one", () => {
    const out = visibleStrokeDeclarations(["bottom"], "width", "3px", reader({ bottom: { width: "1px", style: "dashed" } }))
    expect(out).toEqual({ "border-bottom-width": "3px" })
  })

  it("a style on a side with no thickness brings 1px along; none brings nothing", () => {
    expect(visibleStrokeDeclarations(["left"], "style", "dashed", reader({}))).toEqual({ "border-left-style": "dashed", "border-left-width": "1px" })
    expect(visibleStrokeDeclarations(["left"], "style", "none", reader({}))).toEqual({ "border-left-style": "none" })
  })

  it("all sides without a style: the shorthand style becomes solid", () => {
    const out = visibleStrokeDeclarations(SIDES, "color", "#111", reader({}))
    expect(out["border-color"]).toBe("#111")
    expect(out["border-style"]).toBe("solid")
  })
})

describe("radiusDeclarations", () => {
  const current: Record<Corner, string> = { tl: "8px", tr: "8px", br: "0px", bl: "" }

  it("the four corners use the shorthand", () => {
    const out = radiusDeclarations(CORNER_KEYS, "12px", current)
    expect(out["border-radius"]).toBe("12px")
    expect(out["border-top-left-radius"]).toBe("")
  })

  it("some corners write all four longhands and keep the others as they are", () => {
    expect(radiusDeclarations(["tl", "bl"], "20px", current)).toEqual({
      "border-radius": "",
      "border-top-left-radius": "20px",
      "border-top-right-radius": "8px",
      "border-bottom-right-radius": "0px",
      "border-bottom-left-radius": "20px",
    })
  })
})

describe("sharedValue / EDGE_PROPS", () => {
  it("is the common value, or null when they differ", () => {
    expect(sharedValue(["1px", "1px"])).toBe("1px")
    expect(sharedValue(["1px", "2px"])).toBeNull()
    expect(sharedValue([])).toBeNull()
  })

  it("lists the 12 per-side and the 4 per-corner properties", () => {
    expect(EDGE_PROPS).toHaveLength(16)
    expect(EDGE_PROPS).toContain("border-bottom-width")
    expect(EDGE_PROPS).toContain("border-bottom-left-radius")
  })
})
