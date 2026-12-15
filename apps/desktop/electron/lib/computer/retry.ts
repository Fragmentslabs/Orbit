import type { PointerMode } from './types'

/**
 * Retry policy for an action whose declared expectation was NOT verified. The steps go
 * from the quietest to the most intrusive, and every one is bounded:
 *
 *   attempt 1  the action as the model asked
 *   attempt 2  re-observe, re-resolve the target in the fresh tree, retry through accessibility
 *   attempt 3  real HID (the user's pointer) — only if the user enabled the global pointer
 *              AND the session's pointer budget still has room
 *
 * It never loops: `maxAttempts` and `hidMovesPerSession` are hard-capped, and it never
 * repeats an action that may already have happened (see `nextRetry`). The final failure is
 * reported with the reason, so the model (and the user) know what was and was not tried.
 */

export interface RetryPolicy {
  /** Total tries including the first one */
  maxAttempts: number
  /** How many times in a session a retry may move the user's real pointer */
  hidMovesPerSession: number
}

export const DEFAULT_RETRY: RetryPolicy = { maxAttempts: 3, hidMovesPerSession: 3 }
/** Hard ceilings: configuration cannot raise the policy beyond these. */
export const MAX_ATTEMPTS_CAP = 4
export const HID_MOVES_CAP = 10

export function boundedPolicy(policy: Partial<RetryPolicy> = {}): RetryPolicy {
  const p = { ...DEFAULT_RETRY, ...policy }
  return {
    maxAttempts: Math.min(Math.max(Math.trunc(p.maxAttempts), 1), MAX_ATTEMPTS_CAP),
    hidMovesPerSession: Math.min(Math.max(Math.trunc(p.hidMovesPerSession), 0), HID_MOVES_CAP),
  }
}

/**
 * Actions that are safe to deliver again when NOTHING visible happened: a press, a context
 * menu, an absolute value, a selection. `type`, `key`, `scroll`, `drag`, double/triple click
 * and open_app are never retried — a repeat would append, scroll twice or toggle back.
 */
export const RETRYABLE_ACTIONS = new Set(['left_click', 'right_click', 'invoke', 'set_value', 'select_text'])
/** Of those, the ones that have a real-pointer form for the last step. */
const HID_ACTIONS = new Set(['left_click', 'right_click'])

export interface RetryContext {
  action: string
  /** Attempts already made (1 after the first try) */
  attempts: number
  /** The app said it did not confirm in time: the action probably ran */
  unconfirmed: boolean
  /** The tree differs from the one the action was aimed at: something happened */
  treeChanged: boolean
  /** Can the target be found again in a fresh observation (find, or an element index with an identity)? */
  reResolvable: boolean
  pointer: PointerMode
  /** Times this session's retries already moved the real pointer */
  hidMovesUsed: number
}

export type RetryDecision =
  | { retry: true; step: 'reresolve-accessibility' | 'hid'; attempt: number }
  | { retry: false; reason: string }

export function nextRetry(policy: RetryPolicy, ctx: RetryContext): RetryDecision {
  if (ctx.attempts >= policy.maxAttempts) return { retry: false, reason: `the attempt budget (${policy.maxAttempts}) is spent` }
  if (!RETRYABLE_ACTIONS.has(ctx.action)) {
    return { retry: false, reason: `"${ctx.action}" is never repeated automatically — it may already have taken effect (typing appends, keys and scrolls stack)` }
  }
  if (ctx.unconfirmed) return { retry: false, reason: 'the app did not confirm the action in time, so it probably ran — repeating could do it twice' }
  if (ctx.treeChanged) return { retry: false, reason: 'the screen did change after the action, so it had some effect — repeating could do it twice' }
  if (ctx.attempts === 1) {
    if (!ctx.reResolvable) return { retry: false, reason: 'the target was given as x/y, which cannot be re-resolved in a fresh tree' }
    return { retry: true, step: 'reresolve-accessibility', attempt: 2 }
  }
  // attempts >= 2: the quiet way already failed twice.
  if (!HID_ACTIONS.has(ctx.action)) return { retry: false, reason: `accessibility failed again and "${ctx.action}" has no pointer form` }
  if (ctx.pointer !== 'global') return { retry: false, reason: 'accessibility failed again; the real pointer is off (Settings → Computer → Global pointer), so it was not used' }
  if (ctx.hidMovesUsed >= policy.hidMovesPerSession) {
    return { retry: false, reason: `accessibility failed again; this session already moved the real pointer ${ctx.hidMovesUsed}× (budget ${policy.hidMovesPerSession})` }
  }
  if (!ctx.reResolvable) return { retry: false, reason: 'the target was given as x/y, which cannot be re-resolved in a fresh tree' }
  return { retry: true, step: 'hid', attempt: ctx.attempts + 1 }
}
