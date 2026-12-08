import type { Lexicon } from "./lexicon"
import { digitsToWords } from "./number-words"
import { dottedToWords } from "./numeric-literal"
import { alternation } from "./regex-utils"

const PHONE_LIKE: readonly RegExp[] = [
  // International / national with area code: +55 (11) 99999-9999, 11 99999-9999
  /(?<![\p{L}\d_])(?:\+\d{1,3}[\s-]?)?(?:\(\d{2,3}\)[\s-]?|\d{2,3}[\s-])\d{4,5}-\d{4}(?!\d)/gu,
  // Mobile without area code: 99999-9999. Postal code: 01310-100.
  /(?<![\p{L}\d_.,/-])\d{5}-\d{4}(?![\d-])/gu,
  /(?<![\p{L}\d_.,/-])\d{5}-\d{3}(?![\d-])/gu,
  // US style: (555) 123-4567, 555-123-4567
  /(?<![\p{L}\d_])\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\d)/gu,
  // Brazilian CPF and CNPJ.
  /(?<![\p{L}\d_.,/-])\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)/gu,
  /(?<![\p{L}\d_.,/-])\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}(?!\d)/gu,
]

/** Reads a run of digits group by group ("+55 11" -> "mais cinco cinco, um um"). */
function spellGroups(raw: string, lex: Lexicon): string {
  const tokens = raw.match(/\+|\d+/g) ?? []
  const spoken: string[] = []
  tokens.forEach((token, index) => {
    if (token === "+") spoken.push(lex.words.plus)
    else if (index > 0 && tokens[index - 1] === "+") spoken[spoken.length - 1] += ` ${digitsToWords(token, lex.lang)}`
    else spoken.push(digitsToWords(token, lex.lang))
  })
  return spoken.join(", ")
}

/**
 * Phone numbers, postal codes, CPF/CNPJ and plain digit runs of 9 or more digits are read digit
 * by digit, group by group ("99999-9999" -> "nove nove nove nove nove, nove nove nove nove"), as
 * a cardinal of that size would be meaningless.
 */
export function applyDigitStrings(text: string, lex: Lexicon): string {
  let out = text
  for (const pattern of PHONE_LIKE) out = out.replace(pattern, (match) => spellGroups(match, lex))
  return out.replace(/(?<![\p{L}\d_.,])\d{9,}(?![\p{L}\d_]|[.,]\d)/gu, (match) =>
    (match.match(/\d{1,3}/g) ?? []).map((group) => digitsToWords(group, lex.lang)).join(", "),
  )
}

const isThousandsGrouping = (raw: string) => /^\d{1,3}(?:\.\d{3})+$/.test(raw)

/**
 * Version numbers. "v1.2.3" -> "versão um ponto dois ponto três", "versão 2.0" keeps its word,
 * and a bare dotted sequence of three or more numbers ("1.2.3", "192.168.0.1") is read the same
 * way — except a valid Portuguese thousands grouping ("1.250.000"), which stays a number.
 */
export function applyVersions(text: string, lex: Lexicon): string {
  const words = alternation(["versão", "versao", "version", "Versão", "Version", "release", "Release"])
  const dotted = (raw: string) => dottedToWords(raw, lex.lang, lex.words.dot)
  return text
    .replace(/(?<![\p{L}\d_])[vV](\d+(?:\.\d+)*)(?![\p{L}\d_]|\.\d)/gu, (_m, raw: string) => `${lex.words.version} ${dotted(raw)}`)
    .replace(new RegExp(String.raw`(?<![\p{L}\d_])(${words})\s(\d+(?:\.\d+)+)(?![\p{L}\d_]|\.\d)`, "gu"), (_m, word: string, raw: string) => `${word} ${dotted(raw)}`)
    .replace(/(?<![\p{L}\d_.,])\d+(?:\.\d+){2,}(?![\p{L}\d_]|\.\d)/gu, (raw) =>
      lex.lang === "pt" && isThousandsGrouping(raw) ? raw : dotted(raw),
    )
}

/**
 * Digits inside names. "GPT-5" and "COVID-19" (letters, hyphen, a standalone number) read the
 * number: "GPT cinco". Digits glued to letters ("A4", "MP3", "H2O", "i18n", "3D", "4o") are part
 * of the identifier and stay untouched (see `applyNumbers`, which skips them).
 */
export function applyModelNames(text: string): string {
  return text.replace(/(?<=\p{L})-(?=\d+(?:[.,]\d+)*(?![\p{L}\d_]))/gu, " ")
}
