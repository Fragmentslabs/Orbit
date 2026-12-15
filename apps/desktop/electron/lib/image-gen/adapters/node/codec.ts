import type { ImageCodecPort } from '../../ports/codec'
import { decodePng, encodeMaskPng, encodePng, maskFromRaster } from './png-codec'

/** `ImageCodecPort` over the zlib-only PNG code: no native modules, so it runs everywhere. */
export const nodeCodec: ImageCodecPort = {
  decode: decodePng,
  encode: encodePng,
  encodeMask: encodeMaskPng,
  decodeMask: (png) => maskFromRaster(decodePng(png)),
}
