import type { SttCapture } from './stt-capture'

/**
 * Speech that started while the agent was busy and now becomes the start of the person's next
 * turn. The words already recognised are never lost: they move with it.
 */
export interface SpeechHandover {
  /** The still-open recognition session, when there is one. */
  readonly capture: SttCapture | null
  /** Text already recognised and no longer attached to a session. */
  readonly text: string
  /** The person is still talking. */
  readonly speechActive: boolean
  /** Clock time the speech stopped, when it did. */
  readonly silenceStartedAt: number
}
