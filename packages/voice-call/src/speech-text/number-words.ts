import { normalizeLanguage } from "./language"
import type { Language } from "./types"
import { integerToWordsEn } from "./words-en"
import { integerToWordsPt } from "./words-pt"

const DIGITS: Record<Language, readonly string[]> = {
  pt: ["zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove"],
  en: ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"],
}
const DECIMAL_WORD: Record<Language, string> = { pt: "vírgula", en: "point" }
const MINUS_WORD: Record<Language, string> = { pt: "menos", en: "minus" }

/** Reads each digit on its own ("0123" -> "zero um dois três"); non-digits are ignored. */
export function digitsToWords(digits: string, language: Language): string {
  return [...digits.replace(/\D/g, "")].map((digit) => DIGITS[language][Number(digit)]).join(" ")
}

/**
 * Cardinal of an integer. Beyond 10^21 (no scale name) it falls back to digit by digit.
 * `feminine` (Portuguese only) makes the final 1/2/hundreds feminine; agreement with a feminine
 * noun elsewhere in the sentence is out of scope.
 */
export function integerToWords(value: bigint, language: Language, feminine = false): string {
  const negative = value < 0n
  const magnitude = negative ? -value : value
  const words = language === "pt" ? integerToWordsPt(magnitude, feminine) : integerToWordsEn(magnitude)
  const spoken = words ?? digitsToWords(magnitude.toString(), language)
  return negative ? `${MINUS_WORD[language]} ${spoken}` : spoken
}

/** Words for the digits after the decimal separator. */
function fractionToWords(fraction: string, language: Language): string {
  // English always reads the digits one by one ("three point one four").
  if (language === "en") return digitsToWords(fraction, "en")
  // Portuguese keeps leading zeros apart and reads a short rest as a number ("zero vírgula zero cinco").
  const zeros = /^0*/.exec(fraction)?.[0] ?? ""
  const rest = fraction.slice(zeros.length)
  const parts: string[] = []
  if (zeros) parts.push(digitsToWords(zeros, "pt"))
  if (rest) parts.push(rest.length <= 2 ? integerToWords(BigInt(rest), "pt") : digitsToWords(rest, "pt"))
  return parts.join(" ")
}

/** Spells an integer part, an optional fraction and a sign. Leading-zero integers ("007") go digit by digit. */
export function spellNumber(
  integer: string,
  fraction: string | null,
  language: Language,
  options: { negative?: boolean; feminine?: boolean } = {},
): string {
  const head =
    integer.length > 1 && integer.startsWith("0")
      ? digitsToWords(integer, language)
      : integerToWords(BigInt(integer), language, options.feminine)
  const words = fraction ? `${head} ${DECIMAL_WORD[language]} ${fractionToWords(fraction, language)}` : head
  return options.negative ? `${MINUS_WORD[language]} ${words}` : words
}

/**
 * Spoken form of a number. Accepts integers, finite decimals and bigints; `language` is a code
 * ("pt", "pt-BR", "en-US", ...) and defaults to Portuguese.
 *
 *   numberToWords(2026, "pt")  -> "dois mil e vinte e seis"
 *   numberToWords(3.5, "en")   -> "three point five"
 */
export function numberToWords(value: number | bigint, language = "pt"): string {
  const lang = normalizeLanguage(language) ?? "pt"
  if (typeof value === "bigint") return integerToWords(value, lang)
  if (!Number.isFinite(value)) return String(value)
  const text = value.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 })
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text)
  if (!match) return text
  return spellNumber(match[2], match[3] ?? null, lang, { negative: match[1] === "-" && /[1-9]/.test(text) })
}
