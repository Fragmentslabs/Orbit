import type { Lexicon } from "./lexicon"
import { integerToWords } from "./number-words"
import { ordinalToWords } from "./ordinals"
import { quantityToWords } from "./quantity"
import { yearToWords } from "./years"

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const ISO_DATE = /(?<![\d/.:-])(\d{4})-(\d{2})-(\d{2})(?!\d)/g
const FULL_DATE = /(?<![\d/.:,-])(\d{1,2})([/.-])(\d{1,2})\2(\d{4})(?![\d/])/g
const SHORT_DATE = /(?<![\d/.:,-])(\d{1,2})\/(\d{1,2})(?![\d/]|[.,]\d)/g
const CLOCK = /(?<![\p{L}\d:.,])(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s?([AaPp])(?:[Mm]|\.[Mm]\.))?(?![\p{L}\d:])/gu
const HOUR_MINUTE = /(?<![\p{L}\d:.,])(\d{1,2})[hH](\d{2})(?![\p{L}\d])/gu

const validDay = (day: number, month: number) => month >= 1 && month <= 12 && day >= 1 && day <= DAYS_IN_MONTH[month - 1]
const cardinal = (n: number, lex: Lexicon, feminine = false) => integerToWords(BigInt(n), lex.lang, feminine)

function spokenDate(lex: Lexicon, day: number, month: number, year: number | null): string {
  const monthName = lex.months[month - 1]
  if (lex.lang === "pt") {
    const base = `${day === 1 ? "primeiro" : cardinal(day, lex)} de ${monthName}`
    return year === null ? base : `${base} de ${yearToWords(year, "pt")}`
  }
  const base = `${monthName} ${ordinalToWords(day, "en")}`
  return year === null ? base : `${base}, ${yearToWords(year, "en")}`
}

/** Day and month from two written numbers: pt reads day/month; en reads month/day unless that is impossible. */
function dayAndMonth(lex: Lexicon, first: number, second: number): [number, number] | null {
  const preferred: [number, number] = lex.lang === "pt" ? [first, second] : [second, first]
  const swapped: [number, number] = [preferred[1], preferred[0]]
  if (validDay(preferred[0], preferred[1])) return preferred
  return lex.lang === "en" && validDay(swapped[0], swapped[1]) ? swapped : null
}

function spokenFraction(lex: Lexicon, numerator: number, denominator: number): string | null {
  const entry = lex.fractions[denominator]
  if (!entry || numerator < 1 || numerator >= denominator) return null
  return `${cardinal(numerator, lex)} ${numerator === 1 ? entry[0] : entry[1]}`
}

/**
 * Dates and slash fractions.
 *  - "2026-12-07" (ISO), "07/12/2026", "7-12-2026" and "7/12": Portuguese reads day/month,
 *    English month/day (falling back to day/month when the first number is above 12).
 *  - A short "a/b" with a < b <= 10 is a fraction ("1/2" -> "um meio"), never a date; "24/7" is
 *    "twenty-four seven"; any other impossible date reads as "a sobre b".
 */
export function applyDates(text: string, lex: Lexicon): string {
  return text
    .replace(ISO_DATE, (match, y: string, m: string, d: string) =>
      validDay(Number(d), Number(m)) ? spokenDate(lex, Number(d), Number(m), Number(y)) : match,
    )
    .replace(FULL_DATE, (match, a: string, _sep: string, b: string, y: string) => {
      const pair = dayAndMonth(lex, Number(a), Number(b))
      return pair ? spokenDate(lex, pair[0], pair[1], Number(y)) : match
    })
    .replace(SHORT_DATE, (_match, a: string, b: string) => {
      const [first, second] = [Number(a), Number(b)]
      if (first === 24 && second === 7) return lex.lang === "pt" ? "vinte e quatro por sete" : "twenty-four seven"
      const fraction = spokenFraction(lex, first, second)
      if (fraction) return fraction
      const pair = dayAndMonth(lex, first, second)
      if (pair) return spokenDate(lex, pair[0], pair[1], null)
      return `${cardinal(first, lex)} ${lex.words.over} ${cardinal(second, lex)}`
    })
}

const count = (lex: Lexicon, value: number, key: string) =>
  quantityToWords({ integer: String(value), fraction: null }, lex.units[key], lex.lang)

/** "um minuto e trinta segundos": the non-zero parts of an h:m:s duration. */
function durationWords(lex: Lexicon, hour: number, minute: number, second: number): string {
  const parts = [
    hour > 0 ? count(lex, hour, "h") : "",
    minute > 0 ? count(lex, minute, "min") : "",
    second > 0 ? count(lex, second, "s") : "",
  ].filter(Boolean)
  if (parts.length === 0) return count(lex, 0, "s")
  if (parts.length === 1) return parts[0]
  return `${parts.slice(0, -1).join(", ")} ${lex.words.and} ${parts[parts.length - 1]}`
}

function clockPt(lex: Lexicon, hour: number, minute: number): string {
  if (minute === 0 && hour === 0) return lex.words.midnight
  if (minute === 0 && hour === 12) return lex.words.noon
  const hours = count(lex, hour, "h")
  return minute === 0 ? hours : `${hours} e ${count(lex, minute, "min")}`
}

function clockEn(lex: Lexicon, hour: number, minute: number, meridiem: string | null): string {
  const suffix = meridiem ? ` ${meridiem === "a" ? lex.words.am : lex.words.pm}` : ""
  const h = cardinal(hour, lex)
  if (minute > 0) return `${h} ${minute < 10 ? `${lex.words.oh} ` : ""}${cardinal(minute, lex)}${suffix}`
  if (meridiem) return `${h}${suffix}`
  if (hour === 0) return lex.words.midnight
  if (hour === 12) return lex.words.noon
  return hour >= 13 ? `${h} ${lex.words.hundred}` : `${h} ${lex.words.oclock}`
}

function spokenClock(lex: Lexicon, hour: number, minute: number, second: number | null, meridiem: string | null): string {
  if (second !== null) return durationWords(lex, hour, minute, second)
  const marker = meridiem?.toLowerCase() ?? null
  if (lex.lang === "en") return clockEn(lex, hour, minute, marker)
  // Portuguese has no AM/PM habit: convert to the 24-hour reading.
  const hour24 = marker === "p" && hour < 12 ? hour + 12 : marker === "a" && hour === 12 ? 0 : hour
  return clockPt(lex, hour24, minute)
}

/**
 * Clock times. "14:30" -> "quatorze horas e trinta minutos" (en: "fourteen thirty"), "9h30" ->
 * "nove horas e trinta minutos", "14:00" -> "quatorze horas", "12:00" -> "meio-dia", "2:30 PM" ->
 * "two thirty p m", and h:m:s as a duration ("00:01:30" -> "um minuto e trinta segundos").
 */
export function applyTimes(text: string, lex: Lexicon): string {
  return text
    .replace(CLOCK, (match, h: string, m: string, s: string | undefined, meridiem: string | undefined) => {
      const [hour, minute] = [Number(h), Number(m)]
      const limit = meridiem ? 12 : s === undefined ? 23 : 99
      if (minute > 59 || hour > limit || (meridiem && hour < 1) || (s !== undefined && Number(s) > 59)) return match
      return spokenClock(lex, hour, minute, s === undefined ? null : Number(s), meridiem ?? null)
    })
    .replace(HOUR_MINUTE, (match, h: string, m: string) =>
      Number(h) > 23 || Number(m) > 59 ? match : spokenClock(lex, Number(h), Number(m), null, null),
    )
}
