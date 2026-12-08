import type { UnitEntry } from "./lexicon"
import { isExactlyOne, literalToWords, type NumericLiteral } from "./numeric-literal"
import type { Language } from "./types"

/**
 * "2 km" -> "dois quilômetros", "1 h" -> "uma hora". The unit is singular only when the value is
 * exactly one (zero and fractions take the plural: "zero quilômetros", "1,5 km" -> plural).
 */
export function quantityToWords(
  literal: NumericLiteral,
  unit: UnitEntry,
  language: Language,
  negative = false,
): string {
  const number = literalToWords(literal, language, { negative, feminine: unit.feminine })
  return `${number} ${isExactlyOne(literal) ? unit.one : unit.many}`
}
