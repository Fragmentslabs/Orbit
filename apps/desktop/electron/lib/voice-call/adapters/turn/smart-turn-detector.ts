import type { TurnDetectionInput, TurnDetector, TurnVerdict } from '@orbit/voice-call'
import { N_FRAMES, N_MELS, SAMPLE_RATE, logMelFeatures } from './mel-features'
import { pcm16ToFloat, resample } from './resample'

/** What the detector needs from an inference engine: features in, probability of "turn is over" out. */
export interface SmartTurnRunner {
  run(features: Float32Array, shape: readonly number[]): Promise<number>
}

export interface SmartTurnOptions {
  /** `complete` is true at or above this probability. Default 0.5. */
  threshold?: number
  /** Less audio than this is not judged. Default 300 ms. */
  minAudioMs?: number
}

const MODEL_SHAPE = [1, N_MELS, N_FRAMES] as const

/**
 * `TurnDetector` backed by the Smart Turn v3 audio model.
 *
 * Safe default when there is nothing to judge (no audio, or under `minAudioMs`): the verdict is
 * "not complete" with confidence 0. Cutting a person off mid-sentence is the costly mistake, while a
 * wrong "not complete" only delays the reply until the call's own silence timeout, which stays the
 * backstop. Confidence 0 tells the caller that the detector abstained rather than voted.
 *
 * The same applies if inference throws: the error propagates so the caller can fall back to its
 * heuristics, it is never converted into a "complete" verdict.
 */
export class SmartTurnDetector implements TurnDetector {
  readonly id = 'smart-turn-v3'
  private readonly threshold: number
  private readonly minAudioMs: number

  constructor(
    private readonly runner: SmartTurnRunner,
    options: SmartTurnOptions = {},
  ) {
    this.threshold = options.threshold ?? 0.5
    this.minAudioMs = options.minAudioMs ?? 300
  }

  async evaluate(input: TurnDetectionInput): Promise<TurnVerdict> {
    const tail = input.audioTail
    if (!tail || tail.sampleRate <= 0) return ABSTAIN
    const durationMs = (tail.samples.length / tail.sampleRate) * 1000
    if (durationMs < this.minAudioMs) return ABSTAIN

    const audio = resample(pcm16ToFloat(tail.samples), tail.sampleRate, SAMPLE_RATE)
    const features = logMelFeatures(audio)
    const probability = clamp01(await this.runner.run(features, MODEL_SHAPE))
    return { complete: probability >= this.threshold, confidence: probability }
  }
}

const ABSTAIN: TurnVerdict = { complete: false, confidence: 0 }

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}
