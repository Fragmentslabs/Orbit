import { deflateSync, inflateSync } from 'node:zlib'
import { ImageEngineError } from '../../domain/errors'
import type { Mask, Raster } from '../../domain/raster'

/**
 * PNG read and write with nothing but `zlib`, so pixel work runs (and is tested) in plain
 * Node. It reads what the engine and the renderer produce: 8-bit, not interlaced, any colour
 * type. Anything else is refused with a clear error; the renderer re-encodes what people drop.
 */

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buffer: Buffer): number {
  let c = 0xffffffff
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

function encode(width: number, height: number, colorType: 0 | 6, channels: 1 | 4, pixels: ArrayLike<number>): Uint8Array {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = colorType
  const stride = width * channels
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0 // filter: none
    for (let i = 0; i < stride; i++) raw[y * (stride + 1) + 1 + i] = pixels[y * stride + i]
  }
  return new Uint8Array(
    Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]),
  )
}

export function encodePng(raster: Raster): Uint8Array {
  return encode(raster.width, raster.height, 6, 4, raster.data)
}

/** 1 channel; what `stable-diffusion.cpp` expects of a mask. */
export function encodeMaskPng(mask: Mask): Uint8Array {
  return encode(mask.width, mask.height, 0, 1, mask.data)
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

export function decodePng(png: Uint8Array): Raster {
  const buffer = Buffer.from(png.buffer, png.byteOffset, png.byteLength)
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(SIGNATURE)) {
    throw new ImageEngineError('invalid-request', 'the image is not a PNG')
  }
  let width = 0
  let height = 0
  let depth = 0
  let colorType = 0
  let interlace = 0
  let palette: Buffer | undefined
  let transparency: Buffer | undefined
  const parts: Buffer[] = []
  for (let offset = 8; offset + 8 <= buffer.length; ) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString('ascii', offset + 4, offset + 8)
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      depth = data[8]
      colorType = data[9]
      interlace = data[12]
    } else if (type === 'PLTE') palette = data
    else if (type === 'tRNS') transparency = data
    else if (type === 'IDAT') parts.push(data)
    else if (type === 'IEND') break
    offset += 12 + length
  }
  if (!width || !height) throw new ImageEngineError('invalid-request', 'the PNG has no header')
  if (interlace !== 0) throw new ImageEngineError('invalid-request', 'interlaced PNGs are not supported')
  if (depth !== 8 && depth !== 16) throw new ImageEngineError('invalid-request', `PNGs of ${depth} bits are not supported`)
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType]
  if (!channels) throw new ImageEngineError('invalid-request', `PNG colour type ${colorType} is not supported`)

  const bytesPerPixel = channels * (depth / 8)
  const stride = width * bytesPerPixel
  const raw = inflateSync(Buffer.concat(parts))
  if (raw.length < (stride + 1) * height) throw new ImageEngineError('invalid-request', 'the PNG data is truncated')
  const pixels = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let i = 0; i < stride; i++) {
      const a = i >= bytesPerPixel ? pixels[y * stride + i - bytesPerPixel] : 0
      const b = y > 0 ? pixels[(y - 1) * stride + i] : 0
      const c = y > 0 && i >= bytesPerPixel ? pixels[(y - 1) * stride + i - bytesPerPixel] : 0
      const predictor = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : paeth(a, b, c)
      if (filter > 4) throw new ImageEngineError('invalid-request', 'the PNG has an unknown filter')
      pixels[y * stride + i] = (line[i] + predictor) & 0xff
    }
  }

  const out = new Uint8ClampedArray(width * height * 4)
  const step = depth / 8
  const sample = (pixel: number, channel: number) => pixels[pixel * bytesPerPixel + channel * step]
  for (let p = 0; p < width * height; p++) {
    const o = p * 4
    if (colorType === 3) {
      const index = sample(p, 0)
      if (!palette) throw new ImageEngineError('invalid-request', 'the PNG has no palette')
      out[o] = palette[index * 3]
      out[o + 1] = palette[index * 3 + 1]
      out[o + 2] = palette[index * 3 + 2]
      out[o + 3] = transparency && index < transparency.length ? transparency[index] : 255
    } else if (colorType === 0 || colorType === 4) {
      const gray = sample(p, 0)
      out[o] = out[o + 1] = out[o + 2] = gray
      out[o + 3] = colorType === 4 ? sample(p, 1) : 255
    } else {
      out[o] = sample(p, 0)
      out[o + 1] = sample(p, 1)
      out[o + 2] = sample(p, 2)
      out[o + 3] = colorType === 6 ? sample(p, 3) : 255
    }
  }
  return { width, height, data: out }
}

/** A mask from any PNG: the red channel (white = change), or the alpha when the PNG has transparency only. */
export function maskFromRaster(raster: Raster): Mask {
  const data = new Uint8Array(raster.width * raster.height)
  for (let i = 0; i < data.length; i++) data[i] = raster.data[i * 4]
  return { width: raster.width, height: raster.height, data }
}
