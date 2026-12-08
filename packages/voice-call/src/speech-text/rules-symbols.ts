import type { Lexicon } from "./lexicon"
import { alternation, escapeRegExp } from "./regex-utils"

/**
 * Abbreviations spoken in full ("Dr." -> "Doutor", "etc." -> "etcétera", "e.g." -> "for
 * example"). An abbreviation flagged `endsSentence` gets its full stop back when a new sentence
 * (or the end of the text) follows, so sentence splitting still works.
 */
export function applyAbbreviations(text: string, lex: Lexicon): string {
  let out = text
  const entries = [...lex.abbreviations].sort((a, b) => b.literal.length - a.literal.length)
  for (const entry of entries) {
    const pattern = new RegExp(
      String.raw`(?<![\p{L}\d.])${escapeRegExp(entry.literal)}${entry.beforeDigit ? String.raw`\s?(?=\d)` : String.raw`(?![\p{L}\d])`}`,
      "gu",
    )
    out = out.replace(pattern, (match, offset: number, whole: string) => {
      const after = whole.slice(offset + match.length)
      const stop = entry.endsSentence && /^(?:\s*$|\s*\n|\s+\p{Lu})/u.test(after) ? "." : ""
      return `${entry.spoken}${stop}${entry.beforeDigit ? " " : ""}`
    })
  }
  return out
}

/** "#12" -> "número doze". Runs before numbers are spelled, while the digit is still a digit. */
export function applyNumberSigns(text: string, lex: Lexicon): string {
  return text.replace(/(?<![\p{L}\d&])#(?=\d)/gu, `${lex.words.hash} `)
}

/**
 * Symbols that survive number handling. Context-free ones come from the lexicon table; the
 * rest depends on neighbours:
 *  - "C++" / "C#" / "F#" are language names ("C mais mais", "C sharp");
 *  - "18+" -> "dezoito ou mais"; "#tag" -> "hashtag tag"; "@user" -> "arroba user";
 *  - "TCP/IP" (upper case both sides) -> "barra"; "e/ou" and "and/or" have fixed readings;
 *    other "a/b" between letters reads "ou"/"or" ("sim/não"); a bare "/" is dropped;
 *  - "~5" -> "aproximadamente"; "%" -> "por cento"; spaced "*" -> "vezes"; dashes become commas.
 */
export function applySymbols(text: string, lex: Lexicon): string {
  const w = lex.words
  let out = text
    .replace(/(?<![\p{L}\d])C\+\+/gu, `C ${w.plus} ${w.plus}`)
    .replace(/(?<![\p{L}\d])([CF])#/gu, "$1 sharp")
    .replace(/(?<=[\p{L}\d])\+(?=\s|$|[.,;:!?)])/gu, ` ${w.orMore}`)
    .replace(/(?<![\p{L}\d&])#(?=\d)/gu, `${w.hash} `)
    .replace(/(?<![\p{L}\d])#(?=\p{L})/gu, `${w.hashtag} `)
    .replace(/@(?=\p{L})/gu, `${w.at} `)
  for (const [literal, spoken] of lex.slashPairs) out = out.replace(new RegExp(`(?<![\\p{L}])${escapeRegExp(literal)}(?![\\p{L}])`, "giu"), spoken)
  out = out
    .replace(/(?<=\p{Lu}{2})\/(?=\p{Lu})/gu, ` ${w.slash} `)
    .replace(/(?<=\p{L})\/(?=\p{L})/gu, ` ${w.or} `)
    .replace(/(?<![\p{L}\d])[~≈](?=\p{L})/gu, `${w.approx} `)
    .replace(/\s\*\s/g, ` ${w.times} `)
  for (const [literal, spoken] of [...lex.symbols].sort((a, b) => b[0].length - a[0].length)) out = out.split(literal).join(` ${spoken} `)
  return out
    .replace(/[+]/g,` ${w.plus} `)
    .replace(/%/g, ` ${w.percent} `)
    .replace(new RegExp(`(?:${alternation(Object.keys(lex.currencies))})`, "g"), " ")
    .replace(/\s*(?:[—–]|--|\s-\s)\s*/g, ", ")
    .replace(/[~*#@/$|<>=+]/g, " ")
}
