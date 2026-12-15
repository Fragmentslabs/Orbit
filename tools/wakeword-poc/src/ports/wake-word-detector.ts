/**
 * Port for a streaming wake word detector.
 *
 * The caller feeds PCM16 mono 16 kHz frames of any size and receives the
 * detections that completed while that frame was consumed. A detector never
 * touches the microphone, the network or the UI: it only sees samples.
 */

export const WAKE_WORD_SAMPLE_RATE = 16000

export interface WakeWordDetection {
  /** Keyword id as configured on the adapter (not a spelling variant). */
  keyword: string
  /**
   * Confidence in [0, 1] when the engine exposes one. Engines that only emit a
   * decision (sherpa-onnx KWS) report the threshold they were configured with,
   * so the value is the operating point, not a per-event probability.
   */
  score: number
  /**
   * Stream time, in milliseconds since construction or the last `reset()`, of
   * the end of the last sample that had been consumed when the detection fired.
   * This is when the application would know about it, so
   * `timestampMs - wordEndMs` is the detection latency.
   */
  timestampMs: number
}

export interface WakeWordDetector {
  /** Stable adapter id, e.g. `sherpa-kws:zh-en:en`. */
  readonly id: string
  /** Samples consumed since construction or the last `reset()`. */
  readonly samplesConsumed: number
  /**
   * Feed one frame (any length, including 0) and get the detections it completed.
   * Async because ONNX Runtime for Node is; synchronous engines resolve immediately.
   * Calls must be awaited one at a time (the stream is ordered).
   */
  accept(frame: Int16Array): Promise<WakeWordDetection[]>
  /** Forget all audio context; the stream clock restarts at 0. */
  reset(): void
  /** Release native resources. Idempotent; `accept` after `dispose` throws. */
  dispose(): void
}
