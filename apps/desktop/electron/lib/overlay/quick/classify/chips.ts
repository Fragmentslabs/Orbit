/**
 * Which suggestion chips fit a classified selection. Pure and ordered: the first
 * chip is the most likely one. Labels and prompts live in the i18n tables
 * (`overlay.chips.<id>` / `overlay.chipPrompt.<id>`), keyed by {@link ChipId}.
 */

import { MIN_CONFIDENCE, type Classification } from './classify'

export type ChipId = 'translate' | 'explain' | 'improve' | 'search' | 'summarize'

export interface ChipContext {
  /** Focus is in an editable text field of the app behind the panel. */
  inTextInput?: boolean
  /** The selection is long enough that a summary saves reading. */
  length?: number
}

const SUMMARIZE_MIN_CHARS = 280

/** Chips for a selection; with no selection (`classification` null), only what the focused field allows. */
export function suggestChips(classification: Classification | null, context: ChipContext = {}): ChipId[] {
  const chips: ChipId[] = []
  const push = (id: ChipId) => {
    if (!chips.includes(id)) chips.push(id)
  }
  if (classification && classification.confidence >= MIN_CONFIDENCE) {
    switch (classification.kind) {
      case 'foreign':
        push('translate')
        push('explain')
        if ((context.length ?? 0) >= SUMMARIZE_MIN_CHARS) push('summarize')
        break
      case 'word':
        push('translate')
        push('explain')
        push('search')
        break
      case 'phrase':
        push('explain')
        push('improve')
        push('search')
        break
      case 'paragraph':
        if ((context.length ?? 0) >= SUMMARIZE_MIN_CHARS) push('summarize')
        push('explain')
        push('improve')
        break
      case 'code':
        push('explain')
        break
      // expression: answered locally; url / email / number / unknown: nothing fits without guessing.
      default:
        break
    }
    const prose = ['word', 'phrase', 'paragraph', 'foreign'].includes(classification.kind)
    if (context.inTextInput && prose && classification.kind !== 'word') push('improve')
  } else if (!classification && context.inTextInput) {
    push('improve')
  }
  return chips
}

/** Hard cap on the text a chip sends: the prompt carries ONLY this, never the history. */
export const CHIP_TEXT_MAX = 4000

export function clampChipText(text: string): string {
  const clean = text.trim()
  return clean.length > CHIP_TEXT_MAX ? clean.slice(0, CHIP_TEXT_MAX) : clean
}
