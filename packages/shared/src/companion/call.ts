// Streaming voice call. Audio travels both ways over the authenticated socket as base64 PCM16 (see call-audio.ts). The
// desktop runs the call engine; the phone is a microphone and a loudspeaker. Only `call:start`
// is answered (an `api:response` carrying `CallStartResult`); everything else is fire-and-forget
// so a flood of audio frames never produces a flood of replies.

/** Phases the call UI shows (mirrors the engine's `CallPhase`). */
export type CallWirePhase = 'idle' | 'listening' | 'hearing' | 'thinking' | 'speaking' | 'ended'

/** Opens a call on the chat `sessionId`. Answered with `api:response` data `CallStartResult`. */
export interface CallStartRequest {
  type: 'call:start'
  sessionId: string
  /** BCP-47 / ISO-639 code of the person's language ("pt", "en"); absent = detect. */
  language?: string
  /**
   * The phone asks to keep sending microphone audio while the agent talks. Only a phone that
   * cancels its own echo may ask; the desktop reports in `CallStartResult.fullDuplex` what it
   * accepted. Absent/false = half-duplex (the phone mutes its microphone during playback).
   */
  fullDuplex?: boolean
}

export interface CallStartResult {
  callId: string
  /** What the desktop accepted: false means the phone must gate its microphone itself. */
  fullDuplex: boolean
  /** Rate the desktop expects `call:audio` at (16000). */
  uplinkSampleRate: number
}

/** One 20-40 ms microphone frame: mono PCM16 little-endian in base64. */
export interface CallAudioRequest {
  type: 'call:audio'
  callId: string
  /** Counts up by one per frame sent; a jump means frames were dropped on the way. */
  seq: number
  pcm: string
  /** Defaults to 16000. */
  sampleRate?: number
}

/** The person pressed "interrupt": cut the agent's voice and hand over the turn. */
export interface CallInterruptRequest {
  type: 'call:interrupt'
  callId: string
}

export interface CallHangupRequest {
  type: 'call:hangup'
  callId: string
}

/**
 * Playback report, every ~100 ms while audio plays and once more when it stops. It is how the
 * desktop knows what the person actually heard.
 */
export interface CallPlaybackRequest {
  type: 'call:playback'
  callId: string
  /** The flush generation this report is about; reports of an older one are ignored. */
  epoch: number
  /** Milliseconds of this epoch's audio the loudspeaker has played. */
  playedMs: number
  /** Highest `call:audio-out` seq received in this epoch (-1: none yet). */
  upToSeq: number
  /** Sound is coming out of the loudspeaker right now. */
  playing: boolean
}

/** Round-trip probe: the desktop answers `call:pong` with the same `t`. */
export interface CallPingRequest {
  type: 'call:ping'
  callId: string
  t: number
}

/** A chunk of the agent's voice. Play chunks of one epoch in `seq` order, back to back. */
export interface CallAudioOutEvent {
  type: 'call:audio-out'
  callId: string
  epoch: number
  /** Starts at 0 in each epoch. */
  seq: number
  sampleRate: number
  pcm: string
}

/** Stop playing, drop everything queued, and start the new `epoch` (older chunks are stale). */
export interface CallFlushEvent {
  type: 'call:flush'
  callId: string
  epoch: number
}

/** What the call screen needs from the engine's events (a slimmed mirror of `CallEvent`). */
export type CallUiPayload =
  | { kind: 'phase'; phase: CallWirePhase }
  | { kind: 'partial'; text: string }
  | { kind: 'turn'; text: string }
  | { kind: 'agent-text'; text: string }
  | { kind: 'agent-sentence'; text: string }
  | { kind: 'agent-finished'; text: string }
  | { kind: 'interrupted'; spokenText: string }
  | { kind: 'latency'; totalMs?: number }
  | { kind: 'error'; code: string; message: string; fatal: boolean }

export interface CallUiEvent {
  type: 'call:event'
  callId: string
  event: CallUiPayload
}

export type CallEndReason = 'hangup' | 'error' | 'closed' | 'replaced'

/** The desktop ended the call (a fatal error, a newer call from the same phone). */
export interface CallEndedEvent {
  type: 'call:ended'
  callId: string
  reason: CallEndReason
}

export interface CallPongEvent {
  type: 'call:pong'
  callId: string
  t: number
}
