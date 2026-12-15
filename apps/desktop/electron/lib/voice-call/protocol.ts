import type { SendMessageInput } from '@shared/chat'
import type { CallPhase } from '@orbit/voice-call'

/**
 * Wire protocol between the realtime call in the main process and the renderer that owns the
 * microphone and the speakers. Pure types and names: both sides import this file.
 */
export const CALL_CHANNELS = {
  /** renderer -> main (invoke): `CallStartRequest` -> `CallStartResult`. */
  start: 'voicecall:start',
  /** renderer -> main (send): `CallTurnConfig`, the modes as they are NOW; the next utterance carries them. */
  turn: 'voicecall:turn',
  /** renderer -> main (invoke). */
  hangup: 'voicecall:hangup',
  /** renderer -> main (send): the person pressed "interrupt". */
  interrupt: 'voicecall:interrupt',
  /** renderer -> main (send): text already on screen, read aloud with no agent turn ("read the rest"). */
  speak: 'voicecall:speak',
  /** renderer -> main (send): one 20 ms frame, 16 kHz mono PCM16, as an ArrayBuffer. */
  audio: 'voicecall:audio',
  /** main -> renderer: `AudioOutMessage`. */
  audioOut: 'voicecall:audio-out',
  /** renderer -> main (send): `PlaybackAck`. */
  playback: 'voicecall:playback',
  /** main -> renderer: `FlushMessage`; stop everything now. */
  flush: 'voicecall:flush',
  /** main -> renderer: `CallEventMessage`. */
  event: 'voicecall:event',
  /** main -> renderer: `NeedsAttentionMessage`. */
  needsAttention: 'voicecall:needs-attention',
} as const

/**
 * What a call started from a panel with its own modes (the overlay) wants its turns to carry:
 * the modes it has on (web, computer, memory...) and the vision model. Without it a realtime
 * turn only has `voiceCall`, and the agent would answer that those capabilities are off.
 */
export interface CallTurnConfig {
  readonly options?: Partial<SendMessageInput['options']>
  readonly visionModel?: SendMessageInput['visionModel']
  /** The overlay's local intent router is on: simple spoken commands run before the chat is asked. */
  readonly router?: boolean
  /** The overlay's local arithmetic is on: a spoken sum is answered here, before the chat is asked. */
  readonly quickMath?: boolean
}

export interface CallStartRequest {
  readonly sessionId: string
  readonly language?: string
  /**
   * The model the renderer shows for this chat. A brand-new chat has no entry in the main
   * process cache yet, so the call must not depend on it.
   */
  readonly model?: { readonly providerId: string; readonly modelId: string }
  /** Options every turn of the call carries besides `voiceCall` (the overlay's modes). */
  readonly turn?: CallTurnConfig
}

export type CallStartErrorCode = 'call-active' | 'session-running' | 'failed'

export type CallStartResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: CallStartErrorCode; readonly message: string }

/** Agent audio. `epoch` changes on every flush so late chunks and acks of a cut answer are ignored. */
export interface AudioOutMessage {
  readonly epoch: number
  readonly seq: number
  readonly sampleRate: number
  readonly pcm: Int16Array
}

export interface FlushMessage {
  readonly epoch: number
}

/**
 * Playback progress from the renderer. `playedMs` is the audio actually played since the last
 * flush (gaps excluded) and `chunks` how many chunks finished playing.
 */
export interface PlaybackAck {
  readonly epoch: number
  readonly state: 'started' | 'progress' | 'drained'
  readonly chunks: number
  readonly playedMs: number
}

/** The slice of a `CallEvent` the UI needs (serialisable, without causes or whole turns). */
export type CallEventMessage =
  | { readonly type: 'phase'; readonly phase: CallPhase }
  | { readonly type: 'partial'; readonly text: string }
  | { readonly type: 'turn'; readonly text: string }
  | { readonly type: 'agent-text'; readonly text: string }
  | { readonly type: 'agent-sentence'; readonly displayText: string; readonly spokenText: string }
  | { readonly type: 'agent-sentence-audio'; readonly displayText: string; readonly durationMs: number }
  | { readonly type: 'agent-finished'; readonly text: string }
  /** What the voice did not say of the last answer (empty clears it): offered as "read the rest". */
  | { readonly type: 'held'; readonly text: string }
  | { readonly type: 'speaking'; readonly speaking: boolean }
  | { readonly type: 'interrupted'; readonly spokenText: string }
  | { readonly type: 'error'; readonly code: string; readonly message: string; readonly fatal: boolean }
  | {
      readonly type: 'latency'
      readonly totalMs?: number
      readonly endpointingMs?: number
      readonly agentMs?: number
      readonly voiceMs?: number
    }

export interface NeedsAttentionMessage {
  readonly kind: 'permission' | 'question' | 'other'
}
