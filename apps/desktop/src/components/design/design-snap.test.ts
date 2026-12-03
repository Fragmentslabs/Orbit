import { describe, expect, it } from "vitest"
import { snapMove, snapResize } from "./design-snap"

const other = { x: 500, y: 0, w: 300, h: 200 }

describe("snapMove", () => {
  it("snaps the left edge to the edge of another frame and reports the guide", () => {
    const out = snapMove({ x: 497, y: 300, w: 100, h: 100 }, [other], { threshold: 6 })
    expect(out.x).toBe(500)
    expect(out.guides.some((g) => g.axis === "x" && g.at === 500)).toBe(true)
  })

  it("leaves the frame alone when nothing is within the threshold", () => {
    const out = snapMove({ x: 100, y: 300, w: 100, h: 100 }, [other], { threshold: 6 })
    expect(out).toMatchObject({ x: 100, y: 300, guides: [] })
  })

  it("snaps to the grid when there is one", () => {
    const out = snapMove({ x: 103, y: 38, w: 100, h: 100 }, [], { threshold: 6, grid: 20 })
    expect(out).toMatchObject({ x: 100, y: 40 })
  })

  it("aligns centers", () => {
    const out = snapMove({ x: 0, y: 396, w: 100, h: 100 }, [{ x: 0, y: 200, w: 100, h: 300 }], { threshold: 6 })
    expect(out.y).toBe(400)
  })
})

describe("snapResize", () => {
  it("only moves the dragged edges", () => {
    const out = snapResize({ x: 100, y: 100, w: 397, h: 100 }, "e", [other], { threshold: 6 })
    expect(out.box).toEqual({ x: 100, y: 100, w: 400, h: 100 })
  })

  it("keeps the far edge fixed when dragging the west handle", () => {
    const out = snapResize({ x: 497, y: 0, w: 303, h: 100 }, "w", [other], { threshold: 6 })
    expect(out.box.x + out.box.w).toBe(800)
    expect(out.box.x).toBe(500)
  })
})

describe("spacing snap", () => {
  const a = { x: 0, y: 0, w: 100, h: 100 }
  const b = { x: 200, y: 0, w: 100, h: 100 } // 100px after a

  it("snaps a third frame to the same gap and reports the measure", () => {
    const out = snapMove({ x: 396, y: 0, w: 100, h: 100 }, [a, b], { threshold: 8 })
    expect(out.x).toBe(400)
    expect(out.guides.some((g) => g.gap === 100)).toBe(true)
  })

  it("works vertically too", () => {
    const top = { x: 0, y: 0, w: 100, h: 100 }
    const mid = { x: 0, y: 150, w: 100, h: 100 } // 50 apart
    const out = snapMove({ x: 0, y: 297, w: 100, h: 100 }, [top, mid], { threshold: 8 })
    expect(out.y).toBe(300)
  })

  it("does nothing when frames do not line up on the other axis", () => {
    const out = snapMove({ x: 396, y: 900, w: 100, h: 100 }, [a, b], { threshold: 8 })
    expect(out.guides.some((g) => g.gap !== undefined)).toBe(false)
  })

  it("snaps a resized edge to the same gap", () => {
    const out = snapResize({ x: 400, y: 0, w: 100, h: 100 }, "w", [a, b], { threshold: 8 })
    expect(out.box.x).toBe(400)
  })
})
