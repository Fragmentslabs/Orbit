import type { CurrencyEntry, Lexicon, ScaleEntry } from "./lexicon"
import { integerToWords } from "./number-words"
import { isExactlyOne, literalToWords, parseNumericLiteral, type NumericLiteral } from "./numeric-literal"
import { alternation } from "./regex-utils"

const ONE_MILLION = 1_000_000n

function wholeAmount(lex: Lexicon, currency: CurrencyEntry, integer: bigint, negative: boolean): string {
  const words = integerToWords(negative ? -integer : integer, lex.lang, currency.feminine)
  // "um milhão DE reais": a round amount of millions or more takes "de" in Portuguese.
  const of = lex.lang === "pt" && integer >= ONE_MILLION && integer % ONE_MILLION === 0n ? " de" : ""
  return `${words}${of} ${integer === 1n ? currency.one : currency.many}`
}

function spokenMoney(
  lex: Lexicon,
  currency: CurrencyEntry,
  literal: NumericLiteral,
  scale: ScaleEntry | undefined,
  negative: boolean,
): string {
  if (scale) {
    const number = scale.spoken === "mil" && isExactlyOne(literal) ? "" : `${literalToWords(literal, lex.lang, { negative })} `
    const word = isExactlyOne(literal) ? (scale.one ?? scale.spoken) : scale.spoken
    return `${negative && !number ? `${lex.words.minus} ` : number}${word}${lex.lang === "pt" && scale.big ? " de" : ""} ${currency.many}`
  }
  const { integer, fraction } = literal
  const whole = BigInt(integer)
  if (fraction === null || !/[1-9]/.test(fraction)) return wholeAmount(lex, currency, whole, negative)
  if (fraction.length > 2) return `${literalToWords(literal, lex.lang, { negative, feminine: currency.feminine })} ${currency.many}`
  const cents = BigInt(fraction.padEnd(2, "0"))
  const centsText = `${integerToWords(cents, lex.lang)} ${cents === 1n ? currency.centOne : currency.centMany}`
  return whole === 0n ? `${negative ? `${lex.words.minus} ` : ""}${centsText}` : `${wholeAmount(lex, currency, whole, negative)} ${lex.words.and} ${centsText}`
}

/**
 * Money with a symbol in front: "R$ 1.250,50" -> "mil duzentos e cinquenta reais e cinquenta
 * centavos", "R$ 1" -> "um real", "R$ 2 mil", "R$ 3,5 milhões" -> "... milhões de reais",
 * "$5.50" -> "five dollars and fifty cents". More than two decimals are read as a plain decimal.
 */
export function applyCurrency(text: string, lex: Lexicon): string {
  const symbols = alternation(Object.keys(lex.currencies))
  const scales = alternation(Object.keys(lex.moneyScales))
  const pattern = new RegExp(
    String.raw`(?<![\p{L}\d_])([-−])?(${symbols})\s?(\d+(?:[.,]\d+)*)(?:\s?(${scales})(?![\p{L}\d_]))?(?!\d)`,
    "gu",
  )
  return text.replace(pattern, (match, sign: string | undefined, symbol: string, raw: string, scale: string | undefined) => {
    const literal = parseNumericLiteral(raw, lex.lang)
    return literal ? spokenMoney(lex, lex.currencies[symbol], literal, scale ? lex.moneyScales[scale] : undefined, Boolean(sign)) : match
  })
}

/** "15%" -> "quinze por cento", "3,5 %" -> "três vírgula cinco por cento", "10-20%" -> "dez a vinte por cento". */
export function applyPercent(text: string, lex: Lexicon): string {
  const pattern = /(?<![\p{L}\d_])(?:(\d+(?:[.,]\d+)?)[-–](?=\d))?([-−])?(\d+(?:[.,]\d+)*)\s?%/gu
  return text.replace(pattern, (match, start: string | undefined, sign: string | undefined, raw: string) => {
    const literal = parseNumericLiteral(raw, lex.lang)
    const first = start === undefined ? null : parseNumericLiteral(start, lex.lang)
    if (!literal || (start !== undefined && !first)) return match
    const head = first ? `${literalToWords(first, lex.lang)} ${lex.words.to} ` : ""
    return `${head}${literalToWords(literal, lex.lang, { negative: Boolean(sign) })} ${lex.words.percent}`
  })
}
