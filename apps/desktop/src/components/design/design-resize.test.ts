import { describe, expect, it } from "vitest"
import { resizeBox } from "./design-resize"

const plain = { proportional: false, center: false }
const o = { w: 200, h: 100 }

describe("resizeBox", () => {
  it("an edge only changes its own dimension", () => {
    expect(resizeBox(o, "e", 50, 30, plain)).toEqual({ w: 250, h: 100 })
    expect(resizeBox(o, "n", 50, -20, plain)).toEqual({ w: 200, h: 120 })
    expect(resizeBox(o, "w", -40, 0, plain)).toEqual({ w: 240, h: 100 })
  })

  it("keeps the proportion from an edge and from a corner", () => {
    expect(resizeBox(o, "e", 100, 0, { ...plain, proportional: true })).toEqual({ w: 300, h: 150 })
    expect(resizeBox(o, "s", 0, 50, { ...plain, proportional: true })).toEqual({ w: 300, h: 150 })
    expect(resizeBox(o, "se", 100, 10, { ...plain, proportional: true })).toEqual({ w: 300, h: 150 })
  })

  it("grows on both sides around the centre", () => {
    expect(resizeBox(o, "e", 30, 0, { ...plain, center: true })).toEqual({ w: 260, h: 100 })
    expect(resizeBox(o, "nw", -10, -10, { ...plain, center: true })).toEqual({ w: 220, h: 120 })
  })

  it("combines both", () => {
    expect(resizeBox(o, "e", 50, 0, { proportional: true, center: true })).toEqual({ w: 300, h: 150 })
  })
})
