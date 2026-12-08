import type { Span } from './speech-segments'

/** One reference word placed on the call timeline (absolute call-clock milliseconds). */
export interface WordTiming {
  readonly word: string
  readonly startMs: number
  readonly endMs: number
}

const weightOf = (word: string): number => Math.max(2, word.length)

/**
 * Spreads the words of a reference transcript over the speech segments of a clip, in proportion
 * to word length and segment duration. Each word goes to one segment, so a pause never falls in
 * the middle of a word. `offsetMs` moves the clip onto the call timeline. With no segments the
 * words are spread over `fallbackMs`.
 */
export function buildWordTimeline(text: string, segments: readonly Span[], offsetMs: number, fallbackMs = 1000): WordTiming[] {
  const words = text.split(/\s+/).filter((word) => word !== '')
  if (words.length === 0) return []
  const spans = segments.length > 0 ? segments : [{ startMs: 0, endMs: fallbackMs }]
  const totalSpeech = spans.reduce((sum, span) => sum + (span.endMs - span.startMs), 0)
  const totalWeight = words.reduce((sum, word) => sum + weightOf(word), 0)

  const groups: string[][] = spans.map(() => [])
  let before = 0
  let segment = 0
  let boundary = (totalWeight * (spans[0].endMs - spans[0].startMs)) / totalSpeech
  for (const word of words) {
    const center = before + weightOf(word) / 2
    while (segment < spans.length - 1 && center > boundary) {
      segment++
      boundary += (totalWeight * (spans[segment].endMs - spans[segment].startMs)) / totalSpeech
    }
    groups[segment].push(word)
    before += weightOf(word)
  }

  const timeline: WordTiming[] = []
  spans.forEach((span, index) => {
    const group = groups[index]
    const weight = group.reduce((sum, word) => sum + weightOf(word), 0)
    let cursor = span.startMs
    for (const word of group) {
      const length = ((span.endMs - span.startMs) * weightOf(word)) / weight
      timeline.push({ word, startMs: offsetMs + cursor, endMs: offsetMs + cursor + length })
      cursor += length
    }
  })
  return timeline
}

/** The words (as text) whose centre lies in `[fromMs, toMs]`. */
export function wordsBetween(words: readonly WordTiming[], fromMs: number, toMs: number): string {
  return words
    .filter((w) => {
      const center = (w.startMs + w.endMs) / 2
      return center >= fromMs && center <= toMs
    })
    .map((w) => w.word)
    .join(' ')
}
