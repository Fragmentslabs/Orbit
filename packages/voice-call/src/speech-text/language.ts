import type { Language } from "./types"

/**
 * Maps a language code ("pt", "pt-BR", "en-US"...) to a supported language, or `undefined` when
 * the code is missing or belongs to a language this module cannot speak.
 */
export function normalizeLanguage(code: string | undefined): Language | undefined {
  const base = code?.trim().toLowerCase().split(/[-_]/)[0]
  return base === "pt" || base === "en" ? base : undefined
}

// Words that are frequent in one language and (almost) absent in the other. Ambiguous words
// ("a", "no", "do", "as", "me") are left out on purpose.
const PT_WORDS = new Set(
  "o os e é de da das dos em na nas nos um uma uns umas que não para por com se foi são mais como mas ao aos também isso esse essa este esta tem está estão você já pelo pela ser seu sua arquivo".split(" "),
)
const EN_WORDS = new Set(
  "the of and to in is are was were that this it for with on be at by have has not from you your can will an or but as which".split(" "),
)
const PT_ACCENTS = /[ãõçáéíóúâêô]/gi

/** Guesses the language of free text by counting stopwords; Portuguese wins ties. */
export function detectLanguage(text: string): Language {
  let pt = (text.match(PT_ACCENTS) ?? []).length
  let en = 0
  for (const word of text.toLowerCase().match(/[\p{L}]+/gu) ?? []) {
    if (PT_WORDS.has(word)) pt++
    if (EN_WORDS.has(word)) en++
  }
  return en > pt ? "en" : "pt"
}

/** The requested language when it is supported, otherwise a guess from the text. */
export function resolveLanguage(code: string | undefined, text: string): Language {
  return normalizeLanguage(code) ?? detectLanguage(text)
}
