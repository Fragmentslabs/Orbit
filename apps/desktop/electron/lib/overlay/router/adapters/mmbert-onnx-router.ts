import path from 'node:path'
import { createRequire } from 'node:module'
import { calibratedProbabilities } from '../application/calibrate'
import { MODEL_INTENTS } from '../domain/intents'
import type { IntentRouter, RouteRequest, RouteResult } from '../ports/intent-router'
import { GemmaBpeTokenizer } from './gemma-bpe-tokenizer'

/** The slice of `onnxruntime-node` used here (loaded lazily, like the Smart Turn runner does). */
interface OrtSession {
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: ArrayLike<number> }>>
  release?(): Promise<void>
}
interface OrtModule {
  InferenceSession: { create(file: string, options: Record<string, unknown>): Promise<OrtSession> }
  Tensor: new (type: 'int64', data: BigInt64Array, dims: readonly number[]) => unknown
}

export interface MmbertRouterOptions {
  /** Folder with `tokenizer.json` and `onnx/model_int8.onnx`. */
  readonly modelDir: string
  /** Temperature fitted on the eval set. */
  readonly temperature: number
  /** Calibrated probability below which the router abstains. */
  readonly threshold: number
  readonly maxTokens?: number
  readonly threads?: number
  /** Test seam: replaces the lazy `require('onnxruntime-node')`. */
  readonly loadOrt?: () => OrtModule
}

/**
 * The model was fine-tuned on lowercase sentences without punctuation (98% of the training rows are
 * lowercase), and cased input measurably lowers its confidence ("abre o Spotify" abstains where
 * "abre o spotify" does not). Line breaks and tabs are also absent from training and the Hugging Face
 * split treats them differently from spaces.
 */
export function prepareText(text: string): string {
  return text.toLowerCase().replace(/[.,;:!?¿¡"“”]/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Fine-tuned mmBERT-small int8 sequence classifier (12 intents) on onnxruntime-node, CPU provider.
 * The session and the tokenizer are created on the first `route` and released by `dispose`; nothing is
 * resident otherwise. Logits are divided by the fitted temperature before the softmax, and the
 * adapter abstains below the fitted threshold.
 */
export class MmbertOnnxRouter implements IntentRouter {
  readonly name = 'mmbert-small-int8'
  private opening: Promise<{ session: OrtSession; ort: OrtModule; tokenizer: GemmaBpeTokenizer }> | null = null

  constructor(private readonly options: MmbertRouterOptions) {}

  private open() {
    if (!this.opening) {
      this.opening = (async () => {
        const ort = (this.options.loadOrt ?? (() => createRequire(import.meta.url)('onnxruntime-node') as OrtModule))()
        const tokenizer = GemmaBpeTokenizer.fromFile(path.join(this.options.modelDir, 'tokenizer.json'), this.options.maxTokens ?? 48)
        const session = await ort.InferenceSession.create(path.join(this.options.modelDir, 'onnx', 'model_int8.onnx'), {
          executionProviders: ['cpu'],
          graphOptimizationLevel: 'all',
          enableCpuMemArena: false,
          intraOpNumThreads: this.options.threads ?? 2,
          interOpNumThreads: 1,
        })
        return { session, ort, tokenizer }
      })()
      this.opening.catch(() => {
        this.opening = null
      })
    }
    return this.opening
  }

  /** Loads the model now (the first inference otherwise pays for it). */
  async warm(): Promise<void> {
    await this.open()
  }

  get loaded(): boolean {
    return this.opening !== null
  }

  async route(request: RouteRequest): Promise<RouteResult> {
    const text = request.utterance.trim()
    if (!text) return { intent: 'unknown', confidence: 0, abstain: true }
    const { session, ort, tokenizer } = await this.open()
    const { ids } = tokenizer.encode(prepareText(text))
    const input = new BigInt64Array(ids.map(BigInt))
    const mask = new BigInt64Array(ids.length).fill(1n)
    const out = await session.run({
      input_ids: new ort.Tensor('int64', input, [1, ids.length]),
      attention_mask: new ort.Tensor('int64', mask, [1, ids.length]),
    })
    const logits = out.logits?.data
    if (!logits || logits.length !== MODEL_INTENTS.length) throw new Error('router model returned an unexpected output')
    const probabilities = calibratedProbabilities(logits, this.options.temperature)
    let best = 0
    for (let i = 1; i < probabilities.length; i++) if (probabilities[i] > probabilities[best]) best = i
    const confidence = probabilities[best]
    return { intent: MODEL_INTENTS[best], confidence, abstain: confidence < this.options.threshold }
  }

  async dispose(): Promise<void> {
    const opening = this.opening
    this.opening = null
    if (opening) await (await opening.catch(() => null))?.session.release?.()
  }
}
