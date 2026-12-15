import { clampVolume } from '../domain/volume'
import type { VolumeState } from '../ports/system-actions'

/** What the fixed volume scripts print after acting: "<level>,<muted>". Tolerates a space and any letter case. */
export function parseVolumeReading(output: string): VolumeState {
  const [level, muted] = output.trim().split(',').map((part) => part.trim().toLowerCase())
  const n = Number(level)
  return { level: Number.isFinite(n) ? clampVolume(n) : 0, muted: muted === 'true' }
}
