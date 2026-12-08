import type { FrameClassifier } from './silero-vad'

/** The slice of `sherpa-onnx-node`'s `Vad` this adapter uses (same shape `voice/parakeet.ts` loads). */
export interface SherpaVadInstance {
  acceptWaveform(samples: Float32Array): void
  isDetected(): boolean
  isEmpty(): boolean
  pop(): void
}

export interface SherpaVadModule {
  Vad: new (config: Record<string, unknown>, bufferSizeInSeconds: number) => SherpaVadInstance
}

export interface SherpaClassifierOptions {
  readonly sherpa: SherpaVadModule
  /** Path of `silero_vad.onnx` (`sileroVadPath()` once `ensureSileroVad()` has fetched it). */
  readonly modelPath: string
  readonly sampleRate?: number
  /** Silero's speech threshold (default 0.5). */
  readonly threshold?: number
}

/** Silero expects windows of exactly 512 samples at 16 kHz. */
export const SILERO_WINDOW = 512

/**
 * `FrameClassifier` over sherpa-onnx's Silero VAD.
 *
 * sherpa exposes the detector's decision (`isDetected`), not the raw probability, so the result is
 * 1 or 0. It is configured with the shortest speech/silence durations it allows: debouncing is the
 * job of `SileroVad`, and sherpa's own segment queue is drained on every window so memory stays flat.
 */
export function createSherpaClassifier(options: SherpaClassifierOptions): FrameClassifier {
  const sampleRate = options.sampleRate ?? 16000
  const create = (): SherpaVadInstance =>
    new options.sherpa.Vad(
      {
        sileroVad: {
          model: options.modelPath,
          threshold: options.threshold ?? 0.5,
          minSilenceDuration: 0.1,
          minSpeechDuration: 0.05,
          windowSize: SILERO_WINDOW,
          maxSpeechDuration: 30,
        },
        sampleRate,
        numThreads: 1,
        provider: 'cpu',
        debug: false,
      },
      30,
    )
  let vad = create()
  return {
    windowSize: SILERO_WINDOW,
    classify(window) {
      vad.acceptWaveform(window)
      const detected = vad.isDetected()
      while (!vad.isEmpty()) vad.pop()
      return detected ? 1 : 0
    },
    // The addon has no documented reset: a fresh instance is the safe way to drop its context.
    reset() {
      vad = create()
    },
  }
}
