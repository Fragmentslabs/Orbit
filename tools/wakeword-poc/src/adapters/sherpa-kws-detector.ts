import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createRequire } from "node:module"
import { pcm16ToFloat } from "../audio/resample.ts"
import { WAKE_WORD_SAMPLE_RATE, type WakeWordDetection, type WakeWordDetector } from "../ports/wake-word-detector.ts"

const require = createRequire(import.meta.url)

export interface SherpaKwsModelFiles {
  encoder: string
  decoder: string
  joiner: string
  tokens: string
}

export interface SherpaKwsOptions {
  id: string
  model: SherpaKwsModelFiles
  /**
   * Pre-tokenised keyword lines in the sherpa-onnx keywords format, e.g.
   * `AO1 R B AH0 T :2.0 #0.25 @orbit`. Lines sharing the same `@name` are
   * spelling variants of one keyword.
   */
  keywordLines: string[]
  /** Global boosting score applied to lines without `:boost`. */
  keywordsScore?: number
  /** Global trigger threshold applied to lines without `#threshold`. */
  keywordsThreshold?: number
  numTrailingBlanks?: number
  maxActivePaths?: number
  numThreads?: number
  /** Recorded as the detection `score`: the engine only emits a decision. */
  reportedScore?: number
}

/** sherpa-onnx open-vocabulary keyword spotting (streaming zipformer transducer). */
export class SherpaKwsDetector implements WakeWordDetector {
  readonly id: string
  private spotter: any
  private stream: any
  private consumed = 0
  private disposed = false
  private readonly keywordsPath: string
  private readonly score: number

  constructor(private readonly opts: SherpaKwsOptions) {
    this.id = opts.id
    this.score = opts.reportedScore ?? opts.keywordsThreshold ?? 0.25
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-kws-"))
    this.keywordsPath = path.join(dir, "keywords.txt")
    fs.writeFileSync(this.keywordsPath, opts.keywordLines.join("\n") + "\n")
    const sherpa = require("sherpa-onnx-node")
    this.spotter = new sherpa.KeywordSpotter({
      featConfig: { sampleRate: WAKE_WORD_SAMPLE_RATE, featureDim: 80 },
      modelConfig: {
        transducer: { encoder: opts.model.encoder, decoder: opts.model.decoder, joiner: opts.model.joiner },
        tokens: opts.model.tokens,
        numThreads: opts.numThreads ?? 1,
        provider: "cpu",
        debug: 0,
      },
      maxActivePaths: opts.maxActivePaths ?? 4,
      numTrailingBlanks: opts.numTrailingBlanks ?? 1,
      keywordsScore: opts.keywordsScore ?? 1.0,
      keywordsThreshold: opts.keywordsThreshold ?? 0.25,
      keywordsFile: this.keywordsPath,
    })
    this.stream = this.spotter.createStream()
  }

  get samplesConsumed(): number {
    return this.consumed
  }

  async accept(frame: Int16Array): Promise<WakeWordDetection[]> {
    if (this.disposed) throw new Error("detector disposed")
    if (frame.length === 0) return []
    this.consumed += frame.length
    this.stream.acceptWaveform({ sampleRate: WAKE_WORD_SAMPLE_RATE, samples: pcm16ToFloat(frame) })
    const out: WakeWordDetection[] = []
    while (this.spotter.isReady(this.stream)) {
      this.spotter.decode(this.stream)
      const r = this.spotter.getResult(this.stream)
      if (r && r.keyword) {
        out.push({
          keyword: String(r.keyword).replace(/^@/, "").toLowerCase(),
          score: this.score,
          timestampMs: Math.round((this.consumed / WAKE_WORD_SAMPLE_RATE) * 1000),
        })
        this.spotter.reset(this.stream)
      }
    }
    return out
  }

  reset(): void {
    if (this.disposed) throw new Error("detector disposed")
    this.stream = this.spotter.createStream()
    this.consumed = 0
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.stream = null
    this.spotter = null
    try {
      fs.rmSync(path.dirname(this.keywordsPath), { recursive: true, force: true })
    } catch {
      // temp dir already gone
    }
  }
}
