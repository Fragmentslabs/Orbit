import { resolveLanguage } from "./language"
import { getLexicon } from "./lexicon"
import { stripMarkup } from "./markup"
import { applyDates, applyTimes } from "./rules-datetime"
import { applyDigitStrings, applyModelNames, applyVersions } from "./rules-ids"
import { applyCurrency, applyPercent } from "./rules-money"
import { applyNumbers, applyOrdinals, applyRanges } from "./rules-numbers"
import { applyAbbreviations, applyNumberSigns, applySymbols } from "./rules-symbols"
import { applyDimensions, applyUnits } from "./rules-units"
import { tidy } from "./tidy"

export { detectLanguage, normalizeLanguage } from "./language"
export { numberToWords } from "./number-words"
export { ordinalToWords } from "./ordinals"
export type { Language } from "./types"

export interface SpeechTextOptions {
  /** Language of the text ("pt", "pt-BR", "en", "en-US"); omitted means guess from the text. */
  readonly language?: string
  /**
   * Say "link" when the text held nothing but a link (default). A stream cut into sentences
   * turns this off: a sentence that is only a reference in the middle of an answer is skipped,
   * not announced.
   */
  readonly linkFallback?: boolean
}

/**
 * Turns agent text into what a voice should say: markup removed, then abbreviations, dates,
 * times, phones, versions, money, percentages, sizes, ordinals, units, ranges, numbers and
 * symbols spelled out, then whitespace and punctuation tidied. Deterministic, dependency free,
 * and idempotent on its own output. The screen keeps showing the original text.
 *
 * A text that held only a link is spoken as "link" instead of nothing.
 */
export function prepareForSpeech(text: string, options: SpeechTextOptions = {}): string {
  const lex = getLexicon(resolveLanguage(options.language, text))
  const pipeline = [
    applyAbbreviations, applyNumberSigns, applyDates, applyTimes, applyDigitStrings, applyVersions, applyCurrency, applyPercent,
    applyDimensions, applyOrdinals, applyUnits, applyRanges, applyModelNames, applyNumbers, applySymbols,
  ]
  const spoken = tidy(pipeline.reduce((current, rule) => rule(current, lex), stripMarkup(text, lex)))
  return spoken || (options.linkFallback !== false && /(?:https?:\/\/|www\.)\S/i.test(text) ? lex.hints.link : "")
}
