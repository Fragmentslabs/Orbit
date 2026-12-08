import { createRequire } from 'node:module'
import type { SmartTurnRunner } from './smart-turn-detector'

/** The slice of `onnxruntime-node` this runner uses (the package is loaded lazily, never at import). */
interface OrtSession {
  inputNames: readonly string[]
  outputNames: readonly string[]
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: ArrayLike<number> }>>
  release?(): Promise<void>
}
interface OrtModule {
  InferenceSession: { create(path: string, options: Record<string, unknown>): Promise<OrtSession> }
  Tensor: new (type: 'float32', data: Float32Array, dims: readonly number[]) => unknown
}

export interface OnnxRunnerOptions {
  modelPath: string
  /** CPU threads used by one inference. Default 1: the call must not steal cores from the audio path. */
  threads?: number
  /** Test seam: replaces the lazy `require('onnxruntime-node')`. */
  loadOrt?: () => OrtModule
}

/**
 * Runs the Smart Turn ONNX graph on onnxruntime-node (CPU provider). The model is 8 MB and one
 * inference takes a few milliseconds, so it runs in the process that owns the call, like the other
 * small voice models; only the 400 MB memory embedder needs a utility process.
 *
 * The native module and the session are created on the first `run`, not at import time.
 */
export class OnnxSmartTurnRunner implements SmartTurnRunner {
  private session: Promise<OrtSession> | null = null
  private ort: OrtModule | null = null

  constructor(private readonly options: OnnxRunnerOptions) {}

  private open(): Promise<OrtSession> {
    if (!this.session) {
      const load = this.options.loadOrt ?? (() => createRequire(import.meta.url)('onnxruntime-node') as OrtModule)
      this.session = (async () => {
        const ort = load()
        this.ort = ort
        return ort.InferenceSession.create(this.options.modelPath, {
          executionProviders: ['cpu'],
          graphOptimizationLevel: 'all',
          enableCpuMemArena: false,
          intraOpNumThreads: this.options.threads ?? 1,
          interOpNumThreads: 1,
        })
      })()
      this.session.catch(() => {
        this.session = null
      })
    }
    return this.session
  }

  async run(features: Float32Array, shape: readonly number[]): Promise<number> {
    const session = await this.open()
    const tensor = new (this.ort as OrtModule).Tensor('float32', features, shape)
    const outputs = await session.run({ [session.inputNames[0]]: tensor })
    const value = outputs[session.outputNames[0]]?.data[0]
    if (typeof value !== 'number') throw new Error('Smart Turn model returned no output')
    return value
  }

  async dispose(): Promise<void> {
    const session = this.session
    this.session = null
    this.ort = null
    if (session) await (await session).release?.()
  }
}
