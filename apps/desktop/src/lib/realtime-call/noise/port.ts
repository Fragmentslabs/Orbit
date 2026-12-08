/**
 * Noise suppression of the call microphone, as a port. The audio session knows only this contract:
 * a provider builds one Web Audio node that sits between the microphone and the capture worklet.
 * What runs inside (RNNoise, GTCRN, a future model) is the provider's business, so adding one is a
 * new file plus one `register` call — nothing else changes (open/closed, dependency inversion).
 */

/** A suppressor ready to be wired into an audio graph. */
export interface NoiseSuppressorInstance {
  /** Receives the microphone and emits the cleaned signal (one node, mono in and out). */
  readonly node: AudioNode
  /** Frees the node and whatever it holds (wasm memory, workers). */
  dispose(): void
}

export interface NoiseSuppressorProvider {
  /** Stable id stored in the settings (lowercase letters, digits and dashes). */
  readonly id: string
  /** Sample rate the model needs; the capture context is created with it. */
  readonly sampleRate: number
  /** Builds the node in `context`. May load assets; rejects when it cannot. */
  create(context: AudioContext): Promise<NoiseSuppressorInstance>
}

/** What a list of options needs to show (the labels live in the i18n files, keyed by `id`). */
export interface NoiseSuppressorOption {
  readonly id: string
}
