/**
 * How long, and whether, to keep the dictation model in memory — decided from the machine
 * instead of from a switch the person has to understand.
 *
 * The trade is RAM for waiting: a loaded model makes the next dictation instant but pins
 * ~1.3 GB (Parakeet) while it lasts. Two facts decide it:
 *   - how much RAM the machine has in total (a stable tier: roomy, tight or low);
 *   - how much is free RIGHT NOW (what the model would really take from other apps).
 *
 * Pure on purpose: `stt.ts` feeds it the numbers and the tests feed it the corner cases.
 */

/** RAM each engine holds with the model loaded (measured in the voice laboratory). */
export const STT_RAM_NEED_GB = { cohere: 0.8, parakeet: 1.3, whisper: 1.0 } as const

/** 16 GB machines report ~15.3 GB, so the cut is 12 (see `hardware.ts`). */
const ROOMY_GB = 12
/** Below this, even the small models weigh on the rest of the app. */
const LOW_GB = 7

const MINUTE = 60_000

export type SttMemoryTier = "roomy" | "tight" | "low" | "pressure" | "keep" | "ondemand"

export interface SttMemoryInput {
  /** Total RAM of the machine, in GB. */
  totalMemGb: number
  /** RAM available right now, in GB; `null` when the system could not say. */
  freeMemGb: number | null
  engine?: string
  /** The person's override; `auto` (or absent) lets the machine decide. */
  mode?: "auto" | "keep" | "ondemand"
}

export interface SttMemoryPolicy {
  tier: SttMemoryTier
  /** Warm the model ahead of the first dictation (and after it was released). */
  preload: boolean
  /** How long without dictation before the loaded model is released (`Infinity`: never). */
  idleReleaseMs: number
}

function needGb(engine?: string): number {
  if (engine === "whisper") return STT_RAM_NEED_GB.whisper
  return engine === "cohere" ? STT_RAM_NEED_GB.cohere : STT_RAM_NEED_GB.parakeet
}

export function sttMemoryPolicy({ totalMemGb, freeMemGb, engine, mode = "auto" }: SttMemoryInput): SttMemoryPolicy {
  const need = needGb(engine)

  // The explicit choice wins over what the machine would pick.
  if (mode === "keep") return { tier: "keep", preload: true, idleReleaseMs: Infinity }
  if (mode === "ondemand") return { tier: "ondemand", preload: false, idleReleaseMs: 90_000 }

  // Little RAM overall: never keep it ahead of time; give it back soon after the dictation.
  if (totalMemGb < LOW_GB) return { tier: "low", preload: false, idleReleaseMs: 90_000 }

  if (totalMemGb >= ROOMY_GB) {
    // Plenty of RAM, but something else may be eating it right now: do not add to the pressure.
    if (freeMemGb !== null && freeMemGb < need * 1.5) return { tier: "pressure", preload: false, idleReleaseMs: 2 * MINUTE }
    return { tier: "roomy", preload: true, idleReleaseMs: 30 * MINUTE }
  }

  // In between (8 GB class): keep it only when there is clear headroom at this moment.
  if (freeMemGb !== null && freeMemGb < need * 2.5) return { tier: "pressure", preload: false, idleReleaseMs: 2 * MINUTE }
  return { tier: "tight", preload: freeMemGb !== null, idleReleaseMs: 5 * MINUTE }
}
