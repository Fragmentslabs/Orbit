/**
 * Turns streamed text into speakable sentences. A sentence ends at . ! ? … ; : (when followed by
 * whitespace) or at a newline. Decimal numbers ("3,5", "3.5"), times ("10:30"), abbreviations
 * ("Dr.") and single-letter initials never end a sentence. Sentences longer than the limit are
 * split at clauses.
 */
const TERMINATORS = new Set(['.', '!', '?', '…', ';', ':'])
const CLOSERS = new Set(['"', "'", '”', '’', ')', ']', '»'])
const ABBREVIATIONS = new Set([
  'dr', 'dra', 'sr', 'sra', 'srta', 'prof', 'profa', 'eng', 'mr', 'mrs', 'ms', 'st', 'jr', 'vs', 'ex', 'obs', 'fig', 'av',
])

/** A line that so far holds only a list number: "1", "  12". */
const LIST_ORDINAL = /(?:^|\n)[ \t]*\d{1,3}$/

function isSpace(char: string | undefined): boolean {
  return char !== undefined && /\s/.test(char)
}

function isAbbreviation(textBeforeDot: string): boolean {
  const word = /(\p{L}+)$/u.exec(textBeforeDot)?.[1]
  if (!word) return false
  if (ABBREVIATIONS.has(word.toLowerCase())) return true
  // A lone capital letter is an initial ("J. R. R."), unless it is a whole sentence like "I."
  const before = textBeforeDot.slice(0, textBeforeDot.length - word.length)
  return word.length === 1 && word === word.toUpperCase() && /\s$/.test(before)
}

/** Index just after the first sentence end in `text`, or -1. `final` means no more text follows. */
export function findBoundary(text: string, final: boolean): number {
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '\n') return i + 1
    if (!TERMINATORS.has(char)) continue
    let end = i + 1
    while (end < text.length && (TERMINATORS.has(text[end]) || CLOSERS.has(text[end]))) end++
    const next = text[end]
    if (next === undefined) return final ? end : -1
    if (!isSpace(next)) {
      i = end - 1
      continue
    }
    // The "1." of a numbered list is formatting, not the end of a sentence of its own.
    if (char === '.' && end === i + 1 && LIST_ORDINAL.test(text.slice(0, i))) {
      i = end - 1
      continue
    }
    if (char === '.' && end === i + 1 && isAbbreviation(text.slice(0, i))) {
      i = end - 1
      continue
    }
    return end
  }
  return -1
}

/** Index where `text` can be cut so the head is at most `max` characters, or -1. */
function findCut(text: string, max: number, allowHard: boolean): number {
  const window = text.slice(0, max + 1)
  const clause = Math.max(window.lastIndexOf(', '), window.lastIndexOf(' - '), window.lastIndexOf(' — '))
  if (clause >= max * 0.4) return clause + 1
  const space = window.lastIndexOf(' ')
  if (space > 0) return space
  return allowHard ? max : -1
}

/** Splits one over-long sentence into pieces of at most `max` characters, preferring clause ends. */
export function splitLongSentence(sentence: string, max: number): string[] {
  const pieces: string[] = []
  let rest = sentence.trim()
  while (rest.length > max) {
    const cut = findCut(rest, max, true)
    pieces.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) pieces.push(rest)
  return pieces
}

export class SentenceSplitter {
  private buffer = ''

  constructor(private readonly maxChunkChars: number) {}

  /** Adds streamed text; returns the sentences that are now complete. */
  push(delta: string): string[] {
    this.buffer += delta
    return this.drain(false)
  }

  /** The text ended: returns whatever is left, as sentences. */
  flush(): string[] {
    return this.drain(true)
  }

  private drain(final: boolean): string[] {
    const out: string[] = []
    for (;;) {
      const end = findBoundary(this.buffer, final)
      if (end < 0) break
      const sentence = this.buffer.slice(0, end).trim()
      this.buffer = this.buffer.slice(end).replace(/^[ \t]+/, '')
      if (sentence) out.push(...splitLongSentence(sentence, this.maxChunkChars))
    }
    this.buffer = this.buffer.replace(/^\s+/, '')
    // Streaming a very long sentence: speak its first clauses without waiting for the full stop.
    while (!final && this.buffer.length > this.maxChunkChars) {
      const cut = findCut(this.buffer, this.maxChunkChars, false)
      if (cut <= 0) break
      out.push(this.buffer.slice(0, cut).trim())
      this.buffer = this.buffer.slice(cut).trimStart()
    }
    if (final) {
      const rest = this.buffer.trim()
      this.buffer = ''
      if (rest) out.push(...splitLongSentence(rest, this.maxChunkChars))
    }
    return out.filter((s) => s.length > 0)
  }
}
