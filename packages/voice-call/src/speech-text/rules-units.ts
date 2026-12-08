import type { Lexicon } from "./lexicon"
import { isExactlyOne, literalToWords, parseNumericLiteral } from "./numeric-literal"
import { quantityToWords } from "./quantity"
import { alternation } from "./regex-utils"

const NUMBER = String.raw`\d+(?:[.,]\d+)*`
const DIMENSION = new RegExp(
  String.raw`(?<![\p{L}\d_.,])(\d+(?:[.,]\d+)?(?:\s?[x×]\s?\d+(?:[.,]\d+)?)+)(?![\p{L}\d_]|[.,]\d)`,
  "gu",
)
const MULTIPLIER = /(?<![\p{L}\d_.,])(\d+(?:[.,]\d+)?)[x×](?![\p{L}\d_]|[.,]?\d)/gu

/**
 * Sizes and multipliers. "1920x1080" -> "mil novecentos e vinte por mil e oitenta" (any number of
 * "x"/"×" parts), "2x" -> "duas vezes", "1x" -> "uma vez", "10x" -> "dez vezes".
 */
export function applyDimensions(text: string, lex: Lexicon): string {
  return text
    .replace(DIMENSION, (match, chain: string) => {
      const parts = chain.split(/\s?[x×]\s?/).map((part) => parseNumericLiteral(part, lex.lang))
      if (parts.some((part) => part === null)) return match
      return parts.map((part) => literalToWords(part!, lex.lang)).join(` ${lex.words.by} `)
    })
    .replace(MULTIPLIER, (match, raw: string) => {
      const literal = parseNumericLiteral(raw, lex.lang)
      if (!literal) return match
      const word = isExactlyOne(literal) ? lex.words.timeOne : lex.words.times
      return `${literalToWords(literal, lex.lang, { feminine: lex.lang === "pt" })} ${word}`
    })
}

/**
 * Number + unit: "2 km" -> "dois quilômetros", "1 h" -> "uma hora", "25°C" -> "vinte e cinco graus
 * Celsius", "5-10 min" -> "cinco a dez minutos", "10 km/dia" -> "dez quilômetros por dia".
 * Units match only right after a number and before a non-letter, so "5 m" is meters but the "m"
 * in "5 meses" is untouched. A "1990s" decade is not 1990 seconds.
 */
export function applyUnits(text: string, lex: Lexicon): string {
  const units = alternation(Object.keys(lex.units))
  const pattern = new RegExp(
    String.raw`(?<![\p{L}\d_.,])(?:(\d+(?:[.,]\d+)?)[-–](?=\d))?([-−])?(${NUMBER})\s?(${units})(?:(/)(?=\p{L})|(?![\p{L}\d_]))`,
    "gu",
  )
  return text.replace(pattern, (match, start: string | undefined, sign: string | undefined, raw: string, unit: string, slash: string | undefined) => {
    // "1990s" is a decade, not 1990 seconds.
    if (unit === "s" && /^(?:1[1-9]|20)\d\d$/.test(raw)) return match
    const literal = parseNumericLiteral(raw, lex.lang)
    const first = start === undefined ? null : parseNumericLiteral(start, lex.lang)
    if (!literal || (start !== undefined && !first)) return match
    const entry = lex.units[unit]
    const head = first ? `${literalToWords(first, lex.lang, { feminine: entry.feminine })} ${lex.words.to} ` : ""
    const tail = slash ? ` ${lex.lang === "pt" ? "por" : "per"} ` : ""
    // A range takes the plural unit ("cinco a dez minutos").
    const body = first ? `${literalToWords(literal, lex.lang, { feminine: entry.feminine, negative: Boolean(sign) })} ${entry.many}` : quantityToWords(literal, entry, lex.lang, Boolean(sign))
    return `${head}${body}${tail}`
  })
}
