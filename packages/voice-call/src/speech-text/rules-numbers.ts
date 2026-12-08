import type { Lexicon } from "./lexicon"
import { dottedToWords, literalToWords, parseNumericLiteral } from "./numeric-literal"
import { alternation } from "./regex-utils"
import { ordinalToWords } from "./ordinals"
import { yearToWords } from "./years"

// An English plain 4-digit number is a year only after one of these cue words.
const YEAR_CUE = /(?:^|[\s(])(?:in|since|year|by|from|until|till|before|after|during|circa|through)\s+$/i

/** "1º" -> "primeiro", "2ª" -> "segunda", "21º" -> "vigésimo primeiro", "1st"/"2nd"/"3rd"/"4th". */
export function applyOrdinals(text: string, lex: Lexicon): string {
  return text
    .replace(/(?<![\p{L}\d_.,])(\d{1,3})\.?([ºª])(?![\p{L}\d_])/gu, (_m, n: string, mark: string) =>
      ordinalToWords(Number(n), lex.lang, mark === "ª"),
    )
    .replace(/(?<![\p{L}\d_.,])(\d{1,6})(st|nd|rd|th)(?![\p{L}\d_])/giu, (_m, n: string) => ordinalToWords(Number(n), lex.lang))
}

/** "10-20" -> "dez a vinte": a hyphen or en dash directly between two numbers, ascending. */
export function applyRanges(text: string, lex: Lexicon): string {
  return text.replace(
    /(?<![\p{L}\d_.,-])(\d+(?:[.,]\d+)?)(?:[-–]|\s[–—]\s)(\d+(?:[.,]\d+)?)(?![\p{L}\d_]|[.,]\d)/gu,
    (match, a: string, b: string) => {
      const first = parseNumericLiteral(a, lex.lang)
      const second = parseNumericLiteral(b, lex.lang)
      if (!first || !second || Number(`${first.integer}.${first.fraction ?? 0}`) > Number(`${second.integer}.${second.fraction ?? 0}`)) return match
      return `${literalToWords(first, lex.lang)} ${lex.words.to} ${literalToWords(second, lex.lang)}`
    },
  )
}

/**
 * Every remaining standalone number. Digits glued to letters are identifiers and are skipped
 * ("A4", "H2O", "MP3", "i18n", "3D"). A leading "-" is a minus sign only after a space or at the
 * start ("-5" -> "menos cinco"). Before a short list of common feminine nouns (hora, vez, semana,
 * pessoa...) Portuguese says "uma"/"duas"; agreement with any other noun is out of scope. In English a plain 4-digit number from 1100 to 2099 is read as a
 * year ("twenty twenty-six") after a cue word such as "in" or "since"; elsewhere, and always in
 * Portuguese, it is a cardinal ("dois mil e vinte e seis").
 */
export function applyNumbers(text: string, lex: Lexicon): string {
  const feminine = lex.feminineNouns.length > 0 ? new RegExp(String.raw`^\s+(?:${alternation(lex.feminineNouns)})(?![\p{L}\d])`, "iu") : null
  return text.replace(
    /(?<![\p{L}\d_])([-−])?(\d+(?:[.,]\d+)*)(?![\p{L}\d_])/gu,
    (match, sign: string | undefined, raw: string, offset: number, whole: string) => {
      const literal = parseNumericLiteral(raw, lex.lang)
      if (!literal) return `${sign ? `${lex.words.minus} ` : ""}${dottedToWords(raw, lex.lang, lex.words.dot)}`
      const year = Number(raw)
      const cue = YEAR_CUE.test(whole.slice(Math.max(0, offset - 16), offset))
      if (lex.lang === "en" && !sign && /^\d{4}$/.test(raw) && year >= 1100 && year <= 2099 && cue) return yearToWords(year, "en")
      const agrees = feminine?.test(whole.slice(offset + match.length)) ?? false
      return literalToWords(literal, lex.lang, { negative: Boolean(sign), feminine: agrees })
    },
  )
}
