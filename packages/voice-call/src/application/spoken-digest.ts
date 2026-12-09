import { findBoundary } from './sentence-splitter'

/** Words one line (a paragraph, a list item) may speak; its first sentence is always spoken. */
export const DIGEST_LINE_WORDS = 45
/** Words the whole answer may speak; after it, the rest stays on the screen only. */
export const DIGEST_TOTAL_WORDS = 120

const wordCount = (text: string): number => text.split(/\s+/).filter(Boolean).length

/**
 * What of the written answer is worth SAYING. The screen shows the whole text; the voice reads a
 * strict subset of it, never another text, so the history and the audio cannot disagree.
 *
 * Per line (paragraph, list item): sentences are spoken while the line stays within
 * `DIGEST_LINE_WORDS` words, and always the first one. A short answer ("Abre às oito. Fecha às
 * dez.") goes whole; a long one is heard as the opening of each section. Past
 * `DIGEST_TOTAL_WORDS` in all, nothing more is spoken.
 *
 * Streaming: sentences are released as they complete, and the decision for a sentence only
 * depends on the ones before it, so what was spoken never changes.
 */
export class SpokenDigest {
  private pending = ''
  private lineWords = 0
  private totalWords = 0

  push(delta: string): string {
    this.pending += delta
    return this.drain(false)
  }

  flush(): string {
    return this.drain(true)
  }

  private drain(final: boolean): string {
    let out = ''
    for (;;) {
      const end = findBoundary(this.pending, final)
      if (end < 0) break
      out += this.decide(this.pending.slice(0, end))
      this.pending = this.pending.slice(end)
    }
    if (final && this.pending.trim()) {
      out += this.decide(this.pending)
      this.pending = ''
    }
    return out
  }

  private decide(sentence: string): string {
    const endsLine = sentence.endsWith('\n')
    const words = wordCount(sentence)
    const fitsLine = this.lineWords === 0 || this.lineWords + words <= DIGEST_LINE_WORDS
    const open = this.totalWords < DIGEST_TOTAL_WORDS && fitsLine
    let spoken = ''
    if (words === 0) spoken = sentence
    else if (open) {
      this.lineWords += words
      this.totalWords += words
      spoken = sentence
    }
    if (endsLine) this.lineWords = 0
    return spoken
  }
}
