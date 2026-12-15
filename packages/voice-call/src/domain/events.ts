import type { CallError } from './errors'
import type { CallPhase } from './phase'
import type { UserTurn } from './turn'

/** Everything a call tells the outside world. The UI, the logs and the metrics all read this stream. */
export type CallEvent =
  | { readonly type: 'phase-changed'; readonly phase: CallPhase; readonly previous: CallPhase }
  | { readonly type: 'speech-started'; readonly atMs: number }
  | { readonly type: 'speech-ended'; readonly atMs: number }
  /** Live text of what the person is saying. Replaces the previous partial. */
  | { readonly type: 'partial-transcript'; readonly text: string }
  /** A turn was committed and sent to the agent. */
  | { readonly type: 'turn-committed'; readonly turn: UserTurn }
  /** The agent's text, as it streams (for captions). */
  | { readonly type: 'agent-text'; readonly text: string }
  /** One sentence was sent to the voice. `spokenText` is what will actually be read aloud. */
  | { readonly type: 'agent-sentence'; readonly displayText: string; readonly spokenText: string }
  /** The audio of a sentence is complete: its exact length, so a caption can follow the voice. */
  | { readonly type: 'agent-sentence-audio'; readonly displayText: string; readonly durationMs: number }
  | { readonly type: 'agent-finished'; readonly text: string }
  /**
   * What the voice did NOT say of the last answer (kept for "read the rest" / "continue").
   * Empty clears it. The screen can mark the part and offer it back.
   */
  | { readonly type: 'held-text'; readonly text: string }
  | { readonly type: 'speaking-started'; readonly atMs: number }
  | { readonly type: 'speaking-ended'; readonly atMs: number; readonly reason: 'finished' | 'interrupted' | 'hung-up' }
  /** The person cut the agent off. `spokenText` is what had already been heard. */
  | { readonly type: 'interrupted'; readonly spokenText: string }
  | { readonly type: 'latency'; readonly metrics: LatencyReport }
  | { readonly type: 'error'; readonly error: CallError }

/** Timings of one answer, in milliseconds. Fields are absent when the stage did not happen. */
export interface LatencyReport {
  readonly turnId: string
  /** From the last speech frame of the turn to the turn being committed. */
  readonly endpointingMs?: number
  /** From the turn being committed to the final transcript being available. */
  readonly transcriptionMs?: number
  /** From the turn being sent to the agent to its first text. */
  readonly agentFirstTextMs?: number
  /** From the first sentence being handed to the voice to its first audio. */
  readonly voiceFirstAudioMs?: number
  /** From the last speech frame of the turn to the first audio the person hears. */
  readonly totalMs?: number
}
