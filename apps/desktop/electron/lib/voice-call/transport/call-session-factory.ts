import type { AudioSink, CallSession } from '@orbit/voice-call'

/** What the phone asked for when it opened the call. */
export interface CallStartOptions {
  /** The chat the call talks in. */
  readonly sessionId: string
  /** The person's language ("pt", "en"); undefined means detect. */
  readonly language?: string
}

/**
 * Builds the engine of one call around the audio sink the transport gives it (the sink plays on
 * the phone). The transport knows nothing of STT, TTS, VAD or the agent: whoever composes the
 * session (`voice-call/composition`) hands the sink to the engine's ports and returns the
 * session. It may be async (a model has to load). The returned session is NOT started: the
 * transport calls `start()` and owns `hangUp()`.
 */
export type CallSessionFactory = (sink: AudioSink, options: CallStartOptions) => CallSession | Promise<CallSession>

let registered: CallSessionFactory | null = null

/** The integrator registers the factory once at start-up (null removes it). */
export function setCallSessionFactory(factory: CallSessionFactory | null): void {
  registered = factory
}

export function getCallSessionFactory(): CallSessionFactory | null {
  return registered
}

/** Whether a phone may be told "the streaming call is available". */
export function isRealtimeCallAvailable(): boolean {
  return registered !== null
}
