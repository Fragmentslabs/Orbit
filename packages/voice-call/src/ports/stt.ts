import type { PcmChunk } from '../domain/audio'

export type Unsubscribe = () => void

export interface SttOptions {
  /** BCP-47 / ISO-639 code ("pt", "en"); omitted means "detect". */
  readonly language?: string
  /** Names and jargon the recogniser should favour, when the engine supports it. */
  readonly vocabulary?: readonly string[]
}

export interface SttResult {
  readonly text: string
  /** 0..1, when the engine reports one. */
  readonly confidence?: number
}

/** One utterance being recognised. Created by `SpeechToText.open`, used once. */
export interface SttSession {
  /** Feeds audio, in order. Chunks are already at the sample rate `SpeechToText.sampleRate`. */
  push(chunk: PcmChunk): void
  /** Live text while audio is being pushed. Engines without partial results never call it. */
  onPartial(listener: (text: string) => void): Unsubscribe
  /** Ends the utterance and resolves with the final text (empty string when nothing was said). */
  finish(): Promise<SttResult>
  /** Drops the utterance without a result. Safe to call after `finish`. */
  cancel(): void
}

/** Speech recognition engine. Local, cloud or fake — the call does not care. */
export interface SpeechToText {
  readonly id: string
  /** Sample rate the engine wants. The call resamples input to it. */
  readonly sampleRate: number
  open(options?: SttOptions): Promise<SttSession>
}
