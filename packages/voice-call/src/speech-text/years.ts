import { integerToWords } from "./number-words"
import { smallToWordsEn } from "./words-en"
import type { Language } from "./types"

/**
 * A year. Portuguese reads it as the plain cardinal ("dois mil e vinte e seis"); English reads
 * 1100..2099 the way people say years ("twenty twenty-six", "nineteen oh five") and any other
 * value as a cardinal.
 */
export function yearToWords(year: number, language: Language): string {
  if (language === "pt" || year < 1100 || year > 2099) return integerToWords(BigInt(year), language)
  if (year >= 2000 && year < 2010) return year === 2000 ? "two thousand" : `two thousand ${smallToWordsEn(year - 2000)}`
  const high = Math.floor(year / 100)
  const low = year % 100
  if (low === 0) return `${smallToWordsEn(high)} hundred`
  return `${smallToWordsEn(high)} ${low < 10 ? "oh " : ""}${smallToWordsEn(low)}`
}
