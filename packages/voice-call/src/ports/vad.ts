import type { PcmChunk } from '../domain/audio'

export interface VadResult {
  /** 0..1 probability that the chunk contains speech. */
  readonly probability: number
  /** The detector's own decision, after its internal smoothing. */
  readonly isSpeech: boolean
}

/** Voice activity detector. Stateful: it sees the chunks of one call in order. */
export interface VoiceActivityDetector {
  readonly id: string
  /** Sample rate it expects; the call resamples input to it. */
  readonly sampleRate: number
  analyze(chunk: PcmChunk): VadResult
  /** Forgets internal state (call between utterances when the engine needs it). */
  reset(): void
}
