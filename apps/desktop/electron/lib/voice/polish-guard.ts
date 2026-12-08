import { detectSpeechLang } from './lang-detect'

/**
 * Guard of the dictation polish: pure checks on what the model returned. A polished text
 * that looks like an answer, a different language or a different size is not trusted —
 * the caller falls back to the raw transcript.
 */

export const MIN_LENGTH_RATIO = 0.5
export const MAX_LENGTH_RATIO = 1.4

export type PolishVerdict = { ok: true; text: string } | { ok: false; reason: string }

const PREAMBLE =
  /^\s*(?:sure|certainly|of course|okay|ok|here(?:'s| is| are)|below is|claro|certo|com certeza|aqui est[aá]|aqui vai|segue|segue abaixo|por supuesto|aqu[ií] est[aá])\b/i

/** Refusals and assistant self-references: the model answered the transcript instead of cleaning it. */
const ASSISTANT_STYLE =
  /\b(?:as an ai|i(?:'m| am) (?:sorry|unable)|i (?:can't|cannot|won't)\b|i'm not able|como (?:uma? )?(?:ia|assistente)|n[ãa]o posso (?:ajudar|fazer|compartilhar)|desculpe|sinto muito|lo siento)/i

const MARKDOWN_LINE = /^\s{0,3}(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s)/m
const WRAPPERS: ReadonlyArray<readonly [string, string]> = [
  ['"', '"'],
  ["'", "'"],
  ['“', '”'],
  ['«', '»'],
  ['`', '`'],
]

/** Letters and digits only, lowercase: the size of what was actually said. */
export function normalizedLength(text: string): number {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').length
}

function isWrapped(text: string): boolean {
  const t = text.trim()
  return t.length > 2 && WRAPPERS.some(([open, close]) => t.startsWith(open) && t.endsWith(close))
}

/** Something the speaker did not say but the output has: a quote wrapper, fence or markup. */
function addsFormatting(input: string, output: string): string | null {
  if (output.includes('```')) return 'code-fence'
  if (isWrapped(output) && !isWrapped(input)) return 'wrapped'
  if (MARKDOWN_LINE.test(output) && !MARKDOWN_LINE.test(input)) return 'markdown'
  if (/\*\*[^*]+\*\*/.test(output) && !/\*\*/.test(input)) return 'markdown'
  return null
}

export function checkPolished(input: string, output: string): PolishVerdict {
  const text = output.trim()
  if (!text) return { ok: false, reason: 'empty' }

  // A dictation that itself starts with "Claro, ..." is legitimate: only reject what the
  // model added.
  if (PREAMBLE.test(text) && !PREAMBLE.test(input)) return { ok: false, reason: 'preamble' }

  if (ASSISTANT_STYLE.test(text) && !ASSISTANT_STYLE.test(input)) return { ok: false, reason: 'assistant-style' }

  const formatting = addsFormatting(input, text)
  if (formatting) return { ok: false, reason: formatting }

  const inLength = normalizedLength(input)
  const outLength = normalizedLength(text)
  if (inLength === 0 || outLength === 0) return { ok: false, reason: 'empty' }
  const ratio = outLength / inLength
  if (ratio < MIN_LENGTH_RATIO || ratio > MAX_LENGTH_RATIO) return { ok: false, reason: 'length' }

  const before = detectSpeechLang(input)
  const after = detectSpeechLang(text)
  if (before?.confident && after?.confident && before.lang !== after.lang) {
    return { ok: false, reason: 'language' }
  }
  return { ok: true, text }
}
