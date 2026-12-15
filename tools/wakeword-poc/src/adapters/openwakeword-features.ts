/**
 * openWakeWord feature front-end (Apache-2.0 code, re-implemented here in Node):
 *   PCM16 16 kHz -> melspectrogram.onnx -> embedding_model.onnx -> one 96-d embedding per 80 ms.
 * The two feature ONNX models come from the openWakeWord v0.5.1 release.
 * Their licence is NOT clearly Apache-2.0 (see REPORT.md): PoC use only.
 */
import { createRequire } from "node:module"
const ort = createRequire(import.meta.url)("onnxruntime-node")

export const CHUNK = 1280 // 80 ms
const MEL_CONTEXT = 160 * 3
const MEL_BINS = 32
const EMB_WINDOW = 76
export const EMB_DIM = 96
export const HEAD_FRAMES = 16

export interface FeatureModels {
  mel: any
  emb: any
}

export async function loadFeatureModels(melPath: string, embPath: string, threads = 1): Promise<FeatureModels> {
  const opts = { intraOpNumThreads: threads, interOpNumThreads: 1, executionProviders: ["cpu"] }
  return { mel: await ort.InferenceSession.create(melPath, opts), emb: await ort.InferenceSession.create(embPath, opts) }
}

/** Streaming extractor: push whole 1280-sample chunks, get one embedding each. */
export class FeatureExtractor {
  private raw = new Float32Array(CHUNK + MEL_CONTEXT) // last samples, int16 scale
  private mel: Float32Array[] = []
  constructor(private readonly m: FeatureModels) {
    for (let i = 0; i < EMB_WINDOW; i++) this.mel.push(new Float32Array(MEL_BINS).fill(1))
  }

  reset(): void {
    this.raw.fill(0)
    this.mel = []
    for (let i = 0; i < EMB_WINDOW; i++) this.mel.push(new Float32Array(MEL_BINS).fill(1))
  }

  async pushChunk(chunk: Int16Array): Promise<Float32Array> {
    if (chunk.length !== CHUNK) throw new Error(`chunk must be ${CHUNK} samples`)
    this.raw.copyWithin(0, CHUNK)
    for (let i = 0; i < CHUNK; i++) this.raw[MEL_CONTEXT + i] = chunk[i]
    const melOut = await this.m.mel.run({ input: new ort.Tensor("float32", this.raw, [1, this.raw.length]) })
    const data = melOut.output.data as Float32Array
    const frames = melOut.output.dims[2] as number
    for (let f = 0; f < frames; f++) {
      const row = new Float32Array(MEL_BINS)
      for (let b = 0; b < MEL_BINS; b++) row[b] = data[f * MEL_BINS + b] / 10 + 2
      this.mel.push(row)
    }
    if (this.mel.length > EMB_WINDOW + 64) this.mel.splice(0, this.mel.length - EMB_WINDOW)
    const win = new Float32Array(EMB_WINDOW * MEL_BINS)
    const start = this.mel.length - EMB_WINDOW
    for (let f = 0; f < EMB_WINDOW; f++) win.set(this.mel[start + f], f * MEL_BINS)
    const e = await this.m.emb.run({ input_1: new ort.Tensor("float32", win, [1, EMB_WINDOW, MEL_BINS, 1]) })
    return Float32Array.from(e.conv2d_19.data as Float32Array)
  }
}

/** Embedding of digital silence, used to prime the head's 16-frame window. */
export async function silenceEmbedding(m: FeatureModels): Promise<Float32Array> {
  const fx = new FeatureExtractor(m)
  let e = new Float32Array(EMB_DIM)
  for (let i = 0; i < 20; i++) e = await fx.pushChunk(new Int16Array(CHUNK))
  return e
}
