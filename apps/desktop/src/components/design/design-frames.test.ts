import { describe, expect, it } from "vitest"
import { frameDocument, frameFileName, FRAME_GROUPS, nextFramePosition } from "./design-frames"

describe("design frames", () => {
  it("offers only positive sizes", () => {
    for (const group of FRAME_GROUPS) for (const p of group.presets) expect(p.w > 0 && p.h > 0).toBe(true)
  })

  it("makes a standalone document with the title escaped", () => {
    const html = frameDocument('Hero <b>"x"</b>')
    expect(html).toMatch(/^<!doctype html>/)
    expect(html).toContain("<title>Hero bx/b</title>")
  })

  it("never reuses a file name", () => {
    const first = frameFileName([])
    expect(frameFileName([first.toUpperCase()])).not.toBe(first)
  })

  it("places a frame after the rightmost one, at the top of the first", () => {
    expect(nextFramePosition([])).toEqual({ x: 0, y: 0 })
    expect(nextFramePosition([{ x: 0, y: 20, w: 400 }, { x: 500, y: -10, w: 300 }])).toEqual({ x: 880, y: -10 })
  })
})
