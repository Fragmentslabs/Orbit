/** Memory the operating system and the app keep for themselves, in GB. */
export const SYSTEM_RESERVE_GB = 4

export type ModelFit = 'comfortable' | 'tight' | 'too-heavy'

/**
 * Does a model that needs `ramGb` fit the machine? A hint for the screen, not a gate: the person
 * can still run a `too-heavy` model and find out for themselves.
 *
 * `usable` is what is left after the system's share; a model that needs more than 60 % of it
 * leaves little for the rest of the app.
 */
export function assessRamFit(ramGb: number, totalMemGb: number): ModelFit {
  const usable = Math.max(0, totalMemGb - SYSTEM_RESERVE_GB)
  if (ramGb > usable) return 'too-heavy'
  if (ramGb > usable * 0.6) return 'tight'
  return 'comfortable'
}
