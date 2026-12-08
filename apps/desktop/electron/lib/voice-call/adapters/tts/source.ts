/** One block of synthesized audio as the main-process engines produce it. */
export interface SynthesizedAudio {
  /** PCM16 little-endian mono. */
  readonly pcm: Buffer
  readonly sampleRate: number
}

export interface SynthesisInput {
  readonly text: string
  readonly voice?: string
  readonly lang?: string
  readonly speed?: number
}

/**
 * Where the adapter gets audio from. The real one is `synthesizeStream` (voice/index.ts): the
 * local Supertonic engine or the provider route, per the user's audio priority.
 */
export type SynthesisSource = (input: SynthesisInput, signal: AbortSignal) => AsyncIterable<SynthesizedAudio>

/** Real wiring, imported lazily so loading the adapters does not pull Electron in. */
export const desktopSynthesisSource: SynthesisSource = async function* (input, signal) {
  const { synthesizeStream } = await import('../../../voice')
  yield* synthesizeStream(input, signal)
}
