/**
 * Waiting for the screen to settle after an action. Instead of a fixed pause before the
 * next observation, the tree is re-read until its digest has stayed the same for a quiet
 * window (or a cap is hit). Pure logic: the reader, the clock and the sleeper are injected,
 * so it is tested without timers or a driver.
 */

export interface StabilityOptions {
  /** The tree must stay identical for this long to count as settled */
  quietMs: number
  /**
   * Quiet window used while the digest still equals `before` (nothing visible happened
   * yet). Longer, because "no change" is also what a slow app looks like.
   */
  unchangedQuietMs: number
  /** Hard cap on the whole wait */
  maxMs: number
  /** Pause between two reads (the read itself takes time on top of it) */
  stepMs: number
}

export const DEFAULT_STABILITY: StabilityOptions = { quietMs: 300, unchangedQuietMs: 700, maxMs: 3000, stepMs: 100 }

export interface StabilityDeps {
  /** One cheap read of the tree: its digest (null when the app exposes no tree) */
  read: () => Promise<string | null>
  sleep: (ms: number) => Promise<void>
  now: () => number
}

export interface StabilityResult {
  digest: string | null
  /** The quiet window was reached (false = the cap ended the wait) */
  settled: boolean
  reads: number
  waitedMs: number
}

/**
 * `before` is the digest of the observation the action was aimed at: while the tree still
 * equals it, the longer `unchangedQuietMs` applies. A tree without a digest cannot be
 * compared, so it is reported as settled after one read.
 */
export async function waitForStable(deps: StabilityDeps, before: string | null, options: Partial<StabilityOptions> = {}): Promise<StabilityResult> {
  const opt = { ...DEFAULT_STABILITY, ...options }
  const start = deps.now()
  let digest = await deps.read()
  let reads = 1
  if (digest === null) return { digest, settled: true, reads, waitedMs: deps.now() - start }
  let since = deps.now()
  for (;;) {
    const elapsed = deps.now() - start
    const quiet = deps.now() - since
    const needed = digest === before ? opt.unchangedQuietMs : opt.quietMs
    if (quiet >= needed) return { digest, settled: true, reads, waitedMs: elapsed }
    if (elapsed >= opt.maxMs) return { digest, settled: false, reads, waitedMs: elapsed }
    await deps.sleep(Math.min(opt.stepMs, Math.max(0, opt.maxMs - elapsed)))
    const next = await deps.read()
    reads++
    if (next !== digest) {
      digest = next
      since = deps.now()
    }
  }
}
