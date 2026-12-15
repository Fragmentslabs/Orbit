import { describe, expect, it } from 'vitest'
import { decodePng, encodeMaskPng, encodePng, maskFromRaster } from '../adapters/node/png-codec'
import { compositeOver, createRaster, expandCanvas, featherMask, fitWorkingSize, isEmptyMask, resizeRaster, type Mask, type Raster } from './raster'

function solid(width: number, height: number, [r, g, b]: [number, number, number]): Raster {
  const raster = createRaster(width, height)
  for (let i = 0; i < width * height; i++) raster.data.set([r, g, b, 255], i * 4)
  return raster
}

describe('png codec', () => {
  it('round-trips an RGBA picture', () => {
    const raster = solid(5, 3, [10, 200, 30])
    raster.data.set([1, 2, 3, 128], 4)
    const back = decodePng(encodePng(raster))
    expect(back.width).toBe(5)
    expect(back.height).toBe(3)
    expect(Array.from(back.data)).toEqual(Array.from(raster.data))
  })

  it('writes a mask as one channel and reads it back', () => {
    const mask: Mask = { width: 4, height: 2, data: new Uint8Array([0, 255, 0, 255, 255, 0, 255, 0]) }
    const png = encodeMaskPng(mask)
    expect(png[25]).toBe(0) // colour type: grayscale
    expect(Array.from(maskFromRaster(decodePng(png)).data)).toEqual(Array.from(mask.data))
  })

  it('refuses what it cannot read', () => {
    expect(() => decodePng(new Uint8Array([1, 2, 3]))).toThrow(/not a PNG/)
  })
})

describe('raster', () => {
  it('expands the canvas from the edges and marks only the new area', () => {
    const source = solid(2, 2, [255, 0, 0])
    const { canvas, mask } = expandCanvas(source, { top: 0, right: 2, bottom: 1, left: 1 })
    expect(canvas.width).toBe(5)
    expect(canvas.height).toBe(3)
    expect(Array.from(canvas.data.subarray(0, 4))).toEqual([255, 0, 0, 255]) // left pad repeats the edge
    expect(mask.data[1]).toBe(0) // inside the original
    expect(mask.data[0]).toBe(255)
    expect(mask.data[4]).toBe(255)
    expect(mask.data[2 * 5 + 1]).toBe(255) // new row at the bottom
  })

  it('keeps the original outside the mask and the edit inside it', () => {
    const original = solid(2, 1, [0, 0, 0])
    const edited = solid(2, 1, [200, 200, 200])
    const out = compositeOver(original, edited, { width: 2, height: 1, data: new Uint8Array([0, 255]) })
    expect(Array.from(out.data)).toEqual([0, 0, 0, 255, 200, 200, 200, 255])
  })

  it('feathers outward only: marked pixels stay fully replaced', () => {
    const data = new Uint8Array(9 * 9)
    data[4 * 9 + 4] = 255
    const soft = featherMask({ width: 9, height: 9, data }, 2)
    expect(soft.data[4 * 9 + 4]).toBe(255)
    expect(soft.data[4 * 9 + 5]).toBeGreaterThan(0)
    expect(soft.data[0]).toBe(0)
  })

  it('knows an empty mask, resizes and fits a working size', () => {
    expect(isEmptyMask({ width: 1, height: 1, data: new Uint8Array([0]) })).toBe(true)
    const small = resizeRaster(solid(4, 4, [9, 9, 9]), 2, 2)
    expect(small.width).toBe(2)
    expect(Array.from(small.data.subarray(0, 3))).toEqual([9, 9, 9])
    expect(fitWorkingSize(1600, 900, 512, 16)).toEqual({ width: 512, height: 288 })
  })
})
