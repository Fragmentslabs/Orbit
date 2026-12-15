/**
 * Every failure the voice engine reports to its callers. The code is what the UI and the tests
 * look at; the message is for a human and for the log.
 */
export type VoiceEngineErrorCode =
  | 'invalid-request' // the request does not make sense for the model
  | 'unknown-model' // the id is not in the catalog
  | 'model-not-installed' // the weights are not on disk
  | 'engine-unavailable' // no adapter, or no runtime binary, for the model's engine
  | 'engine-failed' // the runtime ran and failed
  | 'download-failed'
  | 'license-not-accepted' // the model's licence needs an acceptance that was not given
  | 'consent-required' // cloning without the declaration
  | 'reference-invalid' // the reference recording cannot be used (empty, too long, unreadable)
  | 'not-found' // a voice or a recording that does not exist
  | 'cancelled'

export class VoiceEngineError extends Error {
  readonly code: VoiceEngineErrorCode

  constructor(code: VoiceEngineErrorCode, message: string) {
    super(message)
    this.name = 'VoiceEngineError'
    this.code = code
  }
}

export function isCancelled(err: unknown): boolean {
  return err instanceof VoiceEngineError && err.code === 'cancelled'
}

/** Normalises anything thrown into a `VoiceEngineError` (an abort becomes `cancelled`). */
export function toVoiceError(err: unknown, fallback: VoiceEngineErrorCode = 'engine-failed'): VoiceEngineError {
  if (err instanceof VoiceEngineError) return err
  if (err instanceof Error && (err.name === 'AbortError' || err.message === 'cancelled')) {
    return new VoiceEngineError('cancelled', 'cancelled')
  }
  return new VoiceEngineError(fallback, err instanceof Error ? err.message : String(err))
}
