import { integerToWords } from "./number-words"
import type { Language } from "./types"

const PT_ONES = ["", "primeiro", "segundo", "terceiro", "quarto", "quinto", "sexto", "sétimo", "oitavo", "nono"]
const PT_TENS = ["", "décimo", "vigésimo", "trigésimo", "quadragésimo", "quinquagésimo", "sexagésimo", "septuagésimo", "octogésimo", "nonagésimo"]
const PT_HUNDREDS = ["", "centésimo", "ducentésimo", "trecentésimo", "quadringentésimo", "quingentésimo", "sexcentésimo", "septingentésimo", "octingentésimo", "noningentésimo"]

const EN_IRREGULAR: Record<string, string> = {
  one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth",
}

function ordinalPt(n: number, feminine: boolean): string {
  const words = [PT_HUNDREDS[Math.floor(n / 100)], PT_TENS[Math.floor((n % 100) / 10)], PT_ONES[n % 10]].filter(Boolean)
  return feminine ? words.map((word) => word.replace(/o$/, "a")).join(" ") : words.join(" ")
}

function ordinalEn(n: number): string {
  const cardinal = integerToWords(BigInt(n), "en")
  const cut = Math.max(cardinal.lastIndexOf(" "), cardinal.lastIndexOf("-")) + 1
  const last = cardinal.slice(cut)
  const spoken = EN_IRREGULAR[last] ?? (last.endsWith("y") ? `${last.slice(0, -1)}ieth` : `${last}th`)
  return cardinal.slice(0, cut) + spoken
}

/**
 * Ordinal ("primeiro", "vigésimo primeiro", "twenty-first"). Portuguese covers 1..999 (and the
 * feminine "primeira"); anything outside falls back to the cardinal.
 */
export function ordinalToWords(n: number, language: Language, feminine = false): string {
  if (!Number.isInteger(n) || n < 1) return integerToWords(BigInt(Math.trunc(n)), language)
  if (language === "en") return ordinalEn(n)
  return n <= 999 ? ordinalPt(n, feminine) : integerToWords(BigInt(n), "pt")
}
