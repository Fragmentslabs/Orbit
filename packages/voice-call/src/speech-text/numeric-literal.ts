import { digitsToWords, spellNumber } from "./number-words"
import type { Language } from "./types"

/** A number as written in text, split into its integer digits and optional fraction digits. */
export interface NumericLiteral {
  readonly integer: string
  readonly fraction: string | null
}

const GROUP_SEPARATOR: Record<Language, string> = { pt: ".", en: "," }

const isGrouped = (parts: readonly string[]): boolean =>
  /^\d{1,3}$/.test(parts[0]) && parts.slice(1).every((part) => part.length === 3)

/**
 * Reads a written number such as "1.250,50", "3,5", "1,250" or "3.14".
 *
 * Ambiguity rules:
 *  - Both separators present: the LAST one is the decimal mark, the other groups thousands
 *    ("1.250,50" and "1,250.50" are both 1250.50), in any language.
 *  - A repeated separator ("1.250.000") is a thousands separator when every group after the first
 *    has exactly 3 digits; otherwise it is not a number (`null`; "1.2.3" is a version).
 *  - A single separator is that language's thousands mark when exactly 3 digits follow and the
 *    integer part has 1-3 digits without a leading zero: pt "1.250" = 1250, en "1,250" = 1250.
 *    In every other case it is a decimal mark: pt "1,5", "3.14", "3.5" and en "1.250", "3,5"
 *    ("0.500" is a decimal in both, since a leading zero cannot start a thousands group).
 */
export function parseNumericLiteral(raw: string, language: Language): NumericLiteral | null {
  const separators = raw.match(/[.,]/g) ?? []
  if (separators.length === 0) return { integer: raw, fraction: null }
  const parts = raw.split(/[.,]/)
  const last = separators[separators.length - 1]
  if (new Set(separators).size === 2) {
    if (separators.slice(0, -1).includes(last)) return null
    const head = parts.slice(0, -1)
    return isGrouped(head) ? { integer: head.join(""), fraction: parts[parts.length - 1] } : null
  }
  if (separators.length > 1) return isGrouped(parts) ? { integer: parts.join(""), fraction: null } : null
  const [integer, fraction] = parts
  if (last === GROUP_SEPARATOR[language] && fraction.length === 3 && /^[1-9]\d{0,2}$/.test(integer)) {
    return { integer: integer + fraction, fraction: null }
  }
  return { integer, fraction }
}

/** Is the value exactly one (so a unit is singular)? "1" and "1,0" count; "1,5" does not. */
export function isExactlyOne(literal: NumericLiteral): boolean {
  return BigInt(literal.integer) === 1n && (literal.fraction === null || /^0*$/.test(literal.fraction))
}

/** Spoken form of a parsed literal. */
export function literalToWords(
  literal: NumericLiteral,
  language: Language,
  options: { negative?: boolean; feminine?: boolean } = {},
): string {
  return spellNumber(literal.integer, literal.fraction, language, options)
}

/** Fallback for dotted strings that are not numbers: each part is read and joined by `dot`. */
export function dottedToWords(raw: string, language: Language, dot: string): string {
  return raw
    .split(/[.,]/)
    .map((part) => (part.length > 1 && part.startsWith("0") ? digitsToWords(part, language) : spellNumber(part, null, language)))
    .join(` ${dot} `)
}
