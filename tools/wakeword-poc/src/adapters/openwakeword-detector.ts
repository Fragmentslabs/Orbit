import fs from "node:fs"
import { EMB_DIM, FeatureExtractor, HEAD_FRAMES, CHUNK, silenceEmbedding, type FeatureModels } from "./openwakeword-features.ts"
import { WAKE_WORD_SAMPLE_RATE, type WakeWordDetection, type WakeWordDetector } from "../ports/wake-word-detector.ts"

/** Weights of the small trained head, as written by python/train_head.py. */
export interface HeadWeights {
  w1: number[][] // [hidden][16*96]
  b1: number[]
  w2: number[] // [hidden]
  b2: number
  mean: number[] // per-feature normalisation, length 16*96
  std: number[]
}

export interface OpenWakeWordOptions {
  id: string
  models: FeatureModels
  head: HeadWeights
  threshold: number
  /** Minimum gap between two detections. */
  refractoryMs?: number
  /** Called with every head score (one per 80 ms chunk); used by the evaluation to sweep thresholds offline. */
  onScore?: (timestampMs: number, score: number) => void
}

export function loadHead(file: string): HeadWeights {
  return JSON.parse(fs.readFileSync(file, "utf8"))
}

/**
 * openWakeWord-style detector: pretrained feature models + a custom head trained on
 * synthetic TTS speech. The head is a 1-hidden-layer MLP evaluated in plain JS.
 *
 * Frames of any size are buffered into 80 ms chunks; the stream stays ordered because
 * callers await each `accept`.
 */
export class OpenWakeWordDetector implements WakeWordDetector {
  readonly id: string
  private fx: FeatureExtractor
  private pending = new Int16Array(0)
  private consumed = 0
  private ring: Float32Array[] = []
  private lastDetectionMs = -1e9
  private disposed = false
  private silence: Float32Array

  private constructor(private readonly o: OpenWakeWordOptions, silence: Float32Array) {
    this.id = o.id
    this.fx = new FeatureExtractor(o.models)
    this.silence = silence
    this.primeRing()
  }

  static async create(o: OpenWakeWordOptions): Promise<OpenWakeWordDetector> {
    return new OpenWakeWordDetector(o, await silenceEmbedding(o.models))
  }

  private primeRing() {
    this.ring = Array.from({ length: HEAD_FRAMES }, () => this.silence)
  }

  get samplesConsumed(): number {
    return this.consumed
  }

  async accept(frame: Int16Array): Promise<WakeWordDetection[]> {
    if (this.disposed) throw new Error("detector disposed")
    if (frame.length === 0) return []
    this.consumed += frame.length
    const merged = new Int16Array(this.pending.length + frame.length)
    merged.set(this.pending, 0)
    merged.set(frame, this.pending.length)
    const out: WakeWordDetection[] = []
    let off = 0
    while (merged.length - off >= CHUNK) {
      const emb = await this.fx.pushChunk(merged.subarray(off, off + CHUNK))
      off += CHUNK
      this.ring.push(emb)
      this.ring.shift()
      const score = this.score()
      const nowMs = Math.round((this.consumed / WAKE_WORD_SAMPLE_RATE) * 1000)
      this.o.onScore?.(nowMs, score)
      if (score >= this.o.threshold && nowMs - this.lastDetectionMs >= (this.o.refractoryMs ?? 1500)) {
        this.lastDetectionMs = nowMs
        out.push({ keyword: "orbit", score, timestampMs: nowMs })
      }
    }
    this.pending = merged.slice(off)
    return out
  }

  private score(): number {
    const h = this.o.head
    const x = new Float32Array(HEAD_FRAMES * EMB_DIM)
    for (let f = 0; f < HEAD_FRAMES; f++) x.set(this.ring[f], f * EMB_DIM)
    for (let i = 0; i < x.length; i++) x[i] = (x[i] - h.mean[i]) / h.std[i]
    let z = h.b2
    for (let j = 0; j < h.w1.length; j++) {
      let a = h.b1[j]
      const w = h.w1[j]
      for (let i = 0; i < x.length; i++) a += w[i] * x[i]
      if (a > 0) z += a * h.w2[j]
    }
    return 1 / (1 + Math.exp(-z))
  }

  reset(): void {
    if (this.disposed) throw new Error("detector disposed")
    this.fx.reset()
    this.pending = new Int16Array(0)
    this.consumed = 0
    this.lastDetectionMs = -1e9
    this.primeRing()
  }

  dispose(): void {
    this.disposed = true
  }
}
