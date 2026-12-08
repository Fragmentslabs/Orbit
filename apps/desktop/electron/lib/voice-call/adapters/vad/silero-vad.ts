import type { PcmChunk, VadResult, VoiceActivityDetector } from '@orbit/voice-call'
import { FrameBuffer } from './frame-buffer'

/**
 * Judges one window of audio. `probability` is the chance (0..1) that the window holds speech.
 * Stateful: models like Silero carry context from one window to the next.
 */
export interface FrameClassifier {
  /** Samples per window, exactly (512 at 16 kHz for Silero). */
  readonly windowSize: number
  classify(window: Float32Array): number
  /** Forgets the context of the previous windows. */
  reset(): void
}

export interface SileroVadOptions {
  readonly classifier: FrameClassifier
  readonly sampleRate?: number
  /** Probability from which a window counts as speech (default 0.5). */
  readonly threshold?: number
  /** Windows of non-speech tolerated before speech is declared over (default 8, ~250 ms at 512/16 kHz). */
  readonly hangoverWindows?: number
  /** Consecutive speech windows before speech is declared (default 2, ~64 ms). */
  readonly onsetWindows?: number
}

/**
 * `VoiceActivityDetector` over a window classifier (Silero through `sherpa-onnx-node`, see
 * `createSherpaClassifier`). It accepts audio of any chunk size, buffers it into the model's
 * window and applies a small debounce of its own, so a single noisy window does not flip the
 * verdict.
 */
export class SileroVad implements VoiceActivityDetector {
  readonly id = 'silero'
  readonly sampleRate: number
  private readonly classifier: FrameClassifier
  private readonly frames: FrameBuffer
  private readonly threshold: number
  private readonly onsetWindows: number
  private readonly hangoverWindows: number
  private speaking = false
  private speechRun = 0
  private quietRun = 0
  private probability = 0

  constructor(options: SileroVadOptions) {
    this.classifier = options.classifier
    this.sampleRate = options.sampleRate ?? 16000
    this.frames = new FrameBuffer(options.classifier.windowSize)
    this.threshold = options.threshold ?? 0.5
    this.onsetWindows = Math.max(1, options.onsetWindows ?? 2)
    this.hangoverWindows = Math.max(1, options.hangoverWindows ?? 8)
  }

  analyze(chunk: PcmChunk): VadResult {
    if (chunk.sampleRate !== this.sampleRate) {
      throw new RangeError(`SileroVad expects ${this.sampleRate} Hz audio, got ${chunk.sampleRate} Hz`)
    }
    let peak = 0
    let sawWindow = false
    for (const window of this.frames.push(chunk.samples)) {
      sawWindow = true
      const probability = clamp01(this.classifier.classify(toFloat(window)))
      this.advance(probability >= this.threshold)
      this.probability = probability
      peak = Math.max(peak, probability)
    }
    return { probability: sawWindow ? peak : this.probability, isSpeech: this.speaking }
  }

  reset(): void {
    this.frames.reset()
    this.classifier.reset()
    this.speaking = false
    this.speechRun = 0
    this.quietRun = 0
    this.probability = 0
  }

  private advance(speech: boolean): void {
    if (this.speaking) {
      this.quietRun = speech ? 0 : this.quietRun + 1
      if (this.quietRun >= this.hangoverWindows) {
        this.speaking = false
        this.speechRun = 0
      }
      return
    }
    this.speechRun = speech ? this.speechRun + 1 : 0
    if (this.speechRun >= this.onsetWindows) {
      this.speaking = true
      this.quietRun = 0
      this.speechRun = 0
    }
  }
}

function toFloat(window: Int16Array): Float32Array {
  const out = new Float32Array(window.length)
  for (let i = 0; i < window.length; i++) out[i] = window[i] / 32768
  return out
}

const clamp01 = (value: number): number => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0)
