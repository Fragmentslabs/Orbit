/**
 * Phrase lists. Portuguese here is dataset text (spoken by the TTS voices),
 * not UI copy. `orbitLast` marks phrases where the wake word is the last word,
 * so the end of speech is also the end of the word (used for latency).
 */
export interface Phrase {
  text: string
  orbitLast: boolean
}

export const POSITIVES: Record<"en" | "pt", Phrase[]> = {
  en: [
    { text: "Orbit", orbitLast: true },
    { text: "Hey Orbit", orbitLast: true },
    { text: "Hey, Orbit.", orbitLast: true },
    { text: "OK Orbit", orbitLast: true },
    { text: "Hi Orbit", orbitLast: true },
    { text: "Orbit, open the browser", orbitLast: false },
    { text: "Hey Orbit, what time is it?", orbitLast: false },
    { text: "Orbit, play some music", orbitLast: false },
  ],
  pt: [
    { text: "Orbit", orbitLast: true },
    { text: "Ei Orbit", orbitLast: true },
    { text: "Ei, Orbit.", orbitLast: true },
    { text: "Oi Orbit", orbitLast: true },
    { text: "Olá Orbit", orbitLast: true },
    { text: "Orbit, abre o Spotify", orbitLast: false },
    { text: "Ei Orbit, que horas são?", orbitLast: false },
    { text: "Orbit, toca uma música", orbitLast: false },
  ],
}

/** Alternative spellings that push a pt voice towards a Brazilian pronunciation. */
export const POSITIVE_PT_SPELLINGS: Phrase[] = [
  { text: "Órbit", orbitLast: true },
  { text: "Ei, Órbit.", orbitLast: true },
  { text: "Orbite", orbitLast: true },
]

/** Words and phrases that sound or look like the wake word but are not it. */
export const NEAR_MISSES: { text: string; lang: "en" | "pt" | "both" }[] = [
  { text: "orbita", lang: "pt" },
  { text: "órbita", lang: "pt" },
  { text: "a órbita da Terra", lang: "pt" },
  { text: "orbitar", lang: "pt" },
  { text: "orbitando", lang: "pt" },
  { text: "ou bit", lang: "pt" },
  { text: "ó bit", lang: "pt" },
  { text: "or bit", lang: "both" },
  { text: "o bit", lang: "pt" },
  { text: "ei, um bit", lang: "pt" },
  { text: "ei, rabbit", lang: "both" },
  { text: "rabbit", lang: "en" },
  { text: "a bit", lang: "en" },
  { text: "hey, a bit more", lang: "en" },
  { text: "orbital", lang: "en" },
  { text: "exorbitant", lang: "en" },
  { text: "habit", lang: "en" },
  { text: "or but", lang: "en" },
  { text: "morbid", lang: "en" },
  { text: "obit", lang: "en" },
  { text: "Corbett", lang: "en" },
  { text: "Orbitz", lang: "en" },
  { text: "arbitrário", lang: "pt" },
  { text: "ei, o Arbit", lang: "pt" },
  { text: "orgulho", lang: "pt" },
  { text: "ei, Rubens", lang: "pt" },
  { text: "ei, tudo bem", lang: "pt" },
  { text: "hey, what's up", lang: "en" },
  { text: "okay, orbit nothing", lang: "en" },
]

/** The real word inside ordinary sentences: a legitimate trigger that is still unwanted in a stand-by mode. */
export const IN_SENTENCE: { text: string; lang: "en" | "pt" }[] = [
  { text: "The satellite stays in orbit around the Earth for ten years.", lang: "en" },
  { text: "Astronomers measured the orbit of the new comet last night.", lang: "en" },
  { text: "I installed Orbit on my laptop yesterday and it works well.", lang: "en" },
  { text: "She said the orbit of Mars is more elliptical than the Earth's.", lang: "en" },
  { text: "We talked about how Orbit handles long conversations.", lang: "en" },
  { text: "Everything in his orbit seemed to move a little faster.", lang: "en" },
  { text: "O satélite permanece em orbit ao redor da Terra por dez anos.", lang: "pt" },
  { text: "Eu instalei o Orbit no meu computador ontem e funciona bem.", lang: "pt" },
  { text: "A gente conversou sobre como o Orbit lida com conversas longas.", lang: "pt" },
  { text: "Meu colega disse que o Orbit abriu o navegador sozinho.", lang: "pt" },
  { text: "Hoje de manhã eu testei o Orbit com a janela fechada.", lang: "pt" },
  { text: "Ele só fala do Orbit quando está animado com alguma coisa nova.", lang: "pt" },
]
