import { normalize, numberWordsToDigits, tokens } from './text'

/** What the person asked the system volume to do. Arguments are already validated integers. */
export type VolumeCommand =
  | { action: 'mute' }
  | { action: 'set'; level: number }
  | { action: 'change'; delta: number }

/** A bare "turn it up/down" moves the volume by this many points. */
export const VOLUME_STEP = 10

const NOUN = /\b(volume|som|audio|sound)\b/
const UNMUTE = /\b(desmuta|desmutar|desmute|unmute|volta o som|ativa o som|liga o som|restore sound)\b/
const MUTE = /\b(muta|mutar|mute|silencia|silenciar|tira o som|sem som|desliga o som|cala o som)\b/
const UP = /\b(aumenta|aumentar|sobe|subir|levanta|eleva|mais alto|turn up|louder|increase|raise|up)\b/
const DOWN = /\b(abaixa|abaixar|baixa|baixar|diminui|diminuir|reduz|reduzir|mais baixo|turn down|quieter|lower|decrease|down)\b/
const SET_WORDS = /\b(coloca|poe|pon|ajusta|define|deixa|set|put|make)\b/
/**
 * Every word a plain volume command may contain. A sentence with any other word ("o volume de vendas
 * em 40", "abaixa o volume e abre o figma") is not a command for this path and goes to the chat.
 */
const VOCABULARY = new Set(
  (
    'volume som audio sound mute muta mutar silencia silenciar desmuta unmute tira desliga cala sem volta ativa liga ' +
    'aumenta aumentar sobe subir levanta eleva abaixa abaixar baixa baixar diminui diminuir reduz reduzir ' +
    'turn up down louder quieter lower raise increase decrease mais menos alto baixo ' +
    'coloca poe pon ajusta define deixa set put make maximo max maxima full tudo minimo min minima ' +
    'para to em no na at a ate by por de do da of it the o os as um uma pouco bit little ' +
    'orbit ei hey oi ok entao ai ae favor please pra mim me for agora now cento percent porcento nivel level'
  ).split(' '),
)

const MAX = /\b(maximo|max|maxima|full|tudo|no maximo)\b/
const MIN = /\b(minimo|min|minima)\b/

/**
 * Reads a volume command out of a sentence, or `null` when it is not clearly one. Ambiguity is
 * refused on purpose ("aumenta o volume em 20" is a step, "aumenta o volume para 20" a target, and
 * a bare number after the verb is neither), because the caller then hands the sentence to the chat.
 */
export function parseVolumeCommand(utterance: string): VolumeCommand | null {
  const text = numberWordsToDigits(normalize(utterance))
  if (UNMUTE.test(text)) return null
  if (MUTE.test(text) && !/\d/.test(text) && tokens(text).every((word) => VOCABULARY.has(word))) return { action: 'mute' }

  // The sentence has to be about the volume: either the noun, or a mute phrase handled above.
  if (!NOUN.test(text)) return null
  if (!tokens(text).every((word) => VOCABULARY.has(word) || /^\d{1,3}%?$/.test(word) || word === '%')) return null

  const numbers = [...text.matchAll(/(\d{1,3})\s*%?/g)].map((m) => Number(m[1]))
  if (numbers.length > 1) return null
  const number = numbers[0]
  const up = UP.test(text)
  const down = DOWN.test(text)
  if (up && down) return null

  if (number !== undefined) {
    if (number > 100) return null
    if (up || down) {
      if (/\b(para|to|ate|at)\s+\d/.test(text)) return { action: 'set', level: number }
      if (/\b(by|por|em)\s+\d/.test(text)) return { action: 'change', delta: up ? number : -number }
      return null
    }
    if (SET_WORDS.test(text) || /\b(para|to|em|no|na|at|a|ate)\s+\d/.test(text) || /\bvolume\s+\d/.test(text) || /\d\s*%?\s*(de )?volume/.test(text)) {
      return { action: 'set', level: number }
    }
    return null
  }
  if (MAX.test(text) && !up && !down) return { action: 'set', level: 100 }
  if (MIN.test(text) && !up && !down) return { action: 'set', level: 0 }
  if (up) return { action: 'change', delta: VOLUME_STEP }
  if (down) return { action: 'change', delta: -VOLUME_STEP }
  return null
}

export function clampVolume(level: number): number {
  return Math.min(100, Math.max(0, Math.round(level)))
}
