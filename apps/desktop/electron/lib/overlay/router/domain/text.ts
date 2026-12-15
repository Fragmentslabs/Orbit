/** Lowercase, no diacritics, no punctuation, single spaces. Keeps letters, digits and `%`. */
export function normalize(input: string): string {
  return input
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}%.]/gu, ' ')
    .replace(/\.(?=\s|$)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function tokens(normalized: string): string[] {
  return normalized.split(' ').filter(Boolean)
}

/** Levenshtein similarity in 0..1. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1
  if (!a.length || !b.length) return 0
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = row
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length)
}

const UNITS: Record<string, number> = {
  zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9,
  dez: 10, onze: 11, doze: 12, treze: 13, catorze: 14, quatorze: 14, quinze: 15, dezesseis: 16, dezessete: 17,
  dezoito: 18, dezenove: 19, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19,
}
const TENS: Record<string, number> = {
  vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
}
const HUNDRED = new Set(['cem', 'hundred'])

/**
 * Replaces spelled-out numbers 0..100 by digits in a normalized string: "oitenta e cinco" -> "85",
 * "twenty five" -> "25". Anything it does not understand is left as it was.
 */
export function numberWordsToDigits(normalized: string): string {
  const words = tokens(normalized)
  const out: string[] = []
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    if (w in TENS) {
      const next = words[i + 1] === 'e' ? words[i + 2] : words[i + 1]
      const skip = words[i + 1] === 'e' ? 2 : 1
      if (next !== undefined && next in UNITS && UNITS[next] >= 1 && UNITS[next] <= 9) {
        out.push(String(TENS[w] + UNITS[next]))
        i += skip
      } else out.push(String(TENS[w]))
    } else if (w in UNITS) out.push(String(UNITS[w]))
    else if (HUNDRED.has(w)) out.push('100')
    else out.push(w)
  }
  return out.join(' ')
}
