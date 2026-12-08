import { lexiconEn } from "./lexicon-en"
import { lexiconPt } from "./lexicon-pt"
import type { Language } from "./types"

/** How a unit is spoken: singular, plural and (Portuguese) grammatical gender. */
export interface UnitEntry {
  readonly one: string
  readonly many: string
  readonly feminine?: boolean
}

/** A currency and its minor unit (cents). */
export interface CurrencyEntry {
  readonly one: string
  readonly many: string
  readonly centOne: string
  readonly centMany: string
  readonly feminine?: boolean
}

/** A written scale after an amount ("mil", "milhões", "k", "bn"). `big` = million or more. */
export interface ScaleEntry {
  /** The scale word for amounts other than one. */
  readonly spoken: string
  /** The scale word for exactly one ("um milhão"); defaults to `spoken`. */
  readonly one?: string
  readonly big: boolean
}

/** An abbreviation spoken in full. `endsSentence` keeps a final "." when the sentence ends there. */
export interface AbbreviationEntry {
  readonly literal: string
  readonly spoken: string
  readonly endsSentence?: boolean
  /** Only when a digit follows ("No. 5"). */
  readonly beforeDigit?: boolean
}

/** Everything language-specific the rules need. Adding a unit or symbol is one line in a table. */
export interface Lexicon {
  readonly lang: Language
  readonly words: {
    readonly and: string
    readonly or: string
    readonly percent: string
    readonly by: string
    readonly to: string
    readonly times: string
    readonly timeOne: string
    readonly version: string
    readonly dot: string
    readonly plus: string
    readonly orMore: string
    readonly hash: string
    readonly hashtag: string
    readonly at: string
    readonly slash: string
    readonly approx: string
    readonly over: string
    readonly noon: string
    readonly midnight: string
    readonly oclock: string
    readonly oh: string
    readonly hundred: string
    readonly am: string
    readonly pm: string
    readonly minus: string
  }
  readonly hints: {
    readonly email: string
    readonly hash: string
    readonly id: string
    readonly link: string
    readonly path: string
  }
  readonly months: readonly string[]
  readonly units: Readonly<Record<string, UnitEntry>>
  readonly currencies: Readonly<Record<string, CurrencyEntry>>
  readonly moneyScales: Readonly<Record<string, ScaleEntry>>
  /** Context-free symbol replacements; longest symbols are matched first. */
  readonly symbols: ReadonlyArray<readonly [string, string]>
  /** Slash pairs with a fixed reading ("e/ou"). */
  readonly slashPairs: ReadonlyArray<readonly [string, string]>
  readonly abbreviations: readonly AbbreviationEntry[]
  /** Feminine nouns: a number right before one of them takes "uma"/"duas" (Portuguese only). */
  readonly feminineNouns: readonly string[]
  /** Fractions by denominator: [singular, plural]. */
  readonly fractions: Readonly<Record<number, readonly [string, string]>>
}

const LEXICONS: Record<Language, Lexicon> = { pt: lexiconPt, en: lexiconEn }

export function getLexicon(language: Language): Lexicon {
  return LEXICONS[language]
}
