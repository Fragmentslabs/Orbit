import type { ChatMessage, MessagePart, TextPart } from '@shared/chat'
import { spokenPrefix } from '@shared/voice-call'

export interface SpokenTrimOptions {
  /**
   * Turns displayed text into what the voice reads (the call's own speech normaliser), so the
   * length of what was heard can be compared with the length of what was written.
   */
  readonly normalize: (text: string) => string
  /** Appended to the last heard word so the history shows the answer was cut (default "…"). */
  readonly marker?: string
}

/** Fraction of the answer from which an interruption is treated as "heard it all". */
const HEARD_ALL = 0.98

const isProse = (part: MessagePart): part is TextPart => part.type === 'text' && part.source === undefined

/**
 * Rewrites an assistant message so it holds only what the person heard, plus an interruption
 * marker. Returns `null` when nothing needs to change (the whole answer was heard, or the message
 * has no prose).
 *
 * Only prose parts are cut; tools and reasoning stay, because the tools did run. The cut point is
 * found by comparing `spoken` with the written answer: exactly when the voice read it verbatim,
 * otherwise by the share of the normalised answer that was heard, cut at a word boundary.
 */
export function trimToSpoken(message: ChatMessage, spoken: string, options: SpokenTrimOptions): ChatMessage | null {
  const marker = options.marker ?? '…'
  const prose = message.parts.filter(isProse).filter((part) => part.text !== '')
  if (prose.length === 0) return null

  // Prose parts are joined with a newline, as the agent adapter streamed them.
  const starts: number[] = []
  let full = ''
  for (const part of prose) {
    if (full !== '') full += '\n'
    starts.push(full.length)
    full += part.text
  }

  const cut = cutPoint(full, spoken.trim(), options.normalize)
  if (cut >= full.length) return null

  const kept = new Map<string, TextPart>()
  prose.forEach((part, i) => {
    const start = starts[i]
    if (start >= cut && i > 0) return // entirely unheard
    if (start >= cut) {
      kept.set(part.id, { ...part, text: '', state: 'done' }) // first part always stays, as the marker's home
      return
    }
    const end = start + part.text.length
    kept.set(part.id, end <= cut ? part : { ...part, text: part.text.slice(0, cut - start), state: 'done' })
  })

  const lastKeptId = [...kept.keys()].pop() as string
  const parts: MessagePart[] = []
  for (const part of message.parts) {
    if (!isProse(part) || part.text === '') {
      parts.push(part)
      continue
    }
    const replacement = kept.get(part.id)
    if (!replacement) continue
    parts.push(
      replacement.id === lastKeptId
        ? { ...replacement, text: withMarker(replacement.text, marker), state: 'done' }
        : replacement,
    )
  }
  return { ...message, parts }
}

function cutPoint(full: string, spoken: string, normalize: (text: string) => string): number {
  if (spoken === '') return 0
  // The voice read the text as written (no numbers or symbols to spell out): the cut is exact.
  if (full.startsWith(spoken)) return spoken.length
  const total = normalize(full).length
  if (total === 0) return full.length
  const fraction = Math.min(1, spoken.length / total)
  if (fraction >= HEARD_ALL) return full.length
  return spokenPrefix(full, fraction).length
}

function withMarker(text: string, marker: string): string {
  const heard = text.trimEnd()
  return heard === '' ? marker : `${heard} ${marker}`
}
