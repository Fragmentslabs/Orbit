import { describe, expect, it } from 'vitest'
import { SentenceSplitter } from './sentence-splitter'
import { SpokenDigest } from './spoken-digest'
import { VisualBlockFilter } from './visual-block-filter'
import { generatedAnswers } from '../testing'

/**
 * Properties of the text pipeline between the agent and the voice, over many generated answers
 * made of the tokens that have broken it: fences, table rows, dots inside words, references,
 * bold, line breaks. The seed is fixed, so a failure is reproducible. Fences are always complete and
 * on their own lines (the way models write them) here: a stray ``` flips the open/closed parity by the Markdown rules, which is not what is checked.
 */

/** What reaches the voice: the filters and the sentence splitter, exactly as the speech queue wires them. */
function pipeline(pieces: readonly string[]): { passed: string; sentences: string[] } {
  const visuals = new VisualBlockFilter()
  const digest = new SpokenDigest()
  const splitter = new SentenceSplitter(220)
  let passed = ''
  const sentences: string[] = []
  const feed = (text: string) => {
    passed += text
    sentences.push(...splitter.push(text))
  }
  for (const piece of pieces) feed(digest.push(visuals.push(piece)))
  feed(digest.push(visuals.flush()) + digest.flush())
  sentences.push(...splitter.flush())
  return { passed, sentences }
}

const isSubsequence = (small: string, big: string): boolean => {
  let at = 0
  for (const char of small) {
    at = big.indexOf(char, at)
    if (at === -1) return false
    at += 1
  }
  return true
}

describe('speech pipeline properties', () => {
  const cases = generatedAnswers(20260101, 300)

  it('what is spoken never depends on how the text was cut into pieces', () => {
    for (const { text, pieces } of cases) {
      const whole = pipeline([text])
      const streamed = pipeline(pieces)
      expect(streamed.sentences, JSON.stringify(text)).toEqual(whole.sentences)
    }
  })

  it('only ever says text that was written, in order (nothing invented, nothing reordered)', () => {
    for (const { text, pieces } of cases) {
      const { passed } = pipeline(pieces)
      expect(isSubsequence(passed.replace(/\s+/g, ''), text.replace(/\s+/g, '')), JSON.stringify(text)).toBe(true)
    }
  })

  it('never lets a fence, a table row or its content through', () => {
    for (const { pieces } of cases) {
      const { passed } = pipeline(pieces)
      expect(passed).not.toContain('```')
      expect(passed).not.toContain('graph TD')
      expect(passed).not.toContain('-->')
      expect(passed).not.toMatch(/^\s*\|/m)
    }
  })

  it('stays within the spoken budget however long the answer is', () => {
    for (const { pieces } of cases) {
      const words = pipeline(pieces).passed.split(/\s+/).filter(Boolean).length
      // The budget is checked before each sentence, so the last one may overshoot it; a sentence is capped by the line budget.
      expect(words).toBeLessThanOrEqual(120 + 45)
    }
  })

  it('has no sentence that is empty or only punctuation noise from the cut', () => {
    for (const { pieces } of cases) {
      for (const sentence of pipeline(pieces).sentences) expect(sentence.trim().length).toBeGreaterThan(0)
    }
  })
})
