import type { PcmChunk } from '../domain/audio'

export interface SpeechRequest {
  /** Text exactly as it should be read aloud (already normalised: numbers spelled out, no markup). */
  readonly text: string
  readonly language?: string
  readonly voice?: string
  readonly speed?: number
}

/** Speech synthesis engine. Local, cloud or fake — the call does not care. */
export interface TextToSpeech {
  readonly id: string
  /**
   * Streams audio for one request. Engines that only produce whole files yield a single chunk.
   * Must stop promptly and throw nothing visible when `signal` aborts.
   */
  synthesize(request: SpeechRequest, signal: AbortSignal): AsyncIterable<PcmChunk>
}
