import {
  createSpokenDigestCursor,
  DIGEST_LINE_WORDS,
  DIGEST_TOTAL_WORDS,
  digestSpeaks,
  type SpokenDigestCursor,
  type VoiceDelivery,
} from '@orbit/shared/voice-call'
import { findBoundary } from './sentence-splitter'

export { DIGEST_LINE_WORDS, DIGEST_TOTAL_WORDS }

const wordCount = (text: string): number => text.split(/\s+/).filter(Boolean).length

/**
 * Streaming form of the spoken digest: what of the written answer is worth SAYING (the rule lives
 * in `@orbit/shared/voice-call`, shared with the classic call of the desktop and the phone).
 *
 * In `"digest"` the screen shows the whole text and the voice reads the opening of each section
 * within the word budget; `"all"` speaks everything the voice can read; `"screen"` speaks nothing.
 * What the digest withholds is kept in `heldText()` so "continue" / "read the rest" can say it
 * later without asking the model again.
 *
 * Streaming: sentences are released as they complete, and the decision for a sentence only
 * depends on the ones before it, so what was spoken never changes.
 */
export class SpokenDigest {
  private pending = ''
  private readonly cursor: SpokenDigestCursor
  private held = ''
  /** The open line already has a withheld tail: the line break that closes it stays in `held`. */
  private lineHeld = false

  constructor(delivery: VoiceDelivery = 'digest') {
    this.cursor = createSpokenDigestCursor(delivery)
  }

  push(delta: string): string {
    this.pending += delta
    return this.drain(false)
  }

  flush(): string {
    return this.drain(true)
  }

  /** What was not released to the voice, in order (empty after "all"). */
  heldText(): string {
    return this.held.trim()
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
    const speaks = digestSpeaks(this.cursor, sentence)
    const words = wordCount(sentence)
    if (!speaks) {
      this.held += sentence
      if (words > 0) this.lineHeld = true
    } else if (words === 0 && this.lineHeld) {
      this.held += sentence
    }
    if (sentence.endsWith('\n')) this.lineHeld = false
    return speaks ? sentence : ''
  }
}
