// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest'
import { DESIGN_RUNTIME } from './design-runtime'

type Rect = { left: number; top: number; right: number; bottom: number; width: number; height: number }
type Geometry = {
  flowOfRects: (rects: Rect[]) => { mode: 'x' | 'y' | 'grid'; sign: 1 | -1 }
  slotAt: (kids: unknown[], x: number, y: number) => number
  signatureOf: (el: Element) => string
}

const rect = (left: number, top: number, width: number, height: number): Rect => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
  width,
  height,
})

/** An element-like with a fixed rectangle: jsdom has no layout, the geometry only needs this. */
const box = (r: Rect) => ({ getBoundingClientRect: () => r })

/** `count` cells of `w`x`h` in rows of `perRow`, `gap` apart, in reading order. */
const cells = (count: number, perRow: number, w = 100, h = 60, gap = 16): Rect[] =>
  Array.from({ length: count }, (_, i) => rect((i % perRow) * (w + gap), Math.floor(i / perRow) * (h + gap), w, h))

let geometry: Geometry

beforeAll(() => {
  ;(window as unknown as { __orbitDesignExpose: (g: Geometry) => void }).__orbitDesignExpose = (g) => {
    geometry = g
  }
  new Function(DESIGN_RUNTIME)()
})

describe('design runtime — how siblings are laid out', () => {
  it('reads a single column, a single row and a grid from where the items sit', () => {
    expect(geometry.flowOfRects(cells(4, 1)).mode).toBe('y')
    expect(geometry.flowOfRects(cells(4, 4)).mode).toBe('x')
    expect(geometry.flowOfRects(cells(6, 3)).mode).toBe('grid')
  })

  it('sees wrapping rows as a grid (a one-axis reorder never leaves the first row)', () => {
    // w1 w2 / w3 w4 / w5 — the shape that did nothing when dragged down.
    expect(geometry.flowOfRects(cells(5, 2)).mode).toBe('grid')
  })

  it('knows when the visual order runs against the DOM order (row-reverse, column-reverse)', () => {
    const row = cells(3, 3).reverse()
    expect(geometry.flowOfRects(row)).toEqual({ mode: 'x', sign: -1 })
    const column = cells(3, 1).reverse()
    expect(geometry.flowOfRects(column)).toEqual({ mode: 'y', sign: -1 })
    expect(geometry.flowOfRects(cells(3, 3))).toEqual({ mode: 'x', sign: 1 })
  })

  it('ignores items that take no space (display:none, empty) when reading the flow', () => {
    const list = [...cells(3, 1), rect(0, 0, 0, 0)]
    expect(geometry.flowOfRects(list).mode).toBe('y')
  })

  it('falls back to a column for a lone item', () => {
    expect(geometry.flowOfRects([rect(0, 0, 100, 40)])).toEqual({ mode: 'y', sign: 1 })
    expect(geometry.flowOfRects([])).toEqual({ mode: 'y', sign: 1 })
  })
})

describe('design runtime — where the pointer lands among the children', () => {
  it('in a column: before the first item whose middle it has not passed', () => {
    const kids = cells(3, 1).map(box)
    expect(geometry.slotAt(kids, 50, 5)).toBe(0)
    expect(geometry.slotAt(kids, 50, 100)).toBe(1)
    expect(geometry.slotAt(kids, 50, 500)).toBe(3)
  })

  it('in a grid: by reading order, across rows', () => {
    const kids = cells(6, 3).map(box)
    // Second row, first cell: before the 4th item.
    expect(geometry.slotAt(kids, 20, 100)).toBe(3)
    // Second row, past the middle of the first cell: after it.
    expect(geometry.slotAt(kids, 80, 100)).toBe(4)
    // Below everything: the end.
    expect(geometry.slotAt(kids, 20, 400)).toBe(6)
    // Above the first row: the start.
    expect(geometry.slotAt(kids, 250, -20)).toBe(0)
  })

  it('in a reversed row: "before" is on the far side', () => {
    // DOM order r1 r2 r3, laid out right to left: r1 is the rightmost.
    const kids = cells(3, 3).reverse().map(box)
    expect(geometry.slotAt(kids, 400, 10)).toBe(0)
    expect(geometry.slotAt(kids, 5, 10)).toBe(3)
  })
})

describe('design runtime — the signature of a container', () => {
  it('is the same for containers that share tag and classes, whatever their order', () => {
    const a = document.createElement('div')
    a.className = 'col stack'
    const b = document.createElement('div')
    b.className = 'stack  col'
    const c = document.createElement('section')
    c.className = 'col stack'
    expect(geometry.signatureOf(a)).toBe(geometry.signatureOf(b))
    expect(geometry.signatureOf(a)).not.toBe(geometry.signatureOf(c))
  })

  it('is empty without classes (those fall back to the level rule)', () => {
    expect(geometry.signatureOf(document.createElement('div'))).toBe('')
  })
})
