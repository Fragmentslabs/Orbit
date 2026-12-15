import type { SoundModelSpec, SoundVariant } from '@shared/sound-gen'

export interface SoundProgress {
  stage: 'loading' | 'generating'
}

export interface GenerateInput {
  model: SoundModelSpec
  prompt: string
  negativePrompt?: string
  durationSeconds: number
  steps: number
  seed: number
  cfgScale?: number
  /** Abort = stop as soon as the runtime allows and reject with a `cancelled` error. */
  signal: AbortSignal
  onProgress: (progress: SoundProgress) => void
}

export interface SoundAudio {
  /** A WAV file. */
  wav: Uint8Array
  /** Duration read from the WAV header. */
  durationMs: number
}

export interface SoundEngineStatus {
  running: boolean
  variant?: SoundVariant
}

/**
 * The port a sound runtime implements. The application layer depends on THIS interface and never
 * on a runtime: sa3.cpp, a Python helper, MLX or a cloud API are adapters that satisfy the same
 * contract, picked when the setup points at one.
 */
export interface SoundEnginePort {
  /** The id of the runtime it runs (`sa3cpp`). */
  readonly engine: string
  generate(input: GenerateInput): Promise<SoundAudio>
  status(): SoundEngineStatus
  /** Stops the runtime process, if there is one. Safe to call at any time. */
  release(): Promise<void>
}
