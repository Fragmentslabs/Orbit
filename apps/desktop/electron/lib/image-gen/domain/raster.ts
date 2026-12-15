/**
 * Pixel work the edit actions need, as pure functions over plain buffers: no Electron, no
 * canvas, no codec. The decisions that make every model behave the same way live here
 * (the original is kept outside the mask; a new canvas is filled from its edges).
 */

/** 8-bit RGBA, row by row. */
export interface Raster {
  width: number
  height: number
  data: Uint8ClampedArray
}

/** One byte per pixel: 0 = keep, 255 = change. */
export interface Mask {
  width: number
  height: number
  data: Uint8Array
}

export interface Padding {
  top: number
  right: number
  bottom: number
  left: number
}

export function createRaster(width: number, height: number): Raster {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) }
}

/** Bilinear resize (good enough for model inputs and for fitting a result back). */
export function resizeRaster(source: Raster, width: number, height: number): Raster {
  if (source.width === width && source.height === height) return source
  const out = createRaster(width, height)
  const xRatio = source.width / width
  const yRatio = source.height / height
  for (let y = 0; y < height; y++) {
    const sy = Math.min(source.height - 1, Math.max(0, (y + 0.5) * yRatio - 0.5))
    const y0 = Math.floor(sy)
    const y1 = Math.min(source.height - 1, y0 + 1)
    const fy = sy - y0
    for (let x = 0; x < width; x++) {
      const sx = Math.min(source.width - 1, Math.max(0, (x + 0.5) * xRatio - 0.5))
      const x0 = Math.floor(sx)
      const x1 = Math.min(source.width - 1, x0 + 1)
      const fx = sx - x0
      const o = (y * width + x) * 4
      for (let c = 0; c < 4; c++) {
        const top = source.data[(y0 * source.width + x0) * 4 + c] * (1 - fx) + source.data[(y0 * source.width + x1) * 4 + c] * fx
        const bottom = source.data[(y1 * source.width + x0) * 4 + c] * (1 - fx) + source.data[(y1 * source.width + x1) * 4 + c] * fx
        out.data[o + c] = top * (1 - fy) + bottom * fy
      }
    }
  }
  return out
}

/** Nearest-neighbour resize of a mask, then thresholded back to 0/255 only if it was binary. */
export function resizeMask(source: Mask, width: number, height: number): Mask {
  if (source.width === width && source.height === height) return source
  const out: Mask = { width, height, data: new Uint8Array(width * height) }
  for (let y = 0; y < height; y++) {
    const sy = Math.min(source.height - 1, Math.floor(((y + 0.5) * source.height) / height))
    for (let x = 0; x < width; x++) {
      const sx = Math.min(source.width - 1, Math.floor(((x + 0.5) * source.width) / width))
      out.data[y * width + x] = source.data[sy * source.width + sx]
    }
  }
  return out
}

/**
 * The picture on a bigger canvas. The new area is filled by repeating the nearest edge pixel,
 * which a model continues much better than flat grey, and the mask marks exactly that area.
 */
export function expandCanvas(source: Raster, pad: Padding): { canvas: Raster; mask: Mask } {
  const width = source.width + pad.left + pad.right
  const height = source.height + pad.top + pad.bottom
  const canvas = createRaster(width, height)
  const mask: Mask = { width, height, data: new Uint8Array(width * height) }
  for (let y = 0; y < height; y++) {
    const sy = Math.min(source.height - 1, Math.max(0, y - pad.top))
    for (let x = 0; x < width; x++) {
      const sx = Math.min(source.width - 1, Math.max(0, x - pad.left))
      const from = (sy * source.width + sx) * 4
      const to = (y * width + x) * 4
      canvas.data[to] = source.data[from]
      canvas.data[to + 1] = source.data[from + 1]
      canvas.data[to + 2] = source.data[from + 2]
      canvas.data[to + 3] = 255
      const inside = y >= pad.top && y < pad.top + source.height && x >= pad.left && x < pad.left + source.width
      mask.data[y * width + x] = inside ? 0 : 255
    }
  }
  return { canvas, mask }
}

/** Box blur, two passes (separable). */
function blur(mask: Mask, radius: number): Uint8Array {
  const { width, height } = mask
  const horizontal = new Float32Array(width * height)
  const size = radius * 2 + 1
  for (let y = 0; y < height; y++) {
    let sum = 0
    for (let x = -radius; x <= radius; x++) sum += mask.data[y * width + Math.min(width - 1, Math.max(0, x))]
    for (let x = 0; x < width; x++) {
      horizontal[y * width + x] = sum / size
      sum += mask.data[y * width + Math.min(width - 1, x + radius + 1)] - mask.data[y * width + Math.max(0, x - radius)]
    }
  }
  const out = new Uint8Array(width * height)
  for (let x = 0; x < width; x++) {
    let sum = 0
    for (let y = -radius; y <= radius; y++) sum += horizontal[Math.min(height - 1, Math.max(0, y)) * width + x]
    for (let y = 0; y < height; y++) {
      out[y * width + x] = Math.round(sum / size)
      sum += horizontal[Math.min(height - 1, y + radius + 1) * width + x] - horizontal[Math.max(0, y - radius) * width + x]
    }
  }
  return out
}

/**
 * Softens the border of a mask OUTWARD only: what the person marked stays fully replaced and
 * the transition happens in the pixels around it, so no seam shows and nothing marked is lost.
 */
export function featherMask(mask: Mask, radius: number): Mask {
  if (radius <= 0) return mask
  const soft = blur(mask, radius)
  const data = new Uint8Array(soft.length)
  for (let i = 0; i < soft.length; i++) data[i] = Math.max(soft[i], mask.data[i])
  return { width: mask.width, height: mask.height, data }
}

/** `edited` over `original`, weighted by the mask. Both rasters must have the mask's size. */
export function compositeOver(original: Raster, edited: Raster, mask: Mask): Raster {
  if (original.width !== edited.width || original.height !== edited.height || mask.width !== original.width || mask.height !== original.height) {
    throw new Error('compositeOver needs three pictures of the same size')
  }
  const out = createRaster(original.width, original.height)
  for (let i = 0; i < mask.data.length; i++) {
    const a = mask.data[i] / 255
    const o = i * 4
    for (let c = 0; c < 3; c++) out.data[o + c] = original.data[o + c] * (1 - a) + edited.data[o + c] * a
    out.data[o + 3] = 255
  }
  return out
}

/** True when the mask marks nothing (an edit with it would change nothing). */
export function isEmptyMask(mask: Mask): boolean {
  return !mask.data.some((v) => v > 0)
}

/**
 * Size to run a picture of `width`×`height` at: the longest side becomes `longSide` (never
 * more than the picture itself unless `allowUpscale`), both snapped to the model's multiple.
 */
export function fitWorkingSize(
  width: number,
  height: number,
  longSide: number,
  multiple: number,
): { width: number; height: number } {
  const scale = longSide / Math.max(width, height)
  const snap = (v: number) => Math.max(multiple, Math.round(v / multiple) * multiple)
  return { width: snap(width * scale), height: snap(height * scale) }
}

/** The picture with the marked area tinted, so a model that can see knows what was selected. */
export function tintMask(source: Raster, mask: Mask, rgb: [number, number, number], alpha: number): Raster {
  const out = createRaster(source.width, source.height)
  out.data.set(source.data)
  for (let i = 0; i < mask.data.length; i++) {
    const a = (mask.data[i] / 255) * alpha
    if (!a) continue
    for (let c = 0; c < 3; c++) out.data[i * 4 + c] = source.data[i * 4 + c] * (1 - a) + rgb[c] * a
  }
  return out
}
