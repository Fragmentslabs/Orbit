import { binaryCandidates as candidates, resolveBinary, type BinaryLocations } from '../../../lab/binary-locations'

/**
 * Where `audiocpp_server` is: `ORBIT_AUDIO_BIN_DIR`, `<resources>/audio-engine/`,
 * `<app>/resources/audio-engine/<platform>-<arch>/` (what `npm run audiocpp:build` makes) and
 * `<userData>/voice-gen/bin/`.
 */
export type { BinaryLocations }

const FOLDER = 'audio-engine'
export const AUDIO_SERVER = 'audiocpp_server'

export function audioBinaryCandidates(where: BinaryLocations): string[] {
  return candidates(FOLDER, AUDIO_SERVER, where)
}

export function resolveAudioBinary(where: BinaryLocations, exists?: (file: string) => boolean): string | null {
  return resolveBinary(FOLDER, AUDIO_SERVER, where, exists)
}
