/**
 * Heuristic: does this transcript sound like the person is in the middle of a sentence? Used to
 * wait a little longer before answering when a pause follows a comma, a conjunction, a
 * preposition or an article. The lists are data, per language.
 */
const CONNECTORS: Readonly<Record<string, ReadonlySet<string>>> = {
  pt: new Set([
    'e', 'mas', 'que', 'porque', 'pois', 'porém', 'ou', 'se', 'quando', 'como', 'então', 'também', 'tipo',
    'de', 'da', 'do', 'das', 'dos', 'para', 'pra', 'pro', 'com', 'sem', 'em', 'no', 'na', 'nos', 'nas',
    'por', 'pela', 'pelo', 'ao', 'até', 'sobre', 'entre', 'num', 'numa',
    'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas', 'meu', 'minha', 'seu', 'sua',
  ]),
  en: new Set([
    'and', 'but', 'because', 'or', 'so', 'if', 'that', 'when', 'while', 'then', 'also', 'like', 'although',
    'the', 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'from', 'by', 'about', 'into', 'as',
    'my', 'your', 'his', 'her', 'our', 'their', 'is', 'are', 'was',
  ]),
}

const SENTENCE_END = /[.!?]["')\]]*$/
const OPEN_ENDING = /(?:,|;|:|-|…|\.\.\.)\s*$/

function connectorsFor(language: string | undefined): readonly ReadonlySet<string>[] {
  const code = language?.toLowerCase().split(/[-_]/)[0]
  const match = code ? CONNECTORS[code] : undefined
  return match ? [match] : Object.values(CONNECTORS)
}

export function looksUnfinished(text: string, language?: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (OPEN_ENDING.test(trimmed)) return true
  if (SENTENCE_END.test(trimmed)) return false
  const lastWord = trimmed.split(/\s+/).pop()?.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') ?? ''
  if (!lastWord) return false
  return connectorsFor(language).some((set) => set.has(lastWord))
}
