import { describe, expect, it } from 'vitest'
import { anchorAfterDrag, movedAnchor, placeWindow, settleAnchor, validAnchor } from './geometry'

const area = { x: 0, y: 25, width: 1440, height: 875 }
const base = { area, marginSide: 8, preset: 'center' as const }

describe('placeWindow', () => {
  it('centers on the bottom edge by preset', () => {
    expect(placeWindow({ ...base, width: 660, height: 100, anchor: null })).toEqual({ x: 390, y: 800, width: 660, height: 100 })
    expect(placeWindow({ ...base, preset: 'left', width: 660, height: 100, anchor: null }).x).toBe(8)
    expect(placeWindow({ ...base, preset: 'right', width: 660, height: 100, anchor: null }).x).toBe(1440 - 660 - 8)
  })

  it('folds the bar into the same corner as the card (left, center, right)', () => {
    expect(placeWindow({ ...base, preset: 'left', width: 64, height: 64, anchor: null }).x).toBe(8)
    expect(placeWindow({ ...base, preset: 'right', width: 64, height: 64, anchor: null }).x).toBe(1440 - 64 - 8)
    expect(placeWindow({ ...base, width: 64, height: 64, anchor: null }).x).toBe((1440 - 64) / 2)
  })

  it('keeps the bottom edge anchored while the height changes', () => {
    const anchor = { x: 200, bottom: 500 }
    expect(placeWindow({ ...base, width: 660, height: 100, anchor }).y).toBe(400)
    expect(placeWindow({ ...base, width: 660, height: 300, anchor }).y).toBe(200)
  })

  it('clamps inside the work area when expanding near an edge', () => {
    const right = placeWindow({ ...base, width: 660, height: 100, anchor: { x: 1400, bottom: 600 } })
    expect(right.x).toBe(1440 - 660)
    const top = placeWindow({ ...base, width: 660, height: 500, anchor: { x: 100, bottom: 100 } })
    expect(top.y).toBe(25)
  })
})

describe('movedAnchor / validAnchor', () => {
  it('moves by the drag delta', () => {
    expect(movedAnchor({ x: 100, y: 400, width: 660, height: 100 }, 30, -20)).toEqual({ x: 130, bottom: 480 })
  })

  it('drops an anchor that is off every screen or malformed', () => {
    expect(validAnchor({ x: 100, bottom: 500 }, [area])).toEqual({ x: 100, bottom: 500 })
    expect(validAnchor({ x: 5000, bottom: 500 }, [area])).toBeNull()
    expect(validAnchor({ x: 'a', bottom: 1 }, [area])).toBeNull()
    expect(validAnchor(null, [area])).toBeNull()
  })
})

describe('anchorAfterDrag', () => {
  it('keeps the bar where it was dropped when it was already collapsed', () => {
    expect(anchorAfterDrag({ x: 300, y: 800, width: 64, height: 64 }, area, 64)).toEqual({ x: 300, bottom: 864 })
  })

  it('folds a card dragged to the right corner to the right edge, not the middle', () => {
    // Card dragged to the right edge: x = 1440 - 660 is where clamping leaves it.
    expect(anchorAfterDrag({ x: 780, y: 500, width: 660, height: 100 }, area, 64)).toEqual({ x: 1440 - 64, bottom: 600 })
  })

  it('folds a card dragged to the left half to its left edge', () => {
    expect(anchorAfterDrag({ x: 40, y: 500, width: 660, height: 100 }, area, 64)).toEqual({ x: 40, bottom: 600 })
  })
})

describe('settleAnchor', () => {
  it('migrates an old anchor saved from a right-edge card to the right corner', () => {
    expect(settleAnchor({ x: 780, bottom: 900 }, [area], 660, 64)).toEqual({ x: 1440 - 64, bottom: 900 })
  })

  it('leaves a left or middle anchor untouched', () => {
    expect(settleAnchor({ x: 100, bottom: 900 }, [area], 660, 64)).toEqual({ x: 100, bottom: 900 })
    expect(settleAnchor({ x: 1440 - 64, bottom: 900 }, [area], 660, 64)).toEqual({ x: 1440 - 64, bottom: 900 })
    expect(settleAnchor(null, [area], 660, 64)).toBeNull()
  })
})
