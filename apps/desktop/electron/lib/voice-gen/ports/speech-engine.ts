import type { SpeechModelSpec } from '@shared/voice-gen'
import type { ResolvedSynthesis } from '../domain/synthesis'

/**
 * The port a speech runtime implements. The application layer depends on THIS interface and
 * never on a runtime: audio.cpp, a Python helper, MLX or a cloud API are adapters that satisfy
 * the same contract, picked by the `engine` field of the model's declaration.
 *
 * The contract every adapter has to pass lives in `../contract/*.contract.ts`.
 */

export interface SpeechProgress {
  stage: 'loading' | 'synthesizing'
}

/** The reference recording of a cloned voice, already converted for the runtime. */
export interface SpeechReference {
  /** Absolute path of a mono WAV the runtime can read. */
  path: string
  /** The exact words of the recording. */
  transcript: string
}

export interface SynthesizeInput {
  model: SpeechModelSpec
  /** Absolute path of each installed file, by role. */
  paths: { model: string }
  synthesis: ResolvedSynthesis
  /** Present when `synthesis.voice` is a cloned voice. */
  reference?: SpeechReference
  /** Abort = stop as soon as the runtime allows and reject with a `cancelled` error. */
  signal: AbortSignal
  onProgress: (progress: SpeechProgress) => void
}

export interface SpeechAudio {
  /** A WAV file. The duration is read from its header by the application. */
  wav: Uint8Array
}

export interface SpeechEngineStatus {
  running: boolean
  modelId?: string
}

export interface SpeechEnginePort {
  /** The `engine` id of the models it runs. */
  readonly engine: string
  synthesize(input: SynthesizeInput): Promise<SpeechAudio>
  status(): SpeechEngineStatus
  /** Gives back the memory (stops the runtime, unloads the model). Safe to call at any time. */
  release(): Promise<void>
}
