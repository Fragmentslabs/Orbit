export type CallErrorCode =
  | 'stt-unavailable'
  | 'tts-unavailable'
  | 'agent-failed'
  | 'audio-source-failed'
  | 'audio-sink-failed'
  | 'internal'

/** A failure of the call. `fatal` means the session cannot continue and moves to `ended`. */
export interface CallError {
  readonly code: CallErrorCode
  readonly message: string
  readonly fatal: boolean
  readonly cause?: unknown
}
