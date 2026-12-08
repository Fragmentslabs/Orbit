/** One sentence of an answer with the duration of the audio that was produced for it. */
export interface SpokenSegment {
  readonly text: string
  readonly durationMs: number
}

/**
 * What the person actually heard of an answer, given how much audio was played. Whole sentences
 * that finished playing are kept; the sentence being played is cut at the last word boundary the
 * playback position had reached (proportionally to its duration).
 */
export function cutSpokenText(segments: readonly SpokenSegment[], playedMs: number): string {
  const parts: string[] = []
  let elapsed = 0
  for (const segment of segments) {
    if (segment.durationMs <= 0) continue
    const end = elapsed + segment.durationMs
    if (playedMs >= end - 1e-6) {
      parts.push(segment.text.trim())
      elapsed = end
      continue
    }
    if (playedMs > elapsed) {
      const partial = cutAtWordBoundary(segment.text.trim(), (playedMs - elapsed) / segment.durationMs)
      if (partial) parts.push(partial)
    }
    break
  }
  return parts.join(' ')
}

/** The leading part of `text` that fits in `fraction` (0..1) of it without splitting a word. */
export function cutAtWordBoundary(text: string, fraction: number): string {
  if (fraction >= 1) return text
  const target = Math.floor(text.length * Math.max(0, fraction))
  if (target <= 0) return ''
  const insideWord = !/\s/.test(text[target] ?? ' ') && !/\s/.test(text[target - 1])
  const head = text.slice(0, target)
  if (!insideWord) return head.trimEnd()
  const lastSpace = head.search(/\s\S*$/)
  return lastSpace <= 0 ? '' : head.slice(0, lastSpace).trimEnd()
}
