import { appendDictation } from "@/src/lib/dictation"

/**
 * Pure decisions of the dictation polish in the input: whether to ask for it, whether the
 * polished text may replace the raw one, and whether the undo chip is still valid.
 * No DOM or IPC here, so it is tested on its own.
 */

/** Same floor as main (voice/polish.ts): shorter utterances are not worth a round trip. */
export const MIN_POLISH_WORDS = 6
/** How long the undo chip stays when the user does not touch the input. */
export const POLISH_UNDO_MS = 8000

export interface PolishResult {
  text: string
  polished: boolean
  original: string
}

export function shouldRequestPolish(enabled: boolean, text: string): boolean {
  return enabled && text.trim().split(/\s+/).filter(Boolean).length >= MIN_POLISH_WORDS
}

/** Undo information: the text the swap wrote and the raw text it replaced. */
export interface PolishUndo {
  polished: string
  original: string
}

export type PolishSwap = { kind: "keep" } | { kind: "replace"; next: string; undo: PolishUndo }

/**
 * `applied` is the field value written for the RAW dictation and `base` what was in the
 * field before it. The swap only happens while the field still holds exactly `applied`:
 * anything else (typing, a newer dictation, a send) means the user moved on.
 */
export function decidePolishSwap(input: {
  current: string
  applied: string
  base: string
  result: PolishResult | null
}): PolishSwap {
  const { current, applied, base, result } = input
  if (!result || !result.polished || !result.text.trim()) return { kind: "keep" }
  if (current !== applied) return { kind: "keep" }
  const next = appendDictation(base, result.text)
  if (next === applied) return { kind: "keep" }
  return { kind: "replace", next, undo: { polished: next, original: applied } }
}

/** The chip only makes sense while the field still holds the polished text. */
export function isUndoAvailable(current: string, undo: PolishUndo | null): boolean {
  return undo !== null && current === undo.polished
}
