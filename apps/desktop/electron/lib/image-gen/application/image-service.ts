import type {
  GenerateRequest,
  ImportRequest,
  ImprovePromptRequest,
  ImprovePromptResult,
  ImageJobKind,
  ImageModelInfo,
  ImageModelKind,
  ImageModelSpec,
  ImageRecord,
  UpscaleRequest,
} from '@shared/image-gen'
import { ImageEngineError, toEngineError } from '../domain/errors'
import { pngSize, resolveGeneration } from '../domain/generation'
import { assessFit, downloadBytes } from '../domain/model-rules'
import type { EngineProgress } from '../ports/engine'
import type { ImageCodecPort } from '../ports/codec'
import type { EngineInstallerPort } from '../ports/engine-installer'
import type { ImageEventsPort, ImageLibraryPort, ModelCatalogPort, ModelStorePort } from '../ports/storage'
import type { EngineRegistry } from './engine-registry'
import { planEdit } from './edit-plan'
import { assertWritable, cleanPrompt, systemPromptFor, temperatureFor, userMessageFor } from './prompt-assistant'
import type { PromptWriterPort } from '../ports/prompt-writer'
import { isEmptyMask, resizeMask, tintMask } from '../domain/raster'

export interface ImageServiceDeps {
  catalog: ModelCatalogPort
  store: ModelStorePort
  library: ImageLibraryPort
  events: ImageEventsPort
  engines: EngineRegistry
  codec: ImageCodecPort
  /** Fetches the runtime binaries with the first model. Absent = they are always there (tests, headless use). */
  installer?: EngineInstallerPort
  /** Total memory of the machine, in GB. */
  totalMemGb: () => number
  now?: () => number
  newId?: () => string
  random?: () => number
}

interface Job {
  id: string
  kind: ImageJobKind
  controller: AbortController
}

/** How a job ended, for a caller that waits for it (the chat tools) instead of listening to events. */
export type JobOutcome = { ok: true; record: ImageRecord } | { ok: false; cancelled: boolean; message: string }

/** Emissions of the download progress at most this often — one per chunk would flood the IPC. */
const DOWNLOAD_EMIT_INTERVAL_MS = 100

/**
 * The use cases of the image engine: browse and install models, generate, enlarge, keep the
 * history. It talks only to ports (`ModelCatalogPort`, `ModelStorePort`, `ImageLibraryPort`,
 * `ImageEventsPort`) and to whatever adapter the `EngineRegistry` picks for a model, so nothing
 * here changes when a model or a runtime is swapped.
 *
 * One job runs at a time: the models are big and the machine is shared with the rest of the app.
 * The others wait in order, and a waiting job can be cancelled before it ever starts.
 */
export class ImageService {
  private tail: Promise<void> = Promise.resolve()
  private readonly jobs = new Map<string, Job>()
  private readonly downloads = new Map<string, AbortController>()
  private readonly downloadReceived = new Map<string, number>()
  private readonly downloadErrors = new Map<string, string>()
  /** Bytes of the engine that a running download fetches before the model (fixed when it starts). */
  private readonly downloadExtra = new Map<string, number>()
  private readonly now: () => number
  private readonly newId: () => string
  private readonly random: () => number

  constructor(private readonly deps: ImageServiceDeps) {
    this.now = deps.now ?? (() => Date.now())
    this.newId = deps.newId ?? (() => globalThis.crypto.randomUUID())
    this.random = deps.random ?? Math.random
  }

  // -------------------------------------------------------------------------
  // Models
  // -------------------------------------------------------------------------

  async models(): Promise<ImageModelInfo[]> {
    const specs = await this.deps.catalog.list()
    const memGb = this.deps.totalMemGb()
    const engine = await this.engineState()
    return Promise.all(
      specs.map(async (spec): Promise<ImageModelInfo> => {
        const stored = await this.deps.store.state(spec)
        const downloading = this.downloads.has(spec.id)
        // Without the engine a model is not usable: it shows as not installed so the download
        // button brings the engine (the weights already on disk are skipped).
        const needsEngine = !engine.installed
        const extra = downloading ? (this.downloadExtra.get(spec.id) ?? 0) : needsEngine ? engine.totalBytes : 0
        const state = stored.state === 'installed' && needsEngine ? 'not-installed' : stored.state
        const base = stored.receivedBytes + (needsEngine ? engine.receivedBytes : 0)
        return {
          spec,
          state: downloading ? 'downloading' : state,
          receivedBytes: downloading ? (this.downloadReceived.get(spec.id) ?? base) : base,
          totalBytes: downloadBytes(spec) + extra,
          fit: assessFit(spec, memGb),
          error: this.downloadErrors.get(spec.id),
        }
      }),
    )
  }

  /** Starts the download without waiting for it. `started: false` = it was already running. */
  async startDownload(modelId: string): Promise<{ started: boolean }> {
    const spec = await this.requireModel(modelId)
    if (this.downloads.has(spec.id)) return { started: false }
    const controller = new AbortController()
    this.downloads.set(spec.id, controller)
    this.downloadErrors.delete(spec.id)
    void this.runDownload(spec, controller)
    return { started: true }
  }

  cancelDownload(modelId: string): void {
    this.downloads.get(modelId)?.abort()
  }

  async removeModel(modelId: string): Promise<void> {
    const spec = await this.requireModel(modelId)
    this.cancelDownload(spec.id)
    await this.deps.engines.releaseAll()
    await this.deps.store.remove(spec)
    this.downloadErrors.delete(spec.id)
  }

  private async engineState(): Promise<{ installed: boolean; receivedBytes: number; totalBytes: number }> {
    const installer = this.deps.installer
    if (!installer) return { installed: true, receivedBytes: 0, totalBytes: 0 }
    const state = await installer.state()
    return { ...state, totalBytes: state.installed ? 0 : installer.totalBytes }
  }

  private async runDownload(spec: ImageModelSpec, controller: AbortController): Promise<void> {
    const engine = await this.engineState()
    const extra = engine.installed ? 0 : engine.totalBytes
    this.downloadExtra.set(spec.id, extra)
    const total = downloadBytes(spec) + extra
    let lastEmit = 0
    const emit = (receivedBytes: number, done: boolean, error?: string) => {
      lastEmit = this.now()
      this.deps.events.download({ modelId: spec.id, receivedBytes, totalBytes: total, done, error })
    }
    let received = (await this.deps.store.state(spec)).receivedBytes + (engine.installed ? 0 : engine.receivedBytes)
    this.downloadReceived.set(spec.id, received)
    emit(received, false)
    const report = (bytes: number) => {
      received = bytes
      this.downloadReceived.set(spec.id, bytes)
      if (this.now() - lastEmit >= DOWNLOAD_EMIT_INTERVAL_MS) emit(bytes, false)
    }
    try {
      // The engine first (a few hundred MB at most), then the weights; one bar for both.
      if (!engine.installed && this.deps.installer) {
        await this.deps.installer.install(report, controller.signal)
        // The weights' own bytes start after the engine's.
        report(extra + (await this.deps.store.state(spec)).receivedBytes)
      }
      await this.deps.store.download(spec, (bytes) => report(extra + bytes), controller.signal)
      emit(total, true)
    } catch (err) {
      const failure = toEngineError(err, 'download-failed')
      // Cancelling is not an error: the partial stays on disk and the bar just closes.
      if (failure.code === 'cancelled' || controller.signal.aborted) emit(received, true)
      else {
        this.downloadErrors.set(spec.id, failure.message)
        emit(received, true, failure.message)
      }
    } finally {
      this.downloads.delete(spec.id)
      this.downloadReceived.delete(spec.id)
      this.downloadExtra.delete(spec.id)
    }
  }

  // -------------------------------------------------------------------------
  // Jobs
  // -------------------------------------------------------------------------

  /** Validates the request now (so the caller gets a clear error) and queues the work. */
  async generate(request: GenerateRequest): Promise<{ jobId: string }> {
    const { jobId } = await this.start(request)
    return { jobId }
  }

  /**
   * Generates (or edits) and WAITS for the picture: for callers that need the result in hand,
   * like the chat tools. The job goes through the same queue and events as any other, so the
   * Images page shows it too. Aborting `signal` cancels it.
   */
  async generateAndWait(request: GenerateRequest, signal?: AbortSignal): Promise<ImageRecord> {
    const { jobId, done } = await this.start(request)
    const stop = () => this.cancel(jobId)
    if (signal?.aborted) stop()
    signal?.addEventListener('abort', stop, { once: true })
    try {
      const outcome = await done
      if (!outcome.ok) throw new ImageEngineError(outcome.cancelled ? 'cancelled' : 'engine-failed', outcome.message)
      return outcome.record
    } finally {
      signal?.removeEventListener('abort', stop)
    }
  }

  private async start(request: GenerateRequest): Promise<{ jobId: string; done: Promise<JobOutcome> }> {
    const spec = await this.requireModel(request.modelId, 'generator')
    const plan = request.edit ? await planEdit(spec, request, { library: this.deps.library, codec: this.deps.codec }) : undefined
    const generation = resolveGeneration(
      spec,
      plan ? { ...request, prompt: plan.prompt, width: plan.width, height: plan.height } : request,
      this.random,
    )
    const adapter = this.deps.engines.generatorFor(spec)
    await this.deps.store.paths(spec) // fail now, not after a wait in the queue, if it is not installed

    return this.enqueue('generate', async (signal, report) => {
      const startedAt = this.now()
      const paths = await this.deps.store.paths(spec)
      const image = await adapter.generate({ model: spec, paths, generation, edit: plan?.inputs, signal, onProgress: report })
      const png = plan ? plan.finish(image.png) : image.png
      const { width, height } = pngSize(png)
      const id = this.newId()
      const record: ImageRecord = {
        id,
        createdAt: this.now(),
        origin: plan ? 'edited' : 'generated',
        prompt: generation.prompt,
        userPrompt: request.userPrompt?.trim() || undefined,
        negativePrompt: generation.negativePrompt || undefined,
        modelId: spec.id,
        seed: generation.seed,
        steps: generation.steps,
        guidance: generation.guidance,
        width,
        height,
        durationMs: this.now() - startedAt,
        parentId: plan?.parent.id,
        referenceIds: plan && request.edit?.referenceIds?.length ? [...request.edit.referenceIds] : undefined,
        strength: plan ? request.edit?.strength : undefined,
        file: `${id}.png`,
      }
      await this.deps.library.add(record, png)
      return record
    })
  }

  /**
   * Has the person's chat model write the prompt for `imageModelId`. A failure of the writer
   * is an answer (`ok: false`), never an exception: the person can still send what they typed.
   */
  async improvePrompt(request: ImprovePromptRequest, writer: PromptWriterPort, signal?: AbortSignal): Promise<ImprovePromptResult> {
    try {
      assertWritable(request)
      const spec = await this.requireModel(request.imageModelId, 'generator')
      const images: string[] = []
      let hasSelection = false
      if (request.imageId && writer.vision) {
        const record = await this.deps.library.get(request.imageId)
        if (record) {
          let raster = this.deps.codec.decode(await this.deps.library.read(record.id))
          if (request.mask) {
            const mask = resizeMask(this.deps.codec.decodeMask(Buffer.from(request.mask, 'base64')), raster.width, raster.height)
            if (!isEmptyMask(mask)) {
              raster = tintMask(raster, mask, [255, 40, 40], 0.45)
              hasSelection = true
            }
          }
          images.push(`data:image/png;base64,${Buffer.from(this.deps.codec.encode(raster)).toString('base64')}`)
        }
      }
      const text = await writer.write({
        system: systemPromptFor(spec, request),
        user: userMessageFor(request, images.length > 0, hasSelection),
        images,
        temperature: temperatureFor(request),
        signal,
      })
      const prompt = cleanPrompt(text)
      if (!prompt) return { ok: false, message: 'the model returned an empty prompt' }
      return { ok: true, prompt, usedVision: images.length > 0 }
    } catch (err) {
      return { ok: false, message: toEngineError(err).message }
    }
  }

  /** Puts a picture the person brought in the library (so it can be edited or used as reference). */
  async importImage(request: ImportRequest): Promise<ImageRecord> {
    const png = new Uint8Array(Buffer.from(request.png, 'base64'))
    const { width, height } = pngSize(png)
    const id = this.newId()
    const record: ImageRecord = {
      id,
      createdAt: this.now(),
      origin: 'imported',
      prompt: request.name?.trim() ?? '',
      modelId: 'imported',
      width,
      height,
      durationMs: 0,
      file: `${id}.png`,
    }
    await this.deps.library.add(record, png)
    return record
  }

  async upscale(request: UpscaleRequest): Promise<{ jobId: string }> {
    const spec = await this.requireModel(request.modelId, 'upscaler')
    const parent = await this.deps.library.get(request.imageId)
    if (!parent) throw new ImageEngineError('not-found', `image ${request.imageId} is not in the library`)
    const adapter = this.deps.engines.upscalerFor(spec)
    await this.deps.store.paths(spec)

    const { jobId } = this.enqueue('upscale', async (signal, report) => {
      const startedAt = this.now()
      const paths = await this.deps.store.paths(spec)
      const source = await this.deps.library.read(parent.id)
      const image = await adapter.upscale({ model: spec, paths, png: source, signal, onProgress: report })
      const { width, height } = pngSize(image.png)
      const id = this.newId()
      const record: ImageRecord = {
        id,
        createdAt: this.now(),
        origin: 'upscaled',
        prompt: parent.prompt,
        negativePrompt: parent.negativePrompt,
        modelId: spec.id,
        seed: parent.seed,
        width,
        height,
        durationMs: this.now() - startedAt,
        parentId: parent.id,
        file: `${id}.png`,
      }
      await this.deps.library.add(record, image.png)
      return record
    })
    return { jobId }
  }

  /** Cancels a running or waiting job. `false` = there is no such job (already finished). */
  cancel(jobId: string): boolean {
    const job = this.jobs.get(jobId)
    if (!job) return false
    job.controller.abort()
    return true
  }

  private enqueue(
    kind: ImageJobKind,
    work: (signal: AbortSignal, report: (progress: EngineProgress) => void) => Promise<ImageRecord>,
  ): { jobId: string; done: Promise<JobOutcome> } {
    const job: Job = { id: this.newId(), kind, controller: new AbortController() }
    let settle: (outcome: JobOutcome) => void = () => undefined
    const done = new Promise<JobOutcome>((resolve) => {
      settle = resolve
    })
    this.jobs.set(job.id, job)
    this.deps.events.job({ jobId: job.id, kind, stage: 'queued' })

    this.tail = this.tail.then(async () => {
      try {
        if (job.controller.signal.aborted) {
          this.deps.events.job({ jobId: job.id, kind, stage: 'cancelled' })
          settle({ ok: false, cancelled: true, message: 'cancelled' })
          return
        }
        this.deps.events.job({ jobId: job.id, kind, stage: 'loading' })
        const record = await work(job.controller.signal, (progress) => {
          this.deps.events.job({ jobId: job.id, kind, stage: progress.stage, completed: progress.completed, total: progress.total })
        })
        this.deps.events.job({ jobId: job.id, kind, stage: 'done', record })
        settle({ ok: true, record })
      } catch (err) {
        const failure = toEngineError(err)
        if (failure.code === 'cancelled' || job.controller.signal.aborted) {
          this.deps.events.job({ jobId: job.id, kind, stage: 'cancelled' })
          settle({ ok: false, cancelled: true, message: 'cancelled' })
        } else {
          this.deps.events.job({ jobId: job.id, kind, stage: 'error', error: failure.message })
          settle({ ok: false, cancelled: false, message: failure.message })
        }
      } finally {
        this.jobs.delete(job.id)
      }
    })
    return { jobId: job.id, done }
  }

  // -------------------------------------------------------------------------
  // Library
  // -------------------------------------------------------------------------

  async history(): Promise<ImageRecord[]> {
    const records = await this.deps.library.list()
    return [...records].sort((a, b) => b.createdAt - a.createdAt)
  }

  async image(id: string): Promise<Uint8Array> {
    if (!(await this.deps.library.get(id))) throw new ImageEngineError('not-found', `image ${id} is not in the library`)
    return this.deps.library.read(id)
  }

  setFavorite(id: string, favorite: boolean): Promise<ImageRecord | undefined> {
    return this.deps.library.update(id, { favorite })
  }

  deleteImage(id: string): Promise<void> {
    return this.deps.library.remove(id)
  }

  /** The app is quitting (or memory is needed): stop every runtime. */
  /**
   * Gives the engine's memory back WITHOUT touching work in progress: for another section that
   * needs the RAM (the Lab's voice engine on a small machine). Returns false, and does nothing,
   * while a job is running.
   */
  async releaseIfIdle(): Promise<boolean> {
    if (this.jobs.size > 0) return false
    await this.deps.engines.releaseAll()
    return true
  }

  async releaseAll(): Promise<void> {
    for (const job of this.jobs.values()) job.controller.abort()
    for (const controller of this.downloads.values()) controller.abort()
    await this.deps.engines.releaseAll()
  }

  // -------------------------------------------------------------------------

  private async requireModel(id: string, kind?: ImageModelKind): Promise<ImageModelSpec> {
    const spec = await this.deps.catalog.get(id)
    if (!spec) throw new ImageEngineError('unknown-model', `unknown image model: ${id}`)
    if (kind && spec.kind !== kind) {
      throw new ImageEngineError('invalid-request', `${id} is a ${spec.kind}, not a ${kind}`)
    }
    return spec
  }
}
