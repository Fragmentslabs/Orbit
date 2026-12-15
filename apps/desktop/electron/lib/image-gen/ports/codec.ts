import type { Mask, Raster } from '../domain/raster'

/** Turns picture bytes into pixels and back. The edit use cases need it; no runtime does. */
export interface ImageCodecPort {
  /** Any PNG the engine or the renderer makes. Rejects with `invalid-request` when it cannot read it. */
  decode(png: Uint8Array): Raster
  encode(raster: Raster): Uint8Array
  /** One channel, as the runtimes expect a mask. */
  encodeMask(mask: Mask): Uint8Array
  /** A mask from a PNG (white = change). */
  decodeMask(png: Uint8Array): Mask
}
