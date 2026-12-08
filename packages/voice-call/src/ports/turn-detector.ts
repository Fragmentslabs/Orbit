import type { PcmChunk } from '../domain/audio'

export interface TurnDetectionInput {
  /** The last seconds of the person's audio, ending now; null when not available. */
  readonly audioTail: PcmChunk | null
  /** What was recognised so far in this turn. */
  readonly transcript: string
  /** How long the person has been silent, in milliseconds. */
  readonly silenceMs: number
  readonly language?: string
}

export interface TurnVerdict {
  /** The person finished what they wanted to say. */
  readonly complete: boolean
  /** 0..1 confidence in `complete`. */
  readonly confidence: number
}

/**
 * Decides whether a pause is the end of the person's turn or just a breath.
 * Optional: without one the call falls back to silence length and punctuation heuristics.
 */
export interface TurnDetector {
  readonly id: string
  evaluate(input: TurnDetectionInput): Promise<TurnVerdict>
}
