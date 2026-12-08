import type { VoiceEngineId } from '@shared/voice'

/** Settings that decide which dictation engine runs and with what. */
export interface SttPreferences {
  readonly engine: VoiceEngineId
  readonly modelId: string | null
  /** `auto` lets the engine detect the language. */
  readonly language: string
  readonly threads?: number
}

export interface SttStartRequest extends SttPreferences {
  /** Rate of the PCM that will be pushed. */
  readonly sampleRate: number
}

/**
 * The slice of Orbit's dictation facade (`voice/index.ts`) the adapter uses. Injected so the
 * adapter is tested without an engine, and so another provider can replace the facade.
 */
export interface SttGateway {
  start(request: SttStartRequest, onPartial: (text: string) => void): Promise<{ id: string }>
  push(id: string, pcm: Buffer): void
  stop(id: string): Promise<{ text: string }>
  cancel(id: string): Promise<void>
}
