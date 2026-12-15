/**
 * Every failure the image engine reports to its callers. The code is what the UI and the tests
 * look at; the message is for a human and for the log.
 */
export type ImageEngineErrorCode =
  | 'invalid-request' // the request does not make sense for the model
  | 'unknown-model' // the id is not in the catalog
  | 'model-not-installed' // the weights are not on disk
  | 'engine-unavailable' // no adapter, or no runtime binary, for the model's engine
  | 'engine-failed' // the runtime ran and failed
  | 'download-failed'
  | 'not-found' // an image of the library that does not exist
  | 'cancelled'

export class ImageEngineError extends Error {
  readonly code: ImageEngineErrorCode

  constructor(code: ImageEngineErrorCode, message: string) {
    super(message)
    this.name = 'ImageEngineError'
    this.code = code
  }
}

export function isCancelled(err: unknown): boolean {
  return err instanceof ImageEngineError && err.code === 'cancelled'
}

/** Normalises anything thrown into an `ImageEngineError` (an abort becomes `cancelled`). */
export function toEngineError(err: unknown, fallback: ImageEngineErrorCode = 'engine-failed'): ImageEngineError {
  if (err instanceof ImageEngineError) return err
  if (err instanceof Error && (err.name === 'AbortError' || err.message === 'cancelled')) {
    return new ImageEngineError('cancelled', 'cancelled')
  }
  return new ImageEngineError(fallback, err instanceof Error ? err.message : String(err))
}
