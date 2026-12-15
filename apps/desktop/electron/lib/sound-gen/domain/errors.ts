export type SoundErrorCode =
  | 'busy'
  | 'cancelled'
  | 'engine-unavailable'
  | 'generation-failed'
  | 'invalid-request'
  | 'setup'

/** An error the renderer can act on: the code crosses the IPC bridge as `"<code>: <message>"`. */
export class SoundEngineError extends Error {
  constructor(
    readonly code: SoundErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'SoundEngineError'
  }
}
