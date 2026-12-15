import { binaryCandidates as candidates, resolveBinary, type BinaryLocations } from '../../../lab/binary-locations'

/**
 * Where the `stable-diffusion.cpp` binaries are (see `lab/binary-locations.ts` for the order):
 * `ORBIT_SD_BIN_DIR`, `<resources>/image-engine/`, `<app>/resources/image-engine/<platform>-<arch>/`
 * and `<userData>/image-gen/bin/`.
 */
export type { BinaryLocations }

export type SdBinaryName = 'sd-server' | 'sd-cli'

const FOLDER = 'image-engine'

export function binaryCandidates(name: SdBinaryName, where: BinaryLocations): string[] {
  return candidates(FOLDER, name, where)
}

/** First candidate that exists, or null. */
export function resolveSdBinary(
  name: SdBinaryName,
  where: BinaryLocations,
  exists?: (file: string) => boolean,
): string | null {
  return resolveBinary(FOLDER, name, where, exists)
}
