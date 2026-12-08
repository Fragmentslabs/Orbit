import { describe, expect, it } from "vitest"
import { numberToWords, ordinalToWords } from "./index"
import { parseNumericLiteral } from "./numeric-literal"
import { yearToWords } from "./years"

const PT_CARDINALS: Array<[number | bigint, string]> = [
  [0, "zero"], [1, "um"], [2, "dois"], [10, "dez"], [14, "quatorze"], [16, "dezesseis"], [21, "vinte e um"],
  [99, "noventa e nove"], [100, "cem"], [101, "cento e um"], [110, "cento e dez"], [200, "duzentos"], [999, "novecentos e noventa e nove"],
  [1000, "mil"], [1001, "mil e um"], [1100, "mil e cem"], [1101, "mil cento e um"], [1250, "mil duzentos e cinquenta"],
  [2000, "dois mil"], [2026, "dois mil e vinte e seis"], [10000, "dez mil"], [21000, "vinte e um mil"], [100000, "cem mil"],
  [101000, "cento e um mil"], [123456, "cento e vinte e três mil quatrocentos e cinquenta e seis"],
  [1000000, "um milhão"], [2000000, "dois milhões"], [1000100, "um milhão e cem"], [1200000, "um milhão e duzentos mil"],
  [1250000, "um milhão duzentos e cinquenta mil"], [1000001, "um milhão e um"], [3001000, "três milhões e mil"],
  [1000000000, "um bilhão"], [2500000000, "dois bilhões e quinhentos milhões"], [1000000000000, "um trilhão"],
  [1000000000000000, "um quatrilhão"], [-5, "menos cinco"], [-1250, "menos mil duzentos e cinquenta"],
]

const EN_CARDINALS: Array<[number | bigint, string]> = [
  [0, "zero"], [1, "one"], [13, "thirteen"], [21, "twenty-one"], [100, "one hundred"], [101, "one hundred and one"],
  [1000, "one thousand"], [1005, "one thousand and five"], [1250, "one thousand two hundred and fifty"],
  [2026, "two thousand and twenty-six"], [100000, "one hundred thousand"], [1000000, "one million"],
  [1000250, "one million two hundred and fifty"], [2500000000, "two billion five hundred million"], [-7, "minus seven"],
]

describe("numberToWords", () => {
  it.each(PT_CARDINALS)("pt %s", (value, expected) => expect(numberToWords(value, "pt")).toBe(expected))
  it.each(EN_CARDINALS)("en %s", (value, expected) => expect(numberToWords(value, "en")).toBe(expected))

  it("reads decimals with the decimal word of each language", () => {
    expect(numberToWords(3.5, "pt")).toBe("três vírgula cinco")
    expect(numberToWords(3.14, "pt")).toBe("três vírgula quatorze")
    expect(numberToWords(0.05, "pt")).toBe("zero vírgula zero cinco")
    expect(numberToWords(3.5, "en")).toBe("three point five")
    expect(numberToWords(3.14, "en-US")).toBe("three point one four")
    expect(numberToWords(-0.5, "en")).toBe("minus zero point five")
  })

  it("accepts region codes, bigint and defaults to Portuguese", () => {
    expect(numberToWords(21, "pt-BR")).toBe("vinte e um")
    expect(numberToWords(12345678901234567890n, "en")).toContain("quintillion")
    expect(numberToWords(7)).toBe("sete")
  })

  it("falls back to digits beyond the largest scale", () => {
    expect(numberToWords(10n ** 24n, "pt")).toBe("um zero zero zero zero zero zero zero zero zero zero zero zero zero zero zero zero zero zero zero zero zero zero zero zero")
  })
})

describe("ordinalToWords", () => {
  it.each([
    [1, "pt", false, "primeiro"], [1, "pt", true, "primeira"], [2, "pt", true, "segunda"], [10, "pt", false, "décimo"],
    [21, "pt", false, "vigésimo primeiro"], [100, "pt", false, "centésimo"], [345, "pt", false, "trecentésimo quadragésimo quinto"],
    [1, "en", false, "first"], [2, "en", false, "second"], [3, "en", false, "third"], [4, "en", false, "fourth"],
    [12, "en", false, "twelfth"], [20, "en", false, "twentieth"], [21, "en", false, "twenty-first"], [101, "en", false, "one hundred and first"],
  ] as Array<[number, "pt" | "en", boolean, string]>)("%s %s", (n, language, feminine, expected) => {
    expect(ordinalToWords(n, language, feminine)).toBe(expected)
  })
})

describe("yearToWords", () => {
  it.each([
    [2026, "pt", "dois mil e vinte e seis"], [1999, "pt", "mil novecentos e noventa e nove"], [2026, "en", "twenty twenty-six"],
    [1999, "en", "nineteen ninety-nine"], [1905, "en", "nineteen oh five"], [1900, "en", "nineteen hundred"],
    [2000, "en", "two thousand"], [2005, "en", "two thousand five"], [2010, "en", "twenty ten"], [900, "en", "nine hundred"],
  ] as const)("%s %s", (year, language, expected) => expect(yearToWords(year, language)).toBe(expected))
})

describe("parseNumericLiteral (separator ambiguity)", () => {
  it.each([
    ["1.250", "pt", "1250", null], ["1,250", "pt", "1", "250"], ["1,5", "pt", "1", "5"], ["3.14", "pt", "3", "14"],
    ["3.5", "pt", "3", "5"], ["0.500", "pt", "0", "500"], ["1.250,50", "pt", "1250", "50"], ["1.250.000", "pt", "1250000", null],
    ["1,250", "en", "1250", null], ["1.250", "en", "1", "250"], ["3,5", "en", "3", "5"], ["1,250.50", "en", "1250", "50"],
    ["1,250,000", "en", "1250000", null], ["12.345", "pt", "12345", null], ["1234.567", "pt", "1234", "567"], ["42", "pt", "42", null],
  ] as const)("%s in %s", (raw, language, integer, fraction) => {
    expect(parseNumericLiteral(raw, language)).toEqual({ integer, fraction })
  })

  it.each(["1.2.3", "1.25.000", "1,2,3", "1.250,5.5"])("%s is not a number", (raw) => {
    expect(parseNumericLiteral(raw, "pt")).toBeNull()
  })
})
