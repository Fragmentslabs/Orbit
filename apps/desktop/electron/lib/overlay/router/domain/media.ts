import { normalize, tokens } from './text'

export type MediaAction = 'play' | 'pause' | 'next' | 'previous'

export interface MediaCommand {
  readonly action: MediaAction
}

const PAUSE = /\b(pausa|pausar|pause|para a musica|para o som|stop the music|stop music)\b/
const PLAY = /\b(play|toca|tocar|continua|continuar|retoma|retomar|resume|unpause|despausa|despausar)\b/
const NEXT = /\b(proxima|proximo|next|skip|pula|pular|avanca|avancar|passa|passar)\b/
const PREVIOUS = /\b(anterior|previous|volta|voltar|back)\b/

/**
 * Every word a plain transport command may contain. "toca uma música do Queen" or "pausa e abre o
 * figma" carry words outside this set and are not commands for this path: the chat gets them.
 */
const VOCABULARY = new Set(
  (
    'pausa pausar pause para stop a o as os da de do musica musicas som audio faixa track song songs music ' +
    'play toca tocar continua continuar retoma retomar resume unpause despausa despausar ' +
    'proxima proximo next skip pula pular avanca avancar passa passar anterior previous volta voltar back ' +
    'the this que esta tocando playing current atual ' +
    'orbit ei hey oi ok entao ai ae favor please pra mim me for agora now por'
  ).split(' '),
)

/**
 * Reads a play/pause/next/previous command out of a sentence, or null when it is not clearly one.
 * Two different actions in one sentence ("pausa e vai para a próxima") are refused.
 */
export function parseMediaCommand(utterance: string): MediaCommand | null {
  const text = normalize(utterance)
  if (!text || /\d/.test(text)) return null
  const words = tokens(text)
  if (!words.every((word) => VOCABULARY.has(word))) return null
  // A bare "back"/"volta"/"para"/"passa" is not enough on its own: it needs the music around it.
  const about = /\b(musica|musicas|som|audio|faixa|track|song|songs|music|proxima|proximo|next|skip|anterior|previous|pausa|pausar|pause|play|resume|unpause|despausa|despausar|tocando|playing)\b/.test(text)
  if (!about) return null

  const found: MediaAction[] = []
  if (PAUSE.test(text)) found.push('pause')
  if (NEXT.test(text)) found.push('next')
  if (PREVIOUS.test(text)) found.push('previous')
  // "toca a próxima" is next, not play: transport words win over the generic play verbs.
  if (found.length === 0 && PLAY.test(text)) found.push('play')
  if (found.length !== 1) return null
  const action = found[0]
  // "volta a música" without "anterior" would be ambiguous (rewind? previous?): only the explicit forms.
  if (action === 'previous' && !/\b(anterior|previous)\b/.test(text)) return null
  return { action }
}
