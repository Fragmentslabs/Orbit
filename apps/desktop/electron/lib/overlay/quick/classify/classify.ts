/**
 * Rule-based classifier for the text selected when the overlay opens.
 *
 * Purely lexical and cheap (microseconds): it decides which suggestion chips make
 * sense. The contract is "no guessing": when the signals are weak the kind is
 * `unknown` and no chip is offered. Framework-free.
 */

import { evaluateExpression } from '../math'

export type SelectionKind =
  | 'expression'
  | 'url'
  | 'email'
  | 'code'
  | 'number'
  | 'word'
  | 'phrase'
  | 'paragraph'
  /** Prose in a language other than the person's. */
  | 'foreign'
  | 'unknown'

export type Language = 'pt' | 'en' | 'es' | 'fr' | 'de' | 'it'

export interface Classification {
  kind: SelectionKind
  /** 0..1. Chips are only offered at or above {@link MIN_CONFIDENCE}. */
  confidence: number
  /** Detected language of prose kinds (phrase / paragraph / foreign). */
  language?: Language
}

export const MIN_CONFIDENCE = 0.6

const STOPWORDS: Record<Language, string[]> = {
  en: 'the of and to in is that it for with as was on are this be at by not have from or an they you but what all were when we there can your which their if do will each about how up out them then she many some so these would other into has more her two like him see time could no make than first been its who now people my made over did down only way find use may water long little very after words called just where most know'.split(' '),
  pt: 'o a os as de do da dos das em no na nos nas um uma uns umas que e é para por com não se mais como mas foi ao ele ela eles elas seu sua seus suas ou quando muito já também só pelo pela até isso esse essa este esta são está você nós há tem tinha ser ter foi sobre entre depois sem mesmo aos ainda'.split(' '),
  es: 'el la los las de del en un una unos unas que y es para por con no se más como pero fue al lo su sus o cuando muy ya también solo pero está son usted nosotros hay tiene ser tener sobre entre después sin mismo aún esto ese esta este'.split(' '),
  fr: 'le la les de du des en un une que et est pour par avec ne pas se plus comme mais fut au il elle ils elles son sa ses ou quand très déjà aussi seulement sont vous nous il y a avoir être sur entre après sans même encore ce cette ces dans'.split(' '),
  de: 'der die das den dem des ein eine einen einem einer und ist für mit nicht sich mehr wie aber war zu er sie es wir ihr oder wenn sehr schon auch nur sind haben sein auf von bei nach aus über ohne noch dies dieser diese im'.split(' '),
  it: 'il lo la i gli le di del della dei delle in un una uno che e è per con non si più come ma fu al ha suo sua suoi sue o quando molto già anche solo sono lei noi ci hanno essere avere su tra dopo senza stesso ancora questo questa quello'.split(' '),
}

/** Words that exist in several languages and prove nothing. */
const AMBIGUOUS = new Set(['a', 'e', 'o', 'no', 'es', 'se', 'son', 'la', 'le', 'en', 'de', 'in', 'un', 'una', 'me', 'sa', 'ce', 'die', 'der', 'den', 'ha', 'is', 'by', 'was', 'als', 'am', 'to', 'do', 'me'])

const STOP_INDEX: Record<Language, Set<string>> = Object.fromEntries(
  (Object.keys(STOPWORDS) as Language[]).map((lang) => [lang, new Set(STOPWORDS[lang].filter((w) => !AMBIGUOUS.has(w)))]),
) as Record<Language, Set<string>>

const DIACRITIC_HINTS: Array<[RegExp, Language, number]> = [
  [/[ãõ]/i, 'pt', 2],
  [/ç/i, 'pt', 0.5],
  [/ñ|¿|¡/i, 'es', 2],
  [/ß|ä|ö/i, 'de', 1.5],
  [/[êèàùœ]/i, 'fr', 0.5],
]

export interface LanguageGuess {
  language: Language
  confidence: number
}

/** Language of prose by stopword density. `null` when the text is too short or too close to call. */
export function detectLanguage(text: string): LanguageGuess | null {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? []
  if (words.length < 3) return null
  const scores = new Map<Language, number>()
  for (const lang of Object.keys(STOP_INDEX) as Language[]) {
    let hits = 0
    for (const word of words) if (STOP_INDEX[lang].has(word)) hits++
    scores.set(lang, hits)
  }
  for (const [pattern, lang, weight] of DIACRITIC_HINTS) {
    if (pattern.test(text)) scores.set(lang, (scores.get(lang) ?? 0) + weight)
  }
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1])
  const [best, second] = ranked
  if (best[1] < 2 || best[1] - second[1] < 1) return null
  const density = best[1] / words.length
  const margin = (best[1] - second[1]) / best[1]
  const confidence = Math.min(0.95, 0.35 + density * 1.1 + margin * 0.3)
  return confidence >= MIN_CONFIDENCE ? { language: best[0], confidence } : null
}

const URL_RE = /^(?:https?:\/\/|www\.)[^\s]+$/i
const EMAIL_RE = /^[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}$/i
const CURRENCY_RE = /^(?:[-+]?\s*(?:R\$|US\$|\$|€|£|¥)\s*)?[-+]?\d[\d.,]*(?:\s*(?:%|k|mil|M|bi|reais|dólares|dollars|euros|usd|brl|eur|gbp))?$/i

const CODE_LINE = /(?:[{};]\s*$|=>|\b(?:function|const|let|var|import|export|return|def|class|elif|async|await|public|private|void|struct|fn|impl|SELECT|INSERT|FROM|WHERE)\b|^\s*(?:\/\/|#include|#!|<\/?[a-z][\w-]*[\s>/])|[a-z_]\w*\([^)]*\)\s*[;{]?\s*$|\b\w+\s*(?:===?|!==?|<=|>=|\+=|-=|&&|\|\|)\s*\w)/i

function codeScore(text: string): number {
  const lines = text.split('\n').filter((l) => l.trim())
  if (lines.length === 0) return 0
  let hits = 0
  for (const line of lines) if (CODE_LINE.test(line)) hits++
  let score = hits / lines.length
  const symbols = (text.match(/[{}();=<>[\]]/g) ?? []).length
  if (symbols / text.length > 0.06) score += 0.2
  if (lines.length > 1 && lines.filter((l) => /^(?:\t| {2,})\S/.test(l)).length >= 2) score += 0.2
  // Prose that merely contains a parenthesis must not look like code.
  if (lines.length === 1 && !/[{};=]|=>|\w\(.*\)/.test(text)) score = Math.min(score, 0.3)
  return Math.min(1, score)
}

export interface ClassifyOptions {
  /** Language the person reads (UI language). Prose in another one is `foreign`. */
  userLanguage?: Language
}

/** Classifies selected text. Never throws; empty/whitespace is `unknown` with confidence 0. */
export function classifySelection(raw: string, options?: ClassifyOptions): Classification {
  const text = raw.trim()
  if (!text) return { kind: 'unknown', confidence: 0 }

  if (URL_RE.test(text)) return { kind: 'url', confidence: 0.98 }
  if (EMAIL_RE.test(text)) return { kind: 'email', confidence: 0.98 }

  if (!text.includes('\n') && evaluateExpression(text)) return { kind: 'expression', confidence: 0.95 }
  if (!/\s{2,}|\n/.test(text) && text.length <= 40 && CURRENCY_RE.test(text)) return { kind: 'number', confidence: 0.9 }

  const code = codeScore(text)
  if (code >= 0.6 && text.length >= 6) return { kind: 'code', confidence: Math.min(0.95, 0.5 + code * 0.45) }

  const words = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []
  if (words.length === 0) return { kind: 'unknown', confidence: 0.2 }
  if (words.length === 1) {
    return /^\p{L}[\p{L}'’-]{0,38}$/u.test(text) ? { kind: 'word', confidence: 0.85 } : { kind: 'unknown', confidence: 0.3 }
  }

  const sentences = text.split(/[.!?…]+\s+/).filter(Boolean).length
  const prose = words.length >= 2 && words.filter((w) => /^\p{L}/u.test(w)).length / words.length >= 0.7
  if (!prose) return { kind: 'unknown', confidence: 0.3 }

  const guess = detectLanguage(text)
  const base: SelectionKind = words.length >= 25 || sentences >= 3 || text.includes('\n') ? 'paragraph' : 'phrase'
  if (guess && options?.userLanguage && guess.language !== options.userLanguage) {
    return { kind: 'foreign', confidence: guess.confidence, language: guess.language }
  }
  // Prose we cannot place in a language is still prose, just with a lower certainty.
  return { kind: base, confidence: guess ? Math.max(0.75, guess.confidence) : 0.65, language: guess?.language }
}
